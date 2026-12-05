/**
 * ai-chip · 「AI 生成」显式标识（R-08 双标识的显式一半；隐式一半=ai_meta 元数据）
 * 点击弹说明：模型可换、内容已过禁词门、标识依据。
 */
var i18n = require('../../i18n/index.js');

Component({
  properties: {},
  data: { text: '' },
  lifetimes: {
    attached: function () {
      this.setData({ text: i18n.t('rep.aiTag') });
    }
  },
  methods: {
    onTap: function () {
      // 弹层三段走 ai.about.* 词条（点开时按当前语言现取）
      wx.showModal({
        title: i18n.t('ai.about.title'),
        content: i18n.t('ai.about.body'),
        showCancel: false,
        confirmText: i18n.t('ai.about.ok')
      });
    }
  }
});
