# v0.6 设计文档 × 实现 验收矩阵

- **设计正本**：`docs/product-design-v0.6.html`（2026-10-24 版，约 1505 行；行号引用记作 Lxxx）
- **代码快照**：2026-10-25。行号以当日为准；`pages/today`、`components/edit-sheet`、`pages/me`、`i18n/*` 有并行编辑在途，行号可能漂移，**重在"有没有、在哪"**。
- **验证方法**：全部条目经 Read/Grep 实证，含程序化比对（i18n 键 220/220 对齐、countries 表 63 国、kb_food_notes 30 国 reviewed 标记）。零臆断。
- **路径**：表内为仓库相对路径（仓库根 = 本文件所在目录的上一级）。
- **状态口径**：✅实现 / ⚠️部分或有措辞偏差 / ❌未实现（含"按路线图未实施"）/ 🚫刻意不做已确认（核对代码确实没做）。

---

## 一、§01 总纲（L344 / L374）

| 设计条目 | 文档位置 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| v0.6 总纲"图鉴、文化注脚、正向规则全部长在已有数据上，零新增必填项" | L374 | today.wxml:121-126（一句话输入可空才发）；user/index.js:437-497（setShare 全字段可选）；share_flow.js:50-55（kinds=null 不渲染） | ✅ | v0.6 七件全部向后兼容，无一处新增必填 |
| "内容做厚，交互永远做薄 / 交互永远只有一次快门" | L344/L374 | today.js:304-321（onSnap 一次 chooseMedia）；zh.js:233（today.action.note "零追问 · 默认一份"） | ✅ | 定性条目，以主链举证 |
| "晒的必须是拍的"总原则 | L374 | 实拍门整链（见第七节 10 行） | ✅ | |

## 二、温度七件（§02 原型 / §02+ / §05 规则 / §07 路线图）

| 设计条目 | 文档位置 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| R-007 食物多样性 · 每天 ≥12 种 | L1092-1093 | cloudfunctions/_shared/rules.js:231-233（DIVERSITY.day_target=12）,246-256,280,284 | ✅ | 日口径进 evaluateDay metrics.diversity |
| R-007 每周（周期）≥25 种 · 报告第 5 条绿 bar | L497/L761/L1092 | rules.js:331-335（period_target=25）；report/index.js:149（模板第 5 条）；report.js:88-97（周视图追加绿 bar，color green）；zh.js:168-170 | ✅ | 仅周视图挂第 5 条，与设计稿一致 |
| R-007 是全库唯一"夸人"的正向规则（达标夸、不达标不亮红） | L1092 | rules.js:256（positive:true）；report.js:95（不达标也绿色条，无 warn） | ✅ | |
| 食物图鉴（私有收集册，格子里全是你自己拍的） | L557/L763/L1255 | user/index.js:300-360（loadAtlas）,517-520（getAtlas）；pages/atlas/atlas.js:54-88；me.js:75-84,122-124；me.wxml:34-35 | ✅ | 路线图排 v1.4，已提前实现；v0.7 改称"贴纸簿"仅措辞 |
| 建议回头看：上周建议本周自动复算"见效了 ✓ / 还差一点"，纯规则层零新增输入 | L497-500/L1097 | rules.js:346-395（pickFocusMetric/lookback）；report/index.js:250-268（读上期存档复算）；report.js:99-101,158 + report.wxml:57（🔁回头看卡）；share_flow.js:57-77（文案） | ✅ | 路线图排 v1.1，已实现 |
| 陪伴计数（断签不清零） | L556/L1246 | feed_ops.js:167-174（companionDays=floor 天差+1）；user/index.js:274-276；today/index.js:443-456；me.js:83 + me.wxml:29-30（"第 N 天 · 断签不清零"） | ✅ | 无 streak 逻辑，天然不清零 |
| 文化小注：TOP 菜人工编审词典，30 国 × top3-5 菜，中英双语，条条挂出处，非 UGC | L625-626/L842/L1255 | scripts/build_food_notes.py:1-13+（30 国双语词条起草）；data/import/kb_food_notes.json（30 国，reviewed **全部 false**）；map_stats/index.js:145-160（countryView.notes 带 src/reviewed）；country.js:96-103（草稿徽标 38,59）；share.wxml:65-66（地图页小注条） | ⚠️ | 词典 30 国已双语成稿并全链路挂载；但**"人工编审"工序未完成**——reviewed 全为 false、src 为草稿来源，前端如实标"草稿·待复核"。见偏差披露③ |
| 晒卡可选一句话 ≤30 字（含禁词检查） | L655/L956/L1258 | feed_ops.js:15,22-35（SHARE_NOTE_MAX=30 + 禁词）；publish/index.js:73-78（validateNote 前置）；today.wxml:121-126（maxlength=30）；zh.js:129 | ✅ | 超长→gate.note.len，违规→gate.note.word（zh.js:141-142） |
| 节气特辑（冬至饺子聚合） | L959/L1261 | —（无 solar×广场聚合代码；kb_solar 仅服务 S1 时令卡，today/index.js:47-92） | ❌未实施(按路线图) | 路线图 P2 v1.6+；README.md:144 同口径。非缺陷 |

