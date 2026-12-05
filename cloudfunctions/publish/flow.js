/**
 * flow.js —— publish 云函数纯决策逻辑（v0.6 实拍门 + trial/strict 降级）
 * 零 wx-server-sdk / 零网络 / 零 DB：tests/feed_fns.test.js 直接 require 本文件。
 * index.js 只做编排；能抽出来本地测的规则判断全部落在这（契约 §8：裸 Node 可跑）。
 * 决策口径（契约 §5 publish 第 5-7 步 + 指令降级细则）：
 *   - AI 鉴别 verdict='fake'  → 硬拒绝 'ai'（trial 也不豁免）
 *   - msgSecCheck 判违规      → 硬拒绝 'sec'（trial 只豁免「API 不可用」，不豁免违规内容）
 *   - strict 模式任一 fail    → reject（链路顺序取 reason：ai → sec）
 *   - trial 模式 API 报错     → 审计放行；mediaCheckAsync 成功仍走 pending 等回调
 */
'use strict';

// 双路 require：部署态走 lib/（scripts/sync_shared.py 批量同步），本地/单测回落 _shared 源目录
let feedOps;
try {
  feedOps = require('./lib/feed_ops');
} catch (e) {
  feedOps = require('../_shared/feed_ops');
}

// ---------- 分享版云存储路径 ----------
/** sharePath(openid, tsMs) → 'shares/<openid>/<ts>.jpg'（按人隔离命名空间，撤卡/审计好定位） */
function sharePath(openid, tsMs) {
  if (!openid || typeof openid !== 'string' || !Number.isFinite(tsMs)) return null;
  return 'shares/' + openid + '/' + Math.floor(tsMs) + '.jpg';
}

// ---------- jimp RGBA → 灰度（dHash 前置） ----------
/**
 * grayFromRGBA(data, w, h) → 0..255 灰度数组（长 w*h）。
 * data: jimp bitmap.data（RGBA 四字节/像素，长 w*h*4）；结果喂 feed_ops.dHashPixels(gray, 9, 8)。
 * 亮度公式 ITU-R BT.601：0.299R + 0.587G + 0.114B。
 */
function grayFromRGBA(data, w, h) {
  if (!data || data.length < w * h * 4) return null;
  const gray = new Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    gray[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }
  return gray;
}

// ---------- 幂等键构造 ----------
/**
 * dupFilter(openid, mealId) → 幂等查询基础条件 {openid+meal_id}（对齐契约 §2 复合索引）。
 * 「status≠withdrawn」的排除条件用 db command（_.neq），由 index.js 调用处补——纯函数不碰 SDK。
 * 非法输入 → null（调用方直接 E_INPUT）。
 */
function dupFilter(openid, mealId) {
  if (!openid || typeof openid !== 'string') return null;
  if (!mealId || typeof mealId !== 'string') return null;
  return { _openid: openid, meal_id: mealId };
}

// ---------- pHash 查重编排 ----------
/**
 * phashGate(hash, recentFeeds) → {dup, of?}。
 * recentFeeds: 近期 pass 卡文档数组（老卡可能没算出 phash，缺失的不参与比对）。
 * 内部走 feed_ops.phashDup（汉明距 ≤10 判搬运）。
 */
function phashGate(hash, recentFeeds) {
  const hashes = [];
  for (const f of recentFeeds || []) {
    if (f && typeof f.phash === 'string' && f.phash) hashes.push(f.phash);
  }
  return feedOps.phashDup(hash, hashes);
}

// ---------- trial/strict 安检决策（纯函数，单测主战场） ----------
/**
 * decideStatus(input, squareMode) → {status, reject_reason, sec_trace_id, audits}
 *   input.ai:     {verdict:'real'|'fake'|null, error?}   // null=解析失败/超时/没跑成
 *   input.msgSec: 'skip'（无 note）| 'pass' | 'risky'（内容违规）| 'api_error'
 *   input.media:  {ok:true, trace_id} | {ok:false, error?}
 *   squareMode:   'trial'（缺省）| 'strict'（config 集合 share 文档）
 * 返回：
 *   status        'pass' | 'pending' | 'reject'
 *   reject_reason 'ai' | 'sec' | null
 *   sec_trace_id  mediaCheckAsync 回执（pending 时必有）
 *   audits        trial 降级审计明细（['ai_check'|'msgSecCheck'|'mediaCheckAsync']，index.js 落 ops_log）
 */
function decideStatus(input, squareMode) {
  const ai = (input && input.ai) || {};
  const msgSec = (input && input.msgSec) || 'skip';
  const media = (input && input.media) || { ok: false };
  const trial = squareMode !== 'strict'; // 缺省 trial（契约 §2：文档不存在回 trial）
  const audits = [];

  // 1) AI 实拍鉴别判 fake：硬拒绝（trial 也拒——实拍门是信任姿态的地基）
  if (ai.verdict === 'fake') {
    return { status: 'reject', reject_reason: 'ai', sec_trace_id: null, audits };
  }
  // 2) note 内容安检判违规：硬拒绝（trial 只豁免 API 不可用，不豁免已判定的违规内容）
  if (msgSec === 'risky') {
    return { status: 'reject', reject_reason: 'sec', sec_trace_id: null, audits };
  }
  const aiErr = ai.verdict !== 'real'; // null/undefined = 没拿到结论（解析失败/超时/无 key）
  const mediaOk = !!(media && media.ok);
  const secApiErr = msgSec === 'api_error' || !mediaOk;
  // 3) strict：任一 fail → reject（链路顺序取 reason：ai → sec）
  if (!trial && (aiErr || secApiErr)) {
    return { status: 'reject', reject_reason: aiErr ? 'ai' : 'sec', sec_trace_id: null, audits };
  }
  // 4) trial：API 报错审计放行；mediaCheckAsync 成功的仍走 pending 等 sec_callback 终审
  if (aiErr) audits.push('ai_check');
  if (msgSec === 'api_error') audits.push('msgSecCheck');
  if (!mediaOk) audits.push('mediaCheckAsync');
  if (mediaOk) {
    return {
      status: 'pending',
      reject_reason: null,
      sec_trace_id: media.trace_id || null,
      audits,
    };
  }
  return { status: 'pass', reject_reason: null, sec_trace_id: null, audits };
}

module.exports = { sharePath, grayFromRGBA, dupFilter, phashGate, decideStatus };
