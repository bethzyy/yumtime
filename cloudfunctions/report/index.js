/**
 * report —— 周期报告（施工图 §04 契约 + v0.6 温度七件）
 * IN  {kind, index?}   kind=week|month|quarter|year|all；index=0 当前期，-1 上一期（all 忽略）
 * OUT {ok, metrics, breakdown, ai_text|template_text, err_note, ai_meta?}
 *      metrics.diversity   v0.6 R-007：周期 distinct 菜名（≥25 种达标，正向规则）
 *      breakdown.lookback  v0.6 建议回头看：{focus, prev_pass_days, curr_pass_days, improved} | null
 *                          （prev=同 kind 上一份 reports 文档存的 metrics，纯规则复算零新增输入）
 * 两段式：
 *   规则层 = rules.evaluatePeriod（R-001~006，纯本地，随时可复算，每个数字带 trace）
 *   表达层 = brain.compose → 必过 forbidden.scan；violation 即拒发（记 E_INTERNAL）并回落模板文案；
 *            LLM 失败 → 模板文案顶上，报告照出（雨天矩阵）。
 * 缓存 = reports 集合；期内有新餐（latest_meal_ts > generated_at）自动失效重算。
 * 出报门槛（设计 §04/雨天）：记录满 7 天出首份周报；月及以上满 14 天。
 */
'use strict';

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const dbm = require('./lib/db');
const rules = require('./lib/rules');
const brain = require('./lib/brain');
const forbidden = require('./lib/forbidden');

const TZ_DEFAULT = 480;
const KINDS = ['week', 'month', 'quarter', 'year', 'all'];
const MIN_DAYS = { week: 7, month: 14, quarter: 14, year: 14, all: 14 };

// ---------- 日期工具（本地日 = UTC 时刻 + tz） ----------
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
function addMonths(dateStr, n) {
  const p = dateStr.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1 + n, 1)).toISOString().slice(0, 10);
}
function parseISO(dateStr) {
  const p = dateStr.split('-').map(Number);
  return { y: p[0], m: p[1], d: p[2] };
}
function dayDiff(a, b) {
  return Math.round((dayStartUtcMs(b, 0) - dayStartUtcMs(a, 0)) / 86400000);
}

/** 周一为一周之始（原型：第42周 10.12–10.18，10.12 为周一） */
function mondayOf(dateStr) {
  const p = parseISO(dateStr);
  const dow = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay(); // 0=周日
  const back = dow === 0 ? 6 : dow - 1;
  return addDays(dateStr, -back);
}

/** kind+index → 本地日区间 [start, end)（end 独占；未来期 clamp 到明天） */
function periodRange(kind, index, todayStr) {
  if (kind === 'all') {
    return { start: null, end: addDays(todayStr, 1), label: '全部' };
  }
  if (kind === 'week') {
    const start = addDays(mondayOf(todayStr), 7 * index);
    return { start, end: addDays(start, 7), label: `${start} 起 7 天` };
  }
  if (kind === 'month') {
    const p = parseISO(todayStr);
    const first = new Date(Date.UTC(p.y, p.m - 1 + index, 1)).toISOString().slice(0, 10);
    const next = addMonths(first, 1);
    return { start: first, end: next, label: `${first.slice(0, 7)}` };
  }
  if (kind === 'quarter') {
    const p = parseISO(todayStr);
    const qStartM = Math.floor((p.m - 1) / 3) * 3 + 1;
    const first = new Date(Date.UTC(p.y, qStartM - 1 + index * 3, 1)).toISOString().slice(0, 10);
    return { start: first, end: addMonths(first, 3), label: `${first.slice(0, 4)} Q${Math.floor((parseISO(first).m - 1) / 3) + 1}` };
  }
  // year
  const p = parseISO(todayStr);
  const first = new Date(Date.UTC(p.y + index, 0, 1)).toISOString().slice(0, 10);
  return { start: first, end: new Date(Date.UTC(p.y + index + 1, 0, 1)).toISOString().slice(0, 10), label: `${p.y + index} 年` };
}

async function fetchMealsWithItems(openid, startMs, endMs) {
  const _ = cloud.database().command;
  const where = { _openid: openid, ts: _.lt(new Date(endMs)) };
  if (startMs != null) where.ts = _.gte(new Date(startMs)).and(_.lt(new Date(endMs)));
  const meals = await dbm.collection('meals').where(where).orderBy('ts', 'asc').limit(1000).get();
  const list = meals.data || [];
  const ids = list.map((m) => m._id);
  const itemsByMeal = new Map();
  if (ids.length) {
    const items = await dbm.collection('meal_items').where({ meal_id: _.in(ids) }).limit(1000).get();
    for (const it of items.data || []) {
      if (!itemsByMeal.has(it.meal_id)) itemsByMeal.set(it.meal_id, []);
      itemsByMeal.get(it.meal_id).push(it);
    }
  }
  return list.map((m) => {
    const items = (itemsByMeal.get(m._id) || []).map((it) => ({
      item_id: it._id,
      dish: it.dish,
      grams_est: it.grams_est,
      nutrients: it.nutrients,
      groups: it.groups || [],
      verified: !!it.verified,
    }));
    return {
      meal_id: m._id,
      ts: m.ts,
      date: m.date || localDateStr(new Date(m.ts).getTime(), TZ_DEFAULT),
      meal_type: m.meal_type,
      status: m.status,
      items,
    };
  });
}

