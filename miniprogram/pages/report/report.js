/**
 * pages/report · 周期报告（周/月/季/年/全部）
 * 顶部周期 tab + 左右箭头切换（边界置灰 disabled，opacity .25）；
 * 内容区数据驱动渲染（结构照 v0.4 原型 WD/MD/QD/YD：指标行+条形宽度+洞察卡+建议卡）；
 * 每份报告尾部必有 disclaimer-foot 组件（R-07）。
 * 数据：云函数 report 唯一真源（mapCloudReport 把规则层 metrics 转成视图模型）；
 *      v1.1.1 去演示化：云失败 = 空态 + 重试，绝不摆 mock 报告。
 *      不足出报天数 → emptyMsg 占位（不假装有报告）。
 * v0.7（轻松与诚实）：盐改三档「偏清淡/适中/偏重」（克数留规则层，不再给假精确）
 *      + 蔬菜改正向框架「出场 N 天」（不说达标/仅 N 天）+ 盐短板句改温和邀请。
 */
var api = require('../../utils/api.js');
var i18n = require('../../i18n/index.js');
var shareFlow = require('../../utils/share_flow.js');

var KINDS = [
  { k: 'week', name: '' },
  { k: 'month', name: '' },
  { k: 'quarter', name: '' },
  { k: 'year', name: '' },
  { k: 'all', name: '' }
];

function fmt0(v) { return v != null && isFinite(v) ? String(Math.round(v)) : '—'; }
/* fmt1（一位小数）随 v0.7 盐克数下线退役：克数留规则层，不再给假精确 */
function pctOf(v, base) {
  if (v == null || !isFinite(v) || !base) return 0;
  return Math.max(0, Math.min(100, Math.round((v / base) * 100)));
}

/** v0.7 盐三档：mean_g → light(≤4.5)/ok(≤6.5)/heavy；mean_g 缺失 → ''（不显示档位） */
function saltTier(meanG) {
  var m = meanG != null ? Number(meanG) : null;
  if (m == null || !isFinite(m)) return '';
  if (m <= 4.5) return 'light';
  if (m <= 6.5) return 'ok';
  return 'heavy';
}

/** 云函数 report 返回 → 页面视图模型（数字全部来自规则层，AI 只措辞）
 *  云路径补齐设计稿卡区（top/sug/kb/conc）：全部由规则层数字推导的确定性文案，
 *  不编造数据；spark 需要云端子周期序列，云端暂不返回 → 不渲染。 */
