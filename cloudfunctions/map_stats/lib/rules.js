/**
 * rules.js —— 规则层 R-001~006（纯函数，零 LLM，随时可复算）
 * 口径正本：product-design-v0.4.html §05（逐条照抄，不得私改）：
 *   R-001 热量      ：日摄入 vs 目标档位 ±10% 为达标            （膳食指南 2022 · 能量附表）
 *   R-002 蛋白质    ：供能比 10–20%，或 ≈1.0 g/kg（男 65 / 女 55 g）（DRIs 2023 · 蛋白质 RNI/AMDR）
 *   R-003 盐（按钠折算）：< 5g/日（含酱油等隐形盐）               （膳食指南 2022 · 准则五）
 *   R-004 蔬果      ：蔬菜 300–500g/日 · 水果 200–350g/日         （膳食指南 2022 · 准则三 · 平衡膳食宝塔）
 *   R-005 拍了就是吃了：默认份量「一份」· 不追问不弹确认 · 没拍到的不猜（2026-10-15 评审拍板）
 *   R-006 误差披露  ：已校对占比 + 估算误差区间，写进每份报告      （taiji unmeasured 纪律）
 * 验收纪律（施工图 M2）：返回的 metrics 里每个数字都带 trace —— 每个数字可回溯到餐。
 */
'use strict';

const { salt_g_from_na_mg } = require('./nutrition');

// ---------- 默认目标（users.targets 缺省时的档位） ----------
const DEFAULT_TARGETS = {
  kcal: 1800, // 目标档位默认 1800 千卡/日（设计 §07 用户页示例档位）
  sex: 'female', // 蛋白质 RNI：男 65 / 女 55（DRIs 2023）
  salt_limit_g: 5,
  veg_min_g: 300,
  veg_max_g: 500,
  fruit_min_g: 200,
  fruit_max_g: 350,
};

function normTargets(targets) {
  const t = Object.assign({}, DEFAULT_TARGETS, targets || {});
  t.protein_rni = Number.isFinite(t.protein_rni)
    ? t.protein_rni
    : t.sex === 'male'
      ? 65
      : 55;
  return t;
}

// ---------- 输入规整 ----------
// dayMeals: [{meal_id, ts, meal_type, status, items:[{item_id, dish, grams_est, verified, nutrients:{kcal..na_mg}|null, groups:[..]}]}]
function normMeal(m) {
  return {
    meal_id: m.meal_id || m._id || null,
    ts: m.ts || null,
    meal_type: m.meal_type || null,
    status: m.status || 'ok', // ok | 待补 | 待核实
    items: Array.isArray(m.items) ? m.items : [],
  };
}

function itemRef(meal, it) {
  return {
    meal_id: meal.meal_id,
    item_id: it.item_id || null,
    dish: it.dish || '',
  };
}

// ---------- R-001 热量：日摄入 vs 目标档位 ±10% ----------
function evalEnergy(dayMeals, targets) {
  const traceItems = [];
  let kcal = 0;
  const pendingMeals = [];
  for (const meal of dayMeals) {
    if (meal.items.length === 0) {
      pendingMeals.push(meal.meal_id); // 待补餐：拍了就是吃了，但内容未知 → 不计 0
      continue;
    }
    for (const it of meal.items) {
      const v = it.nutrients && it.nutrients.kcal;
      if (Number.isFinite(v)) {
        kcal += v;
        traceItems.push(Object.assign(itemRef(meal, it), { kcal: v }));
      } else {
        traceItems.push(Object.assign(itemRef(meal, it), { kcal: null }));
      }
    }
  }
  const known = kcal > 0 || traceItems.some((t) => t.kcal !== null);
  const target = targets.kcal;
  const lo = target * 0.9;
  const hi = target * 1.1;
  return {
    rule: 'R-001',
    src: '膳食指南 2022 · 能量附表',
    value: known ? round1(kcal) : null, // 未知保留 null，不显示 0（R18）
    target,
    band: [lo, hi],
    pass: known ? kcal >= lo && kcal <= hi : null,
    ratio: known ? round3(kcal / target) : null,
    trace: { items: traceItems, pending_meal_ids: pendingMeals },
  };
}

