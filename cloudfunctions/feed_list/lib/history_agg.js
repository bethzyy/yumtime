/**
 * history_agg.js —— 历史页真数据聚合纯逻辑（v1.1.1 去演示化）
 * 输入 meals/meal_items 原始文档，输出月视图/年视图/当天卡/近 7 天折盐 spark 的数据形状。
 * 零 I/O、零 wx-server-sdk 依赖（顶层 require 裸 Node 可测）；I/O 一律留在云函数 index.js。
 * 口径与 rules.js 同源：
 *   - 每项热量 = nutrients.kcal（未知不计，日合计未知 → null，不显示 0，R18）
 *   - 每日盐 = Σna_mg → salt_g_from_na_mg 折算；warn = 已知且 ≥ 限值（rules「pass = < limit」的补集）
 */
'use strict';

const { salt_g_from_na_mg } = require('./nutrition');

function round1(v) { return Math.round(v * 10) / 10; }
function round2(v) { return Math.round(v * 100) / 100; }

/**
 * aggregateDays(meals, itemsByMeal, saltLimit) → days{'YYYY-MM-DD': {n, snacks, kcal, salt, warn}}
 * meals: [{_id, date, meal_type}]（date=本地日字符串）
 * itemsByMeal: {mealId: [item]}（item.nutrients.{kcal, na_mg} 可空）
 */
function aggregateDays(meals, itemsByMeal, saltLimit) {
  const limit = Number.isFinite(saltLimit) && saltLimit > 0 ? saltLimit : 5;
  const acc = {};
  for (const m of meals || []) {
    if (!m || !m.date) continue;
    const c = acc[m.date] || (acc[m.date] = { n: 0, snacks: 0, kcal: 0, kcalKnown: false, na: 0, naKnown: false });
    c.n += 1;
    if (m.meal_type === '加餐') c.snacks += 1;
    for (const it of (itemsByMeal || {})[m._id] || []) {
      const nu = it && it.nutrients;
      if (nu && Number.isFinite(nu.kcal)) { c.kcal += nu.kcal; c.kcalKnown = true; }
      if (nu && Number.isFinite(nu.na_mg)) { c.na += nu.na_mg; c.naKnown = true; }
    }
  }
  const days = {};
  for (const key of Object.keys(acc)) {
    const c = acc[key];
    days[key] = {
      n: c.n,
      snacks: c.snacks,
      kcal: c.kcalKnown ? round1(c.kcal) : null,
      salt: c.naKnown ? round2(salt_g_from_na_mg(c.na)) : null,
      warn: c.naKnown ? salt_g_from_na_mg(c.na) >= limit : false,
    };
  }
  return days;
}

/** addDaysStr('2026-10-25', -6) → '2026-10-19'（UTC 日算术，与前端本地日串同形） */
function addDaysStr(dateStr, n) {
  const p = dateStr.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
}

/**
 * buildSpark(days, endDateStr, saltLimit) → {pcts:[7], warnN, has}
 * 近 7 天折盐柱：pct = min(100, salt/limit*100)（四舍五入），无记录日 = 0；
 * has = 窗口内至少一天有盐数据（全空 → 前端整段不渲染，不摆假柱）。
 */
function buildSpark(days, endDateStr, saltLimit) {
  const limit = Number.isFinite(saltLimit) && saltLimit > 0 ? saltLimit : 5;
  const pcts = [];
  let warnN = 0;
  let has = false;
  for (let i = 6; i >= 0; i--) {
    const d = days[addDaysStr(endDateStr, -i)];
    if (!d || d.salt == null) { pcts.push(0); continue; }
    has = true;
    pcts.push(Math.min(100, Math.round((d.salt / limit) * 100)));
    if (d.warn) warnN += 1;
  }
  return { pcts, warnN, has };
}

/**
 * buildYearView(days, y, nowStr) → {months:[{m,state,days,warn}], total}
 * state: 'ok'（有记录）| 'none'（无记录的过去月）| 'future'（未到的月）
 */
function buildYearView(days, y, nowStr) {
  const nowY = Number(nowStr.slice(0, 4));
  const nowM = Number(nowStr.slice(5, 7));
  const months = [];
  let total = 0;
  for (let m = 1; m <= 12; m++) {
    const prefix = y + '-' + (m < 10 ? '0' : '') + m;
    let dCount = 0;
    let wCount = 0;
    for (const key of Object.keys(days)) {
      if (key.indexOf(prefix) === 0) {
        dCount += 1;
        if (days[key].warn) wCount += 1;
      }
    }
    const future = y > nowY || (y === nowY && m > nowM);
    if (dCount) total += dCount;
    months.push({ m, state: future ? 'future' : (dCount ? 'ok' : 'none'), days: dCount, warn: wCount });
  }
  return { months, total };
}

module.exports = { aggregateDays, buildSpark, buildYearView, addDaysStr };
