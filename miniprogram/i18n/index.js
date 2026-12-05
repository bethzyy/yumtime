/**
 * 小食光 · i18n（v1.2 占位，M0 先收骨架 key）
 * 纪律（设计 v0.4 §06++）：
 *   - 用户手选优先（缓存）> 微信语言 > zh 兜底
 *   - 缺翻译回落中文，永不返回键名
 *   - 用户内容（菜名/识别结果/备注）不翻译
 */
// 语言包必须是 .js 模块：小程序打包器不支持 require('.json')，会报
// "module 'i18n/zh.json.js' is not defined"（Node 里能跑≠包里能跑）
var zh = require('./zh.js');
var en = require('./en.js');

var PACKS = { zh: zh, en: en };
var LANG_KEY = 'diet_snap_lang';
var current = null;

function detect() {
  try {
    var saved = wx.getStorageSync(LANG_KEY);
    if (saved === 'zh' || saved === 'en') return saved;
    var sys = 'zh';
    try {
      var info = wx.getAppBaseInfo ? wx.getAppBaseInfo() : wx.getSystemInfoSync();
      sys = (info && info.language) || 'zh';
    } catch (e) { sys = 'zh'; }
    return /^en/i.test(sys) ? 'en' : 'zh';
  } catch (e) {
    return 'zh';
  }
}

function getLang() {
  if (!current) current = detect();
  return current;
}

function setLang(lang) {
  if (PACKS[lang]) {
    current = lang;
    try { wx.setStorageSync(LANG_KEY, lang); } catch (e) { /* 存储失败不阻断 */ }
  }
  return getLang();
}

/**
 * t('today.recs', { n: 3 }) → '3 条记录'
 * 查找顺序：当前语言包（hasOwnProperty 命中即返回——空串也是有效翻译，
 * 如 en 的 hist.month.unit=''，英文日期不缀「月」）→ zh → ''（绝不返回键名）
 */
function t(key, vars) {
  var lang = getLang();
  var pack = PACKS[lang] || {};
  var str;
  if (Object.prototype.hasOwnProperty.call(pack, key)) str = pack[key];
  else str = zh[key];
  if (str === undefined || str === null) return '';
  if (vars) {
    Object.keys(vars).forEach(function (k) {
      str = str.replace(new RegExp('\\{' + k + '\\}', 'g'), String(vars[k]));
    });
  }
  return str;
}

/**
 * tabBar 五格文案跟随当前语言（app.json 里的中文只是首帧默认值，启动后即被覆盖）。
 * app.js onLaunch 调一次；me 页切语言成功后再调一次。单格失败静默（console.warn）。
 */
var TAB_KEYS = ['tab.today', 'tab.history', 'tab.report', 'tab.share', 'tab.me'];
function applyTabBar() {
  if (!wx.setTabBarItem) {
    console.warn('[i18n] wx.setTabBarItem 不可用，跳过 tabBar 本地化');
    return;
  }
  TAB_KEYS.forEach(function (key, i) {
    wx.setTabBarItem({
      index: i,
      text: t(key),
      fail: function (err) { console.warn('[i18n] setTabBarItem(' + i + ') 失败:', err); }
    });
  });
}

module.exports = { t: t, getLang: getLang, setLang: setLang, detect: detect, applyTabBar: applyTabBar };
