/**
 * pages/country · 国家页（S7 热门行/点亮墙 tap 进入 · 最小实现）
 * map_stats {country:code} → 国名（导航栏动态标题）+ 记录者数 + TOP 菜列表 + 文化小注。
 * 文化小注按 lang 选显 note_zh/note_en，出处灰字必标；reviewed=false 如实标「草稿·待复核」
 * （kb_food_notes 词典 v1 待人工复核 —— 诚实披露，不冒充已审内容）。
 * 空数据（<50 位记录者 / 聚合未生成）→ map.foot 口径占位，不假装有数据。
 */
var api = require('../../utils/api.js');
var i18n = require('../../i18n/index.js');
var countries = require('../../utils/countries.js');

Page({
  data: {
    lang: 'zh',
    code: '',
    name: '',
    usersText: '',
    topTitle: '',
    noteTitle: '',
    foods: [],
    notes: [],
    empty: false,
    emptyT: '',
    draftT: '',   // 草稿标记（country.draft）
    srcT: ''      // 「出处 ·」前缀（kb.src）
  },

  onLoad: function (options) {
    var code = (options && (options.code || options.country)) || '';
    var lang = i18n.getLang();
    this._raw = null;
    // 静态码表先出标题（云端失败时页面也不至于无名）
    var c0 = countries.findCountry(code);
    var name0 = c0 ? (lang === 'en' ? c0.en : c0.zh) : '';
    this.setData({
      lang: lang,
      code: code,
      name: name0
    });
    if (name0) wx.setNavigationBarTitle({ title: name0 });
    this.applyTexts();
    this.load();
  },

  onShow: function () {
    var lang = i18n.getLang();
    if (lang !== this.data.lang) {
      this.setData({ lang: lang });
      this.applyTexts();
      this.render();
    }
  },

  applyTexts: function () {
    this.setData({
      // v0.7 署名口径：聚合统计统一「小食光用户」视角，不说「某国人常吃」
      topTitle: i18n.t('country.topU'),
      noteTitle: i18n.t('country.note'),
      emptyT: i18n.t('map.foot'),
      // 草稿标记（country.draft）与「出处 ·」前缀（kb.src）统一走词条，切语言随 applyTexts 刷新
      draftT: i18n.t('country.draft'),
      srcT: i18n.t('kb.src')
    });
  },

  load: function () {
    var that = this;
    api.callFunction('map_stats', { country: this.data.code }).then(function (res) {
      that._raw = res;
      that.render();
    }).catch(function (err) {
      // 雨天：零值态占位（map.foot 口径）+ 提示，不崩
      that.setData({ empty: true });
      wx.showToast({ title: api.friendly(err), icon: 'none' });
    });
  },

  render: function () {
    var res = this._raw;
    if (!res) return;
    var lang = this.data.lang;
    var code = this.data.code;
    var name = countries.countryName(code, lang);
    if (!name || name === code) {
      name = (res.country && (lang === 'en' ? res.country.en : res.country.zh)) || code || '';
    }
    wx.setNavigationBarTitle({ title: name });

    var foods = (res.top_foods || []).map(function (x) {
      return {
        name: (lang === 'en' ? (x.en || x.zh) : (x.zh || x.en)) || '',
        count: x.count || 0
      };
    }).filter(function (f) { return f.name; });

    var notes = (res.notes || []).map(function (x) {
      return {
        dish: (lang === 'en' ? (x.en || x.zh) : (x.zh || x.en)) || '',
        text: (lang === 'en' ? (x.note_en || x.note_zh) : (x.note_zh || x.note_en)) || '',
        src: x.src || '',
        draft: x.reviewed === false
      };
    }).filter(function (n) { return n.dish || n.text; });

    this.setData({
      name: name,
      usersText: i18n.t('country.users', { n: res.users || 0 }),
      foods: foods,
      notes: notes,
      empty: !foods.length && !notes.length && !(res.users > 0)
    });
    this.applyTexts();  // 渲染后补一次文案（历史口径：topTitle 曾依赖国名，v0.7 起为固定署名句）
  }
});
