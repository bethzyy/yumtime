/**
 * mapcalc_core.js —— 分享地图聚合纯逻辑（v0.6 · S7 点亮墙数据源）
 * 全部纯函数、零 wx-server-sdk 依赖（顶层 require 裸 Node 可测）；I/O 一律留在 index.js。
 * 口径正本：product-design-v0.6.html §02+ / BUILD-v06 §5 ops.mapcalc。
 *   - users 里 map_share=true 的按 country 分组（2 位大写码，非法/缺失跳过）
 *   - 每国近 30 天 dish 计数 top5，translateDish 出双语（词典=kb_food_notes 全量展平）
 *   - 每国一文档 {_id:国家码, country, country_en, users, tier, top_foods, updated_at}
 *   - tier 四档 hot≥500/lit≥100/mid≥50/dim<50（dim 也落库，读侧展示层才过滤）
 */
'use strict';

const feedOps = require('./lib/feed_ops');

const COUNTRY_RE = /^[A-Z]{2}$/;
const TOP_N = 5; // 每国 top_foods 条数（契约 §5 mapcalc）

/** 国家码校验：2 位大写字母（如 CN/JP）；完整码表校验在前端 countries.js，云端只验格式 */
function isValidCountryCode(code) {
  return typeof code === 'string' && COUNTRY_RE.test(code);
}

/**
 * groupUsersByCountry(users) → { groups:[{code, openids, users}], skipped }
 * users: users 集合文档数组。只收 map_share===true 且 country 合法者；
 * 其余（未开分享/没国家/码非法/没 openid）计入 skipped，绝不进聚合（§06 纪律）。
 */
function groupUsersByCountry(users) {
  const byCode = new Map();
  let skipped = 0;
  for (const u of users || []) {
    if (!u || u._openid == null || u.map_share !== true || !isValidCountryCode(u.country)) {
      skipped++;
      continue;
    }
    if (!byCode.has(u.country)) byCode.set(u.country, { code: u.country, openids: [], users: 0 });
    const g = byCode.get(u.country);
    g.openids.push(u._openid);
    g.users = g.openids.length;
  }
  const groups = [...byCode.values()].sort(
    (a, b) => b.users - a.users || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)
  );
  return { groups, skipped };
}

/**
 * topDishes(items, limit) → [{zh, count}] 出现次数降序，并列按菜名升序（结果确定性）。
 * items: meal_items 文档数组（只看 dish 字段）；空名/非字符串不计。
 */
function topDishes(items, limit) {
  const n = Number.isFinite(limit) && limit > 0 ? limit : TOP_N;
  const cnt = new Map();
  for (const it of items || []) {
    const d = typeof it.dish === 'string' ? it.dish.trim() : '';
    if (!d) continue;
    cnt.set(d, (cnt.get(d) || 0) + 1);
  }
  return [...cnt.entries()]
    .map(([zh, count]) => ({ zh, count }))
    .sort((a, b) => b.count - a.count || (a.zh < b.zh ? -1 : a.zh > b.zh ? 1 : 0))
    .slice(0, n);
}

/** dishDict(notesByCode) → [{zh,en}] 词典（kb_food_notes 全量 dishes 展平；zh/en 双全才收） */
function dishDict(notesByCode) {
  const dict = [];
  const src = Array.isArray(notesByCode) ? notesByCode : Object.values(notesByCode || {});
  for (const note of src) {
    for (const d of (note && note.dishes) || []) {
      if (d && d.zh && d.en) dict.push({ zh: d.zh, en: d.en });
    }
  }
  return dict;
}

/** translateTop(list, dict) → [{zh, en, count}]（feed_ops.translateDish：内置表→词典→en=zh 兜底） */
function translateTop(list, dict) {
  return (list || []).map((t) => Object.assign({ count: t.count }, feedOps.translateDish(t.zh, dict)));
}

/**
 * buildAllCountryDocs({groups, itemsByCode, notesByCode, now}) → map_stats 文档数组。
 *   groups       groupUsersByCountry().groups
 *   itemsByCode  code → 该国用户近 30 天的 meal_items[]
 *   notesByCode  code → kb_food_notes 文档（国名 zh/en 来源；没有的回码本身）
 *   now          updated_at 时间戳（ms）
 * 纯编排：分组→top5→双语→tier→文档形状。
 */
function buildAllCountryDocs({ groups, itemsByCode, notesByCode, now }) {
  const ts = Number.isFinite(now) ? now : Date.now();
  const dict = dishDict(notesByCode);
  const docs = [];
  for (const g of groups || []) {
    const note = (notesByCode || {})[g.code] || null;
    const country = (note && note.country) || g.code; // 国名 zh，没有词典文档回码本身
    const countryEn = (note && note.country_en) || g.code;
    const top = translateTop(topDishes((itemsByCode || {})[g.code], TOP_N), dict);
    docs.push({
      _id: g.code,
      country,
      country_en: countryEn,
      users: g.users,
      tier: feedOps.toTier(g.users), // dim 也落库；展示层（map_stats 函数读侧）才过滤 ≥50
      top_foods: top,
      updated_at: ts,
    });
  }
  return docs;
}

module.exports = {
  COUNTRY_RE,
  TOP_N,
  isValidCountryCode,
  groupUsersByCountry,
  topDishes,
  dishDict,
  translateTop,
  buildAllCountryDocs,
};
