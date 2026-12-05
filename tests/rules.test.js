/**
 * rules.test.js —— 规则层 R-001~006 单测（纯本地，无网络、无 db）
 * fixture 数字取自 product-design-v0.4.html §05/§07 的示例口径：
 *  - 目标档位 1800 千卡/日（用户页示例）
 *  - 盐 5.8g（今日卡示例，超标）/ 4.3g（达标）；周报「超 5g」「4.9g 未超」→ 阈值为 5，严格小于
 *  - 蔬果 260g/310g 日均值（周报示例 260 不达标 / 310 达标线附近）
 *  - 蛋白质 男 65 / 女 55 g（DRIs 2023）
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../cloudfunctions/_shared/rules');
const nutrition = require('../cloudfunctions/_shared/nutrition');

// ---------- fixture 构造 ----------
function item(over) {
  return Object.assign(
    {
      item_id: 'it-' + Math.random().toString(36).slice(2, 8),
      dish: '测试菜',
      grams_est: 200,
      verified: false,
      nutrients: { kcal: 0, protein: 0, fat: 0, cho: 0, fiber: 0, na_mg: 0 },
      groups: [],
    },
    over
  );
}
function meal(over) {
  return Object.assign(
    { meal_id: 'm-' + Math.random().toString(36).slice(2, 8), ts: 0, meal_type: '午餐', status: 'ok', items: [] },
    over
  );
}
/** 造一天：直接给总千卡/钠/蔬果克重，摊到 n 个 item 上 */
function dayWith({ kcal = 0, na_mg = 0, veg_g = 0, fruit_g = 0, protein_g = 0, items = 3 }) {
  const per = (v) => Math.round((v / items) * 100) / 100;
  const its = [];
  for (let i = 0; i < items; i++) {
    its.push(
      item({
        dish: '菜' + i,
        nutrients: {
          kcal: per(kcal), protein: per(protein_g), fat: 0, cho: 0, fiber: 0, na_mg: per(na_mg),
        },
        groups: [],
      })
    );
  }
  if (veg_g > 0) its.push(item({ dish: '清炒时蔬', grams_est: veg_g, groups: ['vegetable'] }));
  if (fruit_g > 0) its.push(item({ dish: '苹果', grams_est: fruit_g, groups: ['fruit'] }));
  return [meal({ items: its })];
}

const TARGETS_1800 = { kcal: 1800, sex: 'female' }; // 女 55g RNI

// ================= R-001 热量：±10% 达标 =================
test('R-001 能量 ±10%：1710/1800（95%）达标', () => {
  const ev = rules.evaluateDay(dayWith({ kcal: 1710 }), TARGETS_1800);
  const e = ev.metrics.energy;
  assert.equal(e.rule, 'R-001');
  assert.equal(e.target, 1800);
  assert.equal(e.pass, true); // 0.9*1800=1620 ≤ 1710 ≤ 1980
  assert.equal(e.ratio, 0.95);
});

test('R-001 能量：2070/1800（115%）超标不达标', () => {
  const ev = rules.evaluateDay(dayWith({ kcal: 2070 }), TARGETS_1800);
  assert.equal(ev.metrics.energy.pass, false);
});

test('R-001 能量：1420/1800（78.9%，原型今日卡数字）低于下限不达标', () => {
  const ev = rules.evaluateDay(dayWith({ kcal: 1420 }), TARGETS_1800);
  assert.equal(ev.metrics.energy.pass, false);
  assert.equal(ev.metrics.energy.value, 1420);
});

test('R-001 边界：恰好 ±10%（1620/1980）算达标', () => {
  assert.equal(rules.evaluateDay(dayWith({ kcal: 1620 }), TARGETS_1800).metrics.energy.pass, true);
  assert.equal(rules.evaluateDay(dayWith({ kcal: 1980 }), TARGETS_1800).metrics.energy.pass, true);
});

// ================= R-002 蛋白质 =================
test('R-002 蛋白质：58g + 1420kcal（供能比 16.3%，原型数字）达标', () => {
  const ev = rules.evaluateDay(dayWith({ protein_g: 58, kcal: 1420 }), TARGETS_1800);
  const p = ev.metrics.protein;
  assert.equal(p.pass, true);
  assert.equal(p.pass_by, '供能比10–20%');
  assert.equal(p.rni_g, 55); // 女 55 / 男 65
});

