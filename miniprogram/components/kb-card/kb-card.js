/**
 * kb-card · 知识卡
 * 纪律（施工图 §06）：出处必标 —— source 为空则整卡隐藏、不占位。
 * 无匹配条目 / 出处缺失的条目根本不上线（雨天矩阵「知识卡」行）。
 * v1.2.1 i18n：「出处 ·」前缀走 kb.src 词条（attached 按当前语言现取，
 * 值自带「 ·」）；source 本身是数据值（知识库出处串），不翻译。
 */
var i18n = require('../../i18n/index.js');

Component({
  properties: {
    title: { type: String, value: '' },
    content: { type: String, value: '' },
    source: { type: String, value: '' }  // 为空 → 整卡隐藏
  },
  data: { src: '' },
  lifetimes: {
    attached: function () {
      this.setData({ src: i18n.t('kb.src') });
    }
  },
  methods: {}
});
