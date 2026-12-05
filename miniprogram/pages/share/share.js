/**
 * pages/share · 分享（S7 地图 + S8 广场 同页双视图 · tabBar 第 4 格）
 * - 地图视图：TOP3 聚合卡（navy）→ 全球点亮墙（6 列 tier 色格）→ 四档图例 →
 *   热门国家行（tap→国家页）→ 我的国家·城市行（tap→分享资料页）→ 文化小注 → 承诺微字条
 * - 广场视图：国家 chips 筛选 → 晒卡列表（图 + 标题 + ❤ 点赞乐观更新/失败回滚 + 元信息行）→
 *   我的卡（pending 虚线卡 / reject 可撤回）→ 上拉分页（onReachBottom）→ 承诺微字条
 *   （v0.7 元信息行时间粗化：今天/昨天 + 餐段，不显示具体时刻，见 coarseTime）
 * - 数据：map_stats {} / feed_list {action:'list'} / user {action:'get'}（我的国家行）
 * - 首问：ds_share_asked 未存过 → showModal「参与饮食地图？」→ user.setShare map_share
 * - 语言：onShow 检测变化 → 重取词条 + 从缓存的原始数据重渲染（菜名/nickname 用户内容不翻译）
 * - config.share.enabled=false → 整页占位（share.off.*）；云函数失败保留零值态 + 雨天 toast，不崩
 */
var api = require('../../utils/api.js');
var i18n = require('../../i18n/index.js');
var countries = require('../../utils/countries.js');

var ASKED_KEY = 'ds_share_asked';

/* 热门国家行左侧圆底色（设计稿 pastel 轮换） */
var TH_BG = ['#fde9d9', '#ffe3df', '#dff2e9', '#e8f0ff', '#f3e8ff', '#fdf3d9'];

/** v0.7 时间粗化（晒卡降社交压力，不显示具体时刻）：
 *  同一天 → 今天+餐段；昨天 → 昨天+餐段；更早 → 只留餐段；无餐段数据 → 只留今天/昨天。
 *  日差口径沿用本地时区日历日（与旧 relTime 同法）；词条走 coarse.*（中英同步）。 */
var MEAL_SEG = {
  '早餐': 'coarse.m.breakfast',
  '午餐': 'coarse.m.lunch',
  '晚餐': 'coarse.m.dinner',
  '加餐': 'coarse.m.snack'
};
function coarseTime(ts, mealType) {
  if (!ts) return '';
  var d = new Date(ts);
  if (isNaN(d.getTime())) return '';
  var now = new Date();
  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate();
  }
  var day = '';
  if (sameDay(d, now)) day = i18n.t('coarse.today');
  else if (sameDay(d, new Date(now.getTime() - 86400e3))) day = i18n.t('coarse.yesterday');
  var seg = mealType && MEAL_SEG[mealType] ? i18n.t(MEAL_SEG[mealType]) : '';
  if (day && seg) return i18n.getLang() === 'en' ? day + ' · ' + seg : day + seg;
  return day || seg;
}

/** 点亮墙格内文字：zh 用中文名首字（设计稿口径），en 用 2 字母码小字 */
function wallLabel(x, lang) {
  if (lang === 'en') return x.code || '';
  var zh = x.zh || (x.code ? countries.countryName(x.code, 'zh') : '') || '';
  return zh.charAt(0);
}

/** feed_list 公开卡 → 视图模型（字段防御：A1 契约为准，缺了不崩） */
function mapCard(c, liked, lang) {
  var id = c.feed_id || c._id || '';
  var dishes = (c.dish_names || []).join('·');
  var note = c.note || c.title || '';
  var place = '';
  if (c.country) {
    place = countries.countryName(c.country, lang);
    if (c.city) place += '·' + (lang === 'en' ? countries.cityName(c.country, c.city) : c.city);
  }
  var time = coarseTime(c.ts || c.created_at || c.meal_ts, c.meal_type);
  var parts = [];
  if (place) parts.push(place);
  if (c.nickname) parts.push(c.nickname);
  if (time) parts.push(time);
  if (dishes && note) parts.push(dishes); // 标题取了「一句话」时，菜名进元信息行（设计稿口径）
  return {
    feed_id: id,
    url: c.url || c.photo || '',
    title: note || dishes,
    likes: c.likes || 0,
    liked: !!liked,
    meta: parts.join(' · ')
  };
}

