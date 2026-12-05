/**
 * user —— 账号与设置（施工图 §04 契约 + v0.6 §5 分享扩展）
 * IN  {action, ...payload}，action ∈
 *     bootstrap        首启三件事：{consent_privacy_v?, answers?{sex,activity,adjust}, city?}（全部可跳过后补）
 *     get              读本人档案（脱敏）+ atlas_summary{kinds,week_new} + companion{days}
 *     set              改非敏感设置：{city?, lang?, targets?{kcal}}
 *     setShare         分享资料：{country?, city?, nickname?, map_share?, square_join?}
 *                      （map_share true→false = 级联退出广场：删 pending/pass 卡+文件+likes）
 *     getAtlas         食物图鉴（私有收集册）：{atlas, kinds, week_new, companion_days}
 *     consentSensitive {sensitive_v: 1|0|null} —— 撤回即整字段删除 constitution/health_tags/cycle
 *     setSensitive     {constitution?, health_tags?, cycle?} —— 必须先有 sensitive_v 同意，否则 E_AUTH
 *     getSensitive     同上门
 *     deleteAccount    注销 = 级联删 users/meals/meal_items/reports(+cache) + 存储文件，幂等
 * OUT {ok, ...} / {ok:false, code, msg}
 */
'use strict';

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const dbm = require('./lib/db');
const feedOps = require('./lib/feed_ops');

const CONSENT = { privacy_v: 1, ai_v: 1, sensitive_v: 1 }; // 当前各同意书版本

// 档位表：三问（性别 × 活动量 × 体感倾向）→ 目标千卡（膳食指南 2022 成人能量水平档）
const TIER_KCAL = {
  male: { low: 2050, mid: 2250, high: 2600 },
  female: { low: 1600, mid: 1800, high: 2100 },
};
const ADJUST = { less: -100, maintain: 0, more: 100 };

