# BUILD-v06 · diet-snap v0.6 施工契约（温度七件 + 分享三屏 + 实拍门）

> 正本关系：设计文档 `docs/product-design-v0.6.html` 是产品正本，本图是施工契约；冲突时以设计文档为准并回写本图。
> 基线：git bd7d30f（v1.0.2 线上态，77 测试绿）。完工标准见「批次 2」。

## 0. 铁律（违反=返工）

1. **模拟器/DevTools 全程关闭**（compile onFileChange 风暴会打死 appservice）；QC 只在批次 2 主线做。
2. `_shared/` 只在批次 0 动过；批次 1 任何 agent **不得改 `_shared/`、`i18n/`、`utils/api.js`、`utils/countries.js`**——需要什么直接 require。
3. 云函数里共享模块一律 `require('./lib/xxx')`（部署前批次 2 跑 `scripts/sync_shared.py` 同步；本地测试直接 require `cloudfunctions/_shared/`）。
4. `_shared` 顶层**禁 require wx-server-sdk**（裸 Node 测不了）；SDK 一律走 `lib/db.js` 懒加载。
5. 前端页面词条**必须静态 require** i18n 包（动态拼路径打包器不认）；用户内容（菜名/nickname/晒卡一句话）**不翻译**。
6. 纯点击元素用 `<view>` 不用 `<button>`（lib 3.17.4 button ~184px min-width 铁律）。
7. `wx:if` 挂在块级容器上；页内切换用 data 驱动，不玩 display:none 大法（探针好查）。
8. **云端不信任前端传的 openid**，一律 `dbm.getOpenid()`（wxContext）。
9. 集合不存在时 `where().get()` 会抛错——**读集合必须 try/catch**（鸭蛋事件三幕教训：corrections 静默丢）。
10. 新文件一律 UTF-8（无 BOM）、LF；JSON 不得尾逗号。
11. meal_type 口径**统一为后端 10/15/21**：`h<10 早餐 / h<15 午餐 / h<21 晚餐 / else 加餐`。前端 today.js 的 guessMealType(10/14/17) 由 A4 改齐。

## 1. 批次 0 已就位的公共产物（直接用，别改）

| 产物 | 位置 | 说明 |
|---|---|---|
| R-007 + lookback | `cloudfunctions/_shared/rules.js` | `evalDiversity`/`pickFocusMetric`/`lookback`（见 §3） |
| feed 纯函数 | `cloudfunctions/_shared/feed_ops.js` | `validateNote`/`canShareMeal`/`dHashPixels`/`hamming`/`toTier`/`publicFeedCard`/`collectAtlas`/`companionDays`/`genNickname`/`translateDish`（见 §4） |
| i18n 全词条 | `miniprogram/i18n/zh.js` `en.js` | S7/S8/S9/country/atlas/晒卡/陪伴/R-007 词条已写全（键名清单=两个语言包本体） |
| 国家·城市表 | `miniprogram/utils/countries.js` | `COUNTRIES`（~60 国双语+城市）、`findCountry(code)`、`COUNTRY_BY_ZH` |
| 文化小注种子 | `data/import/kb_food_notes.json` | 30 国 × top 3-5 菜 双语 + 出处（`reviewed:false` 待人工复核——矩阵如实披露） |
| tab 图标 | `miniprogram/assets/img/tab_share.png` `tab_share_on.png` | 162px RGBA，色 #88a092/#58b273 |
| 测试 | `tests/feed_ops.test.js` `tests/rules_v06.test.js` | 批次 0 新增；老 77 例不许红 |

## 2. 集合契约（新增 4 + users 扩 5 字段）