/** 我的卡（pending / reject）→ 视图模型；reject_reason 码翻文案 */
function mapMyCard(c, lang) {
  var id = c.feed_id || c._id || '';
  var dishes = (c.dish_names || []).join('·');
  var rc = c.reject_reason || c.reason || '';
  var reason = '';
  if (rc === 'ai') reason = i18n.t('share.gate.ai');
  else if (rc === 'phash') reason = i18n.t('share.gate.phash');
  else if (rc === 'sec') reason = i18n.t('share.gate.sec');
  else if (rc === 'report') reason = i18n.t('share.gate.report');
  return {
    feed_id: id,
    status: c.status || 'pending',
    title: c.note || dishes,
    time: coarseTime(c.ts || c.created_at || c.meal_ts, c.meal_type),
    reason: reason
  };
}

Page({
  data: {
    lang: 'zh',
    view: 'map',
    enabled: true,
    loading: false,
    /* 文案（i18n 静态取，onShow 语言变化时重取） */
    hsegMap: '', hsegSq: '', offT: '', offS: '',
    headline: '', top3T: '', top3Sub: '', wallTitle: '',
    legend: [],
    hotTitle: '', noteTitle: '', noteBody: '', mapFoot: '',
    minePendT: '', minePendS: '', mineRejT: '',
    sqEmpty: '', sqFoot: '', loadMoreT: '', withdrawT: '',
    /* 地图视图 */
    top3: [],
    wall: [],
    hotRows: [],
    mineRow: { b: '', s: '' },
    /* 广场视图 */
    chips: [],
    activeChip: 'all',
    cards: [],
    myCards: [],
    page: 0,
    hasMore: false
  },

  onLoad: function () {
    this._mapRaw = null;       // map_stats 原始返回（语言切换时重渲染用）
    this._wallSorted = [];     // 按 users 降序的 wall（chips 前 5 取自这里）
    this._cardsRaw = [];       // 已加载的公开卡原始数组（含翻页累计）
    this._myCardsRaw = [];     // 我的卡原始数组
    this._likedMap = {};       // feed_id → true（本人点赞）
    this._cardsChip = 'all';   // 当前卡归属的国家筛选（失败回滚 chip 高亮用）
    this._shareProfile = null; // user.get 的 share 档案
    this._shown = false;       // onShow 首次跳过（onLoad 已拉过广场）
    this.setData({ lang: i18n.getLang() });
    this.applyTexts();
    this.loadMap();
    this.loadFeed(true);
    this.maybeAskConsent();
  },

  onShow: function () {
    var lang = i18n.getLang();
    if (lang !== this.data.lang) {
      this.setData({ lang: lang });
      this.applyTexts();
      this.renderMap();
      this.renderCards();
      this.renderMine();
    }
    this.loadProfile();
    // 非首次 onShow：刷一遍广场（晒完卡回来能看到「审核中」）
    if (this._shown) this.loadFeed(true);
    else this._shown = true;
  },

  onReachBottom: function () {
    if (this.data.view !== 'sq') return;
    if (!this.data.hasMore || this.data.loading) return;
    this.loadFeed(false);
  },

  /* ---------------- 文案 ---------------- */
  applyTexts: function () {
    this.setData({
      hsegMap: i18n.t('share.hseg.map'),
      hsegSq: i18n.t('share.hseg.sq'),
      offT: i18n.t('share.off.t'),
      offS: i18n.t('share.off.s'),
      headline: i18n.t('map.headline'),
      top3T: i18n.t('map.top3.t'),
      wallTitle: i18n.t('map.wall.title'),
      legend: [
        { cls: 'hot', label: i18n.t('map.legend.hot') },
        { cls: 'lit', label: i18n.t('map.legend.lit') },
        { cls: 'mid', label: i18n.t('map.legend.mid') },
        { cls: 'dim', label: i18n.t('map.legend.dim') }
      ],
      hotTitle: i18n.t('map.hot.title'),
      noteTitle: i18n.t('map.note.title'),
      noteBody: i18n.t('map.note.body'),
      mapFoot: i18n.t('map.foot'),
      minePendT: i18n.t('sq.mine.pending'),
      minePendS: i18n.t('sq.mine.pending.s'),
      mineRejT: i18n.t('sq.mine.reject'),
      sqEmpty: i18n.t('sq.empty'),
      sqFoot: i18n.t('sq.foot'),
      loadMoreT: i18n.t('sq.loadmore'),
      withdrawT: i18n.t('share.withdraw')
    });
    this.renderChips();
    this.renderMine();
  },

  /* ---------------- 数据加载 ---------------- */
  loadMap: function () {
    var that = this;
    api.callFunction('map_stats', {}).then(function (res) {
      that._mapRaw = res;
      that.renderMap();
    }).catch(function (err) {
      // 雨天：保留零值态 + 提示，不崩
      wx.showToast({ title: api.friendly(err), icon: 'none' });
    });
  },

  loadFeed: function (reset) {
    var that = this;
    if (this.data.loading) return;
    var p = reset ? 0 : this.data.page + 1;
    var payload = { action: 'list', page: p };
    if (this.data.activeChip && this.data.activeChip !== 'all') payload.country = this.data.activeChip;
    this.setData({ loading: true });
    api.callFunction('feed_list', payload).then(function (res) {
      if (res && res.enabled === false) {
        that.setData({ enabled: false, loading: false });
        return;
      }
      if (reset) that._cardsRaw = res.cards || [];
      else that._cardsRaw = that._cardsRaw.concat(res.cards || []);
      that._myCardsRaw = res.my_cards || [];
      that._cardsChip = that.data.activeChip;  // 当前卡归属的筛选（失败回滚 chip 高亮用）
      var liked = {};
      (res.my_liked || []).forEach(function (id) { liked[id] = true; });
      that._likedMap = liked;
      var upd = {
        page: (res.page != null) ? res.page : p,
        hasMore: !!res.has_more,
        loading: false
      };
      that.setData(upd);
      that.renderCards();
    }).catch(function (err) {
      var back = { loading: false };
      // 换筛选失败：chip 高亮回滚到当前卡实际归属的筛选项
      if (reset) back.activeChip = that._cardsChip || 'all';
      that.setData(back);
      wx.showToast({ title: api.friendly(err), icon: 'none' });
    });
  },

  loadProfile: function () {
    var that = this;
    api.callFunction('user', { action: 'get' }).then(function (res) {
      var u = (res && res.user) || {};
      that._shareProfile = (u && u.share) || res.share || {};
      that.renderMine();
    }).catch(function () {
      // 档案拿不到不阻断（我的国家行保持未设置态），不弹 toast 免打扰
    });
  },

  /** 首问：参与地图聚合（一次性，答案落 user.setShare + 本地 ds_share_asked） */
  maybeAskConsent: function () {
    try {
      if (wx.getStorageSync(ASKED_KEY)) return;
    } catch (e) { return; }
    var that = this;
    wx.showModal({
      title: i18n.t('ss.consent.t'),
      content: i18n.t('ss.consent.s'),
      confirmText: i18n.t('ss.consent.yes'),
      cancelText: i18n.t('ss.consent.no'),
      success: function (res) {
        var join = !!res.confirm;
        api.callFunction('user', { action: 'setShare', map_share: join }).catch(function () {});
        try { wx.setStorageSync(ASKED_KEY, '1'); } catch (e2) {}
        that.loadProfile();
      }
    });
  },

  /* ---------------- 渲染（从缓存原始数据 + 当前语言重算） ---------------- */
  renderMap: function () {
    var res = this._mapRaw;
    if (!res) return;
    if (res.enabled === false) {
      this.setData({ enabled: false });
      return;
    }
    var lang = this.data.lang;
    var top3 = (res.top3 || []).map(function (x) {
      // pct 口径防御：>1 视为已是百分数（31），(0,1] 视为小数（0.31 → 31）
      var pct = x.pct;
      if (typeof pct === 'number' && pct > 0 && pct <= 1) pct = Math.round(pct * 100);
      return {
        name: (lang === 'en' ? (x.en || x.zh) : (x.zh || x.en)) || '',
        pctText: (pct == null || pct === '') ? '' : (pct + '%')
      };
    });
    var wallSorted = (res.wall || []).slice().sort(function (a, b) {
      return (b.users || 0) - (a.users || 0);
    });
    this._wallSorted = wallSorted;
    // v1.1.1 全网格墙：点亮格按人数降序在前，静态表里没点亮的补灰格（dim）。
    // 冷启动（没人参与聚合）时墙也完整渲染 30 格，不再空无一物。
    var litMap = {};
    wallSorted.forEach(function (x) { if (x.code) litMap[x.code] = x; });
    var wall = wallSorted.map(function (x) {
      return { code: x.code, tier: x.tier || 'mid', label: wallLabel(x, lang) };
    });
    countries.COUNTRIES.forEach(function (c) {
      if (!litMap[c.code]) {
        wall.push({ code: c.code, tier: 'dim', label: wallLabel({ code: c.code, zh: c.zh }, lang) });
      }
    });
    var hotRows = (res.hot_rows || []).map(function (x, i) {
      var name = (lang === 'en' ? (x.en || x.zh) : (x.zh || x.en)) || '';
      var tops = (x.top || []).map(function (d) {
        return (lang === 'en' ? (d.en || d.zh) : (d.zh || d.en)) || '';
      }).filter(function (s) { return s; });
      return {
        code: x.code,
        badge: lang === 'zh' ? String(name || x.code || '').charAt(0) : (x.code || ''),
        bg: TH_BG[i % TH_BG.length],
        name: name,
        usersText: i18n.t('map.rec', { n: x.users || 0 }),
        topText: tops.length ? i18n.t('country.top', { c: tops.join(' · ') }) : ''
      };
    });
    // {n} 次识别：只用后端回的 total 字段，没有就藏（不编数）
    var sub = (res.total != null) ? i18n.t('map.top3.sub', { n: res.total }) : '';
    this.setData({ top3: top3, top3Sub: sub, wall: wall, hotRows: hotRows });
    this.renderChips();
  },

  renderChips: function () {
    var lang = this.data.lang;
    var list = [{ key: 'all', name: i18n.t('sq.chips.all') }];
    (this._wallSorted || []).slice(0, 5).forEach(function (x) {
      list.push({ key: x.code, name: countries.countryName(x.code, lang) });
    });
    this.setData({ chips: list });
  },

  renderCards: function () {
    var lang = this.data.lang;
    var liked = this._likedMap || {};
    var cards = (this._cardsRaw || []).map(function (c) {
      return mapCard(c, liked[c.feed_id || c._id], lang);
    });
    var myCards = (this._myCardsRaw || []).map(function (c) {
      return mapMyCard(c, lang);
    });
    this.setData({ cards: cards, myCards: myCards });
  },

  renderMine: function () {
    var p = this._shareProfile || {};
    var lang = this.data.lang;
    var b = i18n.t('map.mine');
    var s;
    if (p.country) {
      var cn = countries.countryName(p.country, lang);
      var city = p.city ? (lang === 'en' ? countries.cityName(p.country, p.city) : p.city) : '';
      b = b + ' · ' + cn + (city ? '·' + city : '');
      s = i18n.t('map.mine.sub');
    } else {
      s = i18n.t('map.mine.unset');
    }
    this.setData({ mineRow: { b: b, s: s } });
  },

  /* ---------------- 交互 ---------------- */
  onViewTap: function (e) {
    var v = e.currentTarget.dataset.v;
    if (!v || v === this.data.view) return;
    this.setData({ view: v });
  },

  onChipTap: function (e) {
    var k = e.currentTarget.dataset.k;
    if (!k || k === this.data.activeChip) return;
    this.setData({ activeChip: k, page: 0 });
    this.loadFeed(true);
  },

  /** 点赞 toggle：乐观 ±1，失败回滚 + 雨天 toast */
  onLikeTap: function (e) {
    var that = this;
    var id = e.currentTarget.dataset.id;
    if (!id) return;
    var cards = this.data.cards;
    var idx = -1;
    var card = null;
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].feed_id === id) { idx = i; card = cards[i]; break; }
    }
    if (!card || idx < 0) return;
    var wasLiked = card.liked;
    var oldLikes = card.likes;
    var newLikes = Math.max(0, oldLikes + (wasLiked ? -1 : 1));
    var upd = {};
    upd['cards[' + idx + '].liked'] = !wasLiked;
    upd['cards[' + idx + '].likes'] = newLikes;
    this.setData(upd);
    api.callFunction('feed_op', { action: wasLiked ? 'unlike' : 'like', feed_id: id })
      .then(function () {
        if (!wasLiked) that._likedMap[id] = true;
        else delete that._likedMap[id];
      })
      .catch(function (err) {
        var back = {};
        back['cards[' + idx + '].liked'] = wasLiked;
        back['cards[' + idx + '].likes'] = oldLikes;
        that.setData(back);
        wx.showToast({ title: api.friendly(err), icon: 'none' });
      });
  },

  /** 撤回我的卡（reject）：feed_op withdraw → 本地移除 */
  onWithdrawTap: function (e) {
    var that = this;
    var id = e.currentTarget.dataset.id;
    if (!id) return;
    api.callFunction('feed_op', { action: 'withdraw', feed_id: id }).then(function () {
      that._myCardsRaw = (that._myCardsRaw || []).filter(function (c) {
        return (c.feed_id || c._id) !== id;
      });
      that.renderCards();
      wx.showToast({ title: i18n.t('share.withdrawn'), icon: 'none' });
    }).catch(function (err) {
      wx.showToast({ title: api.friendly(err), icon: 'none' });
    });
  },

  onLoadMore: function () {
    this.loadFeed(false);
  },

  onCountryTap: function (e) {
    var code = e.currentTarget.dataset.code;
    if (!code) return;
    wx.navigateTo({ url: '/pages/country/country?code=' + code });
  },

  onMineTap: function () {
    wx.navigateTo({ url: '/pages/share-settings/share-settings' });
  }
});
