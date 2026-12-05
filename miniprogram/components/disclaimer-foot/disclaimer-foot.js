/**
 * disclaimer-foot · 免责微字条（证券式，R-07）
 * 微字 ≠ 藏起来：位置固定 · 每份报告必有 · ≥10px 可读可点 ⓘ 展开完整版。
 * 一处改处处改：文案统一走 i18n（disclaimer.short / disclaimer.full）。
 */
var i18n = require('../../i18n/index.js');

Component({
  properties: {
    align: { type: String, value: 'center' }  // center | left（我的页承诺条用 left）
  },
  data: {
    short: '',
    full: ''
  },
  lifetimes: {
    attached: function () {
      this.setData({
        short: i18n.t('disclaimer.short'),
        full: i18n.t('disclaimer.full')
      });
    }
  },
  methods: {
    onTapInfo: function () {
      // 弹层标题/按钮走 df.full / df.ok 词条（正文 full 已在 attached 取好）
      wx.showModal({
        title: i18n.t('df.full'),
        content: this.data.full,
        showCancel: false,
        confirmText: i18n.t('df.ok')
      });
    }
  }
});
