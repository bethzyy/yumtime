# BUILD —— 照片留存改进：一键存相册（P0）＋ 本机中图（P1）

> 版本：2026-10-25 ｜ 目标版本：**随 v1.2 排期**（v1.1.0 审核中，不动）
> 性质：施工建议书，交施工方按此实施；与 `BUILD-v06.md` 同体例。
> 一句话：**云端 48h 焚毁承诺一字不动，用户想留的照片一键存进他自己手机相册。**

---

## 0. 背景与拍板

- 现状：原图 48h 焚毁（identify/index.js:195 与 _shared/meal_ops.js:120 写 `photo_exp`，ops 定时器 cleanup 扫描删除）；缩略图永存供历史查看。
- 需求：部分用户想长期保留自己的用餐照片；但云端长留有三重成本（隐私指引重新声明+重报审核、~100GB/年量级存储费、稀释"原片 48h 销毁"信任叙事）。
- **拍板方案（2026-10-25，用户确认"可以"）**：
  - **P0 一键存相册**（本期做）：原图在世期间，用户可主动把原图存入系统相册。
  - **P1 本机中图**（二期可选，先勘探）：焚毁后本机仍留中等清晰度图，循环覆盖。
  - **不做云端⭐留底**（理由见 §4，代码预留点已写明，将来翻案成本半天）。
- 合规结论：**微信隐私指引零改动**。v1.1.0 已声明"相册写权限"用途；云端数据口径（原片 48h 销毁）完全不变。若审核询问相册用途，口径="用户主动保存自己的用餐照片"。

---

## 1. P0 一键存相册 —— 施工契约

### 1.1 交互（慢生活基调：不弹窗、不催促、不打分）

| 项 | 约定 |
|---|---|
| 入口位置 | 「今天」页餐卡照片右下角小图标按钮（💾 或相册图标，与现有卡面风格一致）；点开大图后右上角同款按钮（若已有大图查看器则复用） |
| 出现条件 | 仅当该餐**在世原图**存在：`photo_fileID && !photo_purged`（口径与 feed_ops.js:47 实拍门判活同源） |
| 消失条件 | 已焚毁（photo_purged=true 或 photo_fileID 为空）→ 按钮不渲染；**不放"原图已清除"的提示**（避免损失感文案，历史卡照旧显示缩略图） |
| 打扰度 | 零弹窗零红点零计数。按钮常驻在世图卡上，用户自己发现 |
| 结果反馈 | 成功 toast「已存入相册」；失败 toast 见 §1.4 文案表 |

### 1.2 技术链路（**纯前端，云端零改动**）

```
点击 → wx.cloud.downloadFile({ fileID: meal.photo_fileID })   // 原图，可能数 MB
     → wx.saveImageToPhotosAlbum({ filePath: res.tempFilePath })
     → 成功 toast / 失败走 §1.4 分支
```

- **授权拒绝**：`saveImageToPhotosAlbum` fail 且 `errMsg` 含 `auth deny`（iOS 拒绝后表现为静默 fail，这是已知平台坑）→ 弹 `wx.showModal`「需要相册权限才能保存」→ 确认后 `wx.openSetting()`。注意 `openSetting` 必须由用户点击触发，不能自动调。
- **弱网**：downloadFile 前显示 loading（含"取原图中"字样）；失败自动重试 1 次，仍败则 toast 文案，不阻塞其它操作。
- **并发防抖**：按钮点击后置 disabled 至流程结束，防连点重复存。

### 1.3 视图模型要补的字段（今天页）

- 现状：today.js:106 视图模型只透出 `photo: m.thumb_fileID || m.photo_fileID`、`thumbID`，**没透出 photo_fileID 与 photo_purged**。
- 施工：餐卡视图模型补 `origID: m.photo_fileID || ''` 与 `purged: m.photo_purged === true` 两个字段（来源=identify 返回 / today 云函数列表数据，云端已返回全量 meals 文档，无需后端改动）。按钮渲染与点击均以这两个字段为准。

### 1.4 i18n 词条（zh.js / en.js 同步新增）

| key | zh | en |
|---|---|---|
| `photo_save_album` | 保存到相册 | Save to Photos |
| `photo_save_ok` | 已存入相册 | Saved to Photos |
| `photo_save_fail` | 保存失败，请重试 | Couldn't save. Please retry |
| `photo_save_auth` | 需要相册权限才能保存，去开启？ | Allow album access to save? |
| `photo_loading_orig` | 取原图中… | Fetching photo… |

### 1.5 打点（best-effort，沿用 metrics）

`{ fn:'today', phase:'save_album', ms, ok: true|false }` —— 前端经 callFunction 走 today 现有打点通道（或 utils/api 里现成的 logMetrics 封装，视现状取最短路径）。失败不重试不阻塞。

### 1.6 与晒卡实拍门的关系（写进设计说明，不改代码）