function mapCloudReport(res) {
  // 云函数返回 rules.evaluatePeriod 整体：{kind, days, metrics:{energy..diversity}, err}
  // （metrics/days 嵌套在内；兼容扁平旧形状）
  var ev = res.metrics || {};
  var m = ev.metrics || ev;
  var d = ev.days || res.days || {};
  var en = m.energy || {};
  var pr = m.protein || {};
  var sa = m.salt || {};
  var vf = m.vegFruit || {};
  var rec = d.recorded || 0;
  // v0.7 盐三档（克数留规则层内部，不再给用户「日均 5.8g」的假精确）
  var saTier = saltTier(sa.mean_g);
  var metrics = [
    {
      label: i18n.t('rep.m.energy', { a: en.pass_days || 0, b: rec }),
      value: fmt0(en.mean) + '/' + (en.target || 1800),
      pct: pctOf(en.mean, en.target || 1800),
      color: 'green'
    },
    {
      label: i18n.t('rep.m.protein', { a: pr.pass_days || 0, b: rec }),
      value: (pr.mean_g != null ? fmt0(pr.mean_g) : '—') + i18n.t('rep.gday'),
      pct: pctOf(pr.mean_g, 60),
      color: 'blue'
    },
    {
      // label=三档；value=温和的天数描述（over_days 是规则层既有口径，不新造数据）
      label: saTier ? i18n.t('report.saltTier.' + saTier) : i18n.t('rep.salt'),
      value: sa.over_days > 0
        ? i18n.t('rep.saltDays', { n: sa.over_days })
        : (sa.mean_g != null ? i18n.t('rep.saltNone') : '—'),
      pct: pctOf(sa.mean_g, 5),
      color: 'coral',
      warn: sa.mean_g != null && sa.mean_g >= 5
    },
    {
      // v0.7 蔬菜正向框架：只说「出场 N 天」，不说达标/仅 N 天
      label: i18n.t('rep.veg', { n: vf.pass_days || 0 }),
      value: (vf.mean_g != null ? fmt0(vf.mean_g) : '—') + i18n.t('rep.gday'),
      pct: pctOf(vf.mean_g, 500),
      color: 'violet'
    }
  ];

  // ---- v0.6 R-007：周视图第 5 条绿 bar（食物多样性 ≥25 种/周，唯一「夸人」的规则） ----
  var div = m.diversity || {};
  if (res.kind === 'week' && div.kinds != null) {
    metrics.push({
      label: i18n.t(div.pass ? 'rep.div.ok' : 'rep.div', { n: div.kinds }),
      value: i18n.t('rep.div.target'),
      pct: pctOf(div.kinds, div.target || 25),
      color: 'green'  // var(--green)=#58b273，正向规则亮绿不亮红
    });
  }

  // ---- v0.6 建议回头看：上周建议本周自动复算（云端 breakdown.lookback，没给就不渲染） ----
  var lb = res.breakdown && res.breakdown.lookback;
  var lbText = lb ? shareFlow.lookbackText(lb, i18n.t) : '';

  // ---- 规则层衍生卡区（设计稿：洞察/建议/小知识/结论）----
  var daysTotal = d.total || rec || 1;
  var passRate = {
    energy: rec ? (en.pass_days || 0) / rec : 0,
    protein: rec ? (pr.pass_days || 0) / rec : 0,
    vegFruit: rec ? (vf.pass_days || 0) / rec : 0
  };
  var saltBad = sa.mean_g != null && sa.mean_g >= 5;
  var worst = null;
  if (saltBad) worst = 'salt';
  else {
    var low = ['energy', 'protein', 'vegFruit'].sort(function (a, b) { return passRate[a] - passRate[b]; })[0];
    if (passRate[low] < 0.6) worst = low;
  }
  // 建议五句 / 小知识四条 / hit 四词 / 各卡出处串 → rep.sug.* / rep.kb.* / rep.hit.* / rep.src.*（i18n 补齐区）
  var SUG = {
    salt: i18n.t('rep.sug.salt'),
    energy: i18n.t('rep.sug.energy'),
    protein: i18n.t('rep.sug.protein'),
    vegFruit: i18n.t('rep.sug.vegFruit'),
    none: i18n.t('rep.sug.none')
  };
  var KB = {
    salt: { title: i18n.t('rep.kb.salt.t'), content: i18n.t('rep.kb.salt.c'), source: i18n.t('rep.src.kb.salt') },
    energy: { title: i18n.t('rep.kb.energy.t'), content: i18n.t('rep.kb.energy.c'), source: i18n.t('rep.src.kb.energy') },
    protein: { title: i18n.t('rep.kb.protein.t'), content: i18n.t('rep.kb.protein.c'), source: i18n.t('rep.src.kb.protein') },
    vegFruit: { title: i18n.t('rep.kb.vegFruit.t'), content: i18n.t('rep.kb.vegFruit.c'), source: i18n.t('rep.src.kb.vegFruit') }
  };
  var hit = [];
  if (passRate.energy >= 0.6) hit.push(i18n.t('rep.hit.energy'));
  if (passRate.protein >= 0.6) hit.push(i18n.t('rep.hit.protein'));
  if (!saltBad) hit.push(i18n.t('rep.hit.salt'));
  if (passRate.vegFruit >= 0.6) hit.push(i18n.t('rep.hit.vegFruit'));
  // hit 连接分隔符是显示层措辞（词条包未单列键）：zh 顿号、en 逗号空格
  var hitJoin = hit.join(i18n.getLang() === 'en' ? ', ' : '、');

  var aiText = res.ai_text || res.template_text || '';
  return {
    label: (res.period && res.period.label) || '',
    metrics: metrics,
    ai: aiText ? { text: aiText, note: i18n.t('rep.ai.note') } : null,
    top: rec ? {
      // v0.7：盐/蔬菜短板句改温和邀请与正向框架，不再输出克数与「超/仅」判定式
      text: worst === 'salt'
        ? i18n.t('report.saltGentle')
        : worst === 'vegFruit'
          ? i18n.t('rep.vegTop', { n: vf.pass_days || 0 })
          : worst
            ? i18n.t('rep.top.worst', {
                name: i18n.t('rep.hit.' + worst),   // worst 此处只可能是 energy|protein
                rec: rec,
                pass: m[worst] ? m[worst].pass_days || 0 : 0
              })
            : i18n.t('rep.top.ok', { n: hit.length }),
      src: i18n.t('rep.src.rules')
    } : null,
    sug: rec ? { text: SUG[worst || 'none'], src: i18n.t('rep.src.sug') } : null,
    kb: rec ? KB[worst || 'energy'] : null,
    conc: rec ? {
      text: i18n.t('rep.conc', { rec: rec, total: daysTotal, n: hit.length })
        + (hit.length ? i18n.t('rep.conc.hits', { hits: hitJoin }) : ''),
      src: i18n.t('rep.src.sum')
    } : null,
    lookback: lbText ? { text: lbText, src: i18n.t('rep.src.lookback') } : null,
    err: res.err_note ? { text: res.err_note, src: i18n.t('rep.src.r006') } : null
  };
}

