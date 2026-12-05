/**
 * ai_check.js —— AI 实拍鉴别（v0.6 实拍门第三重：AI 生成图/翻拍屏检测）
 * brain 层（lib/brain）只有 identify/compose 两个成品 prompt，判别式提问是 publish 专属，
 * 这里复用 brain 的 provider 表 + resolveProviderName + repairJSON + 密钥纪律（env 只读不硬编码），
 * 自带最小 https transport（与 brain.httpRequest 同款实现，brain 未导出它）。
 * parseAIVerdict 是纯函数，tests/feed_fns.test.js 直测；网络调用支持 transport 注入（单测不联网）。
 */
'use strict';

const https = require('https');

// 双路 require：部署态走 lib/，本地/单测回落 _shared 源目录
let brain;
try {
  brain = require('./lib/brain');
} catch (e) {
  brain = require('../_shared/brain');
}

// 判别式提问（契约 §5 publish 第 6 步）：只要 JSON verdict，不给散文
const AI_CHECK_PROMPT = [
  '这是用户想发布到公开「晒卡广场」的一张食物照片。请鉴别照片真伪：',
  '- 真实手机/相机实拍的食物照片 → verdict 用 "real"；',
  '- AI 生成图、CG 渲染图、或对着屏幕/显示器的翻拍（摩尔纹、屏幕边框、像素网格、玻璃反光）→ verdict 用 "fake"。',
  '只输出 JSON，不要 markdown、不要多余文字：',
  '{"verdict":"real 或 fake","reason":"不超过 30 字的判断依据"}',
].join('\n');

const AI_TIMEOUT_MS = 15000; // 单次尝试 15s：publish 60s 总预算里给安检留余量；超时走 trial/strict 降级

// ---------- 最小 https transport（OpenAI 兼容 chat/completions） ----------
function httpRequest(urlStr, { headers, body, timeoutMs }) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(urlStr);
    } catch (e) {
      return reject(new brain.BrainError('provider url invalid'));
    }
    const payload = JSON.stringify(body);
    const req = https.request(
      {
        hostname: url.hostname,
        port: url.port || 443,
        path: url.pathname + url.search,
        method: 'POST',
        headers: Object.assign(
          { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
          headers || {}
        ),
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') })
        );
      }
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => reject(e));
    req.write(payload);
    req.end();
  });
}

// ---------- 输出解析（纯函数） ----------
/**
 * parseAIVerdict(text) → {verdict:'real'|'fake', reason} | {verdict:null, error}
 * 容错链复用 brain.repairJSON（剥围栏 → JSON.parse → 剥尾逗号重试）；
 * verdict 大小写/首尾空白归一；嵌套 {result:{verdict}} 也认；认不出 → verdict:null（调用方走降级）。
 */
function parseAIVerdict(text) {
  const r = brain.repairJSON(text);
  if (!r.ok) return { verdict: null, error: 'unparsed: ' + String(r.error || '') };
  const d = r.data;
  let v = '';
  if (d && typeof d.verdict === 'string') v = d.verdict;
  else if (d && d.result && typeof d.result.verdict === 'string') v = d.result.verdict;
  const norm = v.trim().toLowerCase();
  if (norm === 'real' || norm === 'fake') {
    const reason = d && typeof d.reason === 'string' ? d.reason.slice(0, 60) : '';
    return { verdict: norm, reason };
  }
  return { verdict: null, error: 'verdict missing or unrecognized' };
}

// ---------- 主调用 ----------
/**
 * checkRealPhoto(imageBase64, opts) → {verdict:'real'|'fake', reason, provider, model}
 *   opts: { providerName?, getActiveProviderName?, transport?, timeoutMs? }（与 brain.identify 同款注入位）
 * - mock provider（echo，本地/单测/无 key）→ verdict 'real'（不联网，provider 字段如实标记）；
 * - 网络失败/超时/解析失败 → throw BrainError（index.js 捕获后交 flow.decideStatus 走 trial/strict 降级）。
 */
async function checkRealPhoto(imageBase64, opts) {
  const o = opts || {};
  if (typeof imageBase64 !== 'string' || imageBase64.length < 8) {
    throw new brain.BrainError('imageBase64 required');
  }
  const providerName = await brain.resolveProviderName(o);
  const def = brain.providers[providerName];
  if (def.mock) {
    // echo：本地/单测环境无真实鉴别能力，按「未检出问题」放行并如实标注——线上 config/brains 已切 glm_46v
    return { verdict: 'real', reason: 'mock 环境未做真实鉴别', provider: providerName, model: 'mock' };
  }
  const messages = [
    {
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + imageBase64 } },
        { type: 'text', text: AI_CHECK_PROMPT },
      ],
    },
  ];
  const send = o.transport || httpRequest;
  const headers = { Authorization: 'Bearer ' + String(process.env[def.keyEnv] || '') };
  const res = await send(def.url, {
    headers,
    body: { model: def.model, messages, temperature: 0.1, max_tokens: 256 },
    timeoutMs: o.timeoutMs || AI_TIMEOUT_MS,
  });
  if (res.status !== 200) {
    throw new brain.BrainError(
      'ai_check http ' + res.status + ': ' + String(res.text || '').slice(0, 200)
    );
  }
  let respJson;
  try {
    respJson = JSON.parse(res.text);
  } catch (e) {
    throw new brain.BrainError('ai_check response not JSON');
  }
  // content 抽取（与 brain.extractContent 同款：string 或多段数组）
  const c = respJson && respJson.choices && respJson.choices[0];
  const m = c && c.message;
  let raw = '';
  if (m && typeof m.content === 'string') raw = m.content;
  else if (m && Array.isArray(m.content)) {
    raw = m.content.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('');
  }
  const parsed = parseAIVerdict(raw);
  if (!parsed.verdict) {
    throw new brain.BrainError('ai_check 输出解析失败: ' + (parsed.error || ''));
  }
  return { verdict: parsed.verdict, reason: parsed.reason, provider: providerName, model: def.model };
}

module.exports = { AI_CHECK_PROMPT, AI_TIMEOUT_MS, parseAIVerdict, checkRealPhoto };