### feeds（晒卡）
```
{ _id, _openid, meal_id, meal_ts,
  dish_names: ['麻婆豆腐',...],            // 发布时快照（≤6 个）
  note: '' | '≤30字',                       // 一句话，可选
  share_fileID,                             // shares/<openid>/<ts>.jpg 1080px q80
  phash: '16位hex',                         // 64bit dHash 查重指纹
  country: 'CN', city: '北京', nickname: '食光客#2847',   // 发布时快照
  status: 'pending'|'pass'|'reject'|'down'|'withdrawn',
  reject_reason: null|'sec'|'ai'|'phash'|'report',
  likes: 0,
  sec_trace_id: null|'...',                 // mediaCheckAsync 回执对账
  created_at, updated_at }
```
索引（GUI 后补，矩阵披露）：`{_openid+meal_id}` 幂等查询用；`{status+created_at desc}` 列表用。

### likes（只赞）
`{ _id, _openid, feed_id, created_at }` —— 一人一赞由代码层先查后写保证。

### map_stats（每国一文档，_id=国家码）
`{ _id:'CN', country:'中国', users:156, tier:'hot', top_foods:[{zh,en,count}], updated_at }`
tier：`hot ≥500 / lit 100–499 / mid 50–99 / dim <50`（dim 不落展示层，函数读时过滤）。

### kb_food_notes（每国一文档）
`{ _id:'JP', country:'日本', dishes:[{zh,en,note_zh,note_en,src}], reviewed:false, updated_at }`

### users +5 字段
`country`（码，如 'CN'）、`city`（原文，如 '北京'）、`nickname`（'食光客#XXXX'）、`map_share`（bool，默认 false——首次进分享页 consent 问过才 true）、`square_join`（bool，默认 false；晒卡时若 false 先问=每次先问的落点）。
体质/生理期等敏感字段**永不进任何聚合**（§06 纪律）。

### config +1 文档
`{_id:'share', enabled:true, square_mode:'trial'}` —— `trial`=安检 API 不可用时 AI 检测+pHash 照跑、放行并写 ops_log 审计；`strict`=任一失败不公开。**正式提审（#38）前翻 strict 或关广场**。

## 3. rules.js 新增（批次 0 已写）

```js
evalDiversity(dayMeals)            // → {rule:'R-007', kinds, target:12, pass}（单日 ≥12 种）
// evaluateDay().metrics.diversity / evaluatePeriod().metrics.diversity（周期 ≥25 种，distinct dish 名）
pickFocusMetric(periodEval)        // → 'salt'|'vegFruit'|'energy'|'protein'（pass 率最低者，盐优先）
lookback(prevEval, currEval)      // → {focus, prev_pass_days, curr_pass_days, improved} | null（无上周数据）
// 文案渲染在前端 report 页：'上周说「{建议}」→ 本周{指标} {a}→{b} 天，见效了 ✓ / 还差一点'
```

## 4. feed_ops.js 导出（批次 0 已写）

```js
validateNote(note)          // → {ok, note}：null/'' 放行（可选）；≤30 字；forbidden 禁词拦
canShareMeal(meal, nowMs)   // → {ok, code?}：gate.48h / gate.purged / gate.status / gate.items
dHashPixels(gray, w, h)     // 64bit dHash hex（gray=0..255 数组，9×8 网格差分）
hamming(a, b)               // 两个 hex 串汉明距
toTier(users)               // 'hot'|'lit'|'mid'|'dim'
publicFeedCard(feed, liked) // 只留公开字段（剥 _openid/share_fileID→调用方换 tempURL）
collectAtlas(meals, items)  // → [{dish, count, first_ts, last_ts, thumb}]（私有收集册，去重）
companionDays(firstTs, now) // 陪伴天数 = floor((now-firstTs)/86400e3)+1，断签不清零
genNickname(seedStr)        // '食光客#' + 4 位（种子哈希，可复现可改）
translateDish(dishZh)       // → {zh, en}（COMMON_DISH_EN + kb_food_notes 词典；查不到 en=zh）
```

## 5. 云函数契约（新 5 + 改 3）

