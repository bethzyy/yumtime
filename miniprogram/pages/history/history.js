/**
 * pages/history · 历史页（月/年双视图 · 跨年跳转）—— v1.1.1 真数据版
 * 月视图：该月每日格子（绿点=有记录、橙点=折盐超限），周一开头；
 * 年视图：12 个月汇总格（点月份进当月）；上滑加载更早的月份；空月不假装有数据。
 * 数据：today 云函数 {action:'history', mode:'month'|'year'}（真实 meals/meal_items 聚合）。
 * v1.1.1 去演示化：整页不再引用 mock —— 加载失败显示重试，绝不摆假数字。
 * 双语：文案全走 i18n 词条（zh/en），onShow 语言变化时从缓存的原始数据重渲染。
 */
var api = require('../../utils/api.js');
var i18n = require('../../i18n/index.js');

/** 周一~周日表头（词条 hist.wk.1-7：zh 一~日 / en M T W T F S S） */
function weekHeadT() {
  var arr = [];
  for (var i = 1; i <= 7; i++) arr.push(i18n.t('hist.wk.' + i));
  return arr;
}

function pad2(n) { return n < 10 ? '0' + n : '' + n; }
function monthKey(y, m) { return y + '-' + pad2(m); }

/** 月视图模型：日历格子 + 当天卡 + 空月占位（全部真实数据，res = 云端原始返回） */
function buildMonthVM(res, y, m, todayStr, texts) {
  var days = (res && res.days) || {};
  var off = (new Date(y, m - 1, 1).getDay() + 6) % 7; // 周一开头
  var nd = new Date(y, m, 0).getDate();
  var cells = [];
  var seq = 0;
  for (var i = 0; i < off; i++) cells.push({ blank: true, i: seq++ });
  var tk = monthKey(y, m);
  var dayCount = 0;
  var warnCount = 0;
  for (var d = 1; d <= nd; d++) {
    var key = tk + '-' + pad2(d);
    var day = days[key];
    if (day) {
      dayCount++;
      if (day.warn) warnCount++;
    }
    cells.push({
      i: seq++,
      d: d,
      has: !!day,
      warn: !!(day && day.warn),
      today: key === todayStr
    });
  }

  // 当天卡：当月=今天；历史月=最近有记录的一天（标题不带「今天」）
  var daycard = null;
  var sel = res && res.sel;
  if (sel && sel.date) {
    var parts = sel.date.split('-');
    var dNum = Number(parts[2]);
    var isToday = res.is_today && sel.date === todayStr;
    // 日期格式走词条 hist.ymd：zh「{m}月{d}日」/ en「{m}/{d}」
    var title = texts.ymd.replace('{m}', Number(parts[1])).replace('{d}', dNum);
    if (isToday) title += texts.todayTag;
    var sub = '';
    if (sel.n) {
      var meals = sel.n - (sel.snacks || 0);
      sub = meals + texts.mealUnit + (sel.snacks ? ' ' + sel.snacks + texts.snackUnit : '') +
        ' · ' + (sel.kcal == null ? texts.kcalUnknown : sel.kcal + texts.kcalUnit);
    } else if (isToday) {
      sub = texts.noneToday;
    }
    daycard = { title: title, sub: sub, spark: null, note: '', tip: '' };
    var spark = res.spark;
    if (spark && spark.has) {
      daycard.spark = spark.pcts;
      daycard.note = texts.sparkNote;
      daycard.tip = spark.warnN > 0 ? texts.sparkWarn.replace('{n}', spark.warnN) : texts.sparkOk;
    }
  }

  return {
    y: y, m: m,
    title: texts.ym.replace('{y}', y).replace('{m}', m),
    cells: cells,
    hasStat: dayCount > 0,
    days: dayCount,
    warnDays: warnCount,
    daycard: daycard,
    /* 月摘要行（历史月有记录时给一句真话） */
    monthNote: dayCount ? texts.monthDays.replace('{n}', dayCount) : ''
  };
}