## 三、S7 分享·地图（§02+ L577-628 / L785-857）

| 设计条目 | 文档位置 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| 地图 ↔ 广场 同页双视图互切 | L580-584 | share.js:368-372（onViewTap）；share.wxml:10-15（hseg 两格） | ✅ | |
| TOP3 最常出镜聚合卡（名+百分比） | L587-593 | map_stats/index.js:114-124（top_foods 计数聚合取 3，pct 1 位小数）；share.js:285-293；share.wxml:19-30 | ✅ | pct=各国 top_foods 计数合计的占比（数据源为近 30 天 mapcalc 窗口），非全量识别次数 |
| 国家点亮墙 四档热度（hot≥500 / lit 100-499 / mid 50-99 / dim 未点亮） | L595-601 | feed_ops.js:18,103-109（toTier）；mapcalc_core.js:103；map_stats/index.js:93-103（≥50 才回）；share.js:294-309（点亮格按人数降序+静态表补灰格） | ✅ | 实现 63 国全网格（v1.1.1），冷启动也渲染满墙 |
| 四档图例（≥500 人 / 100–499 / 50–99 / 未点亮） | L603-607 | share.js:176-181；zh.js:59-62；share.wxml:40-42 | ✅ | |
| 热门国家的餐桌行（国名+记录者数+TOP 菜） | L609-619 | map_stats/index.js:126-131（hot_rows，≥50）；share.js:310-323；share.wxml:44-53 | ✅ | |
| 我的国家·城市行（tap→分享资料页，"手选，不读定位"） | L620-624 | share.js:351-365（renderMine）,440-442（onMineTap）；share.wxml:55-63；zh.js:65-67 | ✅ | |
| 地图页文化小注条（srule） | L625-626 | share.wxml:65-66；zh.js:68-69 | ✅ | 文案口径与词典承诺一致（"人工编审小词典，条条挂出处，非 UGC"）——词典成稿度见第二节 |
| "只显示 ≥50 位记录者的国家/城市 · 永不展示任何个人的完整记录" | L627 | map_stats/index.js:21（WALL_MIN_USERS=50）,93；zh.js:70（map.foot） | ✅ | 写侧 mapcalc 也只统计 map_share=true 用户（mapcalc_core.js:31） |
| 国家页：该国 TOP 菜聚合 + 🥢 文化小注 + 记录者数 | L610/L615 | pages/country/country.js 全页；map_stats/index.js:145-160（countryView） | ✅ | 空数据占位走 map.foot 口径，不装 |
| 点亮墙"按大洲浏览" | L595/L812/L856 | utils/countries.js 各国带 continent 字段；无大洲分组浏览 UI | ⚠️ | 数据字段已备，浏览入口未做（63 国一屏平铺替代） |

## 四、S8 分享·广场（§02+ L630-656 / L859-906）