test('R-002 蛋白质：供能比不足但达 RNI（60g，女）仍达标（「或」口径）', () => {
  const ev = rules.evaluateDay(dayWith({ protein_g: 60, kcal: 2600 }), TARGETS_1800);
  const p = ev.metrics.protein;
  assert.equal(p.energy_ratio < 0.1, true); // 240/2600 ≈ 9.2%
  assert.equal(p.pass, true);
  assert.equal(p.pass_by, '达 RNI');
});

test('R-002 蛋白质：30g 不达标（供能比 6.7%，且低于 RNI 55）', () => {
  const ev = rules.evaluateDay(dayWith({ protein_g: 30, kcal: 1800 }), TARGETS_1800);
  assert.equal(ev.metrics.protein.pass, false);
});

test('R-002 男性 RNI=65：60g 未达 RNI 且供能比 9.2% → 不达标', () => {
  const ev = rules.evaluateDay(dayWith({ protein_g: 60, kcal: 2600 }), { kcal: 2600, sex: 'male' });
  assert.equal(ev.metrics.protein.pass, false);
});

// ================= R-003 盐（按钠折算）<5g/日 =================
test('R-003 盐折算：na 2320mg → 5.8g 超标（原型今日卡 5.8g 示例）', () => {
  const ev = rules.evaluateDay(dayWith({ na_mg: 2320 }), TARGETS_1800);
  const s = ev.metrics.salt;
  assert.equal(s.salt_g, 5.8); // salt_g = na_mg × 2.5 / 1000
  assert.equal(s.pass, false); // 口径「<5g」
  assert.equal(s.limit_g, 5);
});

test('R-003 盐折算：na 1720mg → 4.3g 达标', () => {
  const ev = rules.evaluateDay(dayWith({ na_mg: 1720 }), TARGETS_1800);
  assert.equal(ev.metrics.salt.salt_g, 4.3);
  assert.equal(ev.metrics.salt.pass, true);
});

test('R-003 边界：恰好 5.0g 不达标（严格小于），4.9g 达标（原型周报 4.9 未超）', () => {
  assert.equal(rules.evaluateDay(dayWith({ na_mg: 2000 }), TARGETS_1800).metrics.salt.pass, false);
  assert.equal(rules.evaluateDay(dayWith({ na_mg: 1960 }), TARGETS_1800).metrics.salt.pass, true);
});

// ================= R-004 蔬果 =================
test('R-004 蔬果：蔬菜 320g（300–500 内）+ 水果 230g（200–350 内）达标', () => {
  const ev = rules.evaluateDay(dayWith({ veg_g: 320, fruit_g: 230 }), TARGETS_1800);
  const vf = ev.metrics.vegFruit;
  assert.equal(vf.veg.pass, true);
  assert.equal(vf.fruit.pass, true);
  assert.equal(vf.pass, true);
  assert.equal(vf.grams, 550);
});

test('R-004 蔬果：蔬菜 260g（原型周报 260g 日均值示例）不达标', () => {
  const ev = rules.evaluateDay(dayWith({ veg_g: 260 }), TARGETS_1800);
  assert.equal(ev.metrics.vegFruit.veg.pass, false);
  assert.equal(ev.metrics.vegFruit.pass, false);
});

test('R-004 水果：120g 不足 200g 下限不达标；蔬菜超 500g 出区间不达标', () => {
  const ev = rules.evaluateDay(dayWith({ veg_g: 520, fruit_g: 120 }), TARGETS_1800);
  assert.equal(ev.metrics.vegFruit.veg.pass, false);
  assert.equal(ev.metrics.vegFruit.fruit.pass, false);
});

// ================= R-005 拍了就是吃了 =================
test('R-005 待补餐：照片在内容未填 → 记录天成立、热量未知为 null（不显示 0）', () => {
  const ev = rules.evaluateDay([meal({ meal_id: 'm-pending', status: '待补', items: [] })], TARGETS_1800);
  assert.equal(ev.recorded, true);
  assert.equal(ev.metrics.energy.value, null);
  assert.equal(ev.metrics.energy.pass, null);
  assert.deepEqual(ev.metrics.energy.trace.pending_meal_ids, ['m-pending']);
});

