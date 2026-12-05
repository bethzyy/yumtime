/**
 * consent-flow · 两段式同意（R-16）+ v0.6 分享平台首问
 * ① type='privacy'  一般隐私：首启用时弹一次（可跳过后补）
 * ② type='sensitive' 敏感信息（体质/生理期/健康关注）：用前单弹，
 *    独立按钮、不与一般隐私捆绑；撤回 = 一键清除字段。
 * ③ type='share'（v0.6）首次进分享页问一次「参与饮食地图？」：
 *    文案走 i18n ss.consent.* 词条；事件 shareagree / sharerefuse（ BUILD §6）。
 *    privacy / sensitive 文案走 cf.priv.* / cf.sens.* 词条（v1.2.1 i18n 补齐）。
 * 事件：consented {type, version} / declined {type}（privacy|sensitive）；
 *      shareagree {type:'share'} / sharerefuse {type:'share'}（share）向上抛，由页面决定落库。
 */
var i18n = require('../../i18n/index.js');

/* privacy / sensitive 两段文案走 i18n cf.priv.* / cf.sens.* 词条
 * （照 shareCopy() 模式：每次弹时按当前语言现取，切语言后下次弹生效） */
function consentCopy(type) {
  var p = type === 'sensitive' ? 'cf.sens.' : 'cf.priv.';
  return {
    title: i18n.t(p + 'title'),
    sub: i18n.t(p + 'sub'),
    points: [
      i18n.t(p + 'p1'),
      i18n.t(p + 'p2'),
      i18n.t(p + 'p3'),
      i18n.t(p + 'p4')
    ],
    agree: i18n.t(p + 'agree'),
    skip: i18n.t(p + 'skip')
  };
}

/** share 型问答文案（i18n ss.consent.* 词条；每次弹时按当前语言现取，切语言后下次弹生效） */
function shareCopy() {
  return {
    title: i18n.t('ss.consent.t'),   // 参与饮食地图？
    sub: i18n.t('ss.consent.s'),     // 匿名聚合…或仅自己记录。随时可改，关掉即全撤。
    points: [i18n.t('map.foot')],    // 只显示 ≥50 位记录者的国家/城市 · 永不展示个人完整记录
    agree: i18n.t('ss.consent.yes'), // 参与聚合
    skip: i18n.t('ss.consent.no')    // 仅自己记录
  };
}

function copyFor(type) {
  if (type === 'share') return shareCopy();
  return consentCopy(type === 'sensitive' ? 'sensitive' : 'privacy');
}

Component({
  properties: {
    show: { type: Boolean, value: false },
    type: { type: String, value: 'privacy' },   // privacy | sensitive | share
    version: { type: String, value: '1' }
  },
  // data.copy 结构不变（wxml 只认 copy.*）；attached 时按当前语言现取一次
  data: { copy: consentCopy('privacy') },
  observers: {
    'type': function (type) {
      this.setData({ copy: copyFor(type) });
    }
  },
  lifetimes: {
    attached: function () {
      this.setData({ copy: copyFor(this.data.type) });
    }
  },
  methods: {
    onAgree: function () {
      if (this.data.type === 'share') {
        this.triggerEvent('shareagree', { type: 'share' });
        return;
      }
      this.triggerEvent('consented', { type: this.data.type, version: this.data.version });
    },
    onDecline: function () {
      if (this.data.type === 'share') {
        this.triggerEvent('sharerefuse', { type: 'share' });
        return;
      }
      this.triggerEvent('declined', { type: this.data.type });
    },
    onMaskTap: function () {
      // 点遮罩 = 暂不（可跳过/后补，不强制；share 型 = 仅自己记录，安全默认）
      if (this.data.type === 'share') {
        this.triggerEvent('sharerefuse', { type: 'share' });
        return;
      }
      this.triggerEvent('declined', { type: this.data.type });
    },
    noop: function () {}
  }
});