### publish（新 · timeout 60s · 依赖 jimp）
IN `{action:'publish', meal_id, note?}`
1. meal 归属校验 + `canShareMeal`（48h 内 & status='ok' & 原图在世 photo_fileID≠null & items>0）
2. 幂等：feeds 里 `_openid+meal_id` 已有 status≠'withdrawn' → E_INPUT gate.dup
3. config.share.enabled=false → E_INPUT；users 无 nickname → `genNickname` 落档
4. `cloud.downloadFile` 原图 → jimp resize 1080px JPG q80 → `cloud.uploadFile` shares/<openid>/<ts>.jpg
5. pHash（dHash on share bitmap）→ 对比近期 200 条 pass feeds，汉明距 ≤10 → reject 'phash'
6. AI 实拍鉴别：`lib/brain` glm_46v 判别式提问（"真实拍摄的食物照片 or AI 生成/翻拍屏？"，要 JSON verdict）→ 非 real → reject 'ai'
7. msgSecCheck(note)（有 note 时）+ mediaCheckAsync(share tempURL)：
   - `square_mode:'trial'`：API 报错（个人主体没权限/没配置）→ 放行 pass + ops_log 审计 `share_sec_trial`
   - `strict`：任一 fail → status='reject'
   - mediaCheckAsync 成功 → status='pending' 记 sec_trace_id，等 sec_callback
8. OUT `{ok, feed:{feed_id, status, reject_reason?}}`

### feed_list（新 · 20s）
IN `{action:'list', country?:'全球'|国家码, page?:0}`
- pass 卡列表（status='pass'，`orderBy created_at desc`，每页 20，跳 page*20）：`publicFeedCard` + `getTempFileURL` 换 URL
- 我的卡（pending/reject/down）带 reject_reason 文案码
- `my_liked:[feed_id]`（本人 likes）
- OUT `{ok, cards, my_cards, my_liked, page, has_more, enabled, square_mode}`（enabled=false 时 cards=[] 由前端给占位页）

### feed_op（新 · 10s）
IN `{action, feed_id}`
- `like`：先查 likes{feed_id,_openid} 无 → 插入 + feeds.likes inc；有 → 幂等 ok
- `unlike`：删 likes + likes 数 dec（floor 0）
- `withdraw`：仅本人卡 → `cloud.deleteFile` 分享版 → 删 feeds → 删该 feed 全部 likes
- `report`：feeds.status='down' + ops_log（转人工；设计：举报即时下架）

### map_stats（新 · 20s）
IN `{}` → 全球：`{ok, enabled, security_mode, total_users, lit_count, top3:[{zh,en,pct}], wall:[{code,zh,en,tier,users}](≥50 才回), hot_rows:[{code,zh,en,users,top:[{zh,en}]}](≥50)}`
IN `{country:'JP'}` → `{ok, country:{zh,en}, users, top_foods:[{zh,en,count}], notes:[{zh,en,note_zh,note_en,src}]}`（notes 读 kb_food_notes，reviewed:false 也要回，前端全量展示）
- 空集合 try/catch 回零值。

### sec_callback（新 · 10s）
- 收 mediaCheckAsync 推送（event 里有 trace_id + result.suggest）→ feeds.sec_trace_id 匹配 → suggest='pass'→status='pass'；'risky'→'reject'+reject_reason='sec'
- 匹配不到/格式怪 → ops_log 记原样（调试用），返回 ok（微信要求 2xx 风格）

### user（改 · A2）
+`{action:'setShare', country?, city?, nickname?, map_share?, square_join?}`（country 须在 countries 码表内；map_share=false 时**不**级联撤历史聚合——聚合本来就是匿名的；square_join 只是"每次先问"开关）
+`publicProfile` 增 `share:{country,city,nickname,map_share,square_join}`（city/nickname 原样回显）
+`{action:'getAtlas'}` → `{ok, atlas:[collectAtlas 结果], kinds, week_new, companion_days}`（companion 用 meals 最早 ts）