test('R-005 没拍到的不猜：无记录天不计入周期均值（不算 0）', () => {
  const period = [
    ...dayWith({ kcal: 1710 }).map((m) => Object.assign(m, { date: '2026-10-12' })),
    ...dayWith({ kcal: 2070 }).map((m) => Object.assign(m, { date: '2026-10-14' })),
    // 10-13 无记录
  ];
  const ev = rules.evaluatePeriod(period, TARGETS_1800, { days_total: 7 });
  assert.equal(ev.days.recorded, 2);
  assert.equal(ev.days.total, 7);
  assert.equal(ev.metrics.energy.mean, 1890); // (1710+2070)/2，缺天不按 0 拉低
  assert.equal(ev.metrics.energy.pass_days, 1);
});

// ================= R-006 误差披露 =================
test('R-006：已校对占比 + 误差区间（21 餐 → 周均值 ±6% 锚点）', () => {
  const meals = [];
  for (let d = 0; d < 7; d++) {
    const its = [
      item({ verified: d === 0 }), // 7 项里 1 项校对
      item(),
      item(),
    ];
    meals.push(meal({ items: its, date: '2026-10-1' + d }));
  }
  const ev = rules.evaluatePeriod(meals, TARGETS_1800, { days_total: 7 });
  assert.equal(ev.err.total_items, 21);
  assert.equal(ev.err.checked_items, 1);
  assert.equal(ev.err.checked_ratio, Math.round((1 / 21) * 1000) / 1000);
  assert.equal(ev.err.band_pct, 6); // clamp(round(25/√21)=5.5→6? 25/4.58=5.46→round=5→clamp→6)
  assert.match(ev.err.note, /21 项中 1 项经校对/);
});

test('R-006：单日 2 项 → 区间收敛弱（25/√2≈18%），1 项 → ±25%', () => {
  const one = rules.evaluateDay([meal({ items: [item()] })], TARGETS_1800);
  assert.equal(one.err.band_pct, 25);
  const two = rules.evaluateDay([meal({ items: [item(), item()] })], TARGETS_1800);
  assert.equal(two.err.band_pct, 18); // round(25/1.414)=18
});

// ================= trace：每个数字可回溯到餐（M2 验收项） =================
test('trace 存在性：四大指标的每个数字都能回溯到 meal_id/item_id', () => {
  const meals = dayWith({ kcal: 1800, na_mg: 2000, veg_g: 350, fruit_g: 250, protein_g: 60, items: 3 });
  const ev = rules.evaluateDay(meals, TARGETS_1800);
  const mid = meals[0].meal_id;

  const e = ev.metrics.energy;
  // 3 个供能 item + 蔬菜 + 水果（蔬果 item 的 kcal=0 也入 trace：每个数字可回溯）
  assert.ok(Array.isArray(e.trace.items) && e.trace.items.length === 5);
  for (const t of e.trace.items) {
    assert.equal(t.meal_id, mid);
    assert.ok(t.item_id);
    assert.ok(typeof t.dish === 'string');
    assert.ok(Number.isFinite(t.kcal));
  }
  // trace 求和 = 指标值（可复算）
  const sumKcal = e.trace.items.reduce((s, t) => s + t.kcal, 0);
  assert.ok(Math.abs(sumKcal - e.value) < 0.5);

  const s = ev.metrics.salt;
  assert.ok(s.trace.items.length >= 3);
  const sumNa = s.trace.items.reduce((acc, t) => acc + t.na_mg, 0);
  assert.ok(Math.abs(sumNa - s.na_mg) < 0.5); // 指标值四舍五入到 0.1mg 内可复算

  const p = ev.metrics.protein;
  assert.ok(p.trace.items.length >= 3);

  const vf = ev.metrics.vegFruit;
  assert.ok(vf.veg.trace.items.length === 1);
  assert.equal(vf.veg.trace.items[0].dish, '清炒时蔬');
  assert.equal(vf.fruit.trace.items[0].dish, '苹果');
});

