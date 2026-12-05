/**
 * today —— 今日页聚合（施工图 §04 契约 + v0.6 温度七件 + v0.7 relax）
 * IN  {date?, tz_offset?}                       date='YYYY-MM-DD'（本地日），缺省=本地今日
 *     {action:'rest_set', on: boolean}          今天放假开关（v0.7 §12④；date 固定云端算今天，不收外部 date 防注入历史）
 *     {action:'delete_meal', meal_id}           删除本人一餐（含照片，见 _shared/meal_ops.js）
 *     {action:'save_meal', meal_id, items[], portion}  事后编辑落库（勾选保留/手工补充/份量档）
 * OUT {ok, date, meals[], sum, trend, diversity, companion, is_rest, solar_card, alerts[], targets}
 *     diversity  {kinds, target:25, pass}   v0.6 R-007：近 7 天 distinct 菜名（周期 ≥25 种）
 *     companion  {days, meals}              v0.6 陪伴计数（断签不清零）+ v0.7 §12⑤ 餐数计数（总条数，读失败 null）
 *     is_rest    boolean                    v0.7 §12④：rest_days 含今天（只看今天，不随 event.date 回看）；放假时 alerts 置空
 *     {ok, is_rest}                          （rest_set 时）
 *     {ok, meal_id, items_removed, files_removed}   （delete_meal 时）
 *     {ok, meal_id, items_kept, items_added, items_removed}   （save_meal 时）
 * 聚合纯读、无 LLM；写动作（rest_set/delete_meal/save_meal）都是本人的，assertOwner 兜底。
 * 缓存 5 分钟（cache_today，identify/delete/save/rest_set 成功后主动失效）。
 * 识别进行中的待补餐照常返回（前端骨架占位）。
 */
'use strict';

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const dbm = require('./lib/db');
const rules = require('./lib/rules');
const mealOps = require('./lib/meal_ops');
const nutrition = require('./lib/nutrition');
const feedOps = require('./lib/feed_ops'); // v0.6：companionDays（部署期 sync_shared 同步）
const restOps = require('./lib/rest_ops'); // v0.7 §12④：今天放假（部署期 sync_shared 同步）
const historyAgg = require('./lib/history_agg'); // v1.1.1：历史页真数据（去演示化）

const TZ_DEFAULT = 480;
const CACHE_TTL_MS = 5 * 60 * 1000;

// ---------- 本地日工具 ----------
function localDateStr(ts, tzMin) {
  return new Date(ts + tzMin * 60000).toISOString().slice(0, 10);
}
function dayStartUtcMs(dateStr, tzMin) {
  const p = dateStr.split('-').map(Number);
  return Date.UTC(p[0], p[1] - 1, p[2]) - tzMin * 60000;
}
function addDays(dateStr, n) {
  const p = dateStr.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
}

// ---------- 24 节气（近似起始日，误差 ±1 天，仅用于索引 kb_solar） ----------
const SOLAR_TERMS = [
  ['小寒', 1, 5], ['大寒', 1, 20], ['立春', 2, 4], ['雨水', 2, 19],
  ['惊蛰', 3, 5], ['春分', 3, 20], ['清明', 4, 5], ['谷雨', 4, 20],
  ['立夏', 5, 5], ['小满', 5, 21], ['芒种', 6, 5], ['夏至', 6, 21],
  ['小暑', 7, 7], ['大暑', 7, 22], ['立秋', 8, 7], ['处暑', 8, 23],
  ['白露', 9, 7], ['秋分', 9, 23], ['寒露', 10, 8], ['霜降', 10, 23],
  ['立冬', 11, 7], ['小雪', 11, 22], ['大雪', 12, 7], ['冬至', 12, 21],
];
function currentSolarTerm(dateStr) {
  const m = Number(dateStr.slice(5, 7));
  const d = Number(dateStr.slice(8, 10));
  let best = '冬至'; // 1 月小寒前的尾巴按上年冬至
  let bestKey = -1;
  for (const [name, tm, td] of SOLAR_TERMS) {
    const key = tm * 100 + td;
    if (m * 100 + d >= key && key > bestKey) {
      best = name;
      bestKey = key;
    }
  }
  return best;
}