| 设计条目 | 文档位置 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| 国家筛选 chips（全球 + 国家） | L638-640 | share.js:330-337（全球 + 点亮墙前 5 国）；share.wxml:73-79 | ✅ | 设计原型为"全球/中国/日本/美国"，实现按实时墙前 5 动态生成 |
| 晒卡 = 分享版照片 + 标题 + ❤ 点赞数 | L641-650 | share.wxml:82-90；share.js:56-80（mapCard）；feed_list/index.js:94-112 | ✅ | |
| 只赞不评（点赞是唯一互动） | L655/L905 | feed_op/index.js:63-116（like/unlike 先查后写一人一赞）；全库无评论接口/表（grep comments=0 命中） | ✅ | |
| 审核中虚线卡（pending 不进列表、只自见） | L651-654/L890 | feed_list/index.js:98（公开列表只取 status='pass'）,114-131（my_cards=pending/reject/down 仅本人）；share.wxml:92-106；share.wxss:112-113（dashed 边框） | ✅ | |
| 广场页脚实拍门承诺文案 | L655/L893 | zh.js:79（sq.foot 全文逐字同口径）；share.wxml:112 | ✅ | |
| 副标"今天 N 张新晒卡" | L865 | zh.js:72（sq.new.today 词条已备）；share.js 无任何使用点 | ⚠️ | 词条冻结未接线，页面无此统计 |
| 举报即时下架 · 转人工复审 | L972 | feed_op/index.js:137-152（report→status='down'+reject_reason='report'+ops_log 转人工）✅后端；**前端广场卡无举报入口**（share.wxml 仅 ❤/撤回） | ⚠️ | 后端链路完整，缺 UI 入口；被举报下架文案 zh.js:145 已备（reject 卡显示） |
| "广场照片质量靠点赞排序自然淘洗" | L1004 | feed_list/index.js:98-105（orderBy created_at desc） | ⚠️ | 实际按时间倒序，非点赞权重排序；另全文检索无"精选/热度"逻辑（与"P0 不做精选运营"一致） |

## 五、S9 分享·分享资料（§02+ L658-677 / L908-948）

| 设计条目 | 文档位置 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| 我的国家·城市：两级底部弹层手选（城市可跳过） | L662 | share-settings.js:131-185（countrySheet→citySheet 级联+skip 项）；utils/countries.js（63 国全带城市中英对）；user/index.js:442-463（country 2 位码+city ≤20 字校验） | ✅ | |
| 广场昵称：随机生成可改（食光客#XXXX） | L663 | feed_ops.js:176-186（genNickname 种子=openid 可复现）；publish/index.js:120-136（发布时缺则落档）；share-settings.js:188-210（内联改 ≤20 字） | ✅ | |
| 参与饮食地图总开关（开=匿名聚合 / 关=仅自己记录） | L664 | share-settings.js:213-227（switch+失败回滚）；user/index.js:477-482；mapcalc 只聚合 map_share=true（ops/index.js:250-252） | ✅ | |
| 晒卡进广场：恒显"每次先问我"，tap 弹说明 | L665 | share-settings.js:229-237（onSquareTap 弹 sq.foot）；实际"先问"落在每餐晒卡确认弹层 today.js:504-558 | ✅ | 无"默认进广场"开关，与设计口径一致 |
| 退出分享平台：二次确认→已晒内容一并撤回 | L666 | share-settings.js:239-281（doExit：逐条 feed_op withdraw→setShare 全关）；user/index.js:167-210（withdrawFromSquare：删 pending/pass 卡+分享版文件+全部 likes） | ✅ | reject/down 卡不动（无公开文件语义），契约口径见 user/index.js:164-166 注释 |
| 首次进入分享页问一次：参与聚合 / 仅自己记录 | L668 | share.js:256-274（maybeAskConsent + ds_share_asked 本地印记 + user.setShare）；zh.js:109-112 | ✅ | 答案即 map_share 首值 |
| "从不读取 GPS 定位，海内外一样"说明行 | L668 | zh.js:94（ss.note）；miniprogram 全库 grep getLocation/requirePrivateInfos = 0 命中；app.json 无位置权限声明 | ✅ | |
| 分享版照片行（只晒 48h 内已识别的餐 · 现场生成 · 可撤） | L673 | zh.js:98-99；share-settings.js:69-70；链路见第七节 | ✅ | |
| 📥 导出 / 🗑 删除"含晒卡与点赞 · 一并处理" | L674 | 承诺文案 ✅（zh.js:100-101 + share-settings.js:71-72）；数据面 ✅（2026-10-25 修复上线）：ops export 已含 feeds/likes（ops/index.js doExport）；user deleteAccount 级联删补齐 feeds/likes/corrections/ops_log + feeds 分享版文件 + cache_today 前缀键（user/index.js cascadeDelete） | ✅ | 原偏差①已于 2026-10-25 修复并部署（user 456.4KB / ops 462.8KB） |
| 三层默认承诺微字条（匿名聚合 / 永远先问 / 退出即全撤） | L676/L935 | zh.js:102（ss.foot）；行为分别落位 33/35 行 | ✅ | |

