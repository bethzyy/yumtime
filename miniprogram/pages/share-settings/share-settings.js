/**
 * pages/share-settings · 分享资料（S9 · 从分享页/我的页 navigateTo 进入）
 * 五行：📍国家·城市（两级底部弹层手选，不读 GPS）→ 🕵昵称（内联输入弹层）→
 *       🗺参与饮食地图（switch，setShare map_share）→ 📤晒卡进广场（恒显「每次先问我」，tap 弹说明）→
 *       🚪退出分享平台（二次确认 → 逐条 feed_op withdraw → setShare 全关 → 返回）
 * 顶部 srule 说明 + 底部三行隐私卡 + rfoot 三层默认承诺（照设计稿 658-677 行）。
 * 数据：user {action:'get'} / {action:'setShare'}；国家城市表 utils/countries.js。
 * 语言：onShow 检测变化 → 重取词条 + 重建国家列表 + 重算行值（city/nickname 用户内容不翻译）。
 */
var api = require('../../utils/api.js');
var i18n = require('../../i18n/index.js');
var countries = require('../../utils/countries.js');

Page({
  data: {
    lang: 'zh',
    share: { country: '', city: '', nickname: '', map_share: false, square_join: false },
    /* 文案（i18n 静态取） */
    titleT: '', secPrivacy: '',
    countryLabel: '', countryValue: '',
    nickLabel: '', nickValue: '',
    mapLabel: '', mapValue: '',
    squareLabel: '', squareValue: '',
    exitLabel: '', exitValue: '',
    noteT: '', noteS: '',
    p1Label: '', p1Value: '', p2Label: '', p2Value: '', p3Label: '', p3Value: '',
    foot: '',
    pickCountryT: '', pickCityT: '', skipT: '',
    saveT: '', cancelT: '', okT: '', leaveT: '', stayT: '', nickPh: '',
    /* 弹层 */
    countrySheet: { show: false },
    citySheet: { show: false, code: '', name: '' },
    nickSheet: { show: false, value: '' },
    countryList: [],
    cityList: []
  },

  onLoad: function () {
    this.setData({ lang: i18n.getLang() });
    this.applyTexts();
    this.loadProfile();
  },

  onShow: function () {
    var lang = i18n.getLang();
    if (lang !== this.data.lang) {
      this.setData({ lang: lang });
      this.applyTexts();
    }
  },

  /* ---------------- 文案 ---------------- */
  applyTexts: function () {
    this.setData({
      titleT: i18n.t('ss.t'),
      secPrivacy: i18n.t('me.sec.privacy'),
      countryLabel: i18n.t('ss.country'),
      nickLabel: i18n.t('ss.nickname'),
      mapLabel: i18n.t('ss.map'),
      squareLabel: i18n.t('ss.square'),
      squareValue: i18n.t('ss.square.ask'),
      exitLabel: i18n.t('ss.exit'),
      exitValue: i18n.t('ss.exit.s'),
      noteT: i18n.t('ss.note'),
      noteS: i18n.t('ss.note.s'),
      p1Label: i18n.t('ss.photo.retain'),
      p1Value: i18n.t('ss.photo.retain.v'),
      p2Label: i18n.t('ss.photo.share'),
      p2Value: i18n.t('ss.photo.share.v'),
      p3Label: i18n.t('ss.data'),
      p3Value: i18n.t('ss.data.v'),
      foot: i18n.t('ss.foot'),
      pickCountryT: i18n.t('ss.pick.country'),
      pickCityT: i18n.t('ss.pick.city'),
      skipT: i18n.t('ss.pick.city.skip'),
      saveT: i18n.t('ss.save'),
      cancelT: i18n.t('ss.cancel'),
      okT: i18n.t('ss.ok'),
      leaveT: i18n.t('ss.leave'),
      stayT: i18n.t('ss.stay'),
      nickPh: i18n.t('ss.nickPh')
    });
    this.buildCountryList();
    this.renderValues();
  },

  /* ---------------- 档案 ---------------- */
  loadProfile: function () {
    var that = this;
    api.callFunction('user', { action: 'get' }).then(function (res) {
      var u = (res && res.user) || {};
      var sh = (u && u.share) || res.share || {};
      that.setData({
        share: {
          country: sh.country || '',
          city: sh.city || '',
          nickname: sh.nickname || '',
          map_share: !!sh.map_share,
          square_join: !!sh.square_join
        }
      });
      that.renderValues();
    }).catch(function (err) {
      wx.showToast({ title: api.friendly(err), icon: 'none' });
    });
  },

  /** 行值重算（语言变化 / 档案写入后） */
  renderValues: function () {
    var lang = this.data.lang;
    var sh = this.data.share;
    var cv;
    if (sh.country) {
      var cn = countries.countryName(sh.country, lang);
      var city = sh.city ? (lang === 'en' ? countries.cityName(sh.country, sh.city) : sh.city) : '';
      cv = city
        ? i18n.t('ss.country.set', { c: cn, city: city })
        : cn + i18n.t('ss.picked');
    } else {
      cv = i18n.t('ss.country.unset');
    }
    var nv = i18n.t('ss.nickname.v', { n: sh.nickname || i18n.t('ss.unset') });
    this.setData({
      countryValue: cv,
      nickValue: nv,
      mapValue: sh.map_share ? i18n.t('ss.map.on') : i18n.t('ss.map.off')
    });
  },

  /* ---------------- 国家·城市两级手选 ---------------- */
  buildCountryList: function () {
    var lang = this.data.lang;
    var list = countries.COUNTRIES.map(function (c) {
      return {
        code: c.code,
        name: lang === 'en' ? c.en : c.zh,
        sub: lang === 'en' ? c.zh : c.en   // 副行显示另一语言名
      };
    });
    this.setData({ countryList: list });
  },

  onCountryTap: function () {
    this.setData({ 'countrySheet.show': true });
  },
  onCountrySheetClose: function () {
    this.setData({ 'countrySheet.show': false });
  },

  onCountryPick: function (e) {
    var code = e.currentTarget.dataset.code;
    var c = countries.findCountry(code);
    if (!c) return;
    var lang = this.data.lang;
    var cityList = [{ idx: -1, skip: true }].concat(c.cities.map(function (pair, i) {
      return { idx: i, zh: pair[0], en: pair[1] };
    }));
    this.setData({
      'countrySheet.show': false,
      'citySheet.show': true,
      'citySheet.code': code,
      'citySheet.name': lang === 'en' ? c.en : c.zh,
      cityList: cityList
    });
  },

  onCitySheetClose: function () {
    this.setData({ 'citySheet.show': false });
  },

  onCityPick: function (e) {
    var that = this;
    var i = e.currentTarget.dataset.i;
    var item = this.data.cityList[i];
    if (!item) return;
    var code = this.data.citySheet.code;
    var city = item.skip ? '' : item.zh;   // users.city 存本地名（zh）
    api.callFunction('user', { action: 'setShare', country: code, city: city }).then(function () {
      that.setData({ 'citySheet.show': false, 'share.country': code, 'share.city': city });
      that.renderValues();
    }).catch(function (err) {
      wx.showToast({ title: api.friendly(err), icon: 'none' });
    });
  },

  /* ---------------- 昵称（随机可改） ---------------- */
  onNickTap: function () {
    this.setData({ 'nickSheet.show': true, 'nickSheet.value': this.data.share.nickname || '' });
  },
  onNickSheetClose: function () {
    this.setData({ 'nickSheet.show': false });
  },
  onNickInput: function (e) {
    this.setData({ 'nickSheet.value': e.detail.value });
  },
  onNickSave: function () {
    var that = this;
    var v = (this.data.nickSheet.value || '').replace(/^\s+|\s+$/g, '');
    if (!v) {
      wx.showToast({ title: i18n.t('ss.nick.empty'), icon: 'none' });
      return;
    }
    api.callFunction('user', { action: 'setShare', nickname: v.slice(0, 20) }).then(function () {
      that.setData({ 'nickSheet.show': false, 'share.nickname': v.slice(0, 20) });
      that.renderValues();
    }).catch(function (err) {
      wx.showToast({ title: api.friendly(err), icon: 'none' });
    });
  },

  /* ---------------- 参与饮食地图（总开关） ---------------- */
  onMapSwitch: function (e) {
    var that = this;
    var v = e.detail.value;
    api.callFunction('user', { action: 'setShare', map_share: v }).then(function () {
      that.setData({ 'share.map_share': v });
      that.renderValues();
    }).catch(function (err) {
      // 失败回滚：先翻转再还原，强制 checked 重新绑定（switch 内部态不随 data 同步的兜底）
      var old = that.data.share.map_share;
      that.setData({ 'share.map_share': !old });
      setTimeout(function () { that.setData({ 'share.map_share': old }); }, 0);
      that.renderValues();
      wx.showToast({ title: api.friendly(err), icon: 'none' });
    });
  },

  /* ---------------- 晒卡进广场（恒显「每次先问我」，tap 弹说明） ---------------- */
  onSquareTap: function () {
    wx.showModal({
      title: this.data.squareLabel,
      content: i18n.t('sq.foot'),
      showCancel: false,
      confirmText: this.data.okT
    });
  },

  /* ---------------- 退出分享平台（二次确认 → 撤卡 → 全关 → 返回） ---------------- */
  onExitTap: function () {
    var that = this;
    wx.showModal({
      title: i18n.t('ss.exit.confirm.t'),
      content: i18n.t('ss.exit.confirm.s'),
      confirmText: this.data.leaveT,
      cancelText: this.data.stayT,
      confirmColor: '#b3573d',
      success: function (res) {
        if (res.confirm) that.doExit();
      }
    });
  },

  doExit: function () {
    var that = this;
    // 我的卡先撤（feed_list 拿 my_cards → 逐条 withdraw；拿不到就跳过撤卡只关开关）
    api.callFunction('feed_list', { action: 'list', page: 0 }).then(function (res) {
      return (res && res.my_cards) || [];
    }).catch(function () {
      return [];
    }).then(function (mine) {
      var p = Promise.resolve();
      (mine || []).forEach(function (c) {
        var id = c.feed_id || c._id;
        if (!id) return;
        p = p.then(function () {
          return api.callFunction('feed_op', { action: 'withdraw', feed_id: id }).catch(function () {});
        });
      });
      return p;
    }).then(function () {
      return api.callFunction('user', { action: 'setShare', map_share: false, square_join: false });
    }).then(function () {
      that.setData({ 'share.map_share': false, 'share.square_join': false });
      that.renderValues();
      wx.showToast({ title: i18n.t('ss.exit.s'), icon: 'none' });
      setTimeout(function () { wx.navigateBack(); }, 700);
    }).catch(function (err) {
      wx.showToast({ title: api.friendly(err), icon: 'none' });
    });
  },

  noop: function () {}
});