// ---------- R-002 蛋白质：供能比 10–20%，或 ≈1.0 g/kg（男 65 / 女 55 g） ----------
function evalProtein(dayMeals, targets, energyKcal) {
  const traceItems = [];
  let protein = 0;
  for (const meal of dayMeals) {
    for (const it of meal.items) {
      const v = it.nutrients && it.nutrients.protein;
      if (Number.isFinite(v)) {
        protein += v;
        traceItems.push(Object.assign(itemRef(meal, it), { protein_g: v }));
      }
    }
  }
  const known = protein > 0;
  const kcal = Number.isFinite(energyKcal) ? energyKcal : 0;
  // 供能比 = 蛋白质×4 / 总能量（DRIs 能量系数）
  const energyRatio = known && kcal > 0 ? protein * 4 / kcal : null;
  const passByRatio = energyRatio !== null && energyRatio >= 0.1 && energyRatio <= 0.2;
  const passByRni = known && protein >= targets.protein_rni;
  return {
    rule: 'R-002',
    src: 'DRIs 2023 · 蛋白质 RNI/AMDR',
    value_g: known ? round1(protein) : null,
    rni_g: targets.protein_rni,
    energy_ratio: energyRatio === null ? null : round3(energyRatio),
    pass: known ? passByRatio || passByRni : null,
    pass_by: !known ? null : passByRatio ? '供能比10–20%' : passByRni ? '达 RNI' : null,
    trace: { items: traceItems },
  };
}

// ---------- R-003 盐（按钠折算）：< 5g/日 ----------
function evalSalt(dayMeals, targets) {
  const traceItems = [];
  let na_mg = 0;
  for (const meal of dayMeals) {
    for (const it of meal.items) {
      const v = it.nutrients && it.nutrients.na_mg;
      if (Number.isFinite(v)) {
        na_mg += v;
        traceItems.push(Object.assign(itemRef(meal, it), { na_mg: v }));
      }
    }
  }
  const known = traceItems.length > 0;
  const salt_g = known ? salt_g_from_na_mg(na_mg) : null;
  return {
    rule: 'R-003',
    src: '膳食指南 2022 · 准则五（食盐 <5g/日，含酱油等隐形盐）',
    na_mg: known ? Math.round(na_mg) : null,
    salt_g: salt_g == null ? null : round2(salt_g),
    limit_g: targets.salt_limit_g,
    pass: salt_g == null ? null : salt_g < targets.salt_limit_g, // 口径是「<5g」：严格小于
    trace: { items: traceItems },
  };
}

// ---------- R-004 蔬果：蔬菜 300–500g/日 · 水果 200–350g/日 ----------
function evalGroupGrams(dayMeals, group) {
  const traceItems = [];
  let grams = 0;
  for (const meal of dayMeals) {
    for (const it of meal.items) {
      const groups = Array.isArray(it.groups) ? it.groups : [];
      if (groups.indexOf(group) === -1) continue;
      const g = it.grams_est;
      if (Number.isFinite(g)) {
        grams += g;
        traceItems.push(Object.assign(itemRef(meal, it), { grams: g }));
      }
    }
  }
  return { grams, traceItems };
}

