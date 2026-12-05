# 小食光 Yumtime

**拍一张照片，就完成一餐记录。AI 认菜、规则层给灯、原图 48 小时即焚。**

**One snapshot is the whole meal log. AI names the dish, a rule engine gives gentle food-guide lights, and the original photo self-destructs in 48 hours.**

> 中文名：小食光（2026-10-18 定名） · 英文名：Yumtime（2026-10-24 拍板）
> 产品基调：慢生活 —— 内容可以做厚，交互永远做薄。

[中文](#zh) · [English](#en)

---

## 体验版二维码 / Trial QR（v1.1.0）

![体验版二维码](docs/img/trial_qr_v1.1.0.png)

- 中文：手机微信扫码进入**体验版**（需为项目体验成员）。二维码由微信公众平台签发，**有效期至 2026-11-01**，过期后于 mp 后台「版本管理 → 开发版本 → 体验版」重新获取。扫过一次后小程序留在微信「最近使用」，日常点开无需重复扫码。
- English: scan with WeChat to open the **trial version** (project trial members only). The QR is issued by WeChat's platform and **expires on 2026-11-01**; grab a fresh one from the Mini Program console afterwards. Once scanned, the app stays in your WeChat "Recently Used".
- 界面截图待补 / App screenshots coming soon。仓库根另有英文交互预览页 `mobile-v1.1-preview265-en.html`（浏览器直接打开）/ An English interactive HTML preview is available at `mobile-v1.1-preview265-en.html` (open in a browser).

---

<a id="zh"></a>

# 一、中文说明

## 它是什么

微信小程序「小食光Yumtime」。一次快门 = 一餐记录，不追问份量、不填表单、不打分吓人；菜品由视觉大模型识别，营养结论由可追溯的规则层给出，原图 48 小时后自动销毁。我们相信饮食记录工具应该是安心的，而不是焦虑的。

## 功能特性

**记录与识别**

- **零追问记录**：拍一张照片即入库，默认一份、事后可改、误差如实披露（R-005「拍了就是吃了」/ R-006 误差披露）。
- **AI 认菜**：视觉大模型识别菜品（GLM-4V 系列，可插拔多槽位，含 qwen-vl-max 备选）；认错了当场纠正，纠偏记忆落库（`corrections` 集合），越用越懂你。
- **营养快照**：识别即冻结一份营养快照入库，食物库日后修订不影响历史记录，任意历史周期可复算。

**报告与规则灯**

- **规则层出灯 R-001 ~ R-007**：热量、蛋白质、盐（按钠折算）、蔬果等每条结论都能回溯到出处，LLM 只负责措辞、不出结论、不恐吓。
- **食物多样性（R-007）**：全库唯一「夸人」的正向规则——每天 ≥12 种、每周 ≥25 种食物，出自《中国居民膳食指南（2022）》准则一。
- **周报 / 月报 / 季报 / 年报**：规则结果 JSON 冻结入库；「建议回头看」把上周建议与本周数据并排对比。
- **陪伴计数**：「陪它/陪自己第 N 天」——断签不清零、不补卡，只记录陪伴本身。

**知识与温度**

- **时令节气卡**：24 节气知识库（`kb_solar`），每个结论出处可查。
- **文化小注**：30 国 × top 菜品的中英双语人工编审词典，分享地图上看一道菜背后的故事。
- **食物贴纸簿**：私有收集册（图鉴页），吃过的食物点亮成册，只自己可见。

**分享平台（饮食文化地图 + 晒卡广场）**

- **国家点亮墙**：纯聚合、零 UGC 的饮食文化地图，34 省与全球国家分级点亮；**不足 50 人的国家不落展示层**，小地方只给你自己看。
- **晒卡广场**：**只赞不评**（没有评论区）；**实拍门**三重校验——只能晒 48h 内已识别入库的餐（meal_ref 溯源）+ AI 生成图与翻拍屏检测 + pHash 查重；可选一句话 ≤30 字；存疑不进广场、只自见、可申诉。
- **分享版现场生成**：晒卡的分享图由「在世的原图」现场生成，不另外存第二张高清图。

**界面**

- **中英双语界面**：zh/en 一键切换，聚合榜菜名跟随查看者语言，晒卡原文不机翻。
- **免登录**：openid 静默识别，换手机不丢数据。

## 隐私设计哲学（我们的差异化）

这不是「合规底线」，这是产品的第一设计原则：

1. **原图 48 小时自动销毁**。拍照入库即设过期时间（`photo_exp`），定时任务清理云存储；手动补录的照片同样执行 48h 承诺。删除任一餐时，原图与缩略图即时从云存储删除，失败也有审计日志兜底。
2. **不读 GPS**。国家、城市两级**手动选择**，海内外一致；不申请位置权限，也就不存在位置数据。
3. **分享图不另存底**。晒卡分享版由在世原图现场生成，原图照旧焚毁——不存在「48h 后还留着一张高清」的后门。
4. **聚合匿名**。地图统计只落聚合层，不足 50 人的国家不进展示层；广场只赞不评，没有评论区就没有评论区事故。
5. **免登录、可带走**。openid 静默识别不开账号体系；敏感字段单独同意、可一键清除；数据导出件 24h 过期；全部运维动作进 `ops_log` 审计。

## 技术架构

微信云开发 TCB 单栈：云函数 + 云数据库 + 云存储，无自建服务器。前端为原生微信小程序（8 个页面、5 个底部 tab：今日 / 历史 / 报告 / 分享 / 我的，子页含分享设置、国家点亮墙、图鉴）。

云函数之间共享一套业务模块 `cloudfunctions/_shared/`（9 个模块：brain / rules / forbidden / nutrition / meal_ops / feed_ops / history_agg / rest_ops / db），由 `scripts/sync_shared.js` 在部署期同步进各函数目录。

**云函数清单**

| 云函数 | 职责 |
|---|---|
| `identify` | 拍照识别主流程：视觉模型调用、营养快照、48h 过期设定 |
| `today` | 今日页聚合：餐次、趋势、多样性、陪伴计数、节气卡、提醒 |
| `report` | 周期报告：周/月/季/年/全部，规则层 JSON 冻结与复算 |
| `user` | 用户档案：目标档位、语言、城市、同意书版本 |
| `publish` | 晒卡发布：实拍门三重校验（溯源/AI 图检测/pHash） |
| `feed_list` | 广场与地图列表：分享开关、体验模式 |
| `feed_op` | 广场互动：点赞、举报、取卡 |
| `map_stats` | 饮食文化地图聚合统计（<50 人国家不落展示层） |
| `ops` | 定时任务：原图清理 purge、提醒、导出件 24h 过期 |
| `sec_callback` | 微信内容安全回调（msgSecCheck / mediaCheckAsync） |
| `zz_import` | 知识库与食物库种子导入 |

**识别大脑**：`_shared/brain.js` 可插拔多槽位（glm-4.6v / glm-4v-flash / qwen-vl-max），45s 超时 + 修复链（剥围栏 → 解析失败重问一次 → 降级待补）。

**数据库集合（19 个）**：核心 `users` / `meals` / `meal_items` / `reports`；分享 `feeds` / `likes` / `map_stats`；知识 `foods` / `dishes` / `portions` / `kb_corpus` / `kb_solar` / `kb_safety` / `kb_food_notes`；辅助 `corrections`（纠偏记忆）/ `config` / `cache_today` / `ops_log` / `metrics`。

## 项目结构

```
miniprogram/        小程序前端
  pages/            8 页面：today/history/report/me + share/share-settings/country/atlas
  components/       复用组件
  i18n/             zh.js / en.js 双语言包
  utils/            api、countries（国家城市手选表）、share_flow、mock
  assets/ styles/   图标与样式
cloudfunctions/     11 个云函数 + _shared 共享业务模块（9 个）
data/import/        知识库/配置种子（食物库、文化小注 30 国等）
docs/               设计文档正本 product-design-v0.1 → v0.7 + 施工契约 + 验收矩阵
tests/              node:test 单元测试（11 个文件，199 个用例）
scripts/            部署与数据脚本（sync_shared.js 同步、食物/份量/节气构建与导入）
```

设计与实现逐项对照见 [docs/v06-acceptance.html](docs/v06-acceptance.html)。

## 开发与测试

1. 用微信开发者工具打开仓库根目录（`project.config.json` 已就位），填入自己的云环境 ID，开通云开发（云函数 / 云数据库 / 云存储）。
2. 改动 `cloudfunctions/_shared/` 后，必须先跑同步再部署云函数：
   ```bash
   node scripts/sync_shared.js
   ```
3. 跑全部单元测试（零外部依赖，纯 Node）：
   ```bash
   node --test tests/
   ```
4. 食物库 / 份位档 / 节气等种子数据由 `scripts/` 下的 Python 脚本构建导入（`import_foods.py`、`build_solar.py` 等）。

## 当前版本与路线图

| 版本 | 状态 | 内容 |
|---|---|---|
| v1.1.0 | 体验版已含 | 分享地图 + 晒卡广场（实拍门三重校验）+ 温度七件（R-007 多样性 / 图鉴 / 回头看 / 陪伴计数 / 文化小注 / 晒卡一句话 / 节气特辑预留） |
| v1.0.x | 体验版已含 | 基础四页（今日/历史/报告/我的）+ 判别式识别 + 周报 |

以下为设计节奏（**设计中**，提炼自 [docs/product-design-v0.7.html](docs/product-design-v0.7.html) §07；正式对外发布以备案与微信提审解锁为准）：

- **v1.2** 语言跟账号走，中英目录四重一致性守卫进 CI；
- **v1.3** 体质自评（GB/T 46939—2025）+ 健康关注标签（单独同意，清除即回退）；
- **v1.4** 饮食文化地图正式版：纯聚合、零 UGC、提审承诺一字不改；
- **v1.5** 晒卡 1080p 分享版 + 双内容安全（msgSecCheck / mediaCheckAsync）+ 举报下架；
- **v1.6+** 城市订阅「那座城的餐桌」+ 节气特辑（冬至·全国饺子上桌多少次）。

## 免责声明

小食光Yumtime 是饮食记录与饮食习惯参考工具，**不构成医疗建议、不提供诊疗或用药方案**。规则层结论引自《中国居民膳食指南（2022）》等公开资料，判定式识别存在误差（已如实披露）。如有健康状况或特殊膳食需求，请咨询医生或注册营养师。

---

<a id="en"></a>

# 二、English

## What it is

**Yumtime** (Chinese name 小食光, roughly "little food moments") is a WeChat Mini Program for meal logging with a calm-food philosophy. One shutter press equals one logged meal — no portion quizzes, no forms, no scare tactics. A vision model names the dish; a fully traceable rule engine produces the nutrition guidance; the original photo **self-destructs after 48 hours**. A food log should feel like peace of mind, not anxiety.

## Features

**Logging & recognition**

- **Zero-question logging.** Snap a photo and the meal is in. Portions default to one serving and can be edited later; estimation error is disclosed honestly (rules R-005 "photographed = eaten" and R-006 error disclosure).
- **AI dish recognition.** Pluggable vision-model slots (GLM-4V family, with qwen-vl-max as fallback). Wrong guess? Correct it once and the correction is remembered in a `corrections` collection — it learns your kitchen.
- **Nutrition snapshots.** Nutrients are frozen into the record at ingestion time. Later food-database revisions never rewrite your history, and any past period can be recomputed.

**Reports & rule lights**

- **Rule engine R-001 to R-007.** Calories, protein, sodium-as-salt, produce — every conclusion traces back to a published source. The LLM only words the sentences; it never invents conclusions and never frightens you.
- **Food diversity (R-007).** The only rule that praises you: ≥12 distinct foods per day, ≥25 per week, straight from the *Dietary Guidelines for Chinese Residents (2022)*, Principle 1.
- **Weekly / monthly / quarterly / yearly reports.** Rule outputs are stored as JSON; a "look back" card places last week's advice next to this week's data.
- **Companion counter.** "Day N of keeping you company" — streaks never reset and never need making up. It counts companionship, not compliance.

**Knowledge & warmth**

- **Solar-term cards.** A 24-solar-term knowledge base (`kb_solar`), every claim sourced.
- **Cultural notes.** A bilingual (zh/en), human-edited glossary covering 30 countries × their top dishes — the story behind each dish on the food-culture map.
- **Food sticker book.** A private collection album (atlas page): foods you've eaten light up. Yours alone.

**The sharing platform (food-culture map + card square)**

- **Country light-up wall.** A purely aggregated, zero-UGC food-culture map across 34 Chinese provinces and the world. **Countries with fewer than 50 participants never enter the display layer** — small places stay yours alone.
- **Card square.** **Like, don't comment** — there is no comment section. A three-check "real-photo gate": you can only share a meal that was recognized and logged within 48h (meal_ref provenance), AI-generated and screen-rephoto detection, plus pHash duplicate screening. An optional one-liner ≤30 characters. Anything doubtful stays private and appealable.
- **Share images generated on the fly.** The share version is rendered from the still-alive original at post time — the original burns on schedule. No hidden high-res copy survives.

**Interface**

- **Bilingual UI.** Chinese/English toggle; leaderboard dish names follow the viewer's language; shared cards keep their original wording (no machine translation).
- **No login.** Silent OpenID identity — switch phones, keep your data.

## Privacy by design (our differentiator)

This is not a compliance checkbox; it is the product's first design principle:

1. **Original photos die at 48 hours.** Every photo gets an expiry timestamp (`photo_exp`) at ingestion; a scheduled purge cleans cloud storage. Manually back-filled photos get the same 48h promise. Deleting a meal immediately deletes its original and thumbnail from cloud storage, with audit-log fallback if a deletion fails.
2. **No GPS.** Country and city are **hand-picked** in two levels, identically at home and abroad. We never request location permission, so there is no location data to leak.
3. **No second copy for sharing.** Card images are generated from the living original, which then burns as promised. There is no "keep a 1080p version after 48h" back door.
4. **Anonymous aggregation.** Map statistics exist only in aggregate; sub-50-participant countries never surface publicly. Like-only, no comments — no comment section, no comment-section disasters.
5. **No accounts, full portability.** Silent OpenID instead of an account system; sensitive fields require separate consent and can be cleared in one tap; data exports expire after 24 hours; every operational action lands in the `ops_log` audit trail.

## Architecture

A single-stack WeChat CloudBase (TCB) backend — cloud functions + cloud database + cloud storage, no self-hosted servers. The frontend is a native WeChat Mini Program (8 pages, 5 bottom tabs: Today / History / Reports / Share / Me, plus share-settings, the country light-up wall, and the atlas subpages).

Cloud functions share a business module layer at `cloudfunctions/_shared/` (9 modules: brain / rules / forbidden / nutrition / meal_ops / feed_ops / history_agg / rest_ops / db), synced into each function at deploy time by `scripts/sync_shared.js`.

**Cloud functions**

| Function | Responsibility |
|---|---|
| `identify` | Photo-to-meal pipeline: vision model call, nutrition snapshot, 48h expiry |
| `today` | Today aggregation: meals, trend, diversity, companion counter, solar-term card, alerts |
| `report` | Period reports (week/month/quarter/year/all) with frozen, recomputable rule JSON |
| `user` | Profile: targets, language, city, consent versions |
| `publish` | Card publishing with the real-photo gate (provenance / AI-image detection / pHash) |
| `feed_list` | Square and map listings; share switches, trial mode |
| `feed_op` | Square interactions: like, report, fetch card |
| `map_stats` | Food-culture map aggregation (sub-50 countries stay hidden) |
| `ops` | Scheduled jobs: photo purge, reminders, 24h export expiry |
| `sec_callback` | WeChat content-safety callbacks (msgSecCheck / mediaCheckAsync) |
| `zz_import` | Knowledge-base and food-database seeding |

**The brain:** `_shared/brain.js` offers pluggable slots (glm-4.6v / glm-4v-flash / qwen-vl-max) with a 45s timeout and a repair chain (strip fences → one re-ask on parse failure → graceful degradation).

**Database collections (19):** core `users` / `meals` / `meal_items` / `reports`; sharing `feeds` / `likes` / `map_stats`; knowledge `foods` / `dishes` / `portions` / `kb_corpus` / `kb_solar` / `kb_safety` / `kb_food_notes`; auxiliary `corrections` (correction memory) / `config` / `cache_today` / `ops_log` / `metrics`.

## Project layout

```
miniprogram/        Mini Program frontend
  pages/            8 pages: today/history/report/me + share/share-settings/country/atlas
  components/       reusable components
  i18n/             zh.js / en.js language packs
  utils/            api, countries (hand-picked country/city tables), share_flow, mock
  assets/ styles/   icons and styles
cloudfunctions/     11 cloud functions + the _shared business layer (9 modules)
data/import/        knowledge-base & config seeds (food DB, 30-country cultural notes, etc.)
docs/               design documents v0.1 → v0.7, build contracts, acceptance matrix
tests/              node:test unit tests (11 files, 199 cases)
scripts/            deploy & data scripts (sync_shared.js; food/portion/solar-term builders)
```

For a requirement-by-implementation cross-check, see [docs/v06-acceptance.html](docs/v06-acceptance.html) (Chinese).

## Development & testing

1. Open the repository root in WeChat DevTools (`project.config.json` is included), point it at your own cloud environment ID, and enable CloudBase (functions / database / storage).
2. After touching `cloudfunctions/_shared/`, always sync before deploying:
   ```bash
   node scripts/sync_shared.js
   ```
3. Run the full unit-test suite (plain Node, zero external dependencies):
   ```bash
   node --test tests/
   ```
4. Seed data (food DB, portion tiers, solar terms) is built and imported by the Python scripts under `scripts/` (`import_foods.py`, `build_solar.py`, ...).

## Current version & roadmap

| Version | Status | Contents |
|---|---|---|
| v1.1.0 | In trial | Share map + card square (real-photo gate) + the "warmth seven" (R-007 diversity / sticker book / look-back / companion counter / cultural notes / one-liner cards / solar-term specials reserved) |
| v1.0.x | In trial | Core four tabs (Today/History/Reports/Me) + discriminative recognition + weekly report |

Design-stage cadence (from [docs/product-design-v0.7.html](docs/product-design-v0.7.html) §07; public rollout is gated on ICP-style filing and WeChat review):

- **v1.2** language follows the account; zh/en four-way consistency guards in CI;
- **v1.3** constitution self-assessment (GB/T 46939—2025) + health-interest tags (separate consent, instant revert on clear);
- **v1.4** public food-culture map: pure aggregation, zero UGC, filing promise unchanged;
- **v1.5** 1080p share cards + dual content safety (msgSecCheck / mediaCheckAsync) + report takedowns;
- **v1.6+** city subscriptions ("that city's table") + solar-term specials (winter solstice dumplings, counted nationwide).

## Disclaimer

Yumtime is a meal-logging and eating-habit reference tool. **It does not provide medical advice, diagnosis, or medication plans.** Rule-engine conclusions cite public sources such as the *Dietary Guidelines for Chinese Residents (2022)*, and discriminative recognition carries disclosed error. For health conditions or special dietary needs, consult a physician or registered dietitian.

---

## License / 许可证

TBD（尚未设定 / not yet decided）。
