/**
 * brain.test.js —— 大脑适配层单测（全部离线：echo provider + 注入假 transport，零网络）
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const brain = require('../cloudfunctions/_shared/brain');
const forbidden = require('../cloudfunctions/_shared/forbidden');

// ---------- repairJSON：围栏 ----------
test('repairJSON：剥 ```json 围栏', () => {
  const r = brain.repairJSON('```json\n[{"dish":"米饭","grams_est":220,"confidence":0.9}]\n```');
  assert.equal(r.ok, true);
  assert.equal(r.data[0].dish, '米饭');
});

test('repairJSON：围栏外带客套话也能取出数组', () => {
  const r = brain.repairJSON('好的，识别结果如下：\n```json\n[{"dish":"面条","grams_est":300,"confidence":0.8}]\n```\n以上。');
  assert.equal(r.ok, true);
  assert.equal(r.data[0].grams_est, 300);
});

// ---------- repairJSON：尾逗号 ----------
test('repairJSON：对象/数组尾逗号修复', () => {
  const r = brain.repairJSON('[{"dish":"米饭","grams_est":220,"confidence":0.9,},]');
  assert.equal(r.ok, true);
  assert.deepEqual(r.data, [{ dish: '米饭', grams_est: 220, confidence: 0.9 }]);
});

test('repairJSON：纯垃圾输出 → ok:false 且带错误信息', () => {
  const r = brain.repairJSON('我觉得这是一碗香气扑鼻的米饭');
  assert.equal(r.ok, false);
  assert.ok(typeof r.error === 'string' && r.error.length > 0);
  assert.equal(brain.repairJSON('').ok, false);
});

// ---------- schema 校验（zod 式手写） ----------
test('validateItems：合法数组通过并规整（数字字符串容错）', () => {
  const r = brain.validateItems([{ dish: '宫保鸡丁', grams_est: '230', confidence: '0.7' }]);
  assert.equal(r.ok, true);
  assert.equal(r.items[0].grams_est, 230);
  assert.equal(r.items[0].confidence, 0.7);
});

test('validateItems：越界/类型错一律拒绝', () => {
  assert.equal(brain.validateItems([]).ok, false);
  assert.equal(brain.validateItems([{ dish: '', grams_est: 100, confidence: 0.5 }]).ok, false);
  assert.equal(brain.validateItems([{ dish: 'a', grams_est: 99999, confidence: 0.5 }]).ok, false);
  assert.equal(brain.validateItems([{ dish: 'a', grams_est: 100, confidence: 1.5 }]).ok, false);
  assert.equal(brain.validateItems([{ dish: 'a', grams_est: 100, confidence: 0.5 }, 'x']).ok, false);
  assert.equal(brain.validateItems({ not: 'array' }).ok, false);
});

// ---------- echo provider：全链路 identify 不联网可跑 ----------
test('echo provider：identify 全链路（固定 测试餐/200g/0.5，无网络）', async () => {
  const r = await brain.identify(Buffer.from('fake-jpeg-bytes').toString('base64'), {
    providerName: 'echo',
  });
  assert.deepEqual(r.items, [{ dish: '测试餐', grams_est: 200, confidence: 0.5 }]);
  assert.equal(r.meta.provider, 'echo');
  assert.equal(r.meta.model, 'mock');
  assert.ok(r.meta.req_id && r.meta.ts);
});

test('echo provider 也是默认回落（无 env、无注入时）', async () => {
  const saved = process.env.BRAIN_PROVIDER;
  delete process.env.BRAIN_PROVIDER;
  try {
    const r = await brain.identify(Buffer.from('x').toString('base64') + 'xxxx');
    assert.equal(r.meta.provider, 'echo');
  } finally {
    if (saved !== undefined) process.env.BRAIN_PROVIDER = saved;
  }
});

// ---------- 坏后好：解析失败带错误重问 1 次 ----------
function fakeTransport(responses) {
  let i = 0;
  const calls = [];
  const fn = async (url, { headers, body }) => {
    calls.push({ url, headers, body });
    const r = responses[Math.min(i, responses.length - 1)];
    i++;
    return r;
  };
  fn.calls = calls;
  return fn;
}
function providerText(content) {
  return { status: 200, text: JSON.stringify({ choices: [{ message: { content } }] }) };
}

test('identify：第 1 次坏输出、第 2 次修正 → 成功，attempts=2，重问带错误说明', async () => {
  const transport = fakeTransport([
    providerText('抱歉，我看到了一碗米饭。'), // 坏：无 JSON
    providerText('```json\n[{"dish":"米饭","grams_est":220,"confidence":0.9}]\n```'), // 好
  ]);
  const r = await brain.identify('aGFzaGJhc2U2NA==', {
    providerName: 'glm_flash',
    transport,
  });
  assert.equal(r.items[0].dish, '米饭');
  assert.equal(r.meta.attempts, 2);
  assert.equal(transport.calls.length, 2);
  // 重问的 prompt 里带上一次的错误
  const secondPrompt = JSON.stringify(transport.calls[1].body.messages);
  assert.ok(secondPrompt.includes('无法解析'), '重问应附错误说明');
  // 密钥只从 env 读：Authorization 来自环境变量（测试环境为空也不硬编码）
  assert.ok(transport.calls[0].headers.Authorization.startsWith('Bearer '));
});

test('identify：连续两次坏输出 → BrainError(E_BRAIN)', async () => {
  const transport = fakeTransport([
    providerText('还是不想输出 JSON'),
    providerText('［格式错误］'),
  ]);
  await assert.rejects(
    () => brain.identify('aGFzaGJhc2U2NA==', { providerName: 'qwen_vl', transport }),
    (e) => e.name === 'BrainError' && e.code === 'E_BRAIN'
  );
  assert.equal(transport.calls.length, 2); // 只重问 1 次，不多打
});

test('identify：echo 模式不碰网络（transport 一旦被调即失败）', async () => {
  const boom = async () => {
    throw new Error('不应发起网络请求');
  };
  const r = await brain.identify('aGVsbG8=', { providerName: 'echo', transport: boom });
  assert.equal(r.meta.provider, 'echo');
});

test('identify：providers 表与施工图 §05 一致', () => {
  assert.equal(brain.providers.glm_flash.model, 'glm-4v-flash');
  assert.equal(brain.providers.glm_flash.url, 'https://open.bigmodel.cn/api/paas/v4/chat/completions');
  assert.equal(brain.providers.glm_flash.keyEnv, 'ZHIPU_API_KEY');
  assert.equal(brain.providers.glm_46v.model, 'glm-4.6v');
  assert.equal(brain.providers.qwen_vl.model, 'qwen-vl-max');
  assert.equal(brain.providers.qwen_vl.url, 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
  assert.equal(brain.providers.qwen_vl.keyEnv, 'DASHSCOPE_API_KEY');
  assert.equal(brain.providers.echo.mock, true);
});

test('resolveProviderName：未知 provider → BrainError', async () => {
  await assert.rejects(() => brain.resolveProviderName({ providerName: 'gpt_x' }), /unknown brain provider/);
});

// 2026-10-18 事故回归：getActiveProviderName 是 async DB 读取器（云函数真实用法），
// 同步旧实现拿到 Promise → "unknown brain provider: [object Promise]" → 识别永远降级。
test('resolveProviderName：await async 读取器（config/brains → glm_flash）', async () => {
  const name = await brain.resolveProviderName({
    getActiveProviderName: async () => 'glm_flash',
  });
  assert.equal(name, 'glm_flash');
});

test('resolveProviderName：async 读取器返回 undefined → 回落 echo', async () => {
  const name = await brain.resolveProviderName({
    getActiveProviderName: async () => undefined,
  });
  assert.equal(name, 'echo');
});

// ---------- 纠偏记忆进 prompt（2026-10-18 真机「鸭蛋被认成汤圆」→ 自我进化闭环） ----------
test('identify: corrections 喂进 prompt（「汤圆」实为「咸鸭蛋」出现且与 recentFoods 并存）', async () => {
  const transport = fakeTransport([
    providerText('[{"dish":"咸鸭蛋","grams_est":60,"confidence":0.85}]'),
  ]);
  const r = await brain.identify('aGVzaGJhc2U2NA==', {
    providerName: 'glm_flash',
    transport,
    recentFoods: ['桔子'],
    corrections: [{ from: '汤圆', to: '咸鸭蛋', count: 3 }],
  });
  assert.equal(r.items[0].dish, '咸鸭蛋');
  const prompt = JSON.stringify(transport.calls[0].body.messages);
  assert.ok(prompt.indexOf('「汤圆」实为「咸鸭蛋」') !== -1);
  assert.ok(prompt.indexOf('该用户近期记录过：桔子') !== -1); // 两条记忆并存
});

test('identify: 无 corrections → prompt 里不出现纠偏字样', async () => {
  const transport = fakeTransport([
    providerText('[{"dish":"米饭","grams_est":200,"confidence":0.9}]'),
  ]);
  await brain.identify('aGVzaGJhc2U2NA==', { providerName: 'glm_flash', transport });
  const prompt = JSON.stringify(transport.calls[0].body.messages);
  assert.ok(prompt.indexOf('实为') === -1);
});

// ---------- compose（echo：模板文案，禁词门必过） ----------
test('compose（echo）：返回数字文案且过禁词门 0 违规', async () => {
  const metrics = {
    days: { recorded: 7, total: 7 },
    metrics: {
      energy: { mean: 1420, target: 1800, pass_days: 5 },
      protein: { mean_g: 58 },
      salt: { mean_g: 5.4, over_days: 4 },
      vegFruit: { mean_g: 310, pass_days: 2 },
    },
    err: { band_pct: 6, checked_ratio: 0.14 },
  };
  const text = await brain.compose(metrics, [], { providerName: 'echo' });
  assert.equal(typeof text, 'string');
  assert.ok(text.includes('1420') && text.includes('5.4'), '只复述规则层数字');
  assert.deepEqual(forbidden.scan(text), [], 'echo 文案必须天然干净');
});

test('compose prompt 纪律：禁词清单写进了 system prompt', () => {
  assert.ok(brain.COMPOSE_SYSTEM.includes('清热'));
  assert.ok(brain.COMPOSE_SYSTEM.includes('降血糖'));
});

// ---------- 识别 prompt：参照物先验 + strict JSON ----------
test('identify prompt：内置碗径/筷长/盘径先验与 strict JSON 要求', () => {
  assert.ok(brain.IDENTIFY_SYSTEM.includes('11cm')); // 碗径
  assert.ok(brain.IDENTIFY_SYSTEM.includes('25cm')); // 筷长
  assert.ok(brain.IDENTIFY_SYSTEM.includes('20cm')); // 盘径
  assert.ok(brain.IDENTIFY_SYSTEM.includes('没拍到的不猜'));
  assert.ok(brain.IDENTIFY_SYSTEM.includes('JSON'));
});