function tierFromAnswers(answers) {
  const a = answers || {};
  const sex = a.sex === 'male' || a.sex === 'female' ? a.sex : 'female';
  const act = ['low', 'mid', 'high'].indexOf(a.activity) !== -1 ? a.activity : 'mid';
  const adj = ADJUST[a.adjust] == null ? 0 : ADJUST[a.adjust];
  const base = TIER_KCAL[sex][act];
  return { kcal: clampInt(base + adj, 1400, 2800), sex, activity: act, adjust: a.adjust || 'maintain' };
}
function clampInt(v, lo, hi) {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

async function getUser(openid) {
  return dbm.getOwnDoc('users', openid);
}

async function upsertUser(openid, patch) {
  const existing = await getUser(openid);
  if (!existing) {
    const doc = Object.assign(
      { _openid: openid, lang: 'zh', consent: {}, created_at: Date.now() },
      patch
    );
    await dbm.collection('users').add({ data: doc });
    return getUser(openid);
  }
  await dbm.collection('users').doc(existing._id).update({ data: patch });
  return getUser(openid);
}

/** 对外档案（敏感字段永不出现在普通 get 里） */
function publicProfile(u) {
  if (!u) return null;
  return {
    targets: u.targets || null,
    tier: u.tier || null,
    city: u.city || null,
    lang: u.lang || 'zh',
    consent: {
      privacy_v: (u.consent && u.consent.privacy_v) || 0,
      ai_v: (u.consent && u.consent.ai_v) || 0,
      sensitive_v: (u.consent && u.consent.sensitive_v) || 0,
    },
    sensitive_consent_granted: !!(u.consent && u.consent.sensitive_v), // 前端据此决定敏感入口是否挂门
    created_at: u.created_at || null,
    // v0.6 分享资料（全可空：没设置过的字段回 null；map_share/square_join 保留三态 null/false/true）
    share: {
      country: u.country || null,
      city: u.city || null,
      nickname: u.nickname || null,
      map_share: u.map_share === undefined ? null : !!u.map_share,
      square_join: u.square_join === undefined ? null : !!u.square_join,
    },
  };
}

function requireSensitiveConsent(user) {
  if (!(user && user.consent && user.consent.sensitive_v)) {
    throw new dbm.AppError('E_AUTH', '敏感信息需单独同意后才能读写（consent.sensitive_v）');
  }
}

/** 注销：级联删数据 + 存储文件（幂等：重复调用删 0 条同样成功） */
async function cascadeDelete(openid) {
  const _ = cloud.database().command;
  // 1. 收集要删的存储文件（原图 + 缩略图）
  const fileIDs = new Set();
  const meals = await dbm.collection('meals').where({ _openid: openid }).limit(1000).get();
  for (const m of meals.data || []) {
    if (m.photo_fileID) fileIDs.add(m.photo_fileID);
    if (m.thumb_fileID) fileIDs.add(m.thumb_fileID);
    // v1.2 一餐多图：数组里的全量收（单数已是首张，Set 去重）
    if (Array.isArray(m.photo_fileIDs)) for (const f of m.photo_fileIDs) if (f) fileIDs.add(f);
    if (Array.isArray(m.thumb_fileIDs)) for (const f of m.thumb_fileIDs) if (f) fileIDs.add(f);
  }
  // 2. 历史导出件（ops_log 里登記过的 export 文件）
  try {
    const logs = await dbm.collection('ops_log')
      .where({ action: 'export', openid, purged: _.neq(true) })
      .limit(1000)
      .get();
    for (const lg of logs.data || []) {
      if (lg.fileID) fileIDs.add(lg.fileID);
    }
  } catch (e) {
    /* ops_log 不可读不阻断注销主体 */
  }
  // 2.5 晒卡分享版文件（v0.6 验收矩阵偏差修复：注销承诺「含晒卡与点赞一并处理」，
  //     此前漏收 feeds 的 share_fileID，已过审晒卡会残留广场）
  try {
    const feeds = await dbm.collection('feeds').where({ _openid: openid }).limit(1000).get();
    for (const f of feeds.data || []) {
      if (f.share_fileID) fileIDs.add(f.share_fileID);
    }
  } catch (e) {
    /* feeds 不可读不阻断注销主体 */
  }
  // 3. 删存储文件
  let filesDeleted = 0;
  if (fileIDs.size > 0) {
    try {
      const res = await cloud.deleteFile({ fileList: [...fileIDs] });
      filesDeleted = (res.fileList || []).length;
    } catch (e) {
      filesDeleted = 0; // 文件删除失败记录在返回里，可重发重试（幂等）
    }
  }
  // 4. 删各集合本人文档（v0.6 验收矩阵偏差修复：补 feeds/likes/corrections/ops_log，
  //     兑现 S9「已晒内容一并撤回」承诺——feeds/likes 服务端插入时已手工盖 _openid，
  //     removeAllOwned 的 where {_openid} 查得到）
  const counts = {
    meals: await dbm.removeAllOwned('meals', openid),
    meal_items: await dbm.removeAllOwned('meal_items', openid),
    reports: await dbm.removeAllOwned('reports', openid),
  };
  // cache_today 特例：键是 `<openid>_<日期>` 拼进 _id、不带 _openid 字段，
  // removeAllOwned 扫不到，按 _id 前缀正则逐条删（2026-10-25 清库实锤）
  try {
    const db = cloud.database();
    const re = db.RegExp({ regexp: '^' + openid.replace(/[-_]/g, '\\$&') + '_' });
    let n = 0;
    for (let i = 0; i < 40; i++) {
      const res = await db.collection('cache_today').where({ _id: re }).limit(100).get();
      if (!res.data || !res.data.length) break;
      for (const doc of res.data) await db.collection('cache_today').doc(doc._id).remove();
      n += res.data.length;
      if (res.data.length < 100) break;
    }
    counts.cache_today = n;
  } catch (e) {
    counts.cache_today = -1;
  }
  for (const col of ['feeds', 'likes', 'corrections', 'ops_log']) {
    try { counts[col] = await dbm.removeAllOwned(col, openid); }
    catch (e) { counts[col] = -1; /* 单集合失败不阻断注销主体（可重发幂等重试） */ }
  }
  const u = await getUser(openid);
  if (u) {
    await dbm.collection('users').doc(u._id).remove();
    counts.users = 1;
  } else {
    counts.users = 0;
  }
  counts.storage_files = filesDeleted;
  return counts;
}

// ================= v0.6 分享平台（setShare / get / getAtlas） =================

const COUNTRY_RE = /^[A-Z]{2}$/; // 国家码格式（完整码表校验在前端 countries.js）
const CHAR_MAX = 20; // city/nickname 字数上限（v0.6 §5）
const WEEK_MS = 7 * 24 * 3600 * 1000;
const TEMP_URL_CHUNK = 50; // TCB getTempFileURL 单次 fileList 上限

/** ms 归一：Date | number → ms；无效返回 null */
function toMs(v) {
  if (v instanceof Date) return v.getTime();
  return Number.isFinite(v) ? v : null;
}

/**
 * 级联退出广场（setShare map_share true→false 时）：
 * 删本人 pending/pass 卡（含云存储分享版文件）+ 删这些 feed 的全部 likes。
 * reject/down 卡不带公开文件语义，不动（契约口径：status ∈ pending/pass）。
 * 返回撤下的卡数；feeds/likes 集合不存在（try/catch）视为无卡可撤。
 */
async function withdrawFromSquare(openid) {
  const _ = cloud.database().command;
  let feeds = [];
  try {
    const res = await dbm.collection('feeds')
      .where({ _openid: openid, status: _.in(['pending', 'pass']) })
      .limit(1000)
      .get();
    feeds = res.data || [];
  } catch (e) {
    feeds = []; // 集合不存在/不可读 → 无卡可撤
  }
  if (!feeds.length) return 0;

  // 1. 删分享版存储文件（失败不阻断记录删除，文件由 cleanup 兜底不可见）
  const fileList = feeds.map((f) => f.share_fileID).filter(Boolean);
  if (fileList.length) {
    try {
      await cloud.deleteFile({ fileList });
    } catch (e) {
      /* 文件删除失败不阻断 */
    }
  }
  // 2. 删 feeds 文档
  for (const f of feeds) {
    try {
      await dbm.collection('feeds').doc(f._id).remove();
    } catch (e) {
      /* 单条失败幂等重试 */
    }
  }
  // 3. 删这些 feed 的全部 likes（一人一赞，文档量小；循环删净）
  const feedIds = feeds.map((f) => f._id);
  try {
    for (let i = 0; i < 100; i++) {
      const res = await dbm.collection('likes').where({ feed_id: _.in(feedIds) }).remove();
      const n = (res && res.stats && res.stats.removed) || 0;
      if (n === 0) break;
    }
  } catch (e) {
    /* likes 集合不存在 → 无赞可删 */
  }
  return feeds.length;
}

/**
 * 'get' 顺手带的三块轻量汇总（性能口径：最早一条 + 近 7 天窗口 + 全量 items 一次扫）：
 *   companion.days   meals 最早 ts → companionDays（断签不清零；无记录 null）
 *   atlas_summary.kinds        全量 distinct dish 数（me 页「累计 N 种」）
 *   atlas_summary.week_new     近 7 天首次出现的种数 = 7 天窗口 distinct − 此前出现过者
 * 全量 items 上限 1000：超过后 kinds 略有低估、week_new 可能略有高估（v1.6 量级可接受）。
 */
async function loadShareSummaries(openid) {
  const _ = cloud.database().command;
  const now = Date.now();
  const since7 = new Date(now - WEEK_MS);

  // 最早一条（companion 用）
  let earliest = null;
  try {
    const res = await dbm.collection('meals')
      .where({ _openid: openid })
      .orderBy('ts', 'asc')
      .limit(1)
      .get();
    earliest = (res.data && res.data[0]) || null;
  } catch (e) {
    earliest = null; // meals 集合不存在 → 无记录
  }

  // 近 7 天 meals → items（week_new 窗口）
  let meals7 = [];
  try {
    const res = await dbm.collection('meals')
      .where({ _openid: openid, ts: _.gte(since7) })
      .limit(100)
      .get();
    meals7 = res.data || [];
  } catch (e) {
    meals7 = [];
  }
  const ids7 = meals7.map((m) => m._id);
  let items7 = [];
  if (ids7.length) {
    try {
      const res = await dbm.collection('meal_items')
        .where({ meal_id: _.in(ids7) })
        .limit(1000)
        .get();
      items7 = res.data || [];
    } catch (e) {
      items7 = [];
    }
  }

  // 全量 items（kinds + 「此前出现过」判定；只按 _openid，无需 join）
  let allItems = [];
  try {
    const res = await dbm.collection('meal_items')
      .where({ _openid: openid })
      .limit(1000)
      .get();
    allItems = res.data || [];
  } catch (e) {
    allItems = [];
  }

  // companion：最早 ts → 陪伴天数
  const firstTs = earliest ? toMs(earliest.ts) : null;
  const days = firstTs != null ? feedOps.companionDays(firstTs, now) : null;

  // kinds：全量 distinct
  const kinds = new Set(allItems.map((it) => it.dish).filter(Boolean)).size;

  // week_new：窗口内 distinct（collectAtlas 去重）− 窗口外出现过的菜
  const atlas7 = feedOps.collectAtlas(meals7, items7);
  const ids7set = new Set(ids7);
  const preWindowDishes = new Set(
    allItems.filter((it) => !ids7set.has(it.meal_id)).map((it) => it.dish).filter(Boolean)
  );
  const weekNew = atlas7.filter((a) => !preWindowDishes.has(a.dish)).length;

  return {
    atlas_summary: { kinds, week_new: weekNew },
    companion: { days: days == null ? null : days },
  };
}

/**
 * getAtlas：全量图鉴（私有收集册）。
 * meals 取 thumb_fileID/ts（desc limit 1000），companion 用单独 asc limit 1（>1000 餐时最早一条仍在）。
 * thumb 是云 fileID → 批量换 tempURL（小程序 image 不认 cloud:// 原始 fileID）；失败的置 ''。
 */
async function loadAtlas(openid) {
  const _ = cloud.database().command;
  const now = Date.now();

  let meals = [];
  try {
    const res = await dbm.collection('meals')
      .where({ _openid: openid })
      .orderBy('ts', 'desc')
      .limit(1000)
      .get();
    meals = res.data || [];
  } catch (e) {
    meals = [];
  }
  const ids = meals.map((m) => m._id);
  let items = [];
  if (ids.length) {
    try {
      const res = await dbm.collection('meal_items')
        .where({ meal_id: _.in(ids) })
        .limit(1000)
        .get();
      items = res.data || [];
    } catch (e) {
      items = [];
    }
  }

  // companion：最早一条单独查（不受 desc limit 1000 截断影响）
  let firstTs = null;
  try {
    const res = await dbm.collection('meals')
      .where({ _openid: openid })
      .orderBy('ts', 'asc')
      .limit(1)
      .get();
    const first = (res.data && res.data[0]) || null;
    firstTs = first ? toMs(first.ts) : null;
  } catch (e) {
    firstTs = null;
  }
  const companion = firstTs != null ? feedOps.companionDays(firstTs, now) : null;

  // 图鉴本体（collectAtlas：去重+计数+首末时间+最近缩略图）
  const atlas = feedOps.collectAtlas(meals, items);
  const kinds = atlas.length;
  const weekNew = atlas.filter((a) => Number.isFinite(a.first_ts) && a.first_ts >= now - WEEK_MS).length;

  // thumb：云 fileID → tempURL（50/批；失败置 ''）
  const urlByFile = await tempUrlsFor(atlas.map((a) => a.thumb));
  const atlasOut = atlas.map((a) => ({
    dish: a.dish,
    count: a.count,
    first_ts: a.first_ts,
    last_ts: a.last_ts,
    thumb: a.thumb ? urlByFile.get(a.thumb) || '' : '',
  }));

  return { atlas: atlasOut, kinds, week_new: weekNew, companion_days: companion == null ? null : companion };
}

/** fileID[] → Map(fileID→tempURL)；非 cloud:// 原样透传；单批失败该批置空（调用方回落 ''） */
async function tempUrlsFor(fileIds) {
  const uniq = [...new Set((fileIds || []).filter((f) => typeof f === 'string' && f))];
  const map = new Map();
  const cloudIds = uniq.filter((f) => f.startsWith('cloud://'));
  for (const f of uniq) {
    if (!f.startsWith('cloud://')) map.set(f, f); // 已是 URL/占位 → 透传
  }
  for (let i = 0; i < cloudIds.length; i += TEMP_URL_CHUNK) {
    const chunk = cloudIds.slice(i, i + TEMP_URL_CHUNK);
    try {
      const res = await cloud.getTempFileURL({ fileList: chunk });
      for (const f of res.fileList || []) {
        if (f && f.fileID && f.tempFileURL) map.set(f.fileID, f.tempFileURL);
      }
    } catch (e) {
      /* 该批失败 → 调用方回落 '' */
    }
  }
  return map;
}

exports.main = async (event) => {
  const openid = dbm.getOpenid();
  if (!openid) return dbm.toErrorResponse(new dbm.AppError('E_AUTH', '缺少调用者身份'));
  const action = event.action;

  try {
    // ---------- 首启三件事（全部可跳过后补） ----------
    if (action === 'bootstrap') {
      const patch = { updated_at: Date.now() };
      if (Number.isFinite(event.consent_privacy_v) && event.consent_privacy_v > 0) {
        patch['consent.privacy_v'] = event.consent_privacy_v; // 同意版本留痕
      }
      const tier = tierFromAnswers(event.answers);
      patch.tier = tier;
      patch.targets = { kcal: tier.kcal, sex: tier.sex };
      if (typeof event.city === 'string' && event.city) patch.city = event.city.slice(0, 20);
      if (typeof event.lang === 'string' && ['zh', 'en'].indexOf(event.lang) !== -1) patch.lang = event.lang;
      const u = await upsertUser(openid, patch);
      return { ok: true, user: publicProfile(u) };
    }

    if (action === 'get') {
      const u = await getUser(openid);
      const summaries = await loadShareSummaries(openid); // v0.6：atlas_summary + companion（顺手查，量小）
      return Object.assign({ ok: true, user: publicProfile(u) }, summaries);
    }

    // ---------- 非敏感设置 ----------
    if (action === 'set') {
      const patch = { updated_at: Date.now() };
      if (event.city !== undefined) {
        if (typeof event.city !== 'string' || !event.city) {
          throw new dbm.AppError('E_INPUT', 'city 需为非空字符串');
        }
        patch.city = event.city.slice(0, 20);
      }
      if (event.lang !== undefined) {
        if (['zh', 'en'].indexOf(event.lang) === -1) {
          throw new dbm.AppError('E_INPUT', 'lang 仅支持 zh/en');
        }
        patch.lang = event.lang;
      }
      if (event.targets !== undefined) {
        const kcal = event.targets && event.targets.kcal;
        if (!Number.isFinite(kcal) || kcal < 1200 || kcal > 3200) {
          throw new dbm.AppError('E_INPUT', 'targets.kcal 需在 1200~3200 之间');
        }
        patch['targets.kcal'] = Math.round(kcal);
      }
      const u = await upsertUser(openid, patch);
      return { ok: true, user: publicProfile(u) };
    }

    // ---------- 分享资料（v0.6 §5：国家/城市/昵称/地图分享/广场开关） ----------
    if (action === 'setShare') {
      const user = await getUser(openid);
      const patch = { updated_at: Date.now() };

      if (event.country !== undefined) {
        if (event.country === null) {
          patch.country = null; // 允许清除
        } else if (typeof event.country === 'string' && COUNTRY_RE.test(event.country)) {
          patch.country = event.country; // 2 位大写字母码；完整码表校验在前端 countries.js
        } else {
          throw new dbm.AppError('E_INPUT', 'country 需为 2 位大写字母码（如 CN）');
        }
      }
      if (event.city !== undefined) {
        if (event.city === null) {
          patch.city = null;
        } else if (typeof event.city === 'string') {
          const c = event.city.trim();
          if (!c || [...c].length > CHAR_MAX) {
            throw new dbm.AppError('E_INPUT', `city 需为 1~${CHAR_MAX} 字`);
          }
          patch.city = c;
        } else {
          throw new dbm.AppError('E_INPUT', 'city 需为字符串');
        }
      }
      if (event.nickname !== undefined) {
        if (event.nickname === null) {
          patch.nickname = null; // 清除后晒卡时 publish 会 genNickname 重落档
        } else if (typeof event.nickname === 'string') {
          const n = event.nickname.trim();
          if (!n || [...n].length > CHAR_MAX) {
            throw new dbm.AppError('E_INPUT', `nickname 需为 1~${CHAR_MAX} 字（空串拒绝）`);
          }
          patch.nickname = n;
        } else {
          throw new dbm.AppError('E_INPUT', 'nickname 需为字符串');
        }
      }
      if (event.map_share !== undefined) {
        if (typeof event.map_share !== 'boolean') {
          throw new dbm.AppError('E_INPUT', 'map_share 需为 bool');
        }
        patch.map_share = event.map_share;
      }
      if (event.square_join !== undefined) {
        if (typeof event.square_join !== 'boolean') {
          throw new dbm.AppError('E_INPUT', 'square_join 需为 bool');
        }
        patch.square_join = event.square_join;
      }

      // map_share true→false：级联退出广场（匿名聚合不回滚——聚合本就不含个人身份）
      let withdrawn = 0;
      if (event.map_share === false && user && user.map_share === true) {
        withdrawn = await withdrawFromSquare(openid);
      }
      const u = await upsertUser(openid, patch);
      return { ok: true, user: publicProfile(u), withdrawn };
    }

    // ---------- 菜名搜索（edit-sheet 手工补充接真实 dishes 公共表，v1.1.1 去 mock） ----------
    if (action === 'dish_search') {
      const q = typeof event.q === 'string' ? event.q.trim().slice(0, 20) : '';
      if (!q) return { ok: true, results: [] };
      const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const reg = cloud.database().RegExp({ regexp: esc, options: 'i' });
      const res = await dbm.collection('dishes').where({ dish: reg }).limit(8).get();
      const results = (res.data || []).map((d) => ({
        name: d.dish,
        type: typeof d.type === 'string' ? d.type : '',
        kcal100: d.per100g && Number.isFinite(Number(d.per100g.energy_kcal))
          ? Math.round(Number(d.per100g.energy_kcal))
          : null,
      }));
      return { ok: true, results };
    }

    // ---------- 食物图鉴（私有收集册，v0.6 温度七件） ----------
    if (action === 'getAtlas') {
      const atlas = await loadAtlas(openid);
      return Object.assign({ ok: true }, atlas);
    }

    // ---------- 敏感信息：单独同意门 ----------
    if (action === 'consentSensitive') {
      const v = event.sensitive_v;
      const user = await getUser(openid);
      if (v === CONSENT.sensitive_v || v === true || v === 1) {
        await upsertUser(openid, {
          'consent.sensitive_v': CONSENT.sensitive_v,
          updated_at: Date.now(),
        });
        return { ok: true, sensitive_v: CONSENT.sensitive_v };
      }
      // 撤回 = 一键清除：consent 清零 + 敏感字段整字段删除（设计 §03 users 注记）
      const patch = { 'consent.sensitive_v': 0, updated_at: Date.now() };
      if (user && user._id) {
        await dbm.collection('users').doc(user._id).update({
          data: Object.assign(patch, {
            constitution: null,
            health_tags: null,
            cycle: null,
          }),
        });
      }
      return { ok: true, sensitive_v: 0, cleared: true };
    }

    if (action === 'setSensitive') {
      const user = await getUser(openid);
      requireSensitiveConsent(user); // 没同意就拒绝写
      const patch = { updated_at: Date.now() };
      if (event.constitution !== undefined) {
        if (typeof event.constitution !== 'string' || event.constitution.length > 20) {
          throw new dbm.AppError('E_INPUT', 'constitution 需为 ≤20 字的体质名');
        }
        patch.constitution = event.constitution;
      }
      if (event.health_tags !== undefined) {
        if (!Array.isArray(event.health_tags) || event.health_tags.length > 10) {
          throw new dbm.AppError('E_INPUT', 'health_tags 需为 ≤10 项的字符串数组');
        }
        patch.health_tags = event.health_tags.map((s) => String(s).slice(0, 20));
      }
      if (event.cycle !== undefined) {
        if (typeof event.cycle !== 'object' || event.cycle === null) {
          throw new dbm.AppError('E_INPUT', 'cycle 需为对象');
        }
        patch.cycle = event.cycle;
      }
      await upsertUser(openid, patch);
      return { ok: true };
    }

    if (action === 'getSensitive') {
      const user = await getUser(openid);
      requireSensitiveConsent(user); // 读也过门
      return {
        ok: true,
        constitution: user.constitution || null,
        health_tags: user.health_tags || null,
        cycle: user.cycle || null,
      };
    }

    // ---------- 注销 ----------
    if (action === 'deleteAccount') {
      const counts = await cascadeDelete(openid);
      await dbm.logMetrics('user', 'delete-account', 0, true);
      return { ok: true, deleted: counts, idempotent: true };
    }

    return dbm.toErrorResponse(new dbm.AppError('E_INPUT', `未知 action: ${action}`));
  } catch (e) {
    return dbm.toErrorResponse(e);
  }
};
