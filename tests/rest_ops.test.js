/**
 * rest_ops.test.js —— 「今天放假」纯函数单测（v0.7 §12④）
 * 口径：product-design-v0.7.html §12（rest_days='YYYY-MM-DD' 列表 / 去重添加 / 有界 400 / 非数组容错）
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ops = require('../cloudfunctions/_shared/rest_ops');

// ================= todayKey（本地日口径，须与 today/index.js localDateStr 同式） =================
test('todayKey：UTC 16:30 + 8h = 次日（与 today/index.js localDateStr 同式）', () => {
  const ms = Date.UTC(2026, 9, 24, 16, 30); // 2026-10-24T16:30Z
  assert.equal(ops.todayKey(ms, 480), '2026-10-25');
  // 口径公式本身（两处必须同步改，见 rest_ops.js 头注）
  assert.equal(new Date(ms + 480 * 60000).toISOString().slice(0, 10), '2026-10-25');
});

test('todayKey：UTC+8 午夜边界（15:59Z=当天 / 16:00Z=次日）；负偏移 UTC-5 回退一天', () => {
  assert.equal(ops.todayKey(Date.UTC(2026, 9, 24, 15, 59), 480), '2026-10-24');
  assert.equal(ops.todayKey(Date.UTC(2026, 9, 24, 16, 0), 480), '2026-10-25');
  assert.equal(ops.todayKey(Date.UTC(2026, 9, 24, 2, 0), -300), '2026-10-23');
});

test('todayKey：tz 缺省=480；now 缺省=当前时间（形状合法）', () => {
  assert.equal(ops.todayKey(Date.UTC(2026, 9, 24, 16, 30)), '2026-10-25');
  assert.match(ops.todayKey(), /^\d{4}-\d{2}-\d{2}$/);
});

// ================= isRest =================
test('isRest：命中 / 未命中 / 空数组', () => {
  assert.equal(ops.isRest(['2026-10-25'], '2026-10-25'), true);
  assert.equal(ops.isRest(['2026-10-24'], '2026-10-25'), false);
  assert.equal(ops.isRest([], '2026-10-25'), false);
});

test('isRest：非数组 restDays / 非字符串 key 一律容错为 false（不抛）', () => {
  assert.equal(ops.isRest(null, '2026-10-25'), false);
  assert.equal(ops.isRest(undefined, '2026-10-25'), false);
  assert.equal(ops.isRest('2026-10-25', '2026-10-25'), false); // 字符串不是数组
  assert.equal(ops.isRest({}, '2026-10-25'), false);
  assert.equal(ops.isRest(['2026-10-25'], null), false);
  assert.equal(ops.isRest(['2026-10-25'], 20261025), false);
});

// ================= toggleRest =================
test('toggleRest：空数组 on=true → [今天]；重复 toggle 同日 → 去重', () => {
  assert.deepEqual(ops.toggleRest([], '2026-10-25', true), ['2026-10-25']);
  const once = ops.toggleRest([], '2026-10-25', true);
  assert.deepEqual(ops.toggleRest(once, '2026-10-25', true), ['2026-10-25']);
});

test('toggleRest：on=false 移除已有；移除不存在的 key → 等值新数组不炸', () => {
  assert.deepEqual(ops.toggleRest(['2026-10-24', '2026-10-25'], '2026-10-25', false), ['2026-10-24']);
  const src = ['2026-10-24'];
  const out = ops.toggleRest(src, '2026-12-31', false);
  assert.deepEqual(out, ['2026-10-24']);
  assert.notEqual(out, src); // 仍返回新数组（不可变风格）
});

test('toggleRest：不可变 —— 入参永不被改', () => {
  const src = ['2026-10-24'];
  ops.toggleRest(src, '2026-10-25', true);
  ops.toggleRest(src, '2026-10-24', false);
  assert.deepEqual(src, ['2026-10-24']);
});

test('toggleRest：上限 400 —— 满 400 再加 → 丢最旧，长度恒 ≤400', () => {
  // 造 2024-01-01 起连续 400 天（含 2024 闰年，日期串天然字典序=时间序）
  const days = [];
  let d = new Date(Date.UTC(2024, 0, 1));
  for (let i = 0; i < 400; i++) {
    days.push(d.toISOString().slice(0, 10));
    d = new Date(d.getTime() + 86400000);
  }
  const out = ops.toggleRest(days, '2026-10-25', true);
  assert.equal(out.length, ops.REST_DAYS_MAX); // 401 → 裁回 400
  assert.equal(out[0], days[1]); // 最旧一条（2024-01-01）被丢
  assert.equal(out[out.length - 1], '2026-10-25'); // 新增的在尾部
  assert.ok(!out.includes(days[0]));
  // 未超限时不动刀
  const keep = ops.toggleRest(days.slice(0, 399), '2026-10-25', true);
  assert.equal(keep.length, 400);
});

test('toggleRest：非数组入参容错为空数组起步（与 isRest 非数组=false 口径闭环）', () => {
  assert.deepEqual(ops.toggleRest(null, '2026-10-25', true), ['2026-10-25']);
  assert.deepEqual(ops.toggleRest(undefined, '2026-10-25', false), []);
  assert.deepEqual(ops.toggleRest('2026-10-25', '2026-10-25', true), ['2026-10-25']);
});

test('toggleRest × isRest 闭环：放假 → true → 收假 → false', () => {
  let restDays = [];
  restDays = ops.toggleRest(restDays, '2026-10-25', true);
  assert.equal(ops.isRest(restDays, '2026-10-25'), true);
  assert.equal(ops.isRest(restDays, '2026-10-26'), false); // 只放今天，不放明天
  restDays = ops.toggleRest(restDays, '2026-10-25', false);
  assert.equal(ops.isRest(restDays, '2026-10-25'), false);
});