### report（改 · A4）
- metrics 已含 diversity（rules.js 批次 0 改好）；`breakdown` 加 `lookback`（`rules.lookback(prevPeriodEval, currEval)`，prev=上一周期 reports 文档的 metrics 复算或直接用存的 metrics）
- `templateText` 组装第五条：`食物多样性 {kinds} 种/周`（≥25 加 ✓）+ 回头看行（走 templateText，COMPOSE_ENABLED=false 不受影响）

### today（改 · A4）
- header 响应加 `companion:{days}`（meals 最早 ts → companionDays）
- 本周节奏卡数据加 `diversity:{kinds, target:25, pass}`（近 7 天 distinct dish）

### ops（改 · A2）
+`action:'mapcalc'`（幂等，timer 'map-stats-daily' 每日 02:30 + 手动）：users 里 map_share=true 的按 country 聚合 → upsert map_stats 每国文档（top_foods=该国用户近 30 天 dish 计数 top5，translateDish 双语）→ ops_log 记数
- TIMER_ACTION_MAP + 'map-stats-daily'→'mapcalc'；config.json triggers +该条
- cleanup 顺手加：feeds 里 status='pending' 且 created_at<48h 前的（sec_callback 没回话的）→ 翻 'reject'（sec 超时默认不公开）

## 6. 前端契约

### app.json（A3 独占）
pages + `pages/share/share` `pages/share-settings/share-settings` `pages/country/country` `pages/atlas/atlas`；tabBar list 插第 4 格 `pages/share/share`（报告↔我的之间）text=分享 icon=tab_share。

### pages/share/share（A3 · S7+S8 同页双视图）
- `data.view: 'map'|'sq'`，顶部 hseg 互切（照 report 页 seg 样式）
- map 视图：hcard navy（TOP3 + 聚合副标）→ mapwall 6 列 grid（wx:for wall，tier class hot/lit/mid/dim）→ maplegend 四档 → 热门国家 mrow（wx:for hot_rows，tap→country 页）→ 我的国家·城市 mrow（tap→share-settings）→ 文化小注 srule → rfoot 承诺
- sq 视图：chips 国家筛选（全球+wall 前 5）→ sqcard 列表（image+标题( dish_names join )+❤likes+元信息行）→ 我的审核中虚线卡（my_cards pending）→ rfoot
- enabled=false → 整页占位（share.off 词条）
- 点赞：❤ tap → feed_op like/unlike，本地 likes 数 ±1（乐观更新，失败回滚 toast）
- 分页：scroll-view 或 onReachBottom → page+1
- 首次进入：map_share 未定义（null）且未问过（localStorage ds_share_asked）→ consent-flow type='share'

### pages/share-settings/share-settings（A3 · S9）
5 行照设计稿 S9；国家·城市两级 picker=底部弹层 sheet（照 me 页 sheet-lang 模式），数据=utils/countries.js；退出分享平台=二次确认（wx.showModal）→ 逐条 feed_op withdraw（有我的卡时）+ user.setShare map_share=false；顶部 srule 照抄设计稿。

### pages/country/country（A3 · 最小实现）
onLoad options.country → map_stats {country} → 国家名+记录者数+top_foods 列表（kb-card 复用挂文化小注/出处）。

### pages/atlas/atlas（A3 · 最小实现）
me 页入口行 → user.getAtlas → grid 收集册（图鉴格=thumb+菜名+次数）；空态 atlas.empty。

### 既有页改造（A4）
- **me**：+分享资料行（→share-settings）+📖食物图鉴行（→atlas，显示 累计 N 种）+🔥连续记录行改🌿陪伴计数（文案 me.row.companion）
- **today**：header/hero 副标加 🌿第 N 天（companion.days）；guessMealType 改 10/15/21；edit-sheet 弹层加「晒这餐」按钮（canShareMeal 可晒才显示）→ tap 触发 share-sheet（note 输入 ≤30 字 + 发布）→ publish → toast share.published
- **report**：周视图第 5 条绿 bar（diversity，色 var(--green)/#58b273）+ 🔁 回头看 rcard（lookback 数据，templateText 或前端拼）
- **edit-sheet**：+`onShareTap` → `triggerEvent('share')`；shareable prop
- **consent-flow**：+`type` 属性（'privacy' 默认 | 'share'）；share 型问答用 ss.const.* 词条，事件 `bindshareagree` `bindsharerefuse`