test('trace 周期层：每日 trace 带日期与 meal_ids，均值可复算', () => {
  const d1 = dayWith({ kcal: 1620, na_mg: 1000 });
  const d2 = dayWith({ kcal: 1980, na_mg: 3000 });
  const period = [
    ...d1.map((m) => Object.assign(m, { date: '2026-10-12' })),
    ...d2.map((m) => Object.assign(m, { date: '2026-10-13' })),
  ];
  const ev = rules.evaluatePeriod(period, TARGETS_1800, { days_total: 7 });
  const days = ev.metrics.energy.trace.days;
  assert.equal(days.length, 2);
  assert.deepEqual(
    days.map((d) => d.date),
    ['2026-10-12', '2026-10-13']
  );
  for (const d of days) {
    assert.ok(Array.isArray(d.meal_ids) && d.meal_ids.length >= 1);
    assert.ok(Number.isFinite(d.value));
  }
  assert.equal(ev.metrics.energy.mean, 1800);
  assert.equal(ev.metrics.salt.over_days, 1); // d2: 3000mg → 7.5g 超
});

// ================= dayAlerts（today 用） =================
test('dayAlerts：盐超 5g 与待补餐都会出提醒，正常日不误报', () => {
  const over = rules.evaluateDay(dayWith({ na_mg: 2320 }), TARGETS_1800);
  const alerts = rules.dayAlerts(over, TARGETS_1800);
  assert.ok(alerts.some((a) => a.rule === 'R-003' && a.level === 'warn'));

  const okDay = rules.evaluateDay(dayWith({ kcal: 1710, na_mg: 1500, veg_g: 350, fruit_g: 250 }), TARGETS_1800);
  assert.equal(rules.dayAlerts(okDay, TARGETS_1800).length, 0);
});

// ================= 盐折算 helper =================
test('盐折算公式：salt_g = na_mg × 2.5 / 1000（对齐「盐（按钠折算）」口径）', () => {
  assert.equal(nutrition.salt_g_from_na_mg(2320), 5.8);
  assert.equal(nutrition.salt_g_from_na_mg(1720), 4.3);
  assert.equal(nutrition.salt_g_from_na_mg(2000), 5);
  assert.equal(nutrition.salt_g_from_na_mg(null), null);
});

// ================= evaluatePeriod 表达层别名（compose 模板与报告页消费） =================
test('evaluatePeriod 表达层别名：mean_g/target 字段供 compose 模板与报告页消费', () => {
  const period = [
    ...dayWith({ kcal: 1710, protein_g: 60, na_mg: 1720, veg_g: 350, fruit_g: 250 }).map(
      (m) => Object.assign(m, { date: '2026-10-12' })
    ),
    ...dayWith({ kcal: 1980, protein_g: 55, na_mg: 1500, veg_g: 300, fruit_g: 200 }).map(
      (m) => Object.assign(m, { date: '2026-10-13' })
    ),
  ];
  const ev = rules.evaluatePeriod(period, TARGETS_1800, { days_total: 7 });
  const m = ev.metrics;

  // energy.target = 传入的 targets.kcal（1800 档位）
  assert.equal(m.energy.target, 1800);

  // mean_g 同值别名：与 mean 严格相等、非 undefined、有真数字（均值有值别名才有意义）
  assert.equal(m.protein.mean_g, m.protein.mean); // (60+55)/2 = 57.5
  assert.equal(m.salt.mean_g, m.salt.mean); // (4.3+3.75)/2 → round1 → 4.0
  assert.equal(m.vegFruit.mean_g, m.vegFruit.mean); // (600+500)/2 = 550
  assert.ok(Number.isFinite(m.protein.mean_g));
  assert.ok(Number.isFinite(m.salt.mean_g));
  assert.ok(Number.isFinite(m.vegFruit.mean_g));

  // 未传 targets → normTargets 兜底 DEFAULT_TARGETS.kcal = 1800（rules.js §默认目标）
  const evNoTargets = rules.evaluatePeriod(period, null, { days_total: 7 });
  assert.equal(evNoTargets.metrics.energy.target, 1800);
});