function evalVegFruit(dayMeals, targets) {
  const veg = evalGroupGrams(dayMeals, 'vegetable');
  const fruit = evalGroupGrams(dayMeals, 'fruit');
  const vegKnown = veg.traceItems.length > 0;
  const fruitKnown = fruit.traceItems.length > 0;
  const vegPass = vegKnown ? veg.grams >= targets.veg_min_g && veg.grams <= targets.veg_max_g : null;
  const fruitPass =
    fruitKnown ? fruit.grams >= targets.fruit_min_g && fruit.grams <= targets.fruit_max_g : null;
  const pass = vegPass === null && fruitPass === null ? null : vegPass === true && fruitPass === true;
  return {
    rule: 'R-004',
    src: '膳食指南 2022 · 准则三 · 平衡膳食宝塔',
    veg: {
      grams: vegKnown ? round1(veg.grams) : null,
      band: [targets.veg_min_g, targets.veg_max_g],
      pass: vegPass,
      trace: { items: veg.traceItems },
    },
    fruit: {
      grams: fruitKnown ? round1(fruit.grams) : null,
      band: [targets.fruit_min_g, targets.fruit_max_g],
      pass: fruitPass,
      trace: { items: fruit.traceItems },
    },
    grams: vegKnown || fruitKnown ? round1(veg.grams + fruit.grams) : null, // 展示用合计
    pass,
    trace: { items: veg.traceItems.concat(fruit.traceItems) },
  };
}

// ---------- R-006 误差披露：已校对占比 + 估算误差区间 ----------
// 区间公式（本层定义，可复算）：单餐估算诚实值 ±25%（设计 §05±），
// 随机误差 ~1/√n 抵消 → 周期均值 band = clamp(round(25/√n), 6, 25)%。
// （设计示例锚点：21 餐/周 → 25/√21 ≈ 5.5 → 取下限 6%，即「周均值 ±6%」。）
function evalErrorDisclosure(dayMeals) {
  let total = 0;
  let checked = 0;
  const checkedRefs = [];
  for (const meal of dayMeals) {
    for (const it of meal.items) {
      total++;
      if (it.verified) {
        checked++;
        checkedRefs.push(itemRef(meal, it));
      }
    }
  }
  const band = total > 0 ? clamp(Math.round(25 / Math.sqrt(total)), 6, 25) : 25;
  return {
    rule: 'R-006',
    src: 'taiji unmeasured 纪律（设计 §05）',
    total_items: total,
    checked_items: checked,
    checked_ratio: total > 0 ? round3(checked / total) : null,
    band_pct: band,
    note:
      total > 0
        ? `${total} 项中 ${checked} 项经校对，均值误差约 ±${band}%；只有拍了的才被统计。`
        : null,
    trace: { checked: checkedRefs },
  };
}

// ---------- R-007 食物多样性 · 正向（v0.6 温度七件 · 膳食指南 2022 · 准则一） ----------
// 每天 ≥12 种 · 每周 ≥25 种 —— 全库唯一「夸人」的规则，达标亮绿不亮红。
const DIVERSITY = { day_target: 12, period_target: 25 };

function distinctDishes(dayMeals) {
  const names = new Set();
  for (const meal of dayMeals) {
    for (const it of meal.items) {
      const d = typeof it.dish === 'string' ? it.dish.trim() : '';
      if (d) names.add(d);
    }
  }
  return names;
}

function evalDiversity(dayMeals, target) {
  const kinds = distinctDishes(dayMeals).size;
  const known = kinds > 0;
  const tgt = Number.isFinite(target) ? target : DIVERSITY.day_target;
  return {
    rule: 'R-007',
    src: '膳食指南 2022 · 准则一（食物多样，每天 ≥12 种 · 每周 ≥25 种）',
    kinds: known ? kinds : null,
    target: tgt,
    pass: known ? kinds >= tgt : null,
    positive: true, // 正向规则：达标夸人（绿 bar），不达标不亮红
  };
}

// ---------- R-005：拍了就是吃了 ----------
// 落点：① 有记录的天才算「记录天」，没记录的天不进均值、不算 0；
//      ② 待补餐（照片在、内容未填）计入记录天但在各指标 trace.pending_meal_ids 里披露；
//      ③ 份量默认「一份」在 nutrition.PORTION_TIERS/identify 层落实，这里不追问不弹确认。
function recordedDays(dayMeals) {
  return dayMeals.length > 0;
}

