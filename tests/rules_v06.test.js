/**
 * rules_v06.test.js —— v0.6 温度七件规则层单测（R-007 多样性 + 建议回头看）
 * 口径正本：product-design-v0.6.html §05（R-007：每天 ≥12 种 · 每周 ≥25 种，唯一「夸人」绿 bar）
 * fixture 数字取自设计稿 S4 周报示例：31 种/周 ✓ 指南 ≥25；19 种/周未达。
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../cloudfunctions/_shared/rules');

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
/** 造一周：每天 kindsPerDay 种菜，菜名全局唯一（d-k），周 distinct = 乘积 */
function weekWith(kindsPerDay, days, sharedNames) {
  const meals = [];
  for (let d = 0; d < days; d++) {
    const its = [];
    for (let k = 0; k < kindsPerDay; k++) {
      its.push(item({ dish: sharedNames ? `菜${k}` : `菜d${d}k${k}` }));
    }
    meals.push(meal({ date: `2026-10-1${d}`, items: its }));
  }
  return meals;
}

// ================= R-007 食物多样性 =================
test('R-007 单日：12 种整 → 达标（≥12）', () => {
  const its = [];
  for (let i = 0; i < 12; i++) its.push(item({ dish: '菜' + i }));
  const ev = rules.evaluateDay([meal({ items: its })], { kcal: 1800 });
  assert.equal(ev.metrics.diversity.rule, 'R-007');
  assert.equal(ev.metrics.diversity.kinds, 12);
  assert.equal(ev.metrics.diversity.pass, true);
  assert.equal(ev.metrics.diversity.positive, true);
});

test('R-007 单日：11 种 → 不达标但 positive（不亮红）', () => {
  const its = [];
  for (let i = 0; i < 11; i++) its.push(item({ dish: '菜' + i }));
  const ev = rules.evaluateDay([meal({ items: its })], { kcal: 1800 });
  assert.equal(ev.metrics.diversity.kinds, 11);
  assert.equal(ev.metrics.diversity.pass, false);
  assert.equal(ev.metrics.diversity.positive, true); // 正向规则标识永真
});

test('R-007 单日：同菜名重复 3 份只算 1 种', () => {
  const its = [item({ dish: '米饭' }), item({ dish: '米饭' }), item({ dish: '米饭' })];
  const ev = rules.evaluateDay([meal({ items: its })], { kcal: 1800 });
  assert.equal(ev.metrics.diversity.kinds, 1);
});

test('R-007 单日：空餐/无名菜 → kinds=null 不显示 0', () => {
  const ev = rules.evaluateDay([meal({ items: [item({ dish: '  ' })] })], { kcal: 1800 });
  assert.equal(ev.metrics.diversity.kinds, null);
  assert.equal(ev.metrics.diversity.pass, null);
});

test('R-007 周期：每天 5 种×5 天（日日不同菜）→ 25 种 ✓ 指南 ≥25', () => {
  const ev = rules.evaluatePeriod(weekWith(5, 5), { kcal: 1800 }, { days_total: 7 });
  assert.equal(ev.metrics.diversity.kinds, 25);
  assert.equal(ev.metrics.diversity.target, 25);
  assert.equal(ev.metrics.diversity.pass, true);
});

test('R-007 周期：跨日同名只算一次（5 种天天重复 → 5 种）', () => {
  const ev = rules.evaluatePeriod(weekWith(5, 5, true), { kcal: 1800 }, { days_total: 7 });
  assert.equal(ev.metrics.diversity.kinds, 5);
});

test('R-007 周期：每天 4 种×5 天 → 20 种未达 25', () => {
  const ev = rules.evaluatePeriod(weekWith(4, 5), { kcal: 1800 }, { days_total: 7 });
  assert.equal(ev.metrics.diversity.kinds, 20);
  assert.equal(ev.metrics.diversity.pass, false);
});

test('R-007 在 RULES 口径表里（文档同源）', () => {
  assert.match(rules.RULES['R-007'], /≥12 种/);
  assert.match(rules.RULES['R-007'], /≥25 种/);
  assert.match(rules.RULES['R-007'], /正向/);
});

// ================= pickFocusMetric（上周最该改的一件事） =================
function periodEvalWith(passDays) {
  // passDays: {salt, vegFruit, energy, protein} → 每指标 days_total=7
  const metrics = {};
  for (const k of ['salt', 'vegFruit', 'energy', 'protein']) {
    metrics[k] = { pass_days: passDays[k] || 0, days_total: 7 };
  }
  return { kind: 'period', metrics };
}

test('pickFocusMetric：盐 pass 率最低 → focus=salt', () => {
  const ev = periodEvalWith({ salt: 1, vegFruit: 2, energy: 5, protein: 3 });
  assert.equal(rules.pickFocusMetric(ev), 'salt');
});

test('pickFocusMetric：蔬果 0 天 vs 盐 0 天 → 盐优先（tie 按盐>蔬果>热量>蛋白）', () => {
  const ev = periodEvalWith({ salt: 0, vegFruit: 0, energy: 7, protein: 7 });
  assert.equal(rules.pickFocusMetric(ev), 'salt');
});

test('pickFocusMetric：无 metrics → null', () => {
  assert.equal(rules.pickFocusMetric(null), null);
  assert.equal(rules.pickFocusMetric({}), null);
});

// ================= lookback（建议回头看 · 纯规则复算） =================
test('lookback：上周蔬果 2 天 → 本周 4 天 → improved=true（设计稿 S4 示例：见效了 ✓）', () => {
  const prev = periodEvalWith({ salt: 3, vegFruit: 2, energy: 5, protein: 4 }); // 蔬果最差
  const curr = periodEvalWith({ salt: 3, vegFruit: 4, energy: 5, protein: 4 });
  const lb = rules.lookback(prev, curr);
  assert.equal(lb.focus, 'vegFruit');
  assert.equal(lb.prev_pass_days, 2);
  assert.equal(lb.curr_pass_days, 4);
  assert.equal(lb.improved, true);
});

test('lookback：持平 → improved=false（还差一点）', () => {
  const prev = periodEvalWith({ salt: 2, vegFruit: 3, energy: 5, protein: 4 });
  const curr = periodEvalWith({ salt: 2, vegFruit: 5, energy: 5, protein: 4 });
  const lb = rules.lookback(prev, curr);
  assert.equal(lb.focus, 'salt');
  assert.equal(lb.improved, false);
});

test('lookback：缺上期 → null（首周没有回头看）', () => {
  const curr = periodEvalWith({ salt: 2 });
  assert.equal(rules.lookback(null, curr), null);
  assert.equal(rules.lookback(undefined, curr), null);
});

// ================= 老口径零回归抽查（R-001~004 未被 v0.6 扩展破坏） =================
test('v0.6 扩展后老周期指标仍在（energy/salt/vegFruit 键不丢）', () => {
  const ev = rules.evaluatePeriod(weekWith(3, 3), { kcal: 1800 }, { days_total: 7 });
  for (const k of ['energy', 'protein', 'salt', 'vegFruit', 'diversity']) {
    assert.ok(ev.metrics[k], `metrics.${k} 应在场`);
  }
  assert.ok(ev.err && ev.err.rule === 'R-006');
});