/** 模板文案（表达层降级路径；只复述规则层数字，零违禁词）
 *  v0.6：第五条 R-007 多样性 + 建议回头看行（lb 非空时；中文直拼——COMPOSE_ENABLED=false
 *  的发布版就是中文模板，短语与前端 share_flow.lookbackText 同口径） */
const LB_SUGGEST = {
  salt: '盐再少一点',
  vegFruit: '每天多一份蔬菜',
  energy: '热量回到档位',
  protein: '蛋白质补够',
};
const LB_METRIC = {
  salt: '盐达标',
  vegFruit: '蔬果达标',
  energy: '热量达标',
  protein: '蛋白质达标',
};

function templateText(ev, lb) {
  const m = ev.metrics;
  const days = ev.days.recorded;
  const div = m.diversity || {};
  const lines = [
    `本期记录 ${days} 天。`,
    `热量：日均 ${fmt0(m.energy.mean)} / ${m.energy.target} 千卡，达标 ${m.energy.pass_days}/${ev.days.total} 天。`,
    `蛋白质：日均 ${fmt0(m.protein.mean_g)} g。`,
    `盐：日均折盐 ${m.salt.mean_g == null ? '—' : m.salt.mean_g.toFixed(1)} g，超 5g ${m.salt.over_days} 天。`,
    `蔬果：日均 ${fmt0(m.vegFruit.mean_g)} g，达标 ${m.vegFruit.pass_days}/${ev.days.total} 天。`,
    `食物多样性：${div.kinds == null ? '—' : div.kinds} 种/周${div.pass ? ' ✓' : ''}。`,
  ];
  if (lb && LB_SUGGEST[lb.focus]) {
    lines.push(
      `🔁 上周说「${LB_SUGGEST[lb.focus]}」→ 本周${LB_METRIC[lb.focus]} ${lb.prev_pass_days}→${lb.curr_pass_days} 天，` +
        `${lb.improved ? '见效了 ✓' : '还差一点'}。`
    );
  }
  return lines.join('');
}
function fmt0(v) {
  return Number.isFinite(v) ? String(Math.round(v)) : '—';
}

async function getActiveBrainName() {
  try {
    const res = await dbm.collection('config').doc('brains').get();
    return (res && res.data && res.data.active) || undefined;
  } catch (e) {
    return undefined;
  }
}

