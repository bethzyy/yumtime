/**
 * pages/me · 我的页
 * 账号卡：微信账号 / 目标档位（user.set 落库）/ 🌿 陪伴计数（断签不清零）/ 📖 食物图鉴（→atlas）/
 *          时令参考城市（user.set）/ 🧬 体质与关注（敏感 · 跳转前单独同意 user.consentSensitive）/
 *          🌐 语言（user.set）/ 🗺 分享资料（→share-settings，v0.6）
 * 隐私与数据卡：原图保留期 48h / 导出 JSON·CSV（ops.export）/ 删除全部数据（user.deleteAccount）/ 隐私政策
 * 底部 .rfoot 承诺微字条（保存什么 / 绝不做什么）
 * 导出与删除是一等公民入口（R-10）；注销二次确认。
 * 档案：user.get 云端唯一真源（v1.1.1 去演示化：失败 = 未知不装数「—」+ 可重试，绝不摆 mock 档案）。
 * v0.6：user.get 响应带 companion{days} + atlas_summary{kinds}（A2 契约）；字段缺失不装数（—）。
 */
var api = require('../../utils/api.js');
var i18n = require('../../i18n/index.js');

var SENSITIVE_KEY = 'ds_consent_sensitive_v';
var PRIVACY_KEY = 'ds_consent_privacy_v';

/* 目标档位四档：noteKey → i18n 词条 me.tier.*（渲染时现取，切语言即换） */
var TARGET_TIERS = [
  { kcal: 1600, noteKey: 'me.tier.light' },
  { kcal: 1800, noteKey: 'me.tier.std' },
  { kcal: 2000, noteKey: 'me.tier.mid' },
  { kcal: 2200, noteKey: 'me.tier.high' }
];
var CITIES = ['北京', '上海', '广州', '成都', '西安', '哈尔滨'];