### 样式口径（A3/A4 通用）
- 配色沿用 theme.wxss 变量（navy hcard=--navy 系，绿=#58b273，coral=#e8836b）；mapwall 四档色照设计稿 `#1e8a54 / #37c86f / #a5e8c3 / #e5e9f0`
- sqcard：圆角 24rpx 白卡 + image aspectFill 高 400rpx + trow 标题+❤ + small 元信息灰字
- 审核中卡：dashed 边框 + 60% 透明

## 7. 所有权矩阵（批次 1 · 4 agent 并行，越界=冲突）

| Agent | 独占文件 |
|---|---|
| **A1 分享云函数组** | `cloudfunctions/publish/` `feed_list/` `feed_op/` `sec_callback/`（全目录，含 package.json/config.json）+ `tests/feed_fns.test.js`（新） |
| **A2 聚合与账号云** | `cloudfunctions/map_stats/`（新目录）+ `cloudfunctions/ops/index.js` + `cloudfunctions/ops/config.json` + `cloudfunctions/user/index.js` + `tests/mapcalc_user.test.js`（新） |
| **A3 前端分享四页** | `miniprogram/app.json` + `miniprogram/pages/share/` `share-settings/` `country/` `atlas/`（全新目录） |
| **A4 既有页改造** | `miniprogram/pages/today/` `report/` `me/`（js/wxml/wxss）+ `miniprogram/components/edit-sheet/` `consent-flow/` + `cloudfunctions/today/index.js` + `cloudfunctions/report/index.js` + `tests/v06_pages.test.js`（新） |
| 共享（批次 0 定稿，禁改） | `_shared/*` `i18n/*` `utils/api.js` `utils/countries.js` `utils/mock.js` `assets/*` `tests/`（老文件） |

冲突点预解：app.json 只归 A3；A4 若发现 me 页 wxml 需要新词条，词条已在批次 0 语言包里（§1）；A1/A2 云函数互不引用对方目录。

## 8. 测试契约

- 老 77 例零回归（`node --test tests/`）。
- 新增：`feed_ops.test.js`+`rules_v06.test.js`（批次 0）+ A1/A2/A4 各自新文件，全部裸 Node 可跑（mock db/brain，不真调云）。
- 每个云函数单文件 esbuild bundle 后 `require` 自检（批次 2 统一做）。
- e2e：`mmauto/verify_publish.js`（真图→identify→publish→pending→trial 放行→pass→like→withdraw 删净）+ `mmauto/verify_mapcalc.js`（ops mapcalc→map_stats 落数→读回）+ `mmauto/walk5.js`（5 tab 走查）——批次 2 主线。
- 验收矩阵：`docs/v06-acceptance.html`（设计条目带文档行号 × 实现位置 × 验证方式 × 结果 + 差异披露栏）。

## 9. 部署契约（批次 2 主线）

8 函数全量：identify/today/report/user/ops（改）+ publish/feed_list/feed_op/map_stats/sec_callback（新，其实 9 个——sec_callback 也要）。esbuild 全 bundle（wx-server-sdk 打进去，jimp 只进 publish）。inc-deploy 单文件式 → download 逐字节 diff → tcb 超时：publish 60 / feed_list 20 / map_stats 20 / feed_op 10 / sec_callback 10。集合种子：kb_food_notes（tcb INSERT）+ config share 文档。preview 出码手机验收。

## 10. 本轮不做（边界）

P2 城市订阅/节气特辑/订阅消息；历史页接云（M1）；正式提审（#38，含隐私指引重写）；mp 后台 GUI 操作；未成年人实名校验（无年龄数据，矩阵披露）；复合索引 GUI 建（矩阵披露）。
