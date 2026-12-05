/**
 * 小食光 · 云函数调用封装
 * - 统一 callFunction(name, data) → Promise
 * - 云函数错误码统一五枚：E_AUTH / E_INPUT / E_BRAIN / E_DB / E_INTERNAL
 *   （施工图 §04：前端按码分流「雨天」界面）
 * - friendly(err) 把错误码翻成说人话的雨天提示
 *   （v1.2.1 i18n 改线：五条雨天文案移入词条包 api.e.*，调用时现取、跟随界面语言；
 *    RAIN 导出改为「码 → i18n 键」映射，文案本体在 i18n/zh.js 与 en.js）
 */
var i18n = require('../i18n/index.js');

var RAIN = {
  E_AUTH: 'api.e.auth',
  E_INPUT: 'api.e.input',
  E_BRAIN: 'api.e.brain',
  E_DB: 'api.e.db',
  E_INTERNAL: 'api.e.internal'
};

/**
 * 调云函数。约定返回结构：
 *   成功 { ok: true, ...data }
 *   失败 { ok: false, code: 'E_XXX', msg: '...' }
 * reject 出去的是 { code, message }，页面拿 friendly(err) 显示。
 */
function callFunction(name, data) {
  return new Promise(function (resolve, reject) {
    if (!wx.cloud || !wx.cloud.callFunction) {
      reject({ code: 'E_INTERNAL', message: '云能力未初始化（演示环境）' });
      return;
    }
    wx.cloud.callFunction({ name: name, data: data || {} }).then(function (res) {
      var r = res && res.result;
      if (r && r.ok === false) {
        reject({ code: r.code || 'E_INTERNAL', message: r.msg || '' });
      } else {
        resolve(r || {});
      }
    }).catch(function (err) {
      var msg = (err && (err.errMsg || err.message)) || '';
      var code = 'E_INTERNAL';
      if (/env|ENV/i.test(msg)) code = 'E_DB';
      if (/timeout/i.test(msg)) code = 'E_BRAIN';
      reject({ code: code, message: msg });
    });
  });
}

/** 错误 → 雨天提示文案（说人话；按当前界面语言现取 api.e.* 词条） */
function friendly(err) {
  var code = err && err.code;
  return i18n.t((code && RAIN[code]) || RAIN.E_INTERNAL);
}

module.exports = {
  callFunction: callFunction,
  friendly: friendly,
  RAIN: RAIN
};