Page({
  data: {
    me: {},
    secAccount: '', secPrivacy: '',
    rows: {},                      // i18n 行名
    consent: { show: false, type: 'sensitive' },
    langSheet: { show: false, lang: 'zh' },
    privacyAgreed: '',
    promise: { l1: '', l2: '' }      // i18n 词条 me.promise.*（onLoad 现取）
  },

  onLoad: function () {
    var rows = {
      wechat: i18n.t('me.row.wechat'),
      target: i18n.t('me.row.target'),
      companion: i18n.t('me.row.companion'),
      atlas: i18n.t('me.row.atlas'),
      city: i18n.t('me.row.city'),
      constitution: i18n.t('me.row.constitution'),
      language: i18n.t('me.row.language'),
      share: i18n.t('me.row.share'),
      photoRetain: i18n.t('me.row.photoRetain'),
      ai: i18n.t('me.row.ai'),
      export: i18n.t('me.row.export'),
      del: i18n.t('me.row.delete'),
      policy: i18n.t('me.row.policy')
    };
    this.setData({
      rows: rows,
      secAccount: i18n.t('me.sec.account'),
      secPrivacy: i18n.t('me.sec.privacy'),
      heroB: i18n.t('me.hero.b'),
      heroS: i18n.t('me.hero.s'),
      /* wxml 行值/弹层词条（v1.2.1 i18n 改线：消灭硬编码中文） */
      wechatSyncT: i18n.t('me.wechat.sync'),
      sensSuffix: i18n.t('me.sens.suffix'),
      retain48hT: i18n.t('me.retain.48h'),
      exportFmtT: i18n.t('me.export.fmt'),
      delWarnT: i18n.t('me.delete.warn'),
      langTitleT: i18n.t('me.lang.title'),
      langSubT: i18n.t('me.lang.sub'),
      langZhT: i18n.t('me.lang.zh'),      // 语言名自称不译（两包同值）
      langEnT: i18n.t('me.lang.en'),
      langCurT: i18n.t('me.lang.current'),
      langEnSubT: i18n.t('me.lang.en.sub'),
      langAutoT: i18n.t('me.lang.auto'),
      langAutoSubT: i18n.t('me.lang.auto.sub'),
      promise: {
        l1: i18n.t('me.promise.l1'),
        l2: i18n.t('me.promise.l2')
      },
      privacyAgreed: wx.getStorageSync(PRIVACY_KEY) ? i18n.t('me.policy.agreed') : i18n.t('me.policy.pending'),
      meErrText: i18n.t('me.loaderr')
    });
    this.loadProfile();
  },

  /** 档案：云端唯一真源；失败 = 未知不装数（—）+ 可重试，绝不回落演示 */
  loadProfile: function () {
    var that = this;
    api.callFunction('user', { action: 'get' }).then(function (res) {
      var u = (res && res.user) || {};
      // v0.6（A2 契约）：user.get 回 companion{days} + atlas_summary{kinds,week_new}；
      // 老响应/字段缺失 → 未知不装数（—），页面照常渲染。
      var comp = (res && res.companion && res.companion.days) || (u.companion && u.companion.days) || null;
      var atlasKinds = (res && res.atlas_summary && res.atlas_summary.kinds)
        || (u.atlas_summary && u.atlas_summary.kinds) || null;
      that.setData({
        me: {
          wechat: i18n.t('me.wechat.user'),
          targetKcal: (u.targets && u.targets.kcal) || 1800,
          targetText: u.targets && u.targets.kcal ? u.targets.kcal + ' ' + i18n.t('me.kcal.day') : i18n.t('me.unset'),
          companionText: comp != null ? i18n.t('me.row.companion.s', { n: comp }) : '—',
          atlasText: atlasKinds != null ? i18n.t('me.row.atlas.s', { n: atlasKinds }) : '—',
          shareText: i18n.t('me.row.share.s'),
          city: u.city || '',
          cityNote: u.city ? u.city + ' · ' + i18n.t('me.handpick') : i18n.t('me.unpicked'),
          constitution: u.sensitive_consent_granted ? i18n.t('me.sens.granted') : i18n.t('me.sens.off'),
          aiProcess: i18n.t('me.aiProcess'),   // v0.7 AI 处理披露（隐私指引同口径）
          lang: u.lang || i18n.getLang(),
          langText: (u.lang || i18n.getLang()) === 'en' ? i18n.t('me.lang.en') : i18n.t('me.lang.zh')
        }
      });
    }).catch(function (err) {
      // v1.1.1 去演示化：云失败 = 未知不装数（—）+ 可重试，不摆 mock 档案
      console.warn('[user.get] 失败:', err);
      that.setData({
        meErr: true,
        me: {
          wechat: '—',
          targetText: '—',
          companionText: '—',
          atlasText: '—',
          shareText: i18n.t('me.row.share.s'),
          city: '',
          cityNote: '—',
          constitution: '—',
          aiProcess: i18n.t('me.aiProcess'),
          lang: i18n.getLang(),
          langText: i18n.getLang() === 'en' ? i18n.t('me.lang.en') : i18n.t('me.lang.zh')
        }
      });
    });
  },

  onRetry: function () {
    this.setData({ meErr: false });
    this.loadProfile();
  },

  /* ---------------- v0.6：食物图鉴 / 分享资料 ---------------- */
  onAtlasTap: function () {
    wx.navigateTo({ url: '/pages/atlas/atlas' });
  },

  onShareProfileTap: function () {
    wx.navigateTo({ url: '/pages/share-settings/share-settings' });
  },

  /* ---------------- 账号卡 ---------------- */
  onTargetTap: function () {
    var that = this;
    var items = TARGET_TIERS.map(function (x) {
      return x.kcal + ' ' + i18n.t('me.kcal.day') + ' · ' + i18n.t(x.noteKey);
    });
    wx.showActionSheet({
      itemList: items,
      success: function (res) {
        var t = TARGET_TIERS[res.tapIndex];
        api.callFunction('user', { action: 'set', targets: { kcal: t.kcal } })
          .then(function () {
            that.setData({
              'me.targetKcal': t.kcal,
              'me.targetText': t.kcal + ' ' + i18n.t('me.kcal.day')
            });
            wx.showToast({ title: i18n.t('me.tier.updated'), icon: 'none' });
          })
          .catch(function (err) {
            wx.showToast({ title: api.friendly(err), icon: 'none' });
          });
      },
      fail: function () {}
    });
  },

  onCityTap: function () {
    var that = this;
    wx.showActionSheet({
      itemList: CITIES,
      success: function (res) {
        var c = CITIES[res.tapIndex];
        api.callFunction('user', { action: 'set', city: c })
          .then(function () {
            that.setData({ 'me.city': c, 'me.cityNote': c + ' · ' + i18n.t('me.handpick') });
            wx.showToast({ title: i18n.t('me.city.switched'), icon: 'none' });
          })
          .catch(function (err) {
            wx.showToast({ title: api.friendly(err), icon: 'none' });
          });
      },
      fail: function () {}
    });
  },

  /** 体质与关注：敏感信息，先过单独同意门（不与一般隐私捆绑） */
  onConstitutionTap: function () {
    var agreed = wx.getStorageSync(SENSITIVE_KEY);
    if (agreed) {
      wx.showModal({
        title: i18n.t('me.sens.title'),
        content: i18n.t('me.sens.roadmap'),
        showCancel: false,
        confirmText: i18n.t('me.ok')
      });
      return;
    }
    this.setData({ 'consent.show': true });
  },

  onConsentOk: function (e) {
    var that = this;
    if (e.detail.type === 'sensitive') {
      wx.setStorageSync(SENSITIVE_KEY, e.detail.version || '1');
      this.setData({ 'consent.show': false });
      // 云端单独同意留痕（撤回=清字段的后门在 user.consentSensitive）
      api.callFunction('user', { action: 'consentSensitive', sensitive_v: 1 })
        .then(function () {
          that.setData({ 'me.constitution': i18n.t('me.sens.granted') });
          wx.showToast({ title: i18n.t('me.sens.done'), icon: 'none' });
        })
        .catch(function (err) {
          wx.showToast({ title: api.friendly(err), icon: 'none' });
        });
    }
  },

  onConsentNo: function () {
    this.setData({ 'consent.show': false });
  },

  /* ---------------- 界面语言底部弹层（设计稿 sheet-lang） ---------------- */
  onLangTap: function () {
    this.setData({ 'langSheet.show': true, 'langSheet.lang': i18n.getLang() });
  },
  onLangSheetClose: function () {
    this.setData({ 'langSheet.show': false });
  },
  noop: function () {},
  onLangPick: function (e) {
    var that = this;
    var pick = e.currentTarget.dataset.lang;
    var lang;
    if (pick === 'zh') lang = i18n.setLang('zh');
    else if (pick === 'en') lang = i18n.setLang('en');
    else {
      try { wx.removeStorageSync('diet_snap_lang'); } catch (e2) {}
      lang = i18n.detect();
    }
    // 语言偏好跟账号走（换设备不丢）
    api.callFunction('user', { action: 'set', lang: lang }).catch(function () {});
    i18n.applyTabBar();
    that.setData({
      'langSheet.show': false,
      'langSheet.lang': lang,
      'me.lang': lang,
      'me.langText': lang === 'en' ? i18n.t('me.lang.en') : i18n.t('me.lang.zh')
    });
    wx.showToast({ title: i18n.t('me.lang.switched'), icon: 'none' });
  },

  /* ---------------- 隐私与数据卡 ---------------- */
  onPhotoRetainTap: function () {
    wx.showModal({
      title: i18n.t('me.retain.title'),
      content: i18n.t('me.retain.body'),
      showCancel: false,
      confirmText: i18n.t('me.gotit')
    });
  },

  onExportTap: function () {
    api.callFunction('ops', { action: 'export' }).then(function (r) {
      wx.showModal({
        title: i18n.t('me.export.title'),
        content: i18n.t('me.export.done', { url: r.url || '' }),
        showCancel: false,
        confirmText: i18n.t('me.ok')
      });
    }).catch(function (err) {
      wx.showModal({
        title: i18n.t('me.export.title'),
        content: i18n.t('me.export.fmtbody', { msg: api.friendly(err) }),
        showCancel: false,
        confirmText: i18n.t('me.ok')
      });
    });
  },

  /** 删除全部数据：二次确认（注销级联删，幂等可重发） */
  onDeleteTap: function () {
    var that = this;
    wx.showModal({
      title: i18n.t('me.del.title'),
      content: i18n.t('me.del.body'),
      confirmText: i18n.t('me.del.confirm'),
      confirmColor: '#b3573d',
      cancelText: i18n.t('me.del.cancel'),
      success: function (res) {
        if (!res.confirm) return;
        api.callFunction('user', { action: 'deleteAccount' })
          .then(function (r) {
            var n = (r && r.deleted && (r.deleted.meals || 0)) || 0;
            that.loadProfile(); // 重新加载云端真实档案（删除后回到干净态，v0.6 新行同步兜底）
            wx.showToast({ title: i18n.t('me.del.done', { n: n }), icon: 'none' });
          })
          .catch(function (err) {
            wx.showToast({ title: api.friendly(err), icon: 'none' });
          });
      }
    });
  },

  onPolicyTap: function () {
    var that = this;
    wx.showModal({
      title: i18n.t('me.row.policy'),     // 行名与弹层标题同文（隐私政策/Privacy policy）
      content: i18n.t('me.policy.full'),
      confirmText: i18n.t('me.policy.agree'),
      cancelText: i18n.t('me.policy.close'),
      success: function (res) {
        if (res.confirm) {
          wx.setStorageSync(PRIVACY_KEY, '1');
          that.setData({ privacyAgreed: i18n.t('me.policy.agreed') });
        }
      }
    });
  }
});