## 六、内容安全双检（§02+ L970-972）

| 设计条目 | 文档位置 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| msgSecCheck 文字 · 同步 | L970 | publish/index.js:218-239（note 有内容时调；'risky' 硬拒，'api_error' 走降级）；publish/config.json（openapi 权限已声明） | ✅ | |
| imgSecCheck → mediaCheckAsync 图片 · 异步回调 | L970 | publish/index.js:241-250（提交分享版 tempURL）；sec_callback/index.js:41-98（trace_id 对账：pass→pass，risky/review→reject 'sec'） | ✅ | |
| 审核中（pending）不进列表 | L971 | feed_list/index.js:98（只取 pass） | ✅ | |
| 任一环节超时默认不公开 | L972 | flow.js:85-120（strict 模式任一 fail→reject）；ops/index.js:123-148（pending 超 48h 无回执→reject sec_timeout，每小时兜底） | ✅ | |

## 七、实拍门（§02+ L973-975 / L980 / L1004）

| 设计条目 | 文档位置 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| 只能晒 48h 内拍的、已识别完成的餐 | L973/L655 | 云端：feed_ops.js:17,44-56（canShareMeal：status ok+48h 窗口+1h 时钟偏差容忍）→ publish/index.js:80-98；前端镜像：share_flow.js:12,30-41 + today.js:492-502（不过门不亮"晒这餐"） | ✅ | |
| meal_ref 溯源（发布时从 meal 生成快照） | L973/L987 | publish/index.js:164-179（feeds 落 meal_id/meal_ts/dish_names≤6 快照） | ✅ | 字段名实现为 `meal_id`（非字面 meal_ref），语义等同 |
| 不接受相册另传图 | L973 | publish/index.js:73-78（入参只有 meal_id+note，无任何图片入参）；分享版只能从云端在世原图生成（141-151） | ✅ | 前端唯一上传通道是拍照/选图→identify 入库（today.js:304-321），晒卡无第二通道 |
| AI 生成图 / 翻拍屏检测 | L974 | ai_check.js:20-29（判别式 prompt：AI 生成/CG/翻拍屏特征=摩尔纹·屏幕边框·像素网格·玻璃反光→verdict fake）,70-86,91-147；fake 硬拒：flow.js:92-95（trial 也不豁免） | ✅ | 原图全画质喂 GLM-4V（publish/index.js:207-217）；mock/无 key 环境 verdict='real' 并如实标 provider=mock（ai_check.js:104-105） |
| pHash 查重防搬运 | L974 | publish/index.js:28,154-205（jimp 9×8 dHash→上传前比对近 200 条 pass 卡）；feed_ops.js:16,63-99（汉明距 ≤10 判 dup→reject 'phash'，卡保留可撤可重晒） | ✅ | |
| 存疑不进广场、只自见 | L975 | feed_list/index.js:114-158（my_cards 仅本人可见，带 reject_reason 码）；share.js:83-99（原因翻文案） | ✅ | "可申诉"以"看原因+撤回+修改后重晒"实现（share.wxml:101-105），无独立申诉通道——见偏差披露② |
| 分享版：晒时从在世原图现场生成 1080px JPG q80 · 长期保留 · 可撤 | L980 | publish/index.js:29（SHARE_MAX_EDGE=1080）,141-162（下载原图→jimp resize 保比例→quality(80)→MIME_JPEG→shares/<openid>/<ts>.jpg）；撤回删文件 feed_op/index.js:119-135 | ✅ | 修掉了 v0.5"48h 后还能晒 1080p"暗坑（发布必经在世原图） |
| 原图：1080p 上传 · 48h 销毁（不变） | L980 | today.js:318-321（上传压缩 compressedWidth 1080）；identify/index.js:21,185-205（photo_exp=now+48h，photo_fileIDs 数组）；ops/index.js:64-99（每小时 cleanup 删原件留缩略图+ops_log 审计）；me.js:239-246（承诺弹窗）；edit-sheet.wxml:11-12（编辑层明示） | ✅ | v1.2 多图按数组全量焚毁（ops/index.js:75-82） |
| 缩略图：300px · 仅自己可见 | L980 | today.js:379-392（compressedWidth **320** 生成 thumbs/ 后随餐上传）；thumb 只进本人界面（atlas user.getAtlas、编辑层、历史页），广场公开面只出分享版 URL | ⚠️≈ | 320px 对 300px 属实现口径微差（20px），仅自己可见成立 |
| 不依赖 EXIF（微信压缩剥 EXIF） | L975 | canShareMeal/ai_check/phash 三重均不读 EXIF（全链无 EXIF 解析代码） | ✅ | 溯源靠数据库 meal_id/时间窗，不靠文件元数据 |

