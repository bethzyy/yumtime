/**
 * brain.js —— 大脑适配层（可插拔）
 * 施工图 §05：换模型 = 改一条配置，其余代码零改动。
 *  - providers 表：glm_flash（起步·免费）/ glm_46v（升级位）/ qwen_vl（升级位）/ echo（mock，无网络）
 *  - identify(imageBase64) → {items, meta}
 *  - compose(metrics, kbPicks) → 文案字符串（调用方必须再过 forbidden.scan）
 *  - repairJSON(text)：剥 markdown 围栏 → JSON.parse → 手写 schema 校验，供单测
 * 纪律：密钥只从 process.env 读，绝不硬编码；当前 provider 由 config 集合读取，
 *      读不到（mock/本地/单测）时回落环境变量 BRAIN_PROVIDER，默认 'echo'。
 */
'use strict';

const https = require('https');
const crypto = require('crypto');

// ---------- 错误类型 ----------
class BrainError extends Error {
  constructor(msg, detail) {
    super(msg);
    this.name = 'BrainError';
    this.code = 'E_BRAIN';
    if (detail !== undefined) this.detail = detail;
  }
}

// ---------- provider 表（单一真源，URL/模型名/密钥环境变量名） ----------
const providers = {
  glm_flash: {
    model: 'glm-4v-flash',
    url: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    keyEnv: 'ZHIPU_API_KEY',
  },
  glm_46v: {
    model: 'glm-4.6v',
    url: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    keyEnv: 'ZHIPU_API_KEY',
  },
  qwen_vl: {
    model: 'qwen-vl-max',
    url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    keyEnv: 'DASHSCOPE_API_KEY',
  },
  echo: { mock: true },
};

// ---------- prompt ----------
// 参照物先验（v0.4 §05±：碗径/筷长/盘径），要求 strict JSON。
const IDENTIFY_SYSTEM = [
  '你是菜品识别与份量估算助手。任务：看一张就餐照片，列出所有可辨认的菜品/饮品。',
  '份量估算参照物先验（照片里出现时优先用它们定标）：',
  '- 标准米饭碗：碗口直径约 11cm，一平碗熟米饭约 200g、一平碗汤面约 300g；',
  '- 筷子：标准长度约 25cm，可用筷长对比盘碗尺寸；',
  '- 标准餐盘：直径约 20cm；直径 15cm 的小盘约为其 3/4 面积。',
  '规则：',
  '1. 只列照片里可见的食物，没拍到的不猜；',
  '2. grams_est = 该菜品可食部分的总克重估计（数字，单位 g）；',
  '3. confidence = 识别置信度 0~1 的小数；',
  '4. dish 用简体中文菜名，尽量是常见叫法。',
  '输出：严格的 JSON 数组，不要 markdown、不要注释、不要多余文字：',
  '[{"dish":"菜名","grams_est":200,"confidence":0.8}]',
].join('\n');

const IDENTIFY_RETRY_SUFFIX =
  '上一次输出无法解析（%s）。请重新输出：仅一个 JSON 数组，形如 [{"dish":"菜名","grams_est":200,"confidence":0.8}]，不要任何其他字符。';

const COMPOSE_SYSTEM = [
  '你是饮食记录报告的文案润色助手。输入是规则层算好的 JSON 指标（周/月报），你只负责把数字说成人话。',
  '硬性纪律：',
  '1. 只能复述/归纳输入里已有的数字与结论，绝不发明新数字；',
  '2. 禁止出现任何医疗与疗效表述（如 治疗/疗效/治愈/降血糖/降血压/降三高/瘦身/减肥），',
  '   禁止养生断言（如 清热/祛湿/降火/去火/解毒/排毒）——系统另有禁词门，违者会被拒发；',
  '3. 语气克制、不夸奖不恐吓，长度 60~200 字；',
  '4. 结尾不要写免责声明（系统会统一追加）。',
  '输出：纯文本一段话，不要 markdown。',
].join('\n');

// ---------- strict-JSON 修复链（export 供单测） ----------
function stripFences(text) {
  if (typeof text !== 'string') return '';
  let t = text.trim();
  // 剥 ```json ... ``` / ``` ... ``` 围栏（允许前后有杂话时取围栏内）
  const fence = t.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  // 有的模型把 [ ] 整个包进围栏还前后加话：截取第一个 [ 到最后一个 ]
  const firstArr = t.indexOf('[');
  const lastArr = t.lastIndexOf(']');
  if (firstArr !== -1 && lastArr > firstArr) t = t.slice(firstArr, lastArr + 1);
  return t;
}