exports.main = async (event) => {
  const t0 = Date.now();
  const openid = dbm.getOpenid();
  if (!openid) return dbm.toErrorResponse(new dbm.AppError('E_AUTH', '缺少调用者身份'));

  const kind = event.kind;
  if (KINDS.indexOf(kind) === -1) {
    return dbm.toErrorResponse(new dbm.AppError('E_INPUT', `kind 必须是 ${KINDS.join('/')}`));
  }
  const index = Number.isFinite(event.index) ? Math.trunc(event.index) : 0;
  const tzOffset = Number.isFinite(event.tz_offset) ? event.tz_offset : TZ_DEFAULT;
  const todayStr = localDateStr(Date.now(), tzOffset);

  const range = periodRange(kind, index, todayStr);
  const userDoc = await dbm.getOwnDoc('users', openid);
  const targets = (userDoc && userDoc.targets) || {};

  // ---- 读数 ----
  let meals;
  try {
    meals = await fetchMealsWithItems(
      openid,
      range.start == null ? null : dayStartUtcMs(range.start, tzOffset),
      dayStartUtcMs(range.end, tzOffset)
    );
  } catch (e) {
    return dbm.toErrorResponse(new dbm.AppError('E_DB', '读取记录失败'));
  }

  // ---- 缓存命中：期内在缓存生成后无新餐 → 直接回 ----
  const latestMealTs = meals.length ? new Date(meals[meals.length - 1].ts).getTime() : 0;
  try {
    const cached = await dbm.collection('reports')
      .where({ _openid: openid, kind, 'period.start': range.start, 'period.end': range.end })
      .orderBy('generated_at', 'desc')
      .limit(1)
      .get();
    const doc = cached.data && cached.data[0];
    if (doc && doc.generated_at > latestMealTs && doc.metrics && doc.metrics.days) {
      await dbm.logMetrics('report', 'cache-hit', Date.now() - t0, true);
      return {
        ok: true,
        kind,
        period: doc.period,
        metrics: doc.metrics,
        breakdown: doc.breakdown,
        ai_text: doc.ai_text || null,
        template_text: doc.template_text || null,
        err_note: doc.err_note || null,
        ai_meta: doc.ai_meta || null,
        cached: true,
      };
    }
  } catch (e) {
    /* 无缓存走重算 */
  }

  // ---- 出报门槛（雨天-报告-空态） ----
  const daysTotal = range.start == null
    ? countDistinctDates(meals)
    : Math.max(1, dayDiff(range.start, range.end));
  const recordedDays = new Set(meals.map((m) => m.date)).size;
  if (recordedDays < MIN_DAYS[kind]) {
    return {
      ok: true,
      empty: true,
      kind,
      need_days: MIN_DAYS[kind],
      days_recorded: recordedDays,
      msg:
        `记录满 ${MIN_DAYS[kind]} 天出首份${kindLabel(kind)}，` +
        `已记录 ${recordedDays} 天，还差 ${MIN_DAYS[kind] - recordedDays} 天。`,
    };
  }

  // ---- 规则层（每个数字可回溯到餐） ----
  const evalResult = rules.evaluatePeriod(meals, targets, { days_total: daysTotal });

  // ---- 建议回头看（v0.6：同 kind 上一份报告存的 metrics 复算「见效了/还差一点」） ----
  // prev 直接用存档 metrics（evaluatePeriod 整体输出，含 .metrics 子层）；读失败/无上期 → null。
  let lookback = null;
  if (range.start != null) {
    try {
      const _cmd = cloud.database().command;
      const prevRes = await dbm.collection('reports')
        .where({ _openid: openid, kind, 'period.start': _cmd.lt(range.start) })
        .orderBy('generated_at', 'desc')
        .limit(1)
        .get();
      const prevDoc = prevRes && prevRes.data && prevRes.data[0];
      if (prevDoc && prevDoc.metrics && prevDoc.metrics.metrics) {
        lookback = rules.lookback(prevDoc.metrics, evalResult);
      }
    } catch (e) {
      lookback = null; // 集合不存在/读失败 → 无回头看行，不阻断出报
    }
  }

  const breakdown = {
    days: evalResult.days,
    err: evalResult.err,
    rules: rules.RULES,
    lookback,
  };

  // ---- 表达层：brain.compose → 禁词门 ----
  // 2026-10-18 发布策略：个人主体不开放「深度合成」类目，发布版停用 LLM 措辞，
  // 报告文案全部走规则模板（识别功能属判别式，不受影响）。
  // 企业主体后把 COMPOSE_ENABLED 改回 true 即恢复 AI 表达卡（前端 report.ai 卡自动出现）。
  const COMPOSE_ENABLED = false;
  let aiText = null;
  let aiMeta = null;
  let degraded = false;
  let rejectCode = null;
  if (COMPOSE_ENABLED) {
    try {
      await dbm.ensureBrainKey(); // 环境变量优先，缺则回落 config/secrets（M0 部署期兜底）
      aiText = await brain.compose(evalResult, [], { getActiveProviderName: getActiveBrainName });
      aiMeta = { layer: 'compose', ts: new Date().toISOString() };
      const violations = forbidden.scan(aiText);
      if (violations.length > 0) {
        // 纪律：violation 即拒发 AI 文案（记 E_INTERNAL），回落模板
        rejectCode = 'E_INTERNAL';
        aiText = null;
        degraded = true;
      }
    } catch (e) {
      degraded = true; // LLM 失败 → 模板文案顶上，报告照出
    }
  }

  const template = templateText(evalResult, lookback);
  const errParts = [];
  if (evalResult.err.note) errParts.push(evalResult.err.note); // R-006 固定披露
  if (degraded) {
    errParts.push(
      rejectCode === 'E_INTERNAL'
        ? 'AI 文案未通过禁词检查已拒发，本次为模板文案。'
        : 'AI 文案生成失败，本次为模板文案。'
    );
  }

  const doc = {
    _openid: openid,
    kind,
    period: { start: range.start, end: range.end, label: range.label, index },
    metrics: evalResult,
    breakdown,
    ai_text: aiText,
    template_text: template,
    err_note: errParts.join(' ') || null,
    ai_meta: aiMeta,
    generated_at: Date.now(),
    latest_meal_ts: latestMealTs,
  };
  try {
    await dbm.collection('reports').add({ data: doc });
  } catch (e) {
    /* 落缓存失败不影响本次返回 */
  }
  await dbm.logMetrics('report', degraded ? 'degraded' : 'done', Date.now() - t0, true);

  return {
    ok: true,
    kind,
    period: doc.period,
    metrics: evalResult,
    breakdown,
    ai_text: aiText,
    template_text: template,
    err_note: doc.err_note,
    ai_meta: aiMeta,
    degraded,
  };
};

function kindLabel(kind) {
  return { week: '周报', month: '月报', quarter: '季报', year: '年报', all: '总报告' }[kind] || '报告';
}
function countDistinctDates(meals) {
  return new Set(meals.map((m) => m.date)).size;
}