## 八、数据模型与云函数（§02+ L984-1000）

| 设计条目 | 文档位置 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| feeds：分享版 fileID + country·city + nickname + status pending/pass/reject + likes 计数 + 溯源 | L985-987 | publish/index.js:164-179（baseDoc 全字段）；撤回=删文件再删记录（feed_op/index.js:119-135，与 L987 foot-note 同口径） | ✅ | status 另有 'down'（举报下架）超文档枚举，属设计 L972 的落点 |
| map_stats：country/city 两级 + active_users + top_foods[] 双语 + 夜间批量重算 | L988-989 | mapcalc_core.js:89-109（每国一文档：country/country_en/**users**/tier/top_foods 双语/updated_at）；ops/config.json:17-21（map-stats-daily 02:30）；ops/index.js:236-341（mapcalc 幂等 upsert+清理无人国） | ⚠️ | **只到国家级一档，city 级聚合未做**；字段名 users（非 active_users）。见偏差披露④ |
| likes：feed_id+openid 一人一赞可取消 · 无评论表永远没有 | L990-991 | feed_op/index.js:63-116；likes 文档仅 {_openid, feed_id, created_at}；全库无 comments 表/接口 | ✅ | |
| users +5 字段：country/city/nickname/map_share/square_join | L992-993 | user/index.js:437-497（setShare 五字段校验写入）；publicProfile:78-86（三态 null/false/true 回前端） | ✅ | |
| 云函数 +5：publish / feed_list / feed_op / map_stats / sec_callback · ops 追加 mapcalc | L1000 | cloudfunctions/{publish,feed_list,feed_op,map_stats,sec_callback}/index.js 均在；ops/index.js:236-341 + config.json:17-21 | ✅ | publish timeout 60s + openapi 双权限（publish/config.json） |

## 九、i18n 多语言（§02+ L1002 / §06++）

| 设计条目 | 文档位置 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| S7–S9 全走 i18n 词条 · 中英 P0 同步 | L1002 | i18n/zh.js 与 en.js 各 **220 键，程序化比对 0 差异**；S7-S9 词条 zh.js:50-152 | ✅ | |
| 语言包即插即用（新增语言=加一个 .js 词条包） | L1002 | i18n/index.js:13（PACKS 表）+ 语言包用 .js 模块（绕打包器不支持 .json 的坑，文件头注明） | ✅ | |
| 聚合榜菜名跟随查看者语言 | L1002 | mapcalc_core.js:64-79（top_foods 双语落库，查不到 en=zh 兜底不硬翻）；share.js:285-293,310-323（按 lang 选 zh/en） | ✅ | |
| 晒卡标题按原文显示不机翻 | L1002 | feeds.note/dish_names 存用户原文（publish/index.js:168-169）；share.js:71-79 原样渲染 | ✅ | |
| 用户内容不翻译（菜名/识别结果/备注） | §06++ | i18n/index.js:3-6（纪律注释）；share.js:10、atlas.js:5、edit-sheet.js:29（餐备注不译）；me.js:235（切语言提示"菜名与记录保持原样"） | ✅ | |
| 语言来源链：手选 > 本地缓存 > 微信语言 > zh 兜底 | §06++ | i18n/index.js:17-30（detect）；me.js:209-236（语言弹层含"跟随系统"）+ user.set lang 跟账号走 | ✅ | |
| 缺翻译回落中文，永不显示键名 | §06++ | i18n/index.js:49-54（en 缺→zh→''） | ✅ | |
| （衍生检查）tabBar 五格文案随语言切换 | — | app.json:24-55 文案写死中文（今日/历史/报告/分享/我的）；i18n tab.* 词条（zh.js:7-11）存在但无 wx.setTabBarItem 调用（全库 0 命中） | ⚠️ | EN 模式下 tabBar 仍中文；词条已备未接线 |