Page({
  data: {
    kinds: KINDS,
    kind: 'week',
    index: 0,
    label: '',
    report: null,
    emptyMsg: '',
    gateT: '',   // 空态「出报门槛」行（rep.gate）
    srcT: '',    // 各卡「出处 ·」前缀（rep.src）
    prevOff: false,
    nextOff: false
  },

  onLoad: function () {
    // 周期名走 i18n（rep.p.*）
    var ks = KINDS.map(function (it) {
      return { k: it.k, name: i18n.t('rep.p.' + it.k) };
    });
    // 设计稿口径：默认落在「上一份完整周期」；若该期不足出报天数，自动回落当前期
    // （云端 index 带符号：0=当前期，-1=上一期，+1=未来期）
    this._fellBack = false;
    // gateT（空态出报门槛行）/ srcT（各卡「出处 ·」前缀）给 wxml 用（i18n 补齐区 rep.gate / rep.src）
    this.setData({
      kinds: ks, kind: 'week', index: -1,
      retryTxt: i18n.t('hist.retry'),
      gateT: i18n.t('rep.gate'),
      srcT: i18n.t('rep.src')
    });
    this.loadReport();
  },

  loadReport: function () {
    var that = this;
    var kind = this.data.kind;
    var index = this.data.index;
    api.callFunction('report', { kind: kind, index: index }).then(function (res) {
      if (res && res.empty) {
        // 默认落在上一份完整周期、但该期不足出报 → 回落当前期（只回一次）
        if (index < 0 && !that._fellBack) {
          that._fellBack = true;
          that.setData({ index: 0 });
          that.loadReport();
          return;
        }
        // 不足出报天数（如月报需满 14 天）：占位说明，不假装有报告
        that.setData({
          report: null,
          label: '',
          emptyMsg: res.msg || i18n.t('rep.empty.need', { need: res.need_days, have: res.days_recorded }),
          prevOff: false,       // 往更早翻，翻过头会得到 empty 占位
          nextOff: index >= 0   // 当前周期已是最新，再往新没有了
        });
        return;
      }
      var vm = mapCloudReport(res);
      that.setData({
        label: vm.label,
        report: vm,
        emptyMsg: '',
        prevOff: false,       // 往更早翻，翻过头会得到 empty 占位
        nextOff: index >= 0   // 当前周期已是最新，再往新没有了
      });
    }).catch(function (err) {
      // v1.1.1 去演示化：云失败 = 空态 + 重试，绝不摆 mock 报告
      console.warn('[report] 云函数失败:', err);
      that.setData({
        report: null,
        label: '',
        emptyMsg: i18n.t('rep.loaderr'),
        loadErr: true,
        prevOff: false,
        nextOff: index >= 0
      });
    });
  },

  onRetry: function () {
    this._fellBack = false;
    this.setData({ loadErr: false });
    this.loadReport(this.data.kind, this.data.index);
  },

  onKindTap: function (e) {
    var k = e.currentTarget.dataset.k;
    if (k === this.data.kind) return;
    this._fellBack = false;
    this.setData({ kind: k, index: -1 });
    this.loadReport();
  },

  onPrevTap: function () {
    if (this.data.prevOff) return;   // 边界置灰：opacity .25 + 不可点
    this.setData({ index: this.data.index - 1 });
    this.loadReport();
  },

  onNextTap: function () {
    if (this.data.nextOff) return;
    this.setData({ index: this.data.index + 1 });
    this.loadReport();
  }
});
