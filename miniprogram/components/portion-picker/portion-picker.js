/**
 * portion-picker · 份量档位（三档：半份 / 一份 / 两份）
 * 设计 v0.4 §05±：把「猜 217g」降维成「猜档位」，当前档给参照物提示。
 * 参照物文案是「一份基准表（portions 集合）」的演示占位，
 * 正式数据由 scripts/build_portions.py 落库后替换。
 * v1.2.1 i18n：显示文案走 pp.hint.* / pp.tier.* 词条；
 *   档位 VALUE（half|one|double）与 dish（如默认「米饭」）是数据层——
 *   存库/比对/传参保持原样，只有 label 与 hint 换语言（LANG-01..03）。
 */
var i18n = require('../../i18n/index.js');

/* test 是菜名匹配正则（数据值，不翻译）；hintKey 指向显示词条 */
var REF_HINTS = [
  { test: /(米饭|糙米|粥|饭$)/, hintKey: 'pp.hint.rice' },
  { test: /(面|粉)/, hintKey: 'pp.hint.noodle' },
  { test: /(汤|羹)/, hintKey: 'pp.hint.soup' },
  { test: /(坚果|花生|瓜子)/, hintKey: 'pp.hint.nut' },
  { test: /(蛋|鸡腿|鱼|肉)/, hintKey: 'pp.hint.meat' },
  { test: /(菜|西兰花|菠菜|黄瓜)/, hintKey: 'pp.hint.veg' }
];
var DEFAULT_HINT_KEY = 'pp.hint.default';

Component({
  properties: {
    value: { type: String, value: 'one' },  // half | one | double
    dish: { type: String, value: '米饭' }
  },
  // tiers 的 v 是数据值不动；label 按当前语言现取（attached 再刷一次）
  data: {
    tiers: [
      { v: 'half', label: i18n.t('pp.tier.half') },
      { v: 'one', label: i18n.t('pp.tier.one') },
      { v: 'double', label: i18n.t('pp.tier.double') }
    ],
    hint: i18n.t(DEFAULT_HINT_KEY)
  },
  lifetimes: {
    attached: function () {
      // 切语言重进页面后 attached 现取（observers 只盯 dish，不会重刷 tiers）
      this.setData({
        tiers: [
          { v: 'half', label: i18n.t('pp.tier.half') },
          { v: 'one', label: i18n.t('pp.tier.one') },
          { v: 'double', label: i18n.t('pp.tier.double') }
        ]
      });
    }
  },
  observers: {
    'dish': function (dish) {
      var key = DEFAULT_HINT_KEY;
      for (var i = 0; i < REF_HINTS.length; i++) {
        if (REF_HINTS[i].test.test(dish || '')) { key = REF_HINTS[i].hintKey; break; }
      }
      this.setData({ hint: i18n.t(key) });
    }
  },
  methods: {
    onPick: function (e) {
      var v = e.currentTarget.dataset.v;
      if (v === this.data.value) return;
      this.setData({ value: v });
      this.triggerEvent('change', { value: v, dish: this.data.dish });
    }
  }
});