// ---------- 城市 → 气候区（时令卡只做索引，城市手选，无定位） ----------
const CITY_ZONE = {
  北京: 'north-dry', 天津: 'north-dry', 石家庄: 'north-dry', 济南: 'north-dry',
  郑州: 'north-dry', 西安: 'north-dry', 兰州: 'north-dry', 银川: 'north-dry',
  沈阳: 'north-dry', 长春: 'north-dry', 哈尔滨: 'north-dry', 呼和浩特: 'north-dry',
  太原: 'north-dry', 乌鲁木齐: 'north-dry', 青岛: 'north-dry',
  上海: 'south-humid', 南京: 'south-humid', 杭州: 'south-humid', 合肥: 'south-humid',
  福州: 'south-humid', 南昌: 'south-humid', 武汉: 'south-humid', 长沙: 'south-humid',
  重庆: 'south-humid', 成都: 'south-humid', 贵阳: 'south-humid', 昆明: 'south-humid',
  南宁: 'south-humid', 广州: 'south-humid', 深圳: 'south-humid', 厦门: 'south-humid',
  海口: 'south-humid', 香港: 'south-humid', 澳门: 'south-humid',
  拉萨: 'plateau', 西宁: 'plateau',
};

/** 时令卡：kb_solar(term×气候区) → entry_ids → kb_corpus；查不到任何条目 → null（整卡隐藏不占位） */
async function buildSolarCard(dateStr, city) {
  try {
    if (!city) return null;
    const zone = CITY_ZONE[city];
    if (!zone) return null;
    const term = currentSolarTerm(dateStr);
    const rows = await dbm.collection('kb_solar').where({ term, climate_zone: zone }).get();
    const entryIds = [];
    for (const r of rows.data || []) {
      for (const id of r.entry_ids || []) entryIds.push(id);
    }
    if (!entryIds.length) return null;
    const _ = cloud.database().command;
    const corpus = await dbm.collection('kb_corpus').where({ id: _.in(entryIds) }).get();
    const entries = (corpus.data || []).map((c) => ({
      id: c.id,
      content: c.content,
      source: c.source, // 出处必标（R11）
    }));
    if (!entries.length) return null;
    return { term, climate_zone: zone, city, entries };
  } catch (e) {
    return null; // 知识是加分项不是依赖项：失败藏卡
  }
}

async function fetchMealsWithItems(openid, startMs, endMs) {
  const _ = cloud.database().command;
  const meals = await dbm.collection('meals')
    .where({ _openid: openid, ts: _.gte(new Date(startMs)).and(_.lt(new Date(endMs))) })
    .orderBy('ts', 'asc')
    .limit(100)
    .get();
  const list = meals.data || [];
  const ids = list.map((m) => m._id);
  const itemsByMeal = new Map();
  if (ids.length) {
    const items = await dbm.collection('meal_items').where({ meal_id: _.in(ids) }).limit(1000).get();
    for (const it of items.data || []) {
      if (!itemsByMeal.has(it.meal_id)) itemsByMeal.set(it.meal_id, []);
      itemsByMeal.get(it.meal_id).push({
        item_id: it._id,
        dish: it.dish,
        portion_tier: it.portion_tier,
        grams_est: it.grams_est,
        nutrients: it.nutrients,
        groups: it.groups || [],
        verified: !!it.verified,
        status: it.status,
        confidence: it.confidence == null ? null : it.confidence, // 0–1 刻度，前端 confPct 归一显示
      });
    }
  }
  return list.map((m) => ({
    meal_id: m._id,
    ts: m.ts,
    meal_type: m.meal_type,
    status: m.status,
    // v1.2 一餐多图修正：判活=首张或数组任一在（与晒卡实拍门口径同源）；都不在=已焚毁
    photo_purged: !(m.photo_fileID || (Array.isArray(m.photo_fileIDs) && m.photo_fileIDs.length)),
    // R04：缩略图优先；老记录没缩略图时 48h 内回传原图 fileID 供前端兜底显示
    photo_fileID: m.photo_fileID || null,
    thumb_fileID: m.thumb_fileID || null,
    // v1.2 一餐多图：张数（首张缩略图照旧，时间轴角标用）+ 餐备注
    photos: (Array.isArray(m.photo_fileIDs) && m.photo_fileIDs.length) || (m.photo_fileID ? 1 : 0),
    // v1.2 一键存相册（P0）：透传全部在世原图 fileID 数组（前端另存相册要遍历，不止首张）
    photo_fileIDs: Array.isArray(m.photo_fileIDs) ? m.photo_fileIDs : [],
    note: typeof m.note === 'string' ? m.note : '',
    items: itemsByMeal.get(m._id) || [],
  }));
}

