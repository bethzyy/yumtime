/**
 * sec_callback —— 微信 mediaCheckAsync 推送接收（契约 §5 sec_callback）
 * 事件：图片安检异步结果回执（wxa_media_check），body 里有 trace_id + suggest。
 * 流程：parse.parseSecEvent 解析 → feeds 按 sec_trace_id 对账
 *   → suggest='pass' 且卡仍 pending → status='pass'
 *   → 'risky'（含 review 归一）→ status='reject' + reject_reason='sec'
 *   → 匹配不到/格式怪/卡已不在 pending（已撤回）→ ops_log 记原样（截断 2000 字）
 * 纪律：
 *   - 这是微信服务器推送，没有用户身份——不做 getOpenid 门禁；
 *   - 永远返回 {ok:true}（微信推送要求 2xx 风格回执，抛错会招重推）；
 *   - 该函数无法本地真测：解析逻辑全部在 ./parse.js（纯函数，tests 直测）。
 */
'use strict';

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const dbm = require('./lib/db');
const parse = require('./parse');

async function writeLog(entry) {
  try {
    await dbm.collection('ops_log').add({ data: Object.assign({ ran_at: Date.now() }, entry) });
  } catch (e) {
    /* 日志失败不影响 2xx 回执 */
  }
}

function truncatePayload(v) {
  try {
    return JSON.stringify(v).slice(0, 2000);
  } catch (e) {
    return String(v).slice(0, 2000);
  }
}

exports.main = async (event) => {
  try {
    const parsed = parse.parseSecEvent(event);

    // ---- 格式怪/拼不出 {trace_id, suggest} → 记原样转人工 ----
    if (!parsed) {
      await writeLog({ action: 'sec_callback_unknown', payload: truncatePayload(event) });
      return { ok: true };
    }

    // ---- feeds 按 sec_trace_id 对账（读集合必须 try/catch） ----
    let feed = null;
    try {
      const r = await dbm
        .collection('feeds')
        .where({ sec_trace_id: parsed.trace_id })
        .limit(1)
        .get();
      feed = (r.data && r.data[0]) || null;
    } catch (e) {
      feed = null;
    }
    if (!feed) {
      await writeLog({
        action: 'sec_callback_miss',
        trace_id: parsed.trace_id,
        suggest: parsed.suggest,
        payload: truncatePayload(event),
      });
      return { ok: true };
    }

    // ---- 卡已不在 pending（用户已撤回/已被举报下架）→ 不复活，记 stale ----
    if (feed.status !== 'pending') {
      await writeLog({
        action: 'sec_callback_stale',
        feed_id: feed._id,
        trace_id: parsed.trace_id,
        suggest: parsed.suggest,
        feed_status: feed.status,
      });
      return { ok: true };
    }

    if (parsed.suggest === 'pass') {
      await dbm
        .collection('feeds')
        .doc(feed._id)
        .update({ data: { status: 'pass', reject_reason: null, updated_at: Date.now() } });
    } else {
      // 'risky'（review 已归一）：不进广场，本人可见原因可申诉
      await dbm
        .collection('feeds')
        .doc(feed._id)
        .update({
          data: { status: 'reject', reject_reason: 'sec', updated_at: Date.now() },
        });
    }
    await writeLog({
      action: 'sec_callback',
      feed_id: feed._id,
      trace_id: parsed.trace_id,
      suggest: parsed.suggest,
    });
  } catch (e) {
    // 任何异常只记日志，回执仍是 2xx 风格（抛错微信会重推，处理不了的重推也没用）
    await writeLog({
      action: 'sec_callback_error',
      error: String((e && e.message) || e).slice(0, 300),
      payload: truncatePayload(event),
    });
  }
  return { ok: true };
};
