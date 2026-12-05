/**
 * pages/atlas · 食物贴纸簿（私有收集册 · 最小实现 · me 页入口进入）
 * user {action:'getAtlas'} → atlas 列表（dish/count/thumb 由 feed_ops.collectAtlas 聚合）
 * + kinds（累计枚数）/ week_new（本周新增）统计行。
 * 纯私有数据：菜名、次数只渲染不翻译；无 thumb 的格子用食物 emoji + 底色兜底。
 * 导航栏标题动态 = t('atlas.title')（语言切换时跟随）。
 * v0.7 贴纸框架：文案走 atlas.* 词条（已有 N 枚贴纸 · 无「集齐/收集完」压力词），
 * 只改措辞不改数据逻辑——收集到的每种食物 = 一枚贴纸。
 */
var api = require('../../utils/api.js');
var i18n = require('../../i18n/index.js');

var EMOJIS = ['🍚', '🍜', '🥗', '🍲', '🥘', '🍣', '🥟', '🍞', '🥩', '🥕', '🍤', '🥣'];
var BGS = ['#fde9d9', '#dff2e9', '#e8f0ff', '#f3e8ff', '#fdf3d9', '#ffe3df'];

Page({
  data: {
    lang: 'zh',
    title: '',
    sub: '',
    kindsText: '',
    weekText: '',
    atlas: [],
    emptyT: ''
  },

  onLoad: function () {
    this._raw = null;
    this.setData({ lang: i18n.getLang() });
    this.applyTexts();
    wx.setNavigationBarTitle({ title: i18n.t('atlas.title') });
    this.load();
  },

  onShow: function () {
    var lang = i18n.getLang();
    if (lang !== this.data.lang) {
      this.setData({ lang: lang });
      this.applyTexts();
      this.render();
      wx.setNavigationBarTitle({ title: i18n.t('atlas.title') });
    }
  },

  applyTexts: function () {
    this.setData({
      title: i18n.t('atlas.title'),
      sub: i18n.t('atlas.sub'),
      emptyT: i18n.t('atlas.empty')
    });
    if (this._raw) this.renderStats();
  },

  load: function () {
    var that = this;
    api.callFunction('user', { action: 'getAtlas' }).then(function (res) {
      that._raw = res;
      that.render();
    }).catch(function (err) {
      // 雨天：保留零值态（空收集册）+ 提示，不崩
      wx.showToast({ title: api.friendly(err), icon: 'none' });
    });
  },

  render: function () {
    var res = this._raw;
    if (!res) return;
    var list = (res.atlas || []).map(function (x, i) {
      return {
        dish: x.dish || '',
        count: x.count || 0,
        thumb: x.thumb || '',
        emoji: EMOJIS[i % EMOJIS.length],
        bg: BGS[i % BGS.length]
      };
    }).filter(function (c) { return c.dish; });
    this.setData({ atlas: list });
    this.renderStats();
  },

  renderStats: function () {
    var res = this._raw || {};
    var n = (res.kinds != null) ? res.kinds : this.data.atlas.length;
    this.setData({
      kindsText: i18n.t('atlas.kinds', { n: n || 0 }),
      weekText: (res.week_new || 0) > 0 ? i18n.t('atlas.week', { n: res.week_new }) : ''
    });
  }
});