/**
 * evaluateDay(dayMeals, targets) → 单日指标
 * dayMeals: 同一本地日内的餐数组（见 normMeal 结构）
 */
function evaluateDay(dayMeals, targets) {
  const t = normTargets(targets);
  const meals = (Array.isArray(dayMeals) ? dayMeals : []).map(normMeal);
  const energy = evalEnergy(meals, t);
  const protein = evalProtein(meals, t, energy.value);
  const salt = evalSalt(meals, t);
  const vegFruit = evalVegFruit(meals, t);
  const err = evalErrorDisclosure(meals);
  const diversity = evalDiversity(meals, DIVERSITY.day_target);
  return {
    kind: 'day',
    recorded: meals.length > 0,
    metrics: { energy, protein, salt, vegFruit, diversity },
    err,
  };
}

/**
 * evaluatePeriod(periodMeals, targets, opts) → 周期指标
 * periodMeals: 跨多日的餐数组，每餐带 date:'YYYY-MM-DD'（本地日，由调用方按 tz 算好）
 * opts.days_total: 该周期自然日总数（周=7，月=30…），不给则按记录天数。
 */
function evaluatePeriod(periodMeals, targets, opts) {
  const t = normTargets(targets);
  const o = opts || {};
  const byDate = new Map();
  for (const m of Array.isArray(periodMeals) ? periodMeals : []) {
    const key = m.date || 'unknown';
    if (!byDate.has(key)) byDate.set(key, []);
    byDate.get(key).push(m);
  }
  const dates = [...byDate.keys()].sort();

  const dayEvals = [];
  for (const d of dates) {
    const ev = evaluateDay(byDate.get(d), t);
    dayEvals.push({ date: d, eval: ev });
  }

  const daysTotal = Number.isFinite(o.days_total) && o.days_total > 0 ? o.days_total : dates.length;
  const recordedDays = dates.length;

  // 逐日聚合（均值只除以记录天：没记录的天是「未知」，不是 0 —— R-005）
  const energy = aggDayMetric(dayEvals, 'energy', (m) => m.value, (m) => m.pass, (m) => m.band);
  const protein = aggDayMetric(dayEvals, 'protein', (m) => m.value_g, (m) => m.pass);
  const salt = aggSalt(dayEvals);
  const vegFruit = aggVegFruit(dayEvals);

  // 表达层/前端用的别名与目标（compose 模板与 report 页读 mean_g、target）
  energy.target = t.kcal;
  protein.mean_g = protein.mean;
  salt.mean_g = salt.mean;
  vegFruit.mean_g = vegFruit.mean;

  // 周期级 R-006：汇总所有 item
  const err = evalErrorDisclosure(
    dayEvals.reduce((acc, d) => acc.concat(byDate.get(d.date)), []).map(normMeal)
  );

  // 周期级 R-007：整周期 distinct 菜名数（周 ≥25 种）
  const diversity = evalDiversity(
    (Array.isArray(periodMeals) ? periodMeals : []).map(normMeal),
    DIVERSITY.period_target
  );

  return {
    kind: 'period',
    days: { recorded: recordedDays, total: daysTotal },
    metrics: { energy, protein, salt, vegFruit, diversity },
    err,
    day_evals: dayEvals.map(({ date, eval: ev }) => ({ date, recorded: ev.recorded })),
  };
}

// ---------- 建议回头看（v0.6 温度七件 · 纯规则层复算，零新增输入） ----------
// 上周建议本周自动复算「见效了 ✓ / 还差一点」：取上周 pass 率最低的指标（pickFocusMetric），
// 对比两期该指标的 pass_days。文案渲染在前端（i18n rep.lookback 词条）。