## 十、隐私承诺（§02+ L977）

| 设计条目 | 文档位置 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| 不调 wx.getLocation · 不申请位置权限 | L977 | miniprogram 全库 grep getLocation/chooseLocation/startLocationUpdate/requirePrivateInfos = **0 命中**；app.json 无 permission 段 | ✅ | |
| 国家+城市两级手选（海内外一致） | L977 | share-settings.js:131-185；countries.js 63 国中外城市同表同流程 | ✅ | |
| 无评论 · 无私信 · 无关注 | L977/L962 | feed_op 仅 like/unlike/withdraw/report 四动作（feed_op/index.js:3）；无私信/关注接口 | ✅ | |
| 昵称匿名（展示口径只有"国家·城市 + 匿名昵称"） | L977 | feed_ops.js:112-130（publicFeedCard 剥 _openid 与 share_fileID，只回必要字段）；genNickname 随机 | ✅ | feed_list/index.js:43-67（tempURL 换链后仅塞 photo URL） |
| 不收性别（已拍板 2026-10-24） | L977/L1283 | 前端零性别采集（全库无性别 UI/字段）；today.js:295（bootstrap 只发 consent_privacy_v:1，从不发 answers.sex） | ✅ | user/index.js:26-40 后端残留三问→档位换算表，但无性别输入喂入（空答案默认 1800 千卡，档位 me 页可改）——见偏差披露⑦ |

## 十一、免责声明（§02 原型页脚 L505/519/530/539/546）

| 设计条目 | 文档位置 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| 页底微字条"饮食记录与习惯参考 · 不构成医疗建议 · 如有疾病请遵医嘱 ⓘ"（原型挂在 S1-S5 各屏） | L505-546 | components/disclaimer-foot/disclaimer-foot.wxml:1-3（short + ⓘ 弹 full）；report.wxml:89（**仅报告页挂载**，report.json:4 注册）；zh.js:47-48 | ⚠️ | 组件与双语全文齐备；但今日/历史页无此页脚（我的页为另一套"承诺微字条" me.js:34-37）。见偏差披露⑥ |

## 十二、路线图节奏与刻意不做（§02+ L958-962 / §07 L1246-1269）

| 设计条目 | 文档位置 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| v1.1 批：R-007 绿 bar + 建议回头看 + 陪伴计数 | L1246 | 见第二节各行 | ✅ | 已随体验版落地（README.md:135） |
| v1.4 批：分享 Tab + 全球点亮墙 + TOP 菜 + users 增字段 + 图鉴 + 文化注脚 | L1255 | 见第三/八节 | ✅ | 提前实现 |
| v1.4 起 tabBar 5 格顶满（再加入口只做子页） | L1269 | app.json:19-56（今日/历史/报告/分享/我的）；share-settings/country/atlas 均为 navigateTo 子页 | ✅ | |
| v1.5 批：晒卡 1080p 分享版 + 只赞不评 + 双检 + 实拍门三重 + 一句话 + 举报下架 | L1258 | 见第四/六/七节 | ✅ | 唯举报缺前端入口（第四节 ⚠️ 行） |
| P2 v1.6+：城市订阅 + 周报"那座城的餐桌"一屏 + 订阅消息 | L958-959/L1261 | —（无订阅/推送代码） | ❌未实施(按路线图) | 非缺陷 |
| 未成年人：晒卡默认关，实名年龄档校验后才可开 | L1003 | —（无年龄采集与校验） | ❌未实施 | docs/BUILD-v06.md:210 已如实披露"无年龄数据，矩阵披露"；square_join 无年龄门 |
| 刻意不做：评论 / 私信 / 关注 | L962 | 全库无对应接口/集合/UI；likes 表无文本字段 | 🚫 | 已确认没做 |
| 刻意不做：个人排行榜 | L962 | grep rank/排行/leaderboard：0 相关实现；广场/地图均无个人名次（map.foot 明言"永不展示任何个人的完整记录"） | 🚫 | 已确认没做 |
| 刻意不做：打卡竞赛 | L962 | 无竞赛/连胜逻辑；陪伴计数断签不清零（zh.js:152）+ v0.7"今天放假不算断"（today/index.js:4,252）反向佐证 | 🚫 | 已确认没做 |
| 刻意不做：陌生人社交 | L962 | 无关注/私信/个人主页；广场匿名昵称、无会话 | 🚫 | 已确认没做 |

