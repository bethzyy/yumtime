// 小食光 · app.js
// M0 骨架：云环境初始化（环境已开通：cloud1-6ghtv69ccfa88fee）
var i18n = require('./i18n/index.js');

App({
  onLaunch: function () {
    // tabBar 五格文案按当前语言落格（app.json 里的中文只是首帧默认）
    i18n.applyTabBar();
    try {
      if (wx.cloud) {
        wx.cloud.init({
          env: 'cloud1-6ghtv69ccfa88fee',
          traceUser: true
        });
      } else {
        console.warn('[app] 当前基础库不支持 wx.cloud，将回落演示数据');
      }
    } catch (e) {
      // 环境未配置/网络异常都不阻断启动：前端一律回落 mock（页面会标注「演示数据」）
      console.warn('[app] cloud init 失败，回落演示数据：', e);
    }
  },
  globalData: {}
});

/* cold-restart probe 1720 */
