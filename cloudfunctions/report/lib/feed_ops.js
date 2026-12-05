/**
 * feed_ops.js —— 分享平台纯函数（v0.6 · 温度七件 + 实拍门 + 分享三屏）
 * 全部纯函数、零 wx-server-sdk 依赖（顶层 require 裸 Node 可测）。
 * 口径正本：product-design-v0.6.html §02+ 分享平台篇（2026-10-24 拍板）。
 *   - 晒卡一句话 ≤30 字 · 可选
 *   - 实拍门三重：入库溯源（主）+ AI 图检测 + pHash 查重（兜底）
 *   - 只赞不评（likes 数据模型层面就没有评论）
 *   - <50 人国家/城市不落展示层
 *   - 陪伴计数断签不清零；图鉴=私有收集册
 */
'use strict';

const { isClean } = require('./forbidden');

const SHARE_NOTE_MAX = 30; // 设计 §02+：晒卡可选一句话 ≤30 字
const PHASH_HAMMING_MAX = 10; // 64bit dHash 汉明距阈值（≤10 视为同图搬运）
const SHARE_WINDOW_MS = 48 * 3600 * 1000; // 实拍门：只能晒 48h 内的餐
const TIER = { hot: 500, lit: 100, mid: 50 }; // ≥500 / 100–499 / 50–99 / <50=dim

// ---------- 晒卡一句话 ----------
/** validateNote(note) → {ok, note|code}：null/undefined/''=可选放行；超长/禁词拒绝 */
function validateNote(note) {
  if (note === null || note === undefined || note === '') {
    return { ok: true, note: '' };
  }
  if (typeof note !== 'string') return { ok: false, code: 'gate.note.type' };
  const trimmed = note.trim();
  if (trimmed === '') return { ok: true, note: '' };
  // 字数按 Unicode 码点算（中文一字=一码点，emoji 代理对算一）
  const chars = [...trimmed].length;
  if (chars > SHARE_NOTE_MAX) return { ok: false, code: 'gate.note.len' };
  if (!isClean(trimmed)) return { ok: false, code: 'gate.note.word' }; // 禁词门同源（§06）
  return { ok: true, note: trimmed };
}

// ---------- 实拍门·入库溯源（主） ----------
/**
 * canShareMeal(meal, nowMs) → {ok:true} | {ok:false, code}
 *   gate.48h     超出 48h 窗口（分享版必须由在世原图现场生成 —— v0.6 修掉「48h 后还能晒」暗坑）
 *   gate.purged  原图已焚毁（photo_purged 或 photo_fileID 为空）
 *   gate.status  餐未识别完成（status !== 'ok'）
 *   gate.items   空餐（没有可展示的菜名）
 */
function canShareMeal(meal, nowMs) {
  const m = meal || {};
  if (m.status !== 'ok') return { ok: false, code: 'gate.status' };
  if (!m.photo_fileID || m.photo_purged) return { ok: false, code: 'gate.purged' };
  const ts = m.ts instanceof Date ? m.ts.getTime() : new Date(m.ts).getTime();
  if (!Number.isFinite(ts)) return { ok: false, code: 'gate.48h' };
  if (nowMs - ts > SHARE_WINDOW_MS || ts - nowMs > 3600 * 1000) {
    return { ok: false, code: 'gate.48h' }; // 未来 1h 以上容差的也拦（时钟偏差）
  }
  if (!Array.isArray(m.items) || m.items.length === 0) return { ok: false, code: 'gate.items' };
  return { ok: true };
}

// ---------- pHash（dHash 64bit · 兜底查重） ----------
/**
 * dHashPixels(gray, w, h) → 16 位 hex。
 * gray: 长度 w*h 的 0..255 灰度数组（调用方把图缩成 9×8 再喂）。
 * 算法：水平相邻像素差分（9 列取 8 个差 × 8 行 = 64bit）。
 */
function dHashPixels(gray, w, h) {
  if (!Array.isArray(gray) || gray.length < w * h) return null;
  let bits = '';
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w - 1; x++) {
      const left = gray[y * w + x];
      const right = gray[y * w + x + 1];
      bits += left > right ? '1' : '0';
    }
  }
  // 64bit → 16 hex
  let hex = '';
  for (let i = 0; i < bits.length; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

/** 汉明距（等长 hex 串；长度不等返回 Infinity） */
function hamming(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return Infinity;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    const x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    d += (x & 1) + ((x >> 1) & 1) + ((x >> 2) & 1) + ((x >> 3) & 1);
  }
  return d;
}

/** 晒卡查重：对一串已有指纹找最近邻，≤阈值判搬运 */
function phashDup(hash, existingHashes) {
  if (!hash) return { dup: false };
  for (const h of existingHashes || []) {
    if (h && hamming(hash, h) <= PHASH_HAMMING_MAX) return { dup: true, of: h };
  }
  return { dup: false };
}

// ---------- 点亮墙四档 ----------
/** toTier(users) → 'hot' | 'lit' | 'mid' | 'dim'（dim=<50 不落展示层） */
function toTier(users) {
  const n = Number.isFinite(users) ? users : 0;
  if (n >= TIER.hot) return 'hot';
  if (n >= TIER.lit) return 'lit';
  if (n >= TIER.mid) return 'mid';
  return 'dim';
}