/** 跳年列表：首条记录年 → 今年（只有加载过数据的年份给真实天数） */
function buildYearList(firstStr, nowStr, yearNotes) {
  var list = [];
  if (!firstStr) {
    list.push({ y: Number(nowStr.slice(0, 4)), note: '' });
    return list;
  }
  var fy = Number(firstStr.slice(0, 4));
  var ny = Number(nowStr.slice(0, 4));
  for (var y = ny; y >= fy; y--) {
    list.push({ y: y, note: yearNotes[y] || '' });
  }
  return list;
}

Page({
  data: {
    lang: 'zh',
    weekHead: [],
    y: 2026, m: 10, mode: 'month',
    title: '',
    months: [],
    yearCells: [], yearTotal: 0,
    yearSheet: { show: false, list: [], sub: '' },
    prevOff: false, nextOff: false,
    loadingOlder: false,
    loadErr: false,
    texts: {}
  },

  onLoad: function () {
    this._raw = {};        // monthKey → 云端原始返回（语言切换重渲染用）
    this._yearRaw = {};    // y → 年视图原始返回
    this._today = this.localToday();
    var d = this.data;
    d.y = Number(this._today.slice(0, 4));
    d.m = Number(this._today.slice(5, 7));
    this.setData({ lang: i18n.getLang() });
    this.applyTexts();
    this.applyView();
  },

  localToday: function () {
    var t = new Date();
    return t.getFullYear() + '-' + pad2(t.getMonth() + 1) + '-' + pad2(t.getDate());
  },

  onShow: function () {
    var lang = i18n.getLang();
    if (lang !== this.data.lang) {
      this.setData({ lang: lang });
      this.applyTexts();
      this.applyView(true); // 从缓存原始数据重渲染
    }
  },

  /* ---------------- 文案（语言切换时重取） ---------------- */
  applyTexts: function () {
    this.setData({
      weekHead: weekHeadT(),
      texts: {
        ymd: i18n.t('hist.ymd'),        // zh {m}月{d}日 / en {m}/{d}
        ym: i18n.t('hist.ym'),          // zh {y}年{m}月 / en {y} · {m}
        y: i18n.t('hist.y'),            // zh {y}年 / en {y}
        jump: i18n.t('hist.jump'),
        month: i18n.t('hist.month'),
        year: i18n.t('hist.year'),
        loadErr: i18n.t('hist.loaderr'),
        retry: i18n.t('hist.retry'),
        empty: i18n.t('hist.empty'),
        emptyHint: i18n.t('hist.empty.hint'),
        loading: i18n.t('hist.loading'),
        yearHead: i18n.t('hist.year.head'),
        recN: i18n.t('hist.rec.n'),
        dayUnit: i18n.t('hist.day.unit'),
        monthUnit: i18n.t('hist.month.unit'),
        future: i18n.t('hist.future'),
        none: i18n.t('hist.none'),
        sheetT: i18n.t('hist.sheet.t'),
        yearUnit: i18n.t('hist.year.unit'),
        todayTag: i18n.t('hist.today.tag'),
        mealUnit: i18n.t('hist.meal.unit'),
        snackUnit: i18n.t('hist.snack.unit'),
        kcalUnit: i18n.t('hist.kcal.unit'),
        kcalUnknown: i18n.t('hist.kcal.unknown'),
        noneToday: i18n.t('hist.none.today'),
        sparkNote: i18n.t('hist.spark.note'),
        sparkWarn: i18n.t('hist.spark.warn'),
        sparkOk: i18n.t('hist.spark.ok'),
        monthDays: i18n.t('hist.month.days')
      }
    });
  },

  /* ---------------- 视图渲染（rerenderOnly=用缓存不重新拉云） ---------------- */
  applyView: function (rerenderOnly) {
    var d = this.data;
    if (d.mode === 'year') {
      this.loadYear(d.y, rerenderOnly);
    } else {
      this.setData({ months: [], loadErr: false });
      this.loadMonth(d.y, d.m);
    }
  },

  loadMonth: function (y, m) {
    var that = this;
    var key = monthKey(y, m);
    if (this._raw[key]) { this.renderMonths(); return; }
    api.callFunction('today', {
      action: 'history', mode: 'month', y: y, m: m,
      tz_offset: -new Date().getTimezoneOffset()
    }).then(function (res) {
      that._raw[key] = res;
      that.renderMonths();
    }).catch(function (err) {
      console.warn('[history] 拉取失败:', err);
      if (!that.data.months.length) that.setData({ loadErr: true });
      wx.showToast({ title: api.friendly(err), icon: 'none' });
    });
  },

  renderMonths: function () {
    var that = this;
    var keys = Object.keys(this._raw).sort();
    if (!keys.length) return;
    // 从最早已加载月到当前月依序渲染（上滑追加的历史月在上面）
    var first = this.firstBound();
    var list = keys.map(function (k) {
      var p = k.split('-');
      return buildMonthVM(that._raw[k], Number(p[0]), Number(p[1]), that._today, that.data.texts);
    });
    var cur = monthKey(this.data.y, this.data.m);
    this.setData({
      months: list,
      loadErr: false,
      prevOff: first ? (monthKey(this.data.y, this.data.m) <= monthKey(Number(first.slice(0, 4)), Number(first.slice(5, 7)))) : false,
      nextOff: monthKey(this.data.y, this.data.m) >= this._nowBound(),
      title: this.data.texts.ym.replace('{y}', this.data.y).replace('{m}', this.data.m)
    });
  },

  firstBound: function () {
    for (var k in this._raw) {
      var r = this._raw[k];
      if (r && r.first) return r.first;
    }
    return null;
  },
  _nowBound: function () {
    for (var k in this._raw) {
      var r = this._raw[k];
      if (r && r.now) return r.now.slice(0, 7);
    }
    return this._today.slice(0, 7);
  },

  loadYear: function (y, rerenderOnly) {
    var that = this;
    if (this._yearRaw[y]) { this.renderYear(); return; }
    api.callFunction('today', {
      action: 'history', mode: 'year', y: y,
      tz_offset: -new Date().getTimezoneOffset()
    }).then(function (res) {
      that._yearRaw[y] = res;
      that.renderYear();
    }).catch(function (err) {
      console.warn('[history] 年视图拉取失败:', err);
      that.setData({ loadErr: !that._yearRaw[y] });
      wx.showToast({ title: api.friendly(err), icon: 'none' });
    });
  },

  renderYear: function () {
    var res = this._yearRaw[this.data.y];
    if (!res) return;
    var t = this.data.texts;
    var cells = (res.months || []).map(function (mo) {
      var note = '';
      if (mo.state === 'ok') {
        note = t.monthDays.replace('{n}', mo.days);
        if (mo.warn) note += ' · ' + i18n.t('hist.warn.short').replace('{n}', mo.warn);
      }
      return { m: mo.m, state: mo.state, days: mo.days, warn: mo.warn, note: note };
    });
    this.setData({
      yearCells: cells,
      yearTotal: res.total || 0,
      loadErr: false,
      prevOff: res.first ? this.data.y <= Number(res.first.slice(0, 4)) : false,
      nextOff: this.data.y >= Number(res.now.slice(0, 4)),
      title: this.data.texts.y.replace('{y}', this.data.y)
    });
  },

  /* ---------------- 顶栏交互 ---------------- */
  onPrevTap: function () {
    var d = this.data;
    if (d.mode === 'year') {
      if (d.prevOff) return;
      this.setData({ y: d.y - 1 });
      this.loadYear(d.y - 1);
    } else {
      if (d.prevOff) return;
      var p = d.m === 1 ? { y: d.y - 1, m: 12 } : { y: d.y, m: d.m - 1 };
      this.setData({ y: p.y, m: p.m });
      this.loadMonth(p.y, p.m);
    }
  },
  onNextTap: function () {
    var d = this.data;
    if (d.mode === 'year') {
      if (d.nextOff) return;
      this.setData({ y: d.y + 1 });
      this.loadYear(d.y + 1);
    } else {
      if (d.nextOff) return;
      var n = d.m === 12 ? { y: d.y + 1, m: 1 } : { y: d.y, m: d.m + 1 };
      this.setData({ y: n.y, m: n.m });
      this.loadMonth(n.y, n.m);
    }
  },
  onTitleTap: function () {
    var first = this.firstBound();
    var notes = {};
    var nowY = Number(this._nowBound().slice(0, 4));
    for (var y in this._yearRaw) {
      var r = this._yearRaw[y];
      if (r && r.total != null) notes[y] = i18n.t('hist.year.note', { n: r.total });
    }
    this.setData({
      'yearSheet.show': true,
      'yearSheet.list': buildYearList(first, this._nowBound() + '-01', notes),
      'yearSheet.sub': first
        ? i18n.t('hist.sheet.sub').replace('{d}', first).replace('{y}', Math.max(0, nowY - Number(first.slice(0, 4)) + 1))
        : i18n.t('hist.sheet.nofirst')
    });
  },
  onYearSheetClose: function () {
    this.setData({ 'yearSheet.show': false });
  },
  onSheetNoop: function () {},
  onModeTap: function (e) {
    var mode = e.currentTarget.dataset.mode;
    if (mode === this.data.mode) return;
    this.setData({ mode: mode, loadErr: false });
    this.applyView();
  },
  onYearPick: function (e) {
    var y = Number(e.currentTarget.dataset.y);
    this.setData({ y: y, 'yearSheet.show': false });
    if (this.data.mode === 'year') this.loadYear(y);
    else { this.setData({ m: Number(this._today.slice(5, 7)) }); this.loadMonth(y, this.data.m); }
  },

  /* 年视图点月份 → 进当月 */
  onYearCellTap: function (e) {
    var m = Number(e.currentTarget.dataset.m);
    var state = e.currentTarget.dataset.state;
    if (state === 'future') {
      wx.showToast({ title: i18n.t('hist.future'), icon: 'none' });
      return;
    }
    this.setData({ m: m, mode: 'month' });
    this.loadMonth(this.data.y, m);
  },

  /* 月视图点日期 → 真实当天摘要（回看照片 M1 接） */
  onDayTap: function (e) {
    var d = e.currentTarget.dataset;
    var key = d.y + '-' + pad2(Number(d.m)) + '-' + pad2(Number(d.d));
    var res = this._raw[monthKey(Number(d.y), Number(d.m))];
    var day = res && res.days && res.days[key];
    if (!day) {
      wx.showToast({ title: i18n.t('hist.ymd', { m: Number(d.m), d: Number(d.d) }) + ' ' + i18n.t('hist.norec'), icon: 'none' });
      return;
    }
    var t = this.data.texts;
    var meals = day.n - (day.snacks || 0);
    var body = meals + t.mealUnit + (day.snacks ? ' ' + day.snacks + t.snackUnit : '') +
      ' · ' + (day.kcal == null ? t.kcalUnknown : day.kcal + t.kcalUnit);
    if (day.salt != null) body += ' · ' + i18n.t('hist.salt').replace('{g}', day.salt);
    wx.showModal({
      title: i18n.t('hist.ymd', { m: Number(d.m), d: Number(d.d) }),
      content: body + '\n' + i18n.t('hist.daytap.m1'),
      showCancel: false,
      confirmText: i18n.t('hist.ok')
    });
  },

  onRetry: function () {
    this.applyView();
  },

  /* 上滑（滚动到底）加载更早的月份 */
  onReachBottom: function () {
    if (this.data.mode !== 'month' || this.data.loadingOlder) return;
    var keys = Object.keys(this._raw).sort();
    if (!keys.length) return;
    var oldest = keys[0].split('-');
    var first = this.firstBound();
    if (first && keys[0] <= monthKey(Number(first.slice(0, 4)), Number(first.slice(5, 7)))) return;
    var p = Number(oldest[1]) === 1 ? { y: Number(oldest[0]) - 1, m: 12 } : { y: Number(oldest[0]), m: Number(oldest[1]) - 1 };
    this.setData({ loadingOlder: true });
    var that = this;
    api.callFunction('today', {
      action: 'history', mode: 'month', y: p.y, m: p.m,
      tz_offset: -new Date().getTimezoneOffset()
    }).then(function (res) {
      that._raw[monthKey(p.y, p.m)] = res;
      that.setData({ loadingOlder: false });
      that.renderMonths();
    }).catch(function () {
      that.setData({ loadingOlder: false });
    });
  }
});
