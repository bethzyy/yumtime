/**
 * map_stats —— 分享平台聚合读取（v0.6 · S7 点亮墙 / 国家页数据源，施工契约 §5）
 * 无 action 路由，按入参分流：
 *   IN  {}             → 全球视图：{ok, enabled, security_mode, total_users, lit_count,
 *                          top3:[{zh,en,pct}], wall:[{code,zh,en,tier,users}](≥50 才回),
 *                          hot_rows:[{code,zh,en,users,top:[{zh,en}]}](≥50)}
 *   IN  {country:'JP'} → 国家视图：{ok, country:{zh,en,code}, users, top_foods:[{zh,en,count}],
 *                          notes:[{zh,en,note_zh,note_en,src,reviewed}]}（reviewed:false 也回，前端全量展示）
 * 空集合一律 try/catch 回零值（铁律 §0.9）；enabled/security_mode 读 config 集合 _id='share'
 * （缺省 enabled:true, square_mode:'trial'）。
 */
'use strict';

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const dbm = require('./lib/db');
const feedOps = require('./lib/feed_ops');

const COUNTRY_RE = /^[A-Z]{2}$/;
const WALL_MIN_USERS = 50; // <50 人国家不落展示层（§02+ 拍板）

/** 读整集合（不存在/不可读 → []，绝不抛） */
async function readAllDocs(name) {
  try {
    const res = await dbm.collection(name).limit(1000).get();
    return res.data || [];
  } catch (e) {
    return [];
  }
}

/** 读单文档 by _id（不存在/集合缺失 → null） */
async function readDoc(name, id) {
  try {
    const res = await dbm.collection(name).doc(id).get();
    return (res && res.data) || null;
  } catch (e) {
    return null;
  }
}

/** config 集合 share 文档：{enabled, square_mode}（缺省 enabled:true, square_mode:'trial'） */
async function readShareConfig() {
  const doc = await readDoc('config', 'share');
  return {
    enabled: !(doc && doc.enabled === false), // 只有显式 false 才关
    square_mode: doc && typeof doc.square_mode === 'string' ? doc.square_mode : 'trial',
  };
}

/** kb_food_notes 全量 → {names: Map(code→{zh,en}), dict:[{zh,en}]}（国名 + 菜名双语词典） */
function notesIndex(noteDocs) {
  const names = new Map();
  const dict = [];
  for (const d of noteDocs || []) {
    if (d && d._id) {
      names.set(d._id, { zh: d.country || d._id, en: d.country_en || d._id });
    }
    for (const dish of (d && d.dishes) || []) {
      if (dish && dish.zh && dish.en) dict.push({ zh: dish.zh, en: dish.en });
    }
  }
  return { names, dict };
}

/** 双语菜名：translateDish（内置表→词典）优先；查不到回落文档里已存的 en，再回落 zh 本身 */
function dishLabel(zh, storedEn, dict) {
  const t = feedOps.translateDish(zh, dict);
  const en = t.en !== zh ? t.en : storedEn || t.en;
  return { zh: t.zh, en };
}

/** 全球视图：TOP3 + 点亮墙（≥50）+ 热门国家行（≥50） */
async function globalView() {
  const [statDocs, noteDocs, shareCfg] = await Promise.all([
    readAllDocs('map_stats'),
    readAllDocs('kb_food_notes'),
    readShareConfig(),
  ]);
  const { names, dict } = notesIndex(noteDocs);

  let totalUsers = 0;
  let litCount = 0;
  const dishAgg = new Map(); // zh → {zh, count, en}（全量 top_foods 计数聚合）
  const wall = [];
  const statByCode = new Map();
  for (const d of statDocs) {
    if (!d || !d._id) continue;
    statByCode.set(d._id, d);
    const users = Number.isFinite(d.users) ? d.users : 0;
    totalUsers += users;
    if (users >= WALL_MIN_USERS) {
      litCount++;
      const nm = names.get(d._id) || {};
      wall.push({
        code: d._id,
        zh: d.country || nm.zh || d._id,
        en: d.country_en || nm.en || d._id,
        tier: feedOps.toTier(users), // ≥50 ⇒ mid/lit/hot，不会是 dim
        users,
      });
    }
    for (const t of d.top_foods || []) {
      if (!t || !t.zh) continue;
      const cur = dishAgg.get(t.zh) || { zh: t.zh, count: 0, en: null };
      cur.count += Number.isFinite(t.count) ? t.count : 0;
      if (!cur.en && t.en) cur.en = t.en;
      dishAgg.set(t.zh, cur);
    }
  }
  wall.sort((a, b) => b.users - a.users || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));

  // TOP3：全量 top_foods 计数聚合取前 3；pct=占识别总次数百分比（1 位小数）
  const dishRows = [...dishAgg.values()];
  const grandTotal = dishRows.reduce((s, r) => s + r.count, 0);
  const top3 = dishRows
    .sort((a, b) => b.count - a.count || (a.zh < b.zh ? -1 : a.zh > b.zh ? 1 : 0))
    .slice(0, 3)
    .map((r) =>
      Object.assign(dishLabel(r.zh, r.en, dict), {
        pct: grandTotal > 0 ? Math.round((r.count / grandTotal) * 1000) / 10 : 0,
      })
    );

  // 热门国家行：≥50 的国家，top 取该国文档 top_foods 前 3（只回双语名）
  const hot_rows = wall.map((w) => {
    const doc = statByCode.get(w.code) || {};
    const top = (doc.top_foods || []).slice(0, 3).map((t) => dishLabel(t.zh, t.en, dict));
    return { code: w.code, zh: w.zh, en: w.en, users: w.users, top };
  });

  return {
    ok: true,
    enabled: shareCfg.enabled,
    security_mode: shareCfg.square_mode,
    total_users: totalUsers,
    lit_count: litCount,
    top3,
    wall,
    hot_rows,
  };
}

/** 国家视图：记录者数 + 高频菜 + 文化小注（kb_food_notes dishes 原样，含 reviewed 标记） */
async function countryView(code) {
  const [statDoc, noteDoc] = await Promise.all([
    readDoc('map_stats', code),
    readDoc('kb_food_notes', code),
  ]);
  const zh = (noteDoc && noteDoc.country) || (statDoc && statDoc.country) || code;
  const en =
    (noteDoc && noteDoc.country_en) || (statDoc && statDoc.country_en) || code;
  const users = statDoc && Number.isFinite(statDoc.users) ? statDoc.users : 0;
  const top_foods = (statDoc && Array.isArray(statDoc.top_foods) && statDoc.top_foods) || [];
  const notes = ((noteDoc && noteDoc.dishes) || []).map((d) =>
    // dishes 原样透传 + 带上词典文档的 reviewed 标记（false=待人工复核，前端如实披露）
    Object.assign({}, d, { reviewed: !!(noteDoc && noteDoc.reviewed) })
  );
  return { ok: true, country: { zh, en, code }, users, top_foods, notes };
}

exports.main = async (event) => {
  const ev = event || {};
  try {
    if (ev.country !== undefined && ev.country !== null && ev.country !== '') {
      if (typeof ev.country !== 'string' || !COUNTRY_RE.test(ev.country)) {
        return dbm.toErrorResponse(
          new dbm.AppError('E_INPUT', 'country 需为 2 位大写字母码（如 JP）')
        );
      }
      return await countryView(ev.country);
    }
    return await globalView();
  } catch (e) {
    return dbm.toErrorResponse(e);
  }
};