const FOCUS_ORDER = ['salt', 'vegFruit', 'energy', 'protein']; // 同分优先级：盐 > 蔬果 > 热量 > 蛋白
const FOCUS_PASS_FIELD = {
  salt: (m) => m.pass_days,
  vegFruit: (m) => m.pass_days,
  energy: (m) => m.pass_days,
  protein: (m) => m.pass_days,
};

/** 上周「最该改的一件事」是哪条：pass 率最低者（tie → FOCUS_ORDER 靠前） */
function pickFocusMetric(periodEval) {
  const metrics = periodEval && periodEval.metrics;
  if (!metrics) return null;
  let best = null;
  let bestRate = null;
  for (const key of FOCUS_ORDER) {
    const m = metrics[key];
    if (!m || !Number.isFinite(m.days_total) || m.days_total <= 0) continue;
    const rate = (m.pass_days || 0) / m.days_total;
    if (bestRate === null || rate < bestRate) {
      bestRate = rate;
      best = key;
    }
  }
  return best;
}

/** 两期对比 → {focus, prev_pass_days, curr_pass_days, improved} | null（缺上期数据） */
function lookback(prevEval, currEval) {
  const focus = pickFocusMetric(prevEval);
  if (!focus) return null;
  const pm = prevEval.metrics[focus];
  const cm = currEval && currEval.metrics && currEval.metrics[focus];
  if (!cm) return null;
  const prev = FOCUS_PASS_FIELD[focus](pm);
  const curr = FOCUS_PASS_FIELD[focus](cm);
  return {
    focus,
    prev_pass_days: prev,
    curr_pass_days: curr,
    improved: curr > prev,
  };
}

function aggDayMetric(dayEvals, name, pickValue, pickPass, extra) {
  const traceDays = [];
  let sum = 0;
  let known = 0;
  let passDays = 0;
  let passKnown = 0;
  for (const { date, eval: ev } of dayEvals) {
    const m = ev.metrics[name];
    const v = pickValue(m);
    const mealIds = collectMealIds(ev);
    if (v !== null && Number.isFinite(v)) {
      sum += v;
      known++;
    }
    if (m.pass === true) passDays++;
    if (m.pass === true || m.pass === false) passKnown++;
    traceDays.push({ date, value: v, pass: m.pass, meal_ids: mealIds });
  }
  const mean = known > 0 ? sum / known : null;
  const out = {
    mean: mean == null ? null : round1(mean),
    pass_days: passDays,
    days_recorded: known > 0 ? known : dayEvals.length,
    days_total: dayEvals.length,
    trace: { days: traceDays },
  };
  if (extra) Object.assign(out, extra(dayEvals.map((d) => d.eval.metrics[name])));
  return out;
}

function aggSalt(dayEvals) {
  const base = aggDayMetric(dayEvals, 'salt', (m) => m.salt_g, (m) => m.pass);
  let overDays = 0;
  for (const { eval: ev } of dayEvals) {
    if (ev.metrics.salt.pass === false) overDays++;
  }
  const target = 5;
  base.over_days = overDays;
  base.target = target;
  return base;
}

function aggVegFruit(dayEvals) {
  const base = aggDayMetric(dayEvals, 'vegFruit', (m) => m.grams, (m) => m.pass);
  // 子项（蔬菜/水果）各自的天均值与 trace —— 每个数字可回溯到餐
  const veg = aggDayMetric(dayEvals, 'vegFruit', (m) => m.veg.grams, (m) => m.veg.pass);
  const fruit = aggDayMetric(dayEvals, 'vegFruit', (m) => m.fruit.grams, (m) => m.fruit.pass);
  base.veg = veg;
  base.fruit = fruit;
  return base;
}

function collectMealIds(dayEval) {
  // 从各 metric trace 里收集当日 meal_id（去重保序）
  const ids = [];
  const push = (id) => {
    if (id && ids.indexOf(id) === -1) ids.push(id);
  };
  for (const key of ['energy', 'protein', 'salt', 'vegFruit']) {
    const tr = dayEval.metrics[key] && dayEval.metrics[key].trace;
    if (!tr) continue;
    for (const it of tr.items || []) {
      if (it && it.meal_id) push(it.meal_id);
    }
    for (const id of tr.pending_meal_ids || []) push(id);
  }
  return ids;
}