async function loadTargets(openid) {
  const u = await dbm.getOwnDoc('users', openid);
  return (u && u.targets) || {};
}

exports.main = async (event) => {
  const t0 = Date.now();
  const openid = dbm.getOpenid();
  if (!openid) return dbm.toErrorResponse(new dbm.AppError('E_AUTH', '缺少调用者身份'));

  // ---------- 写动作：删除一餐（用户需求 2026-10-17：照片要能删） ----------
  if (event.action === 'delete_meal') {
    try {
      const r = await mealOps.deleteMeal(
        {
          collection: dbm.collection,
          deleteFiles: async (fileIDs) => {
            const res = await cloud.deleteFile({ fileList: fileIDs });
            return ((res && res.fileList) || []).filter((f) => f.status === 0).length;
          },
        },
        openid,
        event.meal_id
      );
      await dbm.logMetrics('today', 'delete_meal', Date.now() - t0, true);
      return Object.assign({ ok: true }, r);
    } catch (e) {
      await dbm.logMetrics('today', 'delete_meal', Date.now() - t0, false);
      return dbm.toErrorResponse(e);
    }
  }

  // ---------- 写动作：事后编辑落库（纠错/份量/手工补充，R-03 + 校对飞轮） ----------
  if (event.action === 'save_meal') {
    try {
      // 为手工补充项备知识库上下文（dishes/foods/portions；查不到 → 快照为 null，诚实未知）
      const inItems = Array.isArray(event.items) ? event.items : [];
      const manualNames = [];
      for (const it of inItems) {
        if (it && !it.item_id && typeof it.dish === 'string' && manualNames.indexOf(it.dish) === -1) {
          manualNames.push(it.dish);
        }
      }
      const kb = { dishesByName: new Map(), foodsByName: new Map(), portions: [] };
      try {
        const _ = cloud.database().command;
        if (manualNames.length) {
          // 俗名归一后查库（用户写「桔子」→ 查「橘子」；库里没有的形态照样落 null，诚实未知）
          const qNames = [...new Set(manualNames.map((n) => nutrition.aliasName(n)))];
          const dres = await dbm.collection('dishes').where({ dish: _.in(qNames) }).get();
          for (const d of dres.data || []) kb.dishesByName.set(d.dish, d);
          const missing = qNames.filter((n) => !kb.dishesByName.has(n));
          if (missing.length) {
            const fres = await dbm.collection('foods').where({ name: _.in(missing) }).get();
            for (const f of fres.data || []) kb.foodsByName.set(f.name, f);
          }
        }
        if (inItems.some((it) => it && !it.item_id)) {
          const pres = await dbm.collection('portions').limit(100).get();
          kb.portions = (pres && pres.data) || [];
        }
      } catch (e) {
        /* 知识库不可用 → 手工项快照为 null（item 仍保存，身份是用户确信的） */
      }
      const r = await mealOps.saveMeal(
        { collection: dbm.collection },
        openid,
        {
          meal_id: event.meal_id,
          items: inItems,
          portion: event.portion,
          // 2026-10-18 真机事故修复：识别被 3s 超时杀掉 → 云端无记录 → 本地降级卡保存时创建
          allow_create: event.allow_create === true,
          meal_type: typeof event.meal_type === 'string' ? event.meal_type : undefined,
          date: typeof event.date === 'string' ? event.date : undefined,
          tz_offset: Number.isFinite(event.tz_offset) ? event.tz_offset : undefined,
          photo_fileID: typeof event.photo_fileID === 'string' ? event.photo_fileID : undefined,
          thumb_fileID: typeof event.thumb_fileID === 'string' ? event.thumb_fileID : undefined,
          // v1.2 一餐多图 + 餐备注（手动补录创建时带数组；备注可改可清）
          photo_fileIDs: Array.isArray(event.photo_fileIDs) ? event.photo_fileIDs : undefined,
          thumb_fileIDs: Array.isArray(event.thumb_fileIDs) ? event.thumb_fileIDs : undefined,
          note: event.note != null ? String(event.note) : undefined,
        },
        kb
      );
      await dbm.logMetrics('today', 'save_meal', Date.now() - t0, true);
      return Object.assign({ ok: true }, r);
    } catch (e) {
      await dbm.logMetrics('today', 'save_meal', Date.now() - t0, false);
      return dbm.toErrorResponse(e);
    }
  }

  // ---------- 写动作：今天放假（v0.7 §12④：不记录/不算断/不提醒；date 固定云端算今天，不收外部 date） ----------
  if (event.action === 'rest_set') {
    try {
      if (typeof event.on !== 'boolean') {
        throw new dbm.AppError('E_INPUT', 'on 需为 boolean');
      }
      const tzRest = Number.isFinite(event.tz_offset) ? event.tz_offset : TZ_DEFAULT;
      const key = restOps.todayKey(Date.now(), tzRest); // 本地日口径与 localDateStr 同式（见 rest_ops 头注）
      const userDoc = await dbm.getOwnDoc('users', openid);
      const restDays = userDoc && Array.isArray(userDoc.rest_days) ? userDoc.rest_days : [];
      const next = restOps.toggleRest(restDays, key, event.on);
      if (userDoc) {
        await dbm.collection('users').doc(userDoc._id).update({ data: { rest_days: next } });
      } else {
        // 用户文档尚未建立（未走 bootstrap）：按 user 函数缺省骨架补建，保证字段形状一致
        await dbm.collection('users').add({
          data: Object.assign(
            { _openid: openid, lang: 'zh', consent: {}, created_at: Date.now() },
            { rest_days: next }
          ),
        });
      }
      // is_rest 进了每个 date 的缓存 payload → 该用户 cache_today 全部失效（best-effort）
      try {
        await dbm.removeAllOwned('cache_today', openid);
      } catch (e) {
        /* 缓存失效失败不影响返回（TTL 5 分钟兜底） */
      }
      await dbm.logMetrics('today', 'rest_set', Date.now() - t0, true);
      return { ok: true, is_rest: restOps.isRest(next, key) };
    } catch (e) {
      await dbm.logMetrics('today', 'rest_set', Date.now() - t0, false);
      return dbm.toErrorResponse(e);
    }
  }

  // ---------- 读动作：历史页真数据（v1.1.1 去演示化：月/年聚合，替代前端 mock） ----------
  if (event.action === 'history') {
    try {
      const tzH = Number.isFinite(event.tz_offset) ? event.tz_offset : TZ_DEFAULT;
      const mode = event.mode === 'year' ? 'year' : 'month';
      const y = Number(event.y);
      if (!Number.isInteger(y) || y < 2020 || y > 2100) {
        throw new dbm.AppError('E_INPUT', 'y 需为 2020~2100 的整数');
      }
      const nowStr = localDateStr(Date.now(), tzH);
      // 首条记录（陪伴计数同源）：历史翻页下界 + 跳年弹窗
      let first = null;
      try {
        const firstRes = await dbm.collection('meals').where({ _openid: openid }).orderBy('ts', 'asc').limit(1).get();
        const fd = firstRes && firstRes.data && firstRes.data[0];
        if (fd && fd.ts) {
          const fts = fd.ts instanceof Date ? fd.ts.getTime() : new Date(fd.ts).getTime();
          first = localDateStr(fts, tzH);
        }
      } catch (e) { first = null; }

      let lo, hi;
      if (mode === 'year') {
        lo = y + '-01-01';
        hi = y + '-12-31';
      } else {
        const m = Number(event.m);
        if (!Number.isInteger(m) || m < 1 || m > 12) {
          throw new dbm.AppError('E_INPUT', 'm 需为 1~12 的整数');
        }
        lo = y + '-' + String(m).padStart(2, '0') + '-01';
        hi = y + '-' + String(m).padStart(2, '0') + '-' + String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0');
      }
      const _ = cloud.database().command;
      const range = { _openid: openid, date: _.gte(lo).and(_.lte(hi)) };
      let meals = [];
      let itemsByMeal = {};
      try {
        const res = await dbm.collection('meals').where(range).orderBy('ts', 'asc').limit(400).get();
        meals = res.data || [];
        if (meals.length) {
          const ids = meals.map((x) => x._id);
          const ires = await dbm.collection('meal_items').where({ meal_id: _.in(ids) }).limit(1000).get();
          for (const it of ires.data || []) {
            (itemsByMeal[it.meal_id] || (itemsByMeal[it.meal_id] = [])).push(it);
          }
        }
      } catch (e) { /* 空库/集合不存在 → 空数据照常返回 */ }
      const userDocH = await dbm.getOwnDoc('users', openid);
      const targetsH = (userDocH && userDocH.targets) || {};
      const saltLimit = Number.isFinite(targetsH.salt_limit_g) ? targetsH.salt_limit_g : 5;
      const days = historyAgg.aggregateDays(meals, itemsByMeal, saltLimit);

      if (mode === 'year') {
        const yv = historyAgg.buildYearView(days, y, nowStr);
        await dbm.logMetrics('today', 'history_year', Date.now() - t0, true);
        return { ok: true, mode: 'year', y, first, now: nowStr, months: yv.months, total: yv.total };
      }

      // 月视图：当天卡（当月=今天；历史月=最近有记录的一天）+ 近 7 天折盐 spark
      const mNum = Number(event.m);
      const isNowMonth = nowStr.slice(0, 7) === lo.slice(0, 7);
      let sel = null;
      if (isNowMonth) {
        sel = nowStr;
      } else {
        const keys = Object.keys(days).sort();
        sel = keys.length ? keys[keys.length - 1] : null;
      }
      const selDay = sel ? (days[sel] || null) : null;
      const sparkEnd = isNowMonth ? nowStr : (sel || nowStr);
      const spark = historyAgg.buildSpark(days, sparkEnd, saltLimit);
      await dbm.logMetrics('today', 'history_month', Date.now() - t0, true);
      return {
        ok: true, mode: 'month', y, m: mNum, first, now: nowStr,
        days,
        sel: sel ? { date: sel, n: selDay ? selDay.n : 0, snacks: selDay ? selDay.snacks : 0, kcal: selDay ? selDay.kcal : null, salt: selDay ? selDay.salt : null } : null,
        is_today: isNowMonth,
        spark,
      };
    } catch (e) {
      await dbm.logMetrics('today', 'history', Date.now() - t0, false);
      return dbm.toErrorResponse(e);
    }
  }

  const tzOffset = Number.isFinite(event.tz_offset) ? event.tz_offset : TZ_DEFAULT;
  const date =
    typeof event.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(event.date)
      ? event.date
      : localDateStr(Date.now(), tzOffset);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return dbm.toErrorResponse(new dbm.AppError('E_INPUT', 'date 需为 YYYY-MM-DD'));
  }

  // ---- 5 分钟缓存 ----
  const cacheId = openid + '_' + date;
  try {
    const cached = await dbm.collection('cache_today').doc(cacheId).get();
    if (cached && cached.data && Date.now() - cached.data.ts < CACHE_TTL_MS) {
      return Object.assign({ ok: true, cached: true }, cached.data.payload);
    }
  } catch (e) {
    /* 无缓存 */
  }

  // ---- 当日数据 ----
  const startMs = dayStartUtcMs(date, tzOffset);
  const endMs = dayStartUtcMs(addDays(date, 1), tzOffset);
  const userDoc = await dbm.getOwnDoc('users', openid);
  const targets = (userDoc && userDoc.targets) || {};
  const meals = await fetchMealsWithItems(openid, startMs, endMs);

  // ---- 今天放假（v0.7 §12④）：is_rest 只看「今天」（本地日口径与上方 date 缺省同式，不随 event.date 回看） ----
  const restDays = userDoc && Array.isArray(userDoc.rest_days) ? userDoc.rest_days : [];
  const isRest = restOps.isRest(restDays, restOps.todayKey(Date.now(), tzOffset));

  const dayEval = rules.evaluateDay(meals, targets);
  const alerts = isRest ? [] : rules.dayAlerts(dayEval, targets); // 放假不提醒，其余字段照常

  const sum = {
    kcal: dayEval.metrics.energy.value, // null = 未知（R18：不显示 0）
    protein_g: dayEval.metrics.protein.value_g,
    salt_g: dayEval.metrics.salt.salt_g,
    fiber_g: null, // 纤维不进规则层指标，前端需要时由 items 求和；此处保持契约精简
    veg_g: dayEval.metrics.vegFruit.veg.grams,
    fruit_g: dayEval.metrics.vegFruit.fruit.grams,
  };

  // ---- 本周节奏（近 7 天，纯规则复算）+ R-007 多样性（v0.6） ----
  let trend = null;
  let diversity = null;
  try {
    const weekStart = dayStartUtcMs(addDays(date, -6), tzOffset);
    const weekMeals = await fetchMealsWithItems(openid, weekStart, endMs);
    const withDate = weekMeals.map((m) => Object.assign({}, m, { date: localDateStr(new Date(m.ts).getTime(), tzOffset) }));
    const periodEval = rules.evaluatePeriod(withDate, targets, { days_total: 7 });
    trend = {
      days_total: 7,
      energy_pass_days: periodEval.metrics.energy.pass_days,
      salt_over_days: periodEval.metrics.salt.over_days,
      vegfruit_pass_days: periodEval.metrics.vegFruit.pass_days,
    };
    // 周期 distinct 菜名数（rules 周期目标 25 种；正向规则，达标夸人不亮红）
    const dv = periodEval.metrics.diversity || {};
    diversity = {
      kinds: dv.kinds == null ? null : dv.kinds,
      target: dv.target != null ? dv.target : 25,
      pass: dv.pass == null ? null : !!dv.pass,
    };
  } catch (e) {
    trend = null; // 趋势拿不到不阻断今日页
    diversity = null;
  }

  // ---- 陪伴计数（v0.6：meals 最早 ts → 第 N 天，断签不清零；读失败不阻断） ----
  let companion = { days: null, meals: null };
  try {
    const firstRes = await dbm.collection('meals')
      .where({ _openid: openid })
      .orderBy('ts', 'asc')
      .limit(1)
      .get();
    const firstDoc = firstRes && firstRes.data && firstRes.data[0];
    if (firstDoc && firstDoc.ts) {
      const firstTs = firstDoc.ts instanceof Date ? firstDoc.ts.getTime() : new Date(firstDoc.ts).getTime();
      companion.days = feedOps.companionDays(firstTs, Date.now());
    }
  } catch (e) {
    companion.days = null; // 集合不存在/读失败 → 前端不渲染该段
  }

  // ---- 餐数计数（v0.7 §12⑤「已经一起吃过 N 餐啦」：本人 meals 总条数；失败 → null，不阻断 GET） ----
  try {
    const cntRes = await dbm.collection('meals').where({ _openid: openid }).count();
    if (cntRes && Number.isFinite(cntRes.total)) companion.meals = cntRes.total;
  } catch (e) {
    companion.meals = null; // 计数读失败 → 前端不渲染该段
  }

  const solarCard = await buildSolarCard(date, userDoc && userDoc.city);

  const payload = { date, meals, sum, trend, diversity, companion, is_rest: isRest, solar_card: solarCard, alerts, targets };
  try {
    await dbm.collection('cache_today').doc(cacheId).set({ data: { ts: Date.now(), payload } });
  } catch (e) {
    /* 缓存写失败不影响返回 */
  }
  await dbm.logMetrics('today', 'done', Date.now() - t0, true);
  return Object.assign({ ok: true }, payload);
};
