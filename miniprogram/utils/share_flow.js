/**
 * share_flow.js —— v0.6 前端晒卡/温度七件纯函数（零 wx 顶层依赖，裸 Node 可测）
 * 口径正本：docs/product-design-v0.6.html §02+/§05 + docs/BUILD-v06.md §0 铁律 11。
 *   - guessMealTypeV06：meal_type 口径统一 10/15/21（对齐后端 meal_ops/identify）
 *   - canShareMealClient：云端 _shared/feed_ops.canShareMeal 的前端镜像。
 *     字段名对齐 today.js mapCloudMeal 之后的视图模型（status/fileID/ts/items），
 *     不是云端集合字段（photo_fileID/photo_purged）——两套名字别抄混。
 *   - i18n（v1.2.1 改线）：字源 = 词条包 sflow.*（陪伴计数 sflow.day / 建议话术
 *     sflow.lb.* / 指标名 sflow.lbm.* / 回头看句式 sflow.lb.tpl）。zh 兜底直读
 *     zh.js 纯数据包（无 wx，裸 Node 可测）；查看者语言为 EN 时由调用方注入 t
 *     （与 rep.lookback.* verdict 同一注入口径，词条本体冻结在 zh/en 两包）。
 */
'use strict';

var zhPack = require('../i18n/zh.js'); // 纯数据语言包（module.exports 字典，无 wx 依赖）

/** zh 兜底取词（{k} 占位符替换）；文案不再内联在本模块 */
function tzh(key, vars) {
  var s = zhPack[key];
  if (s == null) return '';
  if (vars) {
    Object.keys(vars).forEach(function (k) {
      s = s.split('{' + k + '}').join(String(vars[k]));
    });
  }
  return s;
}

var SHARE_WINDOW_MS = 48 * 3600 * 1000; // 实拍门：只能晒 48h 内拍的餐（与云端 feed_ops 同口径）

/** meal_type 口径统一（h<10 早餐 / h<15 午餐 / h<21 晚餐 / else 加餐） */
function guessMealTypeV06(h) {
  if (h < 10) return '早餐';
  if (h < 15) return '午餐';
  if (h < 21) return '晚餐';
  return '加餐';
}

/**
 * canShareMealClient(meal, nowMs) → {ok:true} | {ok:false, code}
 * meal = today 页视图模型餐卡：{ status, fileID, ts, items }
 *   gate.status  未识别完成/待核实（视图 status !== 'ok'，含 identifying/todo/check）
 *   gate.purged  原图不在世（fileID 为空 = 未上传或已焚毁）
 *   gate.48h     超出 48h 窗口（未来 1h 以上视为时钟偏差，同样拦）
 *   gate.items   空餐（没有可展示的菜名）
 */
function canShareMealClient(meal, nowMs) {
  var m = meal || {};
  if (m.status !== 'ok') return { ok: false, code: 'gate.status' };
  if (!m.fileID) return { ok: false, code: 'gate.purged' };
  var t = m.ts instanceof Date ? m.ts.getTime() : new Date(m.ts).getTime();
  if (!isFinite(t)) return { ok: false, code: 'gate.48h' };
  if (nowMs - t > SHARE_WINDOW_MS || t - nowMs > 3600 * 1000) {
    return { ok: false, code: 'gate.48h' };
  }
  if (!Array.isArray(m.items) || m.items.length === 0) return { ok: false, code: 'gate.items' };
  return { ok: true };
}

/** 陪伴计数兜底（null → ''；词条 sflow.day：zh「第 {n} 天」/ en「Day {n}」）。
 *  没注入 t 时回 zh 包（页面正式渲染走 today.companion / me.row.companion.s 同源词条）；
 *  画布要跟查看者语言时注入 t 即得 EN「Day N」。 */
function formatCompanion(days, t) {
  if (days == null || !isFinite(days) || days < 1) return '';
  return t ? t('sflow.day', { n: days }) : tzh('sflow.day', { n: days });
}

/** 本周节奏卡多样性句：'本周吃了 31 种食物 ✓ 超指南 25 种'（kinds=null → ''，调用方不渲染） */
function diversityLine(kinds, t) {
  if (kinds == null || !isFinite(kinds)) return '';
  var line = t('today.rhythm.div', { n: kinds });
  if (kinds >= 25) line += t('today.rhythm.div.ok'); // R-007 周期目标 25 种，达标追加夸人尾句
  return line;
}

/** 建议回头看：focus → sflow 词条（建议话术 sflow.lb.* / 指标名 sflow.lbm.*，字源 zh 包；
 *  EN 全句由调用方按 sflow.lb.tpl 自拼：t('sflow.lb.tpl', {sug: t('sflow.lb.'+focus), …})） */
var LB_SUGGEST = {
  salt: tzh('sflow.lb.salt'),
  vegFruit: tzh('sflow.lb.vegFruit'),
  energy: tzh('sflow.lb.energy'),
  protein: tzh('sflow.lb.protein')
};
var LB_METRIC = {
  salt: tzh('sflow.lbm.salt'),
  vegFruit: tzh('sflow.lbm.vegFruit'),
  energy: tzh('sflow.lbm.energy'),
  protein: tzh('sflow.lbm.protein')
};

/** lb={focus, prev_pass_days, curr_pass_days, improved} → '上周说「…」→ 本周蔬果达标 2→4 天，见效了 ✓'
 *  句式走 sflow.lb.tpl（{sug}{m}{a}{b}{v} 占位照词条拼）；verdict 走注入词条 rep.lookback.* */
function lookbackText(lb, t) {
  if (!lb || !LB_SUGGEST[lb.focus]) return '';
  return tzh('sflow.lb.tpl', {
    sug: LB_SUGGEST[lb.focus],
    m: LB_METRIC[lb.focus],
    a: lb.prev_pass_days,
    b: lb.curr_pass_days,
    v: t(lb.improved ? 'rep.lookback.ok' : 'rep.lookback.notyet')
  });
}

module.exports = {
  guessMealTypeV06: guessMealTypeV06,
  canShareMealClient: canShareMealClient,
  formatCompanion: formatCompanion,
  diversityLine: diversityLine,
  lookbackText: lookbackText,
  LB_SUGGEST: LB_SUGGEST,
  LB_METRIC: LB_METRIC
};