function stripTrailingCommas(text) {
  // 仅处理对象/数组闭合括号前的逗号（含空白与换行）
  return text.replace(/,(\s*[}\]])/g, '$1');
}

/**
 * repairJSON(text) → {ok:true, data} | {ok:false, error}
 * 链：剥围栏 → JSON.parse → 失败再剥尾逗号重试 parse。
 * 注意：schema 校验在 validateItems（zod 式手写，不引依赖）。
 */
function repairJSON(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return { ok: false, error: 'empty output' };
  }
  let t = stripFences(text);
  try {
    return { ok: true, data: JSON.parse(t) };
  } catch (e1) {
    try {
      return { ok: true, data: JSON.parse(stripTrailingCommas(t)) };
    } catch (e2) {
      return { ok: false, error: 'JSON.parse failed: ' + (e2 && e2.message) };
    }
  }
}

// ---------- 手写 schema 校验（zod 式，不引入依赖） ----------
function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/** items schema：[{dish:string(1..40), grams_est:number(1..5000), confidence:number[0,1]}] */
function validateItems(data) {
  if (!Array.isArray(data) || data.length === 0 || data.length > 20) {
    return { ok: false, error: 'expect non-empty JSON array (1..20 items)' };
  }
  const items = [];
  for (let i = 0; i < data.length; i++) {
    const it = data[i];
    if (!it || typeof it !== 'object' || Array.isArray(it)) {
      return { ok: false, error: `items[${i}] not an object` };
    }
    const dish = typeof it.dish === 'string' ? it.dish.trim() : '';
    if (!dish || dish.length > 40) {
      return { ok: false, error: `items[${i}].dish must be 1..40 chars` };
    }
    let grams = it.grams_est;
    if (typeof grams === 'string' && grams.trim() !== '' && Number.isFinite(Number(grams))) {
      grams = Number(grams); // 容错：数字字符串
    }
    if (!isNum(grams) || grams < 1 || grams > 5000) {
      return { ok: false, error: `items[${i}].grams_est must be number 1..5000` };
    }
    let conf = it.confidence;
    if (typeof conf === 'string' && conf.trim() !== '' && Number.isFinite(Number(conf))) {
      conf = Number(conf);
    }
    if (conf === undefined || conf === null) conf = 0; // 未给置信度按最低档
    if (!isNum(conf) || conf < 0 || conf > 1) {
      return { ok: false, error: `items[${i}].confidence must be number 0..1` };
    }
    items.push({ dish, grams_est: Math.round(grams), confidence: Math.round(conf * 1000) / 1000 });
  }
  return { ok: true, items };
}