- 相册另存的图**不能**再进广场：晒卡只认云端在世原图（feed_ops gate.48h + gate.purged 不变）。
- 这反而是加固：翻拍相册旧图天然被 48h 窗口拦住，防伪口径更干净。

---

## 2. P1 本机中图（二期，先勘探再定，勿直接开工）

| 勘探项 | 方法 | 决策点 |
|---|---|---|
| 缩略图实际规格 | 拉几份线上 thumb_fileID 量尺寸/体积 | 若 ≥750px 且 ≤80KB → **直接复用 thumb，P1 只做"下载本机+管理"**；若太小（<400px）→ 识别链路加一档中图（1080px q75，前端 compressImage 可出） |
| 本机配额实况 | `wx.getFileSystemManager().statSync(wx.env.USER_DATA_PATH)` | 平台标称 10MB 硬顶，实测水位；LRU 上限定 8MB |

若立项，契约要点：

- 存储：`USER_DATA_PATH/photo_cache/<meal_id>.jpg`，文件名即对账键，不自建索引库。
- 写入时机：identify 成功回调里顺手 downloadFile 存本机（不额外压缩，用已勘探定的档位）。
- LRU：超 8MB 按文件 mtime 删最旧，删除静默。
- 对账：启动时 readdir 与云端 meals 交集，云端已删的本地清孤儿；本地无图的餐回退缩略图显示（today.js:106 本就是 `thumb || photo` 兜底结构，天然兼容）。
- 换机/清缓存=本机图丢：设置页加一句实话文案（"本机留存的图片更换手机后不会跟随"）。
- 历史页显示优先级：本机中图 > 云端缩略图 > 占位图。

---

## 3. 测试与验收清单

**P0 完成定义（逐项勾）：**

- [ ] 今天页在世原图餐卡显示「保存到相册」按钮；已焚毁餐卡（可造一条 photo_exp 过期的测试数据）不显示
- [ ] 真机 iOS：首次保存弹相册权限 → 允许 → 相册见到原图
- [ ] 真机 iOS：拒绝权限 → 再点按钮 → modal 引导 → openSetting 开启后保存成功（静默 fail 坑已覆盖）
- [ ] 真机 Android：两条权限路径同验
- [ ] 弱网/飞行模式：loading 出现、失败 toast 正常、不卡死页面
- [ ] zh / en 双语切一遍词条全对（dump-dom 抓现行，防 data-en 值写反的 KnowMeow 旧坑）
- [ ] metrics 打点落库可查（一次成功+一次失败）
- [ ] 回归：`node --test` 184 例零红（本改动纯前端+词条，理论零影响）；模拟器 walk 走查不破坏现有 26 检查点
- [ ] 晒卡回归：48h 外/已焚毁餐仍不可晒（gate 不动，抽测即可）

---

## 4. 明确不做与预留

**不做云端⭐留底**（KnowMeow R-009 同款）：需隐私指引重新声明+重报审核、~100GB/年存储成本、稀释"原片 48h 销毁"信任卖点。**将来若翻案**，改动点只有三处，现在写明备查：

1. `identify/index.js:195` 与 `_shared/meal_ops.js:120`：`photo_exp` 按 `config` 新文档 `photo_retention`（`'48h'` | `'keep'`）决定是否写入
2. `ops/index.js:67` cleanup 的 where 条件对无 `photo_exp` 字段的文档**天然扫不到，零改动**
3. 注销级联（user/index.js cascadeDelete）已收齐原图+缩略图，长留后照常工作，零改动

---

## 5. 坑清单（施工前读一遍）

1. iOS `saveImageToPhotosAlbum` 拒绝授权后是**静默 fail**，errMsg 才是唯一线索——fail 分支必须判 `auth` 并走 openSetting，不能只 toast 失败。
2. `wx.openSetting` 必须用户手势触发，不能在 onLoad/自动逻辑里调。
3. downloadFile 拉的是**原图**（数 MB），别错拿 thumb_fileID——thumb 已在卡面显示着，用户点按钮要的是高清那张。
4. 48h 焚毁由 ops 每小时 cleanup 执行，按钮可用窗口以 `photo_purged` 实时字段为准，**不要前端自己拿 photo_exp 算剩余时间**（时钟偏差会造出"点了没反应"的鬼案例）。
5. i18n 新词条 zh/en 两包都要写（v0.6 教训：只写一包另一语言静默漏）。
6. 别往项目树里写任何临时文件（mmauto 铁律：onFileChange 风暴打死 appservice）。

---

## 6. 工作量参考

| 档 | 内容 | 估 |
|---|---|---|
| P0 | 按钮+链路+权限分支+i18n×2+打点+真机双端验收 | 1 天内 |
| P1（若立项） | 勘探+下载存本机+LRU+对账+设置页话术 | 1~2 天 |
| C 翻案（不做，仅备查） | 三处改动+隐私指引重报 | 半天代码+一个审核周期 |
