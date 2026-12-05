/**
 * feed_fns.test.js —— A1 分享云函数组纯逻辑单测（v0.6）
 * 覆盖：sec_callback 推送解析（几种真实推送形状 fixture）
 *      / publish trial-strict 降级决策（flow.decideStatus）
 *      / pHash 查重流程编排（flow.phashGate）
 *      / publish 幂等键与路径构造（flow.dupFilter/sharePath/grayFromRGBA）
 *      / AI 实拍鉴别输出解析与注入 transport 的调用链（ai_check）
 * 全部裸 Node 可跑（无 wx-server-sdk、无网络）——纯逻辑都在各函数目录的独立小模块里。
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const secParse = require('../cloudfunctions/sec_callback/parse');
const flow = require('../cloudfunctions/publish/flow');
const aiCheck = require('../cloudfunctions/publish/ai_check');
const feedOps = require('../cloudfunctions/_shared/feed_ops');

// ============================================================
// sec_callback 推送解析（parseSecEvent）
// ============================================================

// fixture A：官方 wxa_media_check 形状（detail 是数组）
function officialPush(suggest, trace) {
  return {
    ToUserName: 'gh_xxx',
    FromUserName: 'oPublisher',
    CreateTime: 1710000000,
    MsgType: 'event',
    Event: 'wxa_media_check',
    appid: 'wxfdfebe0e999bfce6',
    trace_id: trace || 'tr-001',
    version: 2,
    detail: [{ strategy: 'content_model', errcode: 0, suggest, label: 10001, prob: 90 }],
  };
}

test('parseSecEvent：官方形状 detail 数组 risky → {trace_id, risky}', () => {
  assert.deepEqual(secParse.parseSecEvent(officialPush('risky')), {
    trace_id: 'tr-001',
    suggest: 'risky',
  });
});

test('parseSecEvent：官方形状 detail 数组 pass', () => {
  assert.deepEqual(secParse.parseSecEvent(officialPush('pass', 'tr-002')), {
    trace_id: 'tr-002',
    suggest: 'pass',
  });
});

// fixture B：result 对象形状
test('parseSecEvent：{trace_id, result:{suggest}} 形状', () => {
  assert.deepEqual(
    secParse.parseSecEvent({ trace_id: 'tr-2', result: { suggest: 'pass', label: 100 } }),
    { trace_id: 'tr-2', suggest: 'pass' }
  );
});

// fixture C：camelCase + 顶层 suggest
test('parseSecEvent：camelCase traceId + 顶层 suggest', () => {
  assert.deepEqual(secParse.parseSecEvent({ traceId: 'tr-3', suggest: 'pass' }), {
    trace_id: 'tr-3',
    suggest: 'pass',
  });
});

test('parseSecEvent：review 归一 risky（保守侧：复审期间不公开）', () => {
  const r = secParse.parseSecEvent({ trace_id: 't', result: { suggest: 'review' } });
  assert.equal(r.suggest, 'risky');
});

test('parseSecEvent：detail 多元素任一 risky → risky（最坏者胜）', () => {
  const ev = { trace_id: 't', detail: [{ suggest: 'pass' }, { suggest: 'risky' }] };
  assert.equal(secParse.parseSecEvent(ev).suggest, 'risky');
});

test('parseSecEvent：JSON 字符串事件体也能解析', () => {
  assert.deepEqual(
    secParse.parseSecEvent('{"trace_id":"t9","result":{"suggest":"pass"}}'),
    { trace_id: 't9', suggest: 'pass' }
  );
});

test('parseSecEvent：缺 trace_id → null（走原样日志路径）', () => {
  assert.equal(secParse.parseSecEvent({ result: { suggest: 'pass' } }), null);
});

test('parseSecEvent：缺 suggest → null', () => {
  assert.equal(secParse.parseSecEvent({ trace_id: 't' }), null);
});

test('parseSecEvent：suggest 值不认识（如 error）→ null 转人工', () => {
  assert.equal(secParse.parseSecEvent({ trace_id: 't', result: { suggest: 'error' } }), null);
});

test('parseSecEvent：乱串 / null / 数组 → null', () => {
  assert.equal(secParse.parseSecEvent('not json'), null);
  assert.equal(secParse.parseSecEvent(null), null);
  assert.equal(secParse.parseSecEvent([1, 2]), null);
});

// ============================================================
// publish trial/strict 降级决策（flow.decideStatus）
// ============================================================
const AI_REAL = { verdict: 'real', reason: '实拍' };
const AI_FAKE = { verdict: 'fake', reason: 'AI 生成图' };
const AI_ERR = { verdict: null, error: 'timeout' };

test('decideStatus：AI fake → 硬拒绝 ai（trial 也拒，不受降级影响）', () => {
  assert.deepEqual(
    flow.decideStatus({ ai: AI_FAKE, msgSec: 'skip', media: { ok: true, trace_id: 'tr' } }, 'trial'),
    { status: 'reject', reject_reason: 'ai', sec_trace_id: null, audits: [] }
  );
  assert.deepEqual(
    flow.decideStatus({ ai: AI_FAKE, msgSec: 'pass', media: { ok: false } }, 'strict'),
    { status: 'reject', reject_reason: 'ai', sec_trace_id: null, audits: [] }
  );
});

test('decideStatus：全绿 + mediaCheck ok → pending 等 sec_callback', () => {
  assert.deepEqual(
    flow.decideStatus({ ai: AI_REAL, msgSec: 'pass', media: { ok: true, trace_id: 'tr1' } }, 'trial'),
    { status: 'pending', reject_reason: null, sec_trace_id: 'tr1', audits: [] }
  );
});

test('decideStatus：note 为空（msgSec skip）+ media ok → strict 也 pending', () => {
  const r = flow.decideStatus({ ai: AI_REAL, msgSec: 'skip', media: { ok: true, trace_id: 'tr' } }, 'strict');
  assert.equal(r.status, 'pending');
  assert.equal(r.sec_trace_id, 'tr');
});

test('decideStatus：msgSec 判违规 → 硬拒 sec（trial 只豁免 API 不可用，不豁免违规内容）', () => {
  assert.deepEqual(
    flow.decideStatus({ ai: AI_REAL, msgSec: 'risky', media: { ok: true, trace_id: 'tr' } }, 'trial'),
    { status: 'reject', reject_reason: 'sec', sec_trace_id: null, audits: [] }
  );
});

test('decideStatus：trial + 全部安检 API 挂 → 放行 pass + 审计', () => {
  const r = flow.decideStatus({ ai: AI_ERR, msgSec: 'api_error', media: { ok: false } }, 'trial');
  assert.equal(r.status, 'pass');
  assert.equal(r.reject_reason, null);
  assert.deepEqual(r.audits, ['ai_check', 'msgSecCheck', 'mediaCheckAsync']);
});

test('decideStatus：strict + AI 鉴别挂（超时/解析失败）→ reject ai', () => {
  const r = flow.decideStatus({ ai: AI_ERR, msgSec: 'pass', media: { ok: true, trace_id: 't' } }, 'strict');
  assert.deepEqual(r, { status: 'reject', reject_reason: 'ai', sec_trace_id: null, audits: [] });
});

test('decideStatus：strict + msgSecCheck API 挂 → reject sec', () => {
  const r = flow.decideStatus(
    { ai: AI_REAL, msgSec: 'api_error', media: { ok: true, trace_id: 't' } },
    'strict'
  );
  assert.deepEqual(r, { status: 'reject', reject_reason: 'sec', sec_trace_id: null, audits: [] });
});

test('decideStatus：strict + mediaCheckAsync 挂 → reject sec', () => {
  const r = flow.decideStatus({ ai: AI_REAL, msgSec: 'pass', media: { ok: false } }, 'strict');
  assert.equal(r.status, 'reject');
  assert.equal(r.reject_reason, 'sec');
});

test('decideStatus：trial + media 挂（其余绿）→ pass + 只审计 mediaCheckAsync', () => {
  const r = flow.decideStatus({ ai: AI_REAL, msgSec: 'pass', media: { ok: false } }, 'trial');
  assert.equal(r.status, 'pass');
  assert.deepEqual(r.audits, ['mediaCheckAsync']);
});

test('decideStatus：trial + msgSec 挂 + media ok → 仍 pending 等回调 + 审计', () => {
  const r = flow.decideStatus(
    { ai: AI_REAL, msgSec: 'api_error', media: { ok: true, trace_id: 't' } },
    'trial'
  );
  assert.equal(r.status, 'pending');
  assert.equal(r.sec_trace_id, 't');
  assert.deepEqual(r.audits, ['msgSecCheck']);
});

test('decideStatus：square_mode 缺省按 trial（config 文档不存在时）', () => {
  const r = flow.decideStatus({ ai: AI_ERR, msgSec: 'skip', media: { ok: false } }, undefined);
  assert.equal(r.status, 'pass');
});

// ============================================================
// pHash 查重流程编排（flow.phashGate）
// ============================================================
test('phashGate：近邻 ≤10 → 搬运（缺 phash 的老卡不参与）', () => {
  const base = 'a5a5a5a5a5a5a5a5';
  const r = flow.phashGate(base, [
    { phash: 'a4a4a5a5a5a5a5a6' }, // 近邻
    { phash: null }, // 老卡没指纹
    { nope: 1 },
    { phash: '0123456789abcdef' }, // 远图
  ]);
  assert.equal(r.dup, true);
});

test('phashGate：无近邻 → 放行', () => {
  const r = flow.phashGate('0123456789abcdef', [{ phash: 'a5a5a5a5a5a5a5a5' }]);
  assert.equal(r.dup, false);
});

test('phashGate：自己没算出指纹 → 不拦（后面还有 AI 门守着）', () => {
  assert.equal(flow.phashGate(null, [{ phash: 'a5a5a5a5a5a5a5a5' }]).dup, false);
});

// ============================================================
// publish 幂等键 / 路径 / 灰度构造
// ============================================================
test('dupFilter：幂等键 {_openid, meal_id}（对齐复合索引）；非法输入 null', () => {
  assert.deepEqual(flow.dupFilter('oABC', 'meal-1'), { _openid: 'oABC', meal_id: 'meal-1' });
  assert.equal(flow.dupFilter('', 'm'), null);
  assert.equal(flow.dupFilter('o', ''), null);
  assert.equal(flow.dupFilter(null, 'm'), null);
});

test('sharePath：shares/<openid>/<ts>.jpg；非法输入 null', () => {
  assert.equal(flow.sharePath('oX', 1710000000000), 'shares/oX/1710000000000.jpg');
  assert.equal(flow.sharePath('oX', 'abc'), null);
  assert.equal(flow.sharePath('', 123), null);
});

test('grayFromRGBA：BT.601 亮度（红76/绿150/蓝29/白255）+ 数据不足 null', () => {
  const data = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
  assert.deepEqual(flow.grayFromRGBA(data, 2, 2), [76, 150, 29, 255]);
  assert.equal(flow.grayFromRGBA(data, 3, 3), null); // 3*3*4=36 > 16 数据不够
});

test('grayFromRGBA → dHashPixels 全链：水平递减梯度 → ffffffffffffffff', () => {
  const w = 9;
  const h = 8;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = 255 - x * 20; // 每行严格递减
      const i = (y * w + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const gray = flow.grayFromRGBA(data, w, h);
  assert.equal(gray.length, 72);
  assert.equal(feedOps.dHashPixels(gray, 9, 8), 'ffffffffffffffff');
});

// ============================================================
// AI 实拍鉴别（ai_check.parseAIVerdict / checkRealPhoto）
// ============================================================
test('parseAIVerdict：干净 JSON / 围栏 / 大小写 / 嵌套 result', () => {
  assert.deepEqual(aiCheck.parseAIVerdict('{"verdict":"real","reason":"实拍"}'), {
    verdict: 'real',
    reason: '实拍',
  });
  assert.equal(aiCheck.parseAIVerdict('```json\n{"verdict":"FAKE","reason":"摩尔纹"}\n```').verdict, 'fake');
  assert.equal(aiCheck.parseAIVerdict('{"result":{"verdict":"real"}}').verdict, 'real');
});

test('parseAIVerdict：verdict 认不出 / 乱文 → verdict null（走降级链）', () => {
  assert.equal(aiCheck.parseAIVerdict('{"verdict":"也许吧"}').verdict, null);
  assert.equal(aiCheck.parseAIVerdict('这不是JSON').verdict, null);
});

test('checkRealPhoto：echo mock → real（不联网，provider 如实标注）', async () => {
  const r = await aiCheck.checkRealPhoto('aGVsbG8gd29ybGQ=', { providerName: 'echo' });
  assert.equal(r.verdict, 'real');
  assert.equal(r.provider, 'echo');
});

test('checkRealPhoto：注入 transport → fake 判定走完整解析链', async () => {
  const transport = async () => ({
    status: 200,
    text: JSON.stringify({
      choices: [{ message: { content: '{"verdict":"fake","reason":"屏幕翻拍有摩尔纹"}' } }],
    }),
  });
  const r = await aiCheck.checkRealPhoto('aGVsbG8gd29ybGQ=', { providerName: 'glm_46v', transport });
  assert.equal(r.verdict, 'fake');
  assert.equal(r.reason, '屏幕翻拍有摩尔纹');
});

test('checkRealPhoto：http 非 200 → throw BrainError（index.js 捕获走降级）', async () => {
  await assert.rejects(
    aiCheck.checkRealPhoto('aGVsbG8gd29ybGQ=', {
      providerName: 'glm_46v',
      transport: async () => ({ status: 500, text: 'err' }),
    })
  );
});