// ---------- 今日页提醒（today 函数用；纯规则，无 LLM） ----------
function dayAlerts(dayEval, targets) {
  const t = normTargets(targets);
  const alerts = [];
  const m = dayEval.metrics;
  if (m.salt.salt_g != null && m.salt.salt_g >= t.salt_limit_g) {
    alerts.push({
      level: 'warn',
      rule: 'R-003',
      text: `今日折盐 ${m.salt.salt_g.toFixed(1)}g，已达 ${t.salt_limit_g}g 上限（《膳食指南 2022》食盐 <5g/日，含酱油等隐形盐）`,
    });
  }
  if (m.energy.value != null && m.energy.value > t.kcal * 1.1) {
    alerts.push({
      level: 'warn',
      rule: 'R-001',
      text: `今日热量 ${Math.round(m.energy.value)} 千卡，超过目标档位 ${t.kcal} 的 +10% 区间`,
    });
  }
  if (m.vegFruit.veg.grams != null && m.vegFruit.veg.grams < t.veg_min_g) {
    alerts.push({
      level: 'info',
      rule: 'R-004',
      text: `今日蔬菜 ${Math.round(m.vegFruit.veg.grams)}g，距 300g 下限还差 ${Math.round(t.veg_min_g - m.vegFruit.veg.grams)}g`,
    });
  }
  if (m.vegFruit.fruit.grams != null && m.vegFruit.fruit.grams < t.fruit_min_g) {
    alerts.push({
      level: 'info',
      rule: 'R-004',
      text: `今日水果 ${Math.round(m.vegFruit.fruit.grams)}g，距 200g 下限还差 ${Math.round(t.fruit_min_g - m.vegFruit.fruit.grams)}g`,
    });
  }
  const pending = (m.energy.trace && m.energy.trace.pending_meal_ids) || [];
  if (pending.length > 0) {
    alerts.push({ level: 'info', rule: 'R-005', text: `有 ${pending.length} 餐待补录（照片已保留）` });
  }
  return alerts;
}

// ---------- 小工具 ----------
function round1(v) {
  return Math.round(v * 10) / 10;
}
function round2(v) {
  return Math.round(v * 100) / 100;
}
function round3(v) {
  return Math.round(v * 1000) / 1000;
}
function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

module.exports = {
  DEFAULT_TARGETS,
  normTargets,
  evaluateDay,
  evaluatePeriod,
  dayAlerts,
  evalDiversity,
  pickFocusMetric,
  lookback,
  DIVERSITY,
  // 口径常量（前端展示与单测共用）
  RULES: {
    'R-001': '日摄入 vs 目标档位 ±10% 为达标（膳食指南 2022 · 能量附表）',
    'R-002': '供能比 10–20%，或 ≈1.0 g/kg（男 65 / 女 55 g）（DRIs 2023 · 蛋白质 RNI/AMDR）',
    'R-003': '盐（按钠折算）< 5g/日，含酱油等隐形盐（膳食指南 2022 · 准则五）',
    'R-004': '蔬菜 300–500g/日 · 水果 200–350g/日（膳食指南 2022 · 准则三 · 平衡膳食宝塔）',
    'R-005': '拍了就是吃了：默认份量「一份」· 不追问不弹确认 · 没拍到的不猜（2026-10-15 评审拍板）',
    'R-006': '误差披露：已校对占比 + 估算误差区间，写进每份报告（taiji unmeasured 纪律）',
    'R-007': '食物多样性：每天 ≥12 种 · 每周 ≥25 种 —— 唯一「夸人」的正向规则（膳食指南 2022 · 准则一）',
  },
};