// ---------- 广场卡公开字段 ----------
/** publicFeedCard(feed, liked) → 剥掉 _openid/分享版 fileID（URL 由调用方换 tempURL 后再塞 photo） */
function publicFeedCard(feed, liked) {
  const f = feed || {};
  return {
    feed_id: f._id,
    photo: f.photo_url || '', // 调用方已换好的 tempURL
    title: dishTitle(f.dish_names, f.note),
    dish_names: (f.dish_names || []).slice(0, 6),
    note: f.note || '',
    country: f.country || '',
    city: f.city || '',
    nickname: f.nickname || '',
    ts: f.meal_ts || f.created_at || null,
    likes: Number.isFinite(f.likes) ? f.likes : 0,
    liked: !!liked,
    mine: false,
  };
}

/** 卡片标题：有 note 用 note；否则菜名 join（数据值不翻译） */
function dishTitle(dishNames, note) {
  if (note) return note;
  return (dishNames || []).slice(0, 6).join('·');
}

// ---------- 食物图鉴（私有收集册） ----------
/**
 * collectAtlas(meals, items) → [{dish, count, first_ts, last_ts, thumb}]
 *   meals: [{_id, ts, thumb_fileID}]  items: [{meal_id, dish}]
 *   去重按菜名；thumb=最近一餐的缩略图（私有，仅自己可见）。
 */
function collectAtlas(meals, items) {
  const mealById = new Map();
  for (const m of meals || []) {
    const ts = m.ts instanceof Date ? m.ts.getTime() : new Date(m.ts).getTime();
    mealById.set(m._id, { ts: Number.isFinite(ts) ? ts : 0, thumb: m.thumb_fileID || '' });
  }
  const byDish = new Map();
  for (const it of items || []) {
    const d = typeof it.dish === 'string' ? it.dish.trim() : '';
    if (!d || !mealById.has(it.meal_id)) continue;
    const meal = mealById.get(it.meal_id);
    const cur = byDish.get(d) || { dish: d, count: 0, first_ts: meal.ts, last_ts: 0, thumb: '' };
    cur.count++;
    cur.first_ts = Math.min(cur.first_ts, meal.ts);
    if (meal.ts >= cur.last_ts) {
      cur.last_ts = meal.ts;
      if (meal.thumb) cur.thumb = meal.thumb; // 最近一餐的缩略图
    }
    byDish.set(d, cur);
  }
  return [...byDish.values()].sort((a, b) => b.last_ts - a.last_ts);
}

// ---------- 陪伴计数（断签不清零） ----------
/** companionDays(firstTs, now) → 第 N 天 = floor((now-firstTs)/天)+1；无记录返回 null */
function companionDays(firstTs, now) {
  const a = firstTs instanceof Date ? firstTs.getTime() : firstTs;
  const b = now instanceof Date ? now.getTime() : now;
  if (!Number.isFinite(a) || !Number.isFinite(b) || a > b || a <= 0) return null;
  return Math.floor((b - a) / 86400000) + 1;
}

// ---------- 广场昵称 ----------
/** genNickname(seed) → '食光客#XXXX'（4 位，种子哈希可复现；不带种子=随机） */
function genNickname(seed) {
  let h = 0;
  const s = String(seed === undefined ? Date.now() + Math.random() : seed);
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) >>> 0;
  }
  return '食光客#' + String(h % 10000).padStart(4, '0');
}

// ---------- 菜名双语（聚合榜菜名跟随查看者语言） ----------
// 常见主食/菜（设计稿 S7 TOP3 出镜位）+ 词典兜底（kb_food_notes 全量 dishes）。
const COMMON_DISH_EN = {
  米饭: 'Rice', 面食: 'Noodles', 面条: 'Noodles', 面包: 'Bread', 粥: 'Congee',
  鸡蛋: 'Eggs', 蔬菜: 'Vegetables', 沙拉: 'Salad', 水果: 'Fruit', 鱼: 'Fish',
  牛奶: 'Milk', 豆浆: 'Soy milk', 馒头: 'Steamed bun', 包子: 'Baozi',
  饺子: 'Dumplings', 汤面: 'Noodle soup', 炒饭: 'Fried rice', 火锅: 'Hotpot',
};
/** translateDish(dishZh, dict?) → {zh, en}；dict=[{zh,en}]（kb_food_notes 全量 dishes 展平）；查不到 en=zh（诚实不硬翻） */
function translateDish(dishZh, dict) {
  const zh = String(dishZh || '').trim();
  let en = COMMON_DISH_EN[zh] || null;
  if (!en && Array.isArray(dict)) {
    for (const c of dict) {
      if (c && c.zh === zh && c.en) { en = c.en; break; }
    }
  }
  return { zh, en: en || zh };
}

module.exports = {
  SHARE_NOTE_MAX,
  PHASH_HAMMING_MAX,
  SHARE_WINDOW_MS,
  TIER,
  validateNote,
  canShareMeal,
  dHashPixels,
  hamming,
  phashDup,
  toTier,
  publicFeedCard,
  dishTitle,
  collectAtlas,
  companionDays,
  genNickname,
  translateDish,
  COMMON_DISH_EN,
};