## 十三、核心既有件抽查（v0.4 口径交付，v0.6 文档仍承载）

| 设计条目 | 文档位置 | 实现位置 | 状态 | 备注 |
|---|---|---|---|---|
| S4 报告五周期 周/月/季/年/全部 | L761 | report/index.js:26（KINDS）；report.js:16-22 + 周期 tab | ✅ | |
| 出报门槛：满 7 天出首份周报；月及以上满 14 天（雨天空态不装） | §04/雨天 | report/index.js:27（MIN_DAYS）,229-245（empty 占位话术） | ✅ | |
| 删除单餐（today.delete_meal，含照片） | §02 原型 | today/index.js:169-189；today.js:658-665（二次确认） | ✅ | 文件删除走 _shared/meal_ops |
| 历史页月/年双视图（真数据） | §02 | history.js:196/249/394（today {action:'history'} 云聚合）；today/index.js:288 | ✅ | v1.1.1 去演示化 |

---

## 与设计的偏差披露

按影响排序；前 3 项为最重要偏差。

1. ~~**【最重要】"导出/删除含晒卡与点赞 · 一并处理"未在数据面兑现**~~ **【已修复 2026-10-25】**：ops export 补 feeds/likes 两块（cloudfunctions/ops/index.js doExport）；user cascadeDelete 补 feeds（含 share_fileID 存储文件）/likes/corrections/ops_log 级联删 + cache_today 按 _id 前缀正则删（原 removeAllOwned 扫不到该集合——键是 `<openid>_<日期>` 拼进 _id、不带 _openid 字段，清库时实锤）。已随 user/ops 终版部署上线。
2. **举报/申诉链路是半成品**。`feed_op report` 后端完整（即时 down + ops_log 转人工复核，feed_op/index.js:137-152），但广场前端卡片没有任何举报入口（share.wxml:82-90 仅图/标题/❤）；设计"存疑…可申诉"（L975）落地为"reject 卡显示原因 + 撤回 + 修改后重晒"（share.wxml:101-105, zh.js:139-145），没有独立申诉/复核通道。
3. **文化小注"人工编审"工序未完成**。30 国 × 3-5 菜双语词条已由 scripts/build_food_notes.py 起草并入 data/import/kb_food_notes.json，但 reviewed **全部为 false**、src 为草稿来源；country 页如实标"草稿 · 待复核"（country.js:38,59,101）。设计口径是"人工编审小词典，条条挂出处"（L625/L842）——词典链路（挂载/双语/出处/草稿披露）全通，编审这道人工工序待做。
4. **map_stats 只到国家级一档**：设计数据卡写"country / city 两级"（L988），实现 _id=国家码单层（mapcalc_core.js:99），无城市级聚合；字段名 users 而非 active_users。另点亮墙设计文案为"190+ 国家与地区"（L764/L856），实现静态码表 63 国（utils/countries.js，v1.1.1 全网格）。
5. **广场排序按时间不按点赞**：设计称"照片质量靠点赞排序自然淘洗"（L1004），feed_list 按 created_at 倒序分页（feed_list/index.js:98-105）。
6. **免责微字条只挂了报告页**：原型 S1-S5 每屏页脚（L505-546）在实现里仅 report.wxml:89 挂 disclaimer-foot；今日/历史页无页脚，我的页是另一套承诺文案（me.js:34-37）。
7. **原型"开屏三问"未上前端**：today.js:295 的 bootstrap 只发隐私同意版本、从不发 answers（性别/活动量）；与 v0.6"不收性别"拍板一致，档位落默认 1800 千卡（me 页可改）。后端 user/index.js:26-40 保留三问换算表（死代码路径，无性别输入）。
8. **措辞/数值微差**（不改变语义）：溯源字段名 `meal_id`（文档 meal_ref）；缩略图 320px（文档 300px）；TOP3 百分比的分母是"各国 top_foods 计数合计"（近 30 天窗口）而非全量识别次数；~~tabBar 文案不随语言切换~~（2026-10-25 已接线：i18n.applyTabBar，启动 + 切语言时刷新）；~~"今天 N 张新晒卡"词条（sq.new.today）未接线~~（2026-10-25 该孤儿词条已从两包删除）。