/** compose 输出 schema：非空字符串 ≤1000 字 */
function validateComposeText(text) {
  if (typeof text !== 'string') return { ok: false, error: 'expect string' };
  const t = stripFences(text) || text.trim();
  const clean = t.replace(/^(["'])([\s\S]*)\1$/, '$2').trim(); // 有的模型会给整段加引号
  if (!clean || clean.length > 1000) return { ok: false, error: 'expect 1..1000 chars' };
  return { ok: true, text: clean };
}

// ---------- HTTP transport（https 模块，兼容老 runtime，无三方依赖） ----------
function httpRequest(urlStr, { headers, body, timeoutMs }) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(urlStr);
    } catch (e) {
      return reject(new BrainError('provider url invalid'));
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
        let chunks = [];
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

function makeReqId() {
  try {
    return crypto.randomUUID();
  } catch (e) {
    return 'r-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
}

// ---------- provider 解析 ----------
/**
 * resolveProviderName(opts)：
 *  优先级：opts.providerName（显式注入，单测用）
 *        > opts.getActiveProviderName()（云函数传入的 config 集合读取器，可为 async）
 *        > process.env.BRAIN_PROVIDER
 *        > 'echo'
 * 返回 provider 名；不在 providers 表里 → BrainError。
 * 2026-10-18 修复：async 化 —— getActiveProviderName 是云函数侧的 DB 读取器（async），
 * 同步调用会拿到 Promise → "unknown brain provider: [object Promise]" → 识别永远降级。
 */
async function resolveProviderName(opts) {
  const o = opts || {};
  let name = null;
  if (o.providerName) name = String(o.providerName);
  else if (typeof o.getActiveProviderName === 'function') name = await o.getActiveProviderName();
  else if (process.env.BRAIN_PROVIDER) name = process.env.BRAIN_PROVIDER;
  if (!name) name = 'echo';
  if (!providers[name]) {
    throw new BrainError(`unknown brain provider: ${name}`);
  }
  return name;
}

function buildIdentifyMessages(imageBase64, extraNote) {
  const content = [
    {
      type: 'image_url',
      image_url: { url: 'data:image/jpeg;base64,' + imageBase64 },
    },
    { type: 'text', text: IDENTIFY_SYSTEM + (extraNote ? '\n' + extraNote : '') },
  ];
  return [{ role: 'user', content }];
}

function extractContent(respJson) {
  // OpenAI 兼容格式：choices[0].message.content（string 或 多段数组）
  const c = respJson && respJson.choices && respJson.choices[0];
  if (!c || !c.message) return '';
  const m = c.message.content;
  if (typeof m === 'string') return m;
  if (Array.isArray(m)) {
    return m.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('');
  }
  return '';
}

async function callProvider(providerName, messages, { transport, timeoutMs }) {
  const def = providers[providerName];
  const send = transport || httpRequest;
  const headers = { Authorization: 'Bearer ' + String(process.env[def.keyEnv] || '') };
  const res = await send(def.url, {
    headers,
    body: { model: def.model, messages, temperature: 0.1, max_tokens: 1024 },
    timeoutMs,
  });
  if (res.status !== 200) {
    throw new BrainError(
      `provider http ${res.status}: ${String(res.text || '').slice(0, 200)}`
    );
  }
  let respJson;
  try {
    respJson = JSON.parse(res.text);
  } catch (e) {
    throw new BrainError('provider response not JSON');
  }
  return extractContent(respJson);
}

/**
 * brain.identify(imageBase64, opts?) → {items:[{dish,grams_est,confidence}], meta:{provider,model,req_id,ts}}
 * 失败链：解析失败 → 带错误重问 1 次 → 仍失败 throw BrainError。
 * opts: { providerName, getActiveProviderName, transport, budgetMs }
 */
async function identify(imageBase64, opts) {
  const o = opts || {};
  if (typeof imageBase64 !== 'string' || imageBase64.length < 8) {
    throw new BrainError('imageBase64 required');
  }
  const providerName = await resolveProviderName(o);
  const def = providers[providerName];
  const req_id = makeReqId();
  const ts = new Date().toISOString();

  // echo mock：固定返回，供无网络单测与本地联调
  if (def.mock) {
    return {
      items: [{ dish: '测试餐', grams_est: 200, confidence: 0.5 }],
      meta: { provider: 'echo', model: 'mock', req_id, ts },
    };
  }

  // 真实 provider：预算 25s 内最多两轮（首问 + 带错重问 1 次），单次 ≤20s（施工图：模型 20s，重试 1）
  const budgetMs = o.budgetMs || 25000;
  const deadline = Date.now() + budgetMs;
  // 识别反哺（2026-10-18）：用户近记录的菜名喂进 prompt——照片相符时优先用用户的叫法
  const recentNote =
    Array.isArray(o.recentFoods) && o.recentFoods.length
      ? '该用户近期记录过：' +
        o.recentFoods.slice(0, 15).join('、') +
        '。若照片中的食物与其中某项相符，优先采用该名称。'
      : '';
  // 纠偏记忆（2026-10-18 真机「鸭蛋被认成汤圆」）：用户改过的错认 from→to 直接喂进 prompt，
  // 累计 count 越高说明这个错越常犯，照片相似时必须优先怀疑纠正后的名称。
  const corrNote =
    Array.isArray(o.corrections) && o.corrections.length
      ? '该用户曾把 AI 认错的名称纠正为：' +
        o.corrections
          .slice(0, 8)
          .map((c) => '「' + c.from + '」实为「' + c.to + '」')
          .join('、') +
        '。若照片与引号内纠正后的名称更相符，优先采用纠正后的名称，不要再认错。'
      : '';
  const baseNote = [recentNote, corrNote].filter(Boolean).join('\n');
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const remain = deadline - Date.now();
    if (remain <= 0) break;
    const timeoutMs = Math.min(20000, remain);
    let note = baseNote;
    if (attempt === 1 && lastErr) {
      note =
        (baseNote ? baseNote + '\n' : '') +
        IDENTIFY_RETRY_SUFFIX.replace('%s', lastErr.slice(0, 120));
    }
    let raw;
    try {
      raw = await callProvider(providerName, buildIdentifyMessages(imageBase64, note), {
        transport: o.transport,
        timeoutMs,
      });
    } catch (e) {
      lastErr = e && e.message ? e.message : String(e);
      if (e instanceof BrainError && /provider http|response not JSON/.test(e.message)) {
        continue; // 网关/格式层错误 → 重试一次
      }
      throw e instanceof BrainError ? e : new BrainError('provider transport failed: ' + lastErr);
    }
    const parsed = repairJSON(raw);
    if (parsed.ok) {
      const checked = validateItems(parsed.data);
      if (checked.ok) {
        return {
          items: checked.items,
          meta: { provider: providerName, model: def.model, req_id, ts, attempts: attempt + 1 },
        };
      }
      lastErr = checked.error;
    } else {
      lastErr = parsed.error;
    }
  }
  throw new BrainError('模型输出解析失败（strict JSON 修复链未通过）', { last_error: lastErr });
}

/**
 * brain.compose(metrics, kbPicks, opts?) → string
 * 表达层：把规则层指标说成人话。调用方（report 函数）必须再过 forbidden.scan。
 * echo provider：直接用内置安全模板拼数字（不联网，零违禁词）。
 */
async function compose(metrics, kbPicks, opts) {
  const o = opts || {};
  const providerName = await resolveProviderName(o);
  const def = providers[providerName];
  const req_id = makeReqId();
  const ts = new Date().toISOString();

  const summary = summarizeForCompose(metrics);

  if (def.mock) {
    const text = [
      `本期共记录 ${summary.days} 天。`,
      `日均热量 ${summary.kcal} 千卡（目标 ${summary.target}），达标 ${summary.energy_pass}/${summary.days} 天；`,
      `日均蛋白质 ${summary.protein} g；日均折盐 ${summary.salt} g，超 5g 有 ${summary.salt_over} 天；`,
      `日均蔬果 ${summary.vegFruit} g，达标 ${summary.veg_pass}/${summary.days} 天。`,
      summary.salt_over > 0 ? '盐是最值得先看的一项。' : '整体节奏平稳，继续保持记录。',
    ].join('');
    return text;
  }

  const budgetMs = o.budgetMs || 20000;
  const deadline = Date.now() + budgetMs;
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const remain = deadline - Date.now();
    if (remain <= 0) break;
    let raw;
    try {
      raw = await callProvider(
        providerName,
        [
          { role: 'system', content: COMPOSE_SYSTEM },
          {
            role: 'user',
            content:
              '规则层指标 JSON：\n' +
              JSON.stringify(summary) +
              '\n知识库参考条目（只可引用，不得扩展）：\n' +
              JSON.stringify(kbPicks || []),
          },
        ],
        { transport: o.transport, timeoutMs: Math.min(20000, remain) }
      );
    } catch (e) {
      lastErr = e && e.message ? e.message : String(e);
      continue;
    }
    const checked = validateComposeText(raw);
    if (checked.ok) return checked.text;
    lastErr = checked.error;
    break; // 文案格式错误重试意义不大
  }
  throw new BrainError('compose 失败', { last_error: lastErr });
}

function summarizeForCompose(metrics) {
  const m = metrics || {};
  const en = (m.metrics && m.metrics.energy) || {};
  const pr = (m.metrics && m.metrics.protein) || {};
  const sa = (m.metrics && m.metrics.salt) || {};
  const vf = (m.metrics && m.metrics.vegFruit) || {};
  const days = (m.days && m.days.recorded) || 0;
  return {
    days,
    kcal: fmt1(en.mean),
    target: en.target == null ? 1800 : en.target,
    energy_pass: en.pass_days == null ? 0 : en.pass_days,
    protein: fmt1(pr.mean_g),
    salt: fmt2(sa.mean_g),
    salt_over: sa.over_days == null ? 0 : sa.over_days,
    vegFruit: fmt0(vf.mean_g),
    veg_pass: vf.pass_days == null ? 0 : vf.pass_days,
    err_band_pct: (m.err && m.err.band_pct) || 25,
    checked_ratio: (m.err && m.err.checked_ratio) || 0,
  };
}
function fmt1(v) {
  return Number.isFinite(v) ? Math.round(v) : 0;
}
function fmt2(v) {
  return Number.isFinite(v) ? Math.round(v * 10) / 10 : 0;
}
function fmt0(v) {
  return Number.isFinite(v) ? Math.round(v) : 0;
}

module.exports = {
  providers,
  BrainError,
  repairJSON,
  stripFences,
  stripTrailingCommas,
  validateItems,
  validateComposeText,
  identify,
  compose,
  resolveProviderName,
  IDENTIFY_SYSTEM,
  COMPOSE_SYSTEM,
};
