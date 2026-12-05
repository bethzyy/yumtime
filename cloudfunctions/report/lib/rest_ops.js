/**
 * rest_ops.js —— 「今天放假」纯函数（v0.7 §12④ · relax 章节）
 * 全部纯函数、零 wx-server-sdk 依赖（顶层 require 裸 Node 可测，风格同 feed_ops.js）。
 * 口径正本：product-design-v0.7.html §12（2026-10-25 拍板）
 *   - 放假 = 今天不记录、不算断、不提醒（alerts 置空由 today 函数负责）
 *   - rest_days 只存 'YYYY-MM-DD'；日期固定云端算今天，不收外部 date（防注入历史）
 *   - 陪伴计数/餐数计数本就断签不清零，放假是把这个事实变成显式 affordance
 * 日期口径：todayKey 与 today/index.js 的 localDateStr(ts, tzMin) 同式
 *   （new Date(ts + tzMin*60000).toISOString().slice(0,10)）。两处必须同步改。
 */
'use strict';

const REST_DAYS_MAX = 400; // 有界：超上限丢最旧（一年至多 365 天，400 已留余量）

/** todayKey(nowMs?, tzOffsetMinutes=480) → 'YYYY-MM-DD' 本地日（tz 可为负，480=UTC+8 与 today 函数缺省一致） */
function todayKey(nowMs, tzOffsetMinutes) {
  const now = nowMs === undefined ? Date.now() : nowMs;
  const tz = Number.isFinite(tzOffsetMinutes) ? tzOffsetMinutes : 480;
  return new Date(now + tz * 60000).toISOString().slice(0, 10);
}

/** isRest(restDays, key) → boolean（restDays 非数组 / key 非字符串一律 false，容错不抛） */
function isRest(restDays, key) {
  if (!Array.isArray(restDays) || typeof key !== 'string') return false;
  return restDays.indexOf(key) !== -1;
}

/**
 * toggleRest(restDays, key, on) → 新数组（不可变风格，永不改入参）
 *   on=true  去重后尾部添加（今天只会比既有条目新，尾部=最新）
 *   on=false 过滤移除（key 不在也安全，返回等值新数组）
 *   超过 REST_DAYS_MAX 条时丢最旧（数组头部）保持有界
 */
function toggleRest(restDays, key, on) {
  const base = Array.isArray(restDays) ? restDays.filter((d) => typeof d === 'string') : [];
  if (typeof key !== 'string') return base.slice();
  if (on) {
    const next = base.filter((d) => d !== key);
    next.push(key);
    return next.length > REST_DAYS_MAX ? next.slice(next.length - REST_DAYS_MAX) : next;
  }
  return base.filter((d) => d !== key);
}

module.exports = { REST_DAYS_MAX, todayKey, isRest, toggleRest };
