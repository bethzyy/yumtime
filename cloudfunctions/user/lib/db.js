/**
 * db.js —— wx-server-sdk 封装（懒加载：单测/本地脚本 require 本模块不会炸）
 * 纪律（施工图 §01）：永不信任前端传来的 openid，一律从 wxContext 取。
 */
'use strict';

// 统一错误码（施工图 §04）
const ERROR_CODES = ['E_AUTH', 'E_INPUT', 'E_BRAIN', 'E_DB', 'E_INTERNAL'];

class AppError extends Error {
  constructor(code, msg, detail) {
    super(msg || code);
    this.name = 'AppError';
    this.code = ERROR_CODES.indexOf(code) !== -1 ? code : 'E_INTERNAL';
    if (detail !== undefined) this.detail = detail;
  }
}

let _cloud = null;

/** 初始化（幂等）。env 跟随部署环境。 */
function init() {
  if (_cloud) return _cloud;
  const cloud = require('wx-server-sdk');
  cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
  _cloud = cloud;
  return _cloud;
}

function cloud() {
  return init();
}

/** 数据库句柄 */
function db() {
  return init().database();
}

/** 当前调用者 openid —— 唯一可信来源（wxContext），前端传的 openid 一律无视 */
function getOpenid() {
  const wxContext = init().getWXContext();
  return wxContext.OPENID || null;
}

function collection(name) {
  return db().collection(name);
}

/**
 * assertOwner(doc, openid) —— 私有数据仅创建者可读写的代码侧兜底
 * doc 不存在 → E_DB；_openid 不匹配 → E_AUTH。
 */
function assertOwner(doc, openid) {
  if (!doc) {
    throw new AppError('E_DB', '记录不存在');
  }
  if (!openid || doc._openid !== openid) {
    throw new AppError('E_AUTH', '无权访问他人数据');
  }
  return doc;
}

/** 取单条本人文档（按 _openid 过滤，不信任查询参数里的身份） */
async function getOwnDoc(name, openid) {
  if (!openid) throw new AppError('E_AUTH', '缺少调用者身份');
  const res = await collection(name).where({ _openid: openid }).limit(1).get();
  return (res.data && res.data[0]) || null;
}

/** 批量删除本人某集合全部文档（注销级联用；TCB where().remove() 有批量上限，循环到删净） */
async function removeAllOwned(name, openid) {
  let total = 0;
  for (let i = 0; i < 100; i++) {
    const res = await collection(name).where({ _openid: openid }).remove();
    const n = (res && res.stats && res.stats.removed) || 0;
    total += n;
    if (n === 0) break;
  }
  return total;
}

/** 按字段值集合批量取文档（TCB _.in 封装） */
async function getByWhere(name, where) {
  const res = await collection(name).where(where).limit(1000).get();
  return res.data || [];
}

/** 错误 → 统一响应体 {ok:false, code, msg}（云函数 catch 里用） */
function toErrorResponse(e) {
  if (e instanceof AppError) {
    return { ok: false, code: e.code, msg: e.message };
  }
  if (e && e.name === 'BrainError') {
    return { ok: false, code: 'E_BRAIN', msg: e.message };
  }
  // 兜底：不把堆栈泄给前端
  return {
    ok: false,
    code: 'E_INTERNAL',
    msg: (e && e.message) || '内部错误',
  };
}

/** 打点（施工图 §10 观测：{fn, phase, ms, ok}；best-effort，失败不拖主流程） */
async function logMetrics(fn, phase, ms, ok) {
  try {
    await collection('metrics').add({
      data: { fn, phase, ms, ok, ts: Date.now() },
    });
  } catch (e) {
    /* 观测不阻塞业务 */
  }
}

/**
 * ensureBrainKey —— 大脑密钥兜底（M0 部署期）：
 * 环境变量 ZHIPU_API_KEY 优先（控制台配置仍是正道）；
 * 缺失时回落 config 集合 secrets 文档（zz_import 部署时写入，默认安全规则下客户端不可读）。
 * 读不到不报错 —— brain 层自会给出缺 key 的明确错误。
 */
async function ensureBrainKey() {
  if (process.env.ZHIPU_API_KEY) return;
  try {
    const res = await collection('config').doc('secrets').get();
    if (res && res.data && res.data.zhipu_api_key) {
      process.env.ZHIPU_API_KEY = res.data.zhipu_api_key;
    }
  } catch (e) {
    /* 无 secrets 文档 → 保持无 key，由 brain 层报错 */
  }
}

module.exports = {
  ERROR_CODES,
  AppError,
  init,
  cloud,
  db,
  collection,
  getOpenid,
  assertOwner,
  getOwnDoc,
  removeAllOwned,
  getByWhere,
  toErrorResponse,
  logMetrics,
  ensureBrainKey,
};
