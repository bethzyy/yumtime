/**
 * parse.js —— 微信 mediaCheckAsync 推送防御性解析（纯函数，tests/feed_fns.test.js 直测）
 * 推送形状各版本不一（契约 §5 sec_callback：顶层找不到就浅找一层）：
 *   A 官方 wxa_media_check：{ Event:'wxa_media_check', trace_id, version:2,
 *       detail:[{ strategy:'content_model', errcode:0, suggest:'risky', label, prob }] }  ← detail 是数组
 *   B { trace_id, result:{ suggest:'pass', label } }
 *   C { traceId, suggest:'pass' }（camelCase 变体）
 * 规则：
 *   - trace_id 只认顶层 trace_id/traceId/TraceId 键（非空字符串）；
 *   - suggest 顶层 + 浅一层找（对象收 .suggest；数组逐元素下钻——detail 数组任一 non-pass 即按 non-pass 算，最坏者胜）；
 *   - 'review' 归一 'risky'（保守侧：人工复审期间不公开）；
 *   - 有值但都不认识（如 'error'）→ 拼不出完整对 → null，调用方记原样日志转人工；
 *   - event 为 JSON 字符串时先 parse（有的推送网关给字符串体）。
 * 返回 {trace_id, suggest:'pass'|'risky'} | null。
 */
'use strict';

const TRACE_KEYS = ['trace_id', 'traceId', 'TraceId'];
const SUGGEST_BAD = { risky: true, review: true };

function findTraceId(event) {
  for (const k of TRACE_KEYS) {
    const v = event[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

/** 收集一个值里（对象/数组，一层半深）的所有 suggest 字符串 */
function collectSuggests(value, out) {
  if (Array.isArray(value)) {
    for (const el of value) collectSuggests(el, out);
    return;
  }
  if (value && typeof value === 'object') {
    const s = value.suggest;
    if (typeof s === 'string' && s.trim()) out.push(s.trim().toLowerCase());
  }
}

function findSuggest(event) {
  const found = [];
  if (typeof event.suggest === 'string' && event.suggest.trim()) {
    found.push(event.suggest.trim().toLowerCase());
  }
  for (const k of Object.keys(event)) {
    const v = event[k];
    if (v && typeof v === 'object') collectSuggests(v, found); // 浅找一层（数组元素再下钻一层）
  }
  if (!found.length) return null;
  if (found.some((s) => SUGGEST_BAD[s])) return 'risky'; // 最坏者胜：任一 risky/review 即不通过
  if (found.some((s) => s === 'pass')) return 'pass';
  return null; // 有值但都不认识 → 无法裁决
}

function parseSecEvent(event) {
  let ev = event;
  if (typeof ev === 'string') {
    try {
      ev = JSON.parse(ev);
    } catch (e) {
      return null;
    }
  }
  if (!ev || typeof ev !== 'object' || Array.isArray(ev)) return null;
  const trace_id = findTraceId(ev);
  const suggest = findSuggest(ev);
  if (!trace_id || !suggest) return null;
  return { trace_id, suggest };
}

module.exports = { parseSecEvent };