## 超出设计的新增（代码有、v0.6 文档没有）

- **v1.2 一餐多张照片**：wx.chooseMedia count=4（today.js:304-321）、meals.photo_fileIDs/thumb_fileIDs 数组（identify/index.js:3,185-205）、48h 焚毁按数组全量（ops/index.js:75-82）、注销级联收数组（user/index.js:104-106）。
- **v1.2 餐备注 ≤50 字**：edit-sheet.js:29 + meals.note（today.js:112,600,628；zh.js:239）。
- **v1.2 一键存相册**：在世原图期间主动另存系统相册（today.js:673-679、edit-sheet.wxml:14、zh.js:246-251）；不动 48h 焚毁承诺。
- **v1.1.1 菜名搜索接真实库**：user.dish_search 查 dishes 公共表（user/index.js:499-514；edit-sheet.js:25）。
- **v1.1.1 历史页真数据化**：today {action:'history'} 月/年聚合（history.js:5；today/index.js:288），去演示。
- **v1.1.1 全网格墙**：63 国灰格补满，冷启动不空墙（share.js:298-309）。
- **v0.7 晒卡时间粗化**：元信息只显 今天/昨天+餐段，不显具体时刻（share.js:22-47；zh.js:186-191 coarse.*）。
- **v0.7 晒卡元信息行**：国家·城市 · 昵称 · 粗化时间 · 菜名（share.js:56-80）。
- **v0.7 盐三档/蔬菜正向框架/温和邀请**：report.js:31-38,70-85（克数留规则层不给假精确）。
- **v0.7 今天放假**：rest_set 开关，"不算断也不用补记"（today/index.js:4,252；zh.js:159-164）。
- **v0.7 餐数计数**：companion.meals"一起吃过 N 餐"（today/index.js:9,457-464；today.js:148-151）。
- **v0.7 聚合署名口径**："小食光用户常出现的前 3"替代"某国人常吃"（country.js:59-60；zh.js:115）；国家页草稿徽标（country.js:38）。
- **trial / strict 双模内容安全**：config.share.square_mode 切换，API 不可用时 trial 审计放行、strict 拒发（flow.js:72-120；feed_list/index.js:24-36；publish/index.js:252-253），降级写 ops_log。
- **晒卡幂等 gate.dup**：同餐未撤回不得重晒（publish/index.js:100-110）+ 前端本会话 shared 态（today.js:544-548）。
- **pending 安检回执 48h 超时兜底**：超时未回调一律转 reject 不公开（ops/index.js:123-148）。
- **分享平台总开关 kill switch**：config.share.enabled=false 整页占位"分享平台休息中"（feed_list/index.js:8,24-36；share.wxml:2-6；zh.js:52-53）。
- **点赞乐观更新+失败回滚**（share.js:381-412）、**换国家筛选失败 chip 高亮回滚**（share.js:225,238-240）。
- **导出件 24h 自动回收**（ops/index.js:21,101-121）。
- **atlas 贴纸框架文案**：无"集齐/收集完"压力词（atlas.js:7-8；zh.js:119-123）。
- **AI 鉴别 mock 诚实降级**：无 key 环境标 provider=mock 并写明"未做真实鉴别"（ai_check.js:104-105）。

---

## 统计

| 状态 | 条数 | 占比 |
|---|---|---|
| ✅ 实现 | 70 | 80.5% |
| ⚠️ 部分 / 有偏差 | 10 | 11.5% |
| ❌ 未实现（按路线图未实施：节气特辑、P2 城市订阅；另未成年人校验未做且已在 BUILD 披露） | 3 | 3.4% |
| 🚫 刻意不做已确认 | 4 | 4.6% |
| **合计** | **87** | 100% |

（统计含第十三节"核心既有件抽查"4 条 ✅；若只算 v0.6 篇目（第一至十二节）为 83 条。）
