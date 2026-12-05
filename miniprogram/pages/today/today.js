/**
 * pages/today · 今日页
 * 叠层卡区（热量/节奏/时令/行动）+ 时间轴 + 底部大拍照按钮
 * 拍照链路（施工图 §04/§10 口径）：
 *   wx.chooseMedia → wx.compressImage → wx.cloud.uploadFile → callFunction('identify')
 *   骨架先上：照片 + 「识别中」 + 默认一份档立即渲染，结果回来异步填充；
 *   失败降级：打开 edit-sheet 手动选菜提示（照片不丢、记录不丢，status=待补）。
 * 数据：云函数 today（返回形状适配见 mapCloudToday，契约不一致曾是 M0 断裂点）；
 *      失败 = 诚实空态 + 点重试（v1.1.1 去演示化，绝不摆 mock 数字）。
 * 编辑：save/delete 均走云函数落库（delete_meal / save_meal），校对飞轮数据点在后端。
 * v0.6：header 副标加 🌿第 N 天（陪伴计数，断签不清零）+ 节奏卡 R-007 多样性句；
 *      edit-sheet 加「晒这餐」（canShareMealClient 实拍门镜像）→ 本页底部确认弹层 → publish。
 * v0.7（轻松与诚实）：副标再加「一起吃过 N 餐」（companion.meals）· 能量改区间「约 lo–hi」
 *      （±10% 取整到 50，单值是假精确）· 趋势句去评判化（口味偏重，不说盐超）
 *      ·「今天放假」卡（today 云 rest_set，is_rest 透传；断签不清零的显式 affordance）。
 */
var api = require('../../utils/api.js');
var i18n = require('../../i18n/index.js');
var shareFlow = require('../../utils/share_flow.js');

/** 时段问候（v1.1.1：不再全天「早上好」；5-11 早 / 11-13 午 / 13-18 下午 / 其余晚） */
function greetKey() {
  var h = new Date().getHours();
  if (h >= 5 && h < 11) return 'today.greet.m';
  if (h >= 11 && h < 13) return 'today.greet.n';
  if (h >= 13 && h < 18) return 'today.greet.a';
  return 'today.greet.e';
}

var PRIVACY_KEY = 'ds_consent_privacy_v';

var TIER_TO_CLIENT = { '半份': 'half', '一份': 'one', '两份': 'double' };
var CLIENT_TO_TIER = { half: '半份', one: '一份', double: '两份' };

/** 晒卡失败码 → share.gate.* 词条（其余走 api.friendly 雨天文案） */
var GATE_KEYS = [
  'gate.dup', 'gate.ai', 'gate.phash', 'gate.48h', 'gate.purged',
  'gate.status', 'gate.items', 'gate.note.len', 'gate.note.word', 'gate.off',
  'gate.sec'
];

function pad(n) { return n < 10 ? '0' + n : '' + n; }
function hhmm(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
/** meal_type 口径统一 10/15/21（契约 §0 铁律 11，与后端 meal_ops/identify 同口径） */
function guessMealType(h) {
  return shareFlow.guessMealTypeV06(h);
}

/** 餐次 → 水彩缩略图 + 分餐次底色（设计稿口径：色块承托，QC② 对比度修复） */
var THUMB = {
  '早餐': { img: '/assets/img/th_morning.jpg', bg: '#fde9d9' },
  '午餐': { img: '/assets/img/th_noon.jpg', bg: '#ffe3df' },
  '晚餐': { img: '/assets/img/th_evening.jpg', bg: '#e9e2f7' },
  '加餐': { img: '/assets/img/th_snack.jpg', bg: '#dff2e9' }
};
function thumbOf(type) { return (THUMB[type] || THUMB['加餐']).img; }
function thumbBgOf(type) { return (THUMB[type] || THUMB['加餐']).bg; }

/** 置信度刻度统一：云端 0–1 小数、mock 百分制 → 一律百分制整数（后端 0.6 阈值 = 前端 60） */
function confPct(c) {
  if (c == null || !isFinite(c)) return null;
  return c <= 1 ? Math.round(c * 100) : Math.round(c);
}

/** v0.7 能量区间显示：单餐估算误差本就 ±25%+，单值是假精确 → 「约 lo–hi」（±10% 取整到 50） */
function kcalRangeText(v) {
  var k = v != null ? Number(v) : null;
  if (k == null || !isFinite(k)) return '—';
  var lo = Math.floor(k * 0.9 / 50) * 50;
  var hi = Math.ceil(k * 1.1 / 50) * 50;
  return i18n.t('today.kcalRange', { lo: lo, hi: hi });
}

/** 云端餐记录 → 时间轴卡片视图（字段契约见 cloudfunctions/today/index.js） */
function mapCloudMeal(m) {
  var items = (m.items || []).map(function (it) {
    return {
      item_id: it.item_id,
      dish: it.dish,
      grams_est: it.grams_est,
      portion_tier: it.portion_tier,
      confidence: confPct(it.confidence),
      status: it.status,
      verified: !!it.verified
    };
  });
  var status = 'ok';
  if (m.status === '待补' || (!items.length && m.status !== 'ok')) status = 'todo';
  else if (m.status === '待核实' || items.some(function (it) { return it.status === '待核实'; })) status = 'check';
  var anyVerified = items.some(function (it) { return it.verified; });
  var note = '';
  if (status === 'check') note = i18n.t('today.note.check');
  else if (status === 'todo') note = i18n.t('today.note.todo');
  else if (anyVerified) note = i18n.t('today.note.verified');
  // v1.2 一键存相册（P0）：origIDs=全部在世原图（多图改造后存相册必须遍历数组，不止 photo_fileID 一张）；
  // 老记录只有单张时折成 [photo_fileID]，口径不变。purged 用云端实时字段，前端不自己算 48h。
  var origIDs = Array.isArray(m.photo_fileIDs) && m.photo_fileIDs.length
    ? m.photo_fileIDs.slice()
    : (m.photo_fileID ? [m.photo_fileID] : []);
  var purged = m.photo_purged === true;
  return {
    id: m.meal_id,
    meal_id: m.meal_id,
    time: hhmm(new Date(m.ts)),
    ts: m.ts,                      // v0.6：晒卡 48h 窗口判定用（canShareMealClient）
    type: m.meal_type || '',
    emoji: '📷',
    thumb: thumbOf(m.meal_type),
    thumbBg: thumbBgOf(m.meal_type),
    title: items.map(function (it) { return it.dish; }).join(' · ') || i18n.t('today.title.todo'),
    note: note,
    userNote: m.note || '',          // v1.2 餐备注（用户一句话，云端 meals.note）
    photoCount: m.photos || 1,       // v1.2 一餐多图张数（缩略图显示首张，角标 ×N）
    photo: m.thumb_fileID || m.photo_fileID || '',
    fileID: m.photo_fileID || '',
    thumbID: m.thumb_fileID || '',
    origID: origIDs[0] || '',       // v1.2 存相册：第一张在世原图（向后兼容口径）
    origIDs: origIDs,               // v1.2 存相册：全部在世原图（遍历另存）
    purged: purged,                 // v1.2 存相册：已焚毁则不渲染入口
    canSaveAlbum: !purged && origIDs.length > 0,
    status: status,
    verified: anyVerified,
    portion: TIER_TO_CLIENT[(m.items && m.items[0] && m.items[0].portion_tier) || '一份'] || 'one',
    items: items
  };
}

/** 云函数 today 返回 {date,meals,sum,trend,diversity,companion,solar_card,alerts,targets} → 页面视图模型 */
function mapCloudToday(res) {
  var s = res.sum || {};
  var t = res.targets || {};
  var trend = res.trend;
  var alerts = res.alerts || [];
  var solar = null;
  var sc = res.solar_card;
  if (sc && sc.entries && sc.entries.length) {
    solar = {
      term: sc.term,
      title: String(sc.entries[0].content || '').slice(0, 40),
      note: sc.entries.length > 1
        ? i18n.t('today.solar.more', { n: sc.entries.length })
        : i18n.t('today.solar.one'),
      source: sc.entries[0].source || '食养语料'
    };
  }
  // v0.6/v0.7 陪伴计数：days/meals null（无记录/老缓存/读失败）→ 副标行不渲染该段
  var compDays = res.companion && res.companion.days != null ? res.companion.days : null;
  var compMeals = res.companion && res.companion.meals != null ? res.companion.meals : null;
  var sub = (res.date || '') + ' · ' + i18n.t('today.recs', { n: (res.meals || []).length });
  if (compDays != null) sub += ' · ' + i18n.t('today.companion', { n: compDays });
  if (compMeals != null) sub += ' · ' + i18n.t('today.companionMeals', { n: compMeals });
  // v0.6 R-007：近 7 天 distinct 菜名数（周期目标 25 种，唯一「夸人」句）
  var divLine = shareFlow.diversityLine(res.diversity && res.diversity.kinds, i18n.t);
  // v0.7 去评判化：不说「盐超」，只说「口味偏重」（阈值判定仍在云端规则层）
  var rhythmNote = alerts.length
    ? alerts[0].text
    : i18n.t('today.trendSalt', { n: trend.salt_over_days || 0 });
  return {
    header: {
      greeting: i18n.t(greetKey()),
      sub: sub
    },
    bellDot: alerts.length > 0,
    alerts: alerts,
    isRest: !!res.is_rest,   // v0.7 今天放假（云端 today 顶层透传）
    kcal: {
      sum: kcalRangeText(s.kcal),
      target: t.kcal || 1800,
      protein: s.protein_g != null ? Math.round(s.protein_g) + 'g' : '—',
      salt: s.salt_g != null ? Math.round(s.salt_g * 10) / 10 + 'g' : '—',
      saltBad: s.salt_g != null && s.salt_g >= 5,
      fiber: '—'
    },
    rhythm: trend
      ? {
          title: i18n.t('today.rhythm.pass', { a: trend.energy_pass_days || 0, b: trend.days_total || 7 }),
          note: divLine ? divLine + ' · ' + rhythmNote : rhythmNote
        }
      : { title: '—', note: '' },
    solar: solar || { term: '', title: '', note: '', source: '' },
    action: { title: i18n.t('today.snap'), note: i18n.t('today.action.note') },
    meals: (res.meals || []).map(mapCloudMeal)
  };
}

Page({
  data: {
    lang: 'zh',
    demo: false,
    loadErr: false,
    header: {}, kcal: {}, rhythm: {}, solar: {}, action: {},
    meals: [],
    bellDot: false, alerts: [],
    isRest: false,            // v0.7 今天放假（云端 is_rest 透传）
    rest: { t: '', s: '', cancel: '', link: '' },
    timelineTitle: '',
    // v1.2.1 i18n：wxml 静态字词条（onLoad 按当前语言取，模式同 timelineTitle）
    avaText: '', titleToday: '', titleRhythm: '', titleSeasonal: '', titleNow: '',
    kcalUnit: '', nutProtein: '', nutSalt: '', nutFiber: '',
    srcPrefix: '', loaderrLine: '',
    pillIdentifying: '', pillCheck: '', pillTodo: '', pillVerified: '',
    sheet: { show: false, meal: null, degradeHint: '', shareable: false },
    shareSheet: { show: false, mealId: '', note: '' },
    consent: { show: false }
  },

  onLoad: function () {
    this.setData({
      lang: i18n.getLang(),
      timelineTitle: i18n.t('today.timeline'),
      // v1.2.1 wxml 静态字：头像/卡头标题/千卡单位/三营养素/出处前缀/pill/重试行
      avaText: i18n.t('today.ava'),
      titleToday: i18n.t('today.card.today'),
      titleRhythm: i18n.t('today.card.rhythm'),
      titleSeasonal: i18n.t('today.card.seasonal'),
      titleNow: i18n.t('today.card.now'),
      kcalUnit: i18n.t('today.kcal.unit'),
      nutProtein: i18n.t('today.nut.protein'),
      nutSalt: i18n.t('today.nut.salt'),
      nutFiber: i18n.t('today.nut.fiber'),
      srcPrefix: i18n.t('today.srcPrefix'),
      loaderrLine: i18n.t('today.loaderrLine'),
      pillIdentifying: i18n.t('today.pill.identifying'),
      pillCheck: i18n.t('today.pill.check'),
      pillTodo: i18n.t('today.pill.todo'),
      pillVerified: i18n.t('today.pill.verified'),
      snapText: i18n.t('today.snap'),
      emptyT: i18n.t('today.empty.t'),
      emptyS: i18n.t('today.empty.s'),
      rest: {
        t: i18n.t('today.rest.t'),
        s: i18n.t('today.rest.s'),
        cancel: i18n.t('today.rest.cancel'),
        link: i18n.t('today.rest.link')
      },
      shareSheet: {
        show: false, mealId: '', note: '',
        t: i18n.t('share.sheet.t'),
        s: i18n.t('share.sheet.s'),
        ph: i18n.t('share.note.ph'),
        cancel: i18n.t('share.cancel'),
        publish: i18n.t('share.publish')
      }
    });
    // 首启用一般隐私同意（两段式的第一段；可跳过后补）
    var v = wx.getStorageSync(PRIVACY_KEY);
    if (!v) this.setData({ 'consent.show': true });
    this.loadData();
  },

  loadData: function () {
    var that = this;
    api.callFunction('today', {
      tz_offset: -new Date().getTimezoneOffset() // 分钟（东八区=480），云函数按分钟用
    }).then(function (res) {
      var vm = mapCloudToday(res);
      vm.demo = false;
      that.setData(vm);
    }).catch(function (err) {
      // v1.1.1 去演示化：云失败 = 诚实空态 + 重试，绝不摆 mock 数字
      console.warn('[today] 云函数失败:', err);
      that.setData({
        demo: false,
        loadErr: true,
        header: { greeting: i18n.t(greetKey()), sub: i18n.t('today.loaderr') },
        meals: []
      });
    });
  },

  onLoadErrRetry: function () {
    this.setData({ loadErr: false });
    this.loadData();
  },

  onPullDownRefresh: function () {
    this.loadData();
    wx.stopPullDownRefresh();
  },

  /* ---------------- v0.7 今天放假（一键休战 · 断签不清零 · 不用补记） ---------------- */
  /** 放假卡「取消放假」与页尾低调链接共用：on 取反调云 rest_set，成功后重拉今日数据 */
  onRestToggle: function () {
    var that = this;
    var on = !this.data.isRest;
    api.callFunction('today', { action: 'rest_set', on: on }).then(function (res) {
      var isRest = res && res.is_rest != null ? !!res.is_rest : on;
      that.setData({ isRest: isRest });
      wx.showToast({ title: i18n.t(isRest ? 'today.rest.on' : 'today.rest.off'), icon: 'none' });
      that.loadData();  // 汇总/陪伴计数随云端重算刷新
    }).catch(function (err) {
      console.warn('[rest_set] 失败:', err);
      wx.showToast({ title: api.friendly(err), icon: 'none' });
    });
  },

  /* ---------------- 铃铛：今日提醒（alerts 来自云函数 today） ---------------- */
  onBellTap: function () {
    var list = (this.data.alerts || []).filter(function (a) { return a && a.text; });
    if (!list.length) {
      wx.showToast({ title: i18n.t('today.bell.empty'), icon: 'none' });
      return;
    }
    wx.showModal({
      title: i18n.t('today.bell.title'),
      content: list.map(function (a) { return '· ' + a.text; }).join('\n'),
      showCancel: false,
      confirmText: i18n.t('today.bell.ok')
    });
  },

  /* ---------------- 同意流（云端同步留痕，本地失败不阻断） ---------------- */
  onConsentOk: function (e) {
    wx.setStorageSync(PRIVACY_KEY, e.detail.version || '1');
    this.setData({ 'consent.show': false });
    api.callFunction('user', { action: 'bootstrap', consent_privacy_v: 1 })
      .catch(function () { /* 云端留痕失败不拦 UI */ });
  },
  onConsentNo: function () {
    // 可跳过后补：不写同意版本，仅收起
    this.setData({ 'consent.show': false });
  },

  /* ---------------- 拍照链路（v1.2 一餐多图：一顿饭多道菜各拍一张，≤4） ---------------- */
  onSnap: function () {
    var that = this;
    wx.chooseMedia({
      count: 4,
      mediaType: ['image'],
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success: function (res) {
        var files = (res.tempFiles || []).map(function (f) { return f.tempFilePath; }).filter(Boolean);
        if (!files.length) return;
        // 逐张压缩（单张失败用原图续传，别丢记录）
        Promise.all(files.map(function (p) {
          return new Promise(function (resolve) {
            wx.compressImage({
              src: p,
              quality: 80,
              compressedWidth: 1080,
              success: function (c) { resolve((c && c.tempFilePath) || p); },
              fail: function () { resolve(p); }
            });
          });
        })).then(function (paths) { that._pipeline(paths); });
      },
      fail: function () { /* 用户取消，安静返回 */ }
    });
  },

  /** 上传+识别管线：paths 本地路径数组（单张=长度1，老口径不变） */
  _pipeline: function (paths) {
    paths = Array.isArray(paths) ? paths : [paths];
    var that = this;
    var now = new Date();
    var idx = this.data.meals.length;
    var mealType = guessMealType(now.getHours());
    var n = paths.length;
    // ① 骨架先上：不等识别（性能门口径「照片上传成功 → 卡片骨架出现」）
    var meal = {
      id: 'local-' + now.getTime(),
      time: hhmm(now),
      ts: now.getTime(),               // v0.6：晒卡 48h 窗口判定用
      type: mealType,
      emoji: '📷', thumb: thumbOf(mealType), thumbBg: thumbBgOf(mealType),
      title: i18n.t('today.title.identifying'),
      note: (n > 1 ? i18n.t('today.photosN', { n: n }) : i18n.t('today.photoLogged')) + ' · ' + i18n.t('today.defaultPortion'),
      userNote: '',
      photoCount: n,
      photo: paths[0],
      status: 'identifying',
      verified: false,
      portion: 'one',
      items: []
    };
    this.setData({ ['meals[' + idx + ']']: meal });
    wx.showToast({
      title: n > 1
        ? i18n.t('today.toast.loggedN', { n: n })
        : i18n.t('today.toast.logged'),
      icon: 'none'
    });

    var stamp = now.getTime() + '-' + Math.floor(Math.random() * 1e6);
    var ym = now.getFullYear() + pad(now.getMonth() + 1);
    var uploadOne = function (cp, fp) {
      return new Promise(function (resolve, reject) {
        wx.cloud.uploadFile({
          cloudPath: cp,
          filePath: fp,
          success: function (up) { resolve(up.fileID); },
          fail: reject
        });
      });
    };
    // R04 承诺「原图 48 小时后自动删除」：每张拍摄即压一张小缩略图一起传，缩略图永久留底。
    // 单张失败不连坐：那张按 null 淘汰，其余照传照识别；全失败才降级。
    var compressThumb = function (p) {
      return new Promise(function (resolve) {
        wx.compressImage({
          src: p,
          quality: 40,
          compressedWidth: 320,
          success: function (c) { resolve((c && c.tempFilePath) || ''); },
          fail: function () { resolve(''); }
        });
      });
    };
    Promise.all(paths.map(function (p, i) {
      return compressThumb(p).then(function (tLocal) {
        var jobs = [uploadOne('photos/' + ym + '/' + stamp + '_' + i + '.jpg', p)];
        if (tLocal) jobs.push(uploadOne('thumbs/' + ym + '/' + stamp + '_' + i + '_t.jpg', tLocal));
        return Promise.all(jobs).then(function (ids) {
          return { fileID: ids[0], thumbID: tLocal ? ids[1] : '' };
        });
      }).catch(function () { return null; });
    })).then(function (ups) {
      var ok = ups.filter(Boolean);
      if (!ok.length) {
        console.warn('[upload] 全部失败');
        that._degrade(idx, i18n.t('today.uploadfail'));
        return;
      }
      var fileIDs = ok.map(function (u) { return u.fileID; });
      var thumbIDs = ok.map(function (u) { return u.thumbID; }).filter(Boolean);
      // fileID 先挂到本地卡：识别就算失败，手动补录创建时照片仍能带上（48h 承诺随创建生效）
      that.setData({
        ['meals[' + idx + '].fileID']: fileIDs[0],
        ['meals[' + idx + '].thumbID']: thumbIDs[0] || '',
        ['meals[' + idx + '].photoIDs']: fileIDs,
        ['meals[' + idx + '].thumbIDs']: thumbIDs,
        // v1.2 存相册：本会话新拍即传即存（origIDs=全部在世原图，刚上传必在世）
        ['meals[' + idx + '].origIDs']: fileIDs.slice(),
        ['meals[' + idx + '].origID']: fileIDs[0] || '',
        ['meals[' + idx + '].canSaveAlbum']: true,
        ['meals[' + idx + '].photoCount']: fileIDs.length
      });
      // ② 云函数识别（多图并行各过模型，服务端合并菜品）；tz_offset 传分钟；缩略图 fileID 一并落库
      var payload = { fileIDs: fileIDs, tz_offset: -now.getTimezoneOffset() };
      if (thumbIDs.length) payload.thumb_fileIDs = thumbIDs;
      api.callFunction('identify', payload)
        .then(function (r) {
          that._fill(idx, r);
        })
        .catch(function (err) {
          console.warn('[identify] 失败，降级手动:', err);
          that._degrade(idx, api.friendly(err));
        });
    });
  },

  /** 识别结果异步填充：低置信（<60%，即后端 0.6）或 item 标了待核实 → 黄标，不静默 */
  _fill: function (idx, r) {
    var that = this;
    var raw = (r && r.items) || [];
    var items = raw.map(function (it) {
      return {
        item_id: it.item_id,
        dish: it.dish,
        grams_est: it.grams_est,
        portion_tier: it.portion_tier,
        confidence: confPct(it.confidence),
        status: it.status,
        verified: !!it.verified
      };
    });
    var low = raw.some(function (it) {
      if (it && it.status === '待核实') return true;
      var p = it ? confPct(it.confidence) : null;
      return p != null && p > 0 && p < 60;
    });
    var patch = {
      ['meals[' + idx + '].meal_id']: r && r.meal_id,
      ['meals[' + idx + '].items']: items,
      ['meals[' + idx + '].title']: items.map(function (it) { return it.dish; }).join(' · ') || i18n.t('today.title.unrecognized'),
      ['meals[' + idx + '].status']: low ? 'check' : 'ok',
      ['meals[' + idx + '].note']: low
        ? i18n.t('today.note.check')
        : (r && r.degraded ? i18n.t('today.note.degraded') : i18n.t('today.note.ok'))
    };
    // 后端餐次修正（全水果 → 加餐）回填卡片外观
    if (r && r.meal_type && r.meal_type !== this.data.meals[idx].type) {
      patch['meals[' + idx + '].type'] = r.meal_type;
      patch['meals[' + idx + '].thumb'] = thumbOf(r.meal_type);
      patch['meals[' + idx + '].thumbBg'] = thumbBgOf(r.meal_type);
    }
    this.setData(patch);
  },

  /** 失败降级：记录不丢（status=待补），打开 edit-sheet 手动选菜提示 */
  _degrade: function (idx, hint) {
    var m = this.data.meals[idx];
    this.setData({
      ['meals[' + idx + '].status']: 'todo',
      ['meals[' + idx + '].title']: i18n.t('today.title.todo'),
      ['meals[' + idx + '].note']: i18n.t('today.note.keepPhoto')
    });
    this.setData({
      sheet: {
        show: true,
        meal: Object.assign({}, m, { title: i18n.t('today.title.todo'), items: [] }),
        degradeHint: hint || i18n.t('today.degrade.hint'),
        shareable: false  // 待补餐过不了实拍门，不亮「晒这餐」
      }
    });
  },

  /* ---------------- 时间轴餐卡 → 编辑弹层 ---------------- */
  onMealTap: function (e) {
    var idx = e.currentTarget.dataset.idx;
    var m = this.data.meals[idx];
    if (!m) return;
    var vm = JSON.parse(JSON.stringify(m));
    // v0.6 实拍门前端镜像：识别完成 + 原图在世 + 48h 内 + 有菜名，才亮「晒这餐」
    // （本会话已晒过的不再亮，重复晒由云端 gate.dup 兜底）
    this.setData({
      sheet: {
        show: true,
        meal: vm,
        degradeHint: m.status === 'todo' ? i18n.t('today.degrade.todoHint') : '',
        shareable: !m.shared && shareFlow.canShareMealClient(vm, Date.now()).ok
      }
    });
  },

  /* ---------------- 晒这餐（v0.6 实拍门 · today 页内闭环） ---------------- */
  /** edit-sheet「晒这餐」→ 关编辑层，开本页底部确认弹层（一句话可选 ≤30 字） */
  onShare: function (e) {
    var meal = this.data.sheet.meal;
    var id = (e && e.detail && e.detail.id) || (meal && (meal.meal_id || meal.id)) || '';
    this.setData({
      'sheet.show': false,
      'shareSheet.show': true,
      'shareSheet.mealId': String(id),
      'shareSheet.note': ''
    });
  },

  onShareNote: function (e) {
    this.setData({ 'shareSheet.note': e.detail.value });
  },

  onShareCancel: function () {
    this.setData({ 'shareSheet.show': false });
  },

  noop: function () {},

  onSharePublish: function () {
    var that = this;
    if (this._publishing) return;                 // 防手滑双发（幂等兜底在云端 gate.dup）
    var mealId = this.data.shareSheet.mealId;
    var note = (this.data.shareSheet.note || '').trim();
    if (!mealId) { this.setData({ 'shareSheet.show': false }); return; }
    if (!wx.cloud || !wx.cloud.callFunction) {
      // 演示环境（云未配）：直接雨天 toast，弹层留着不误伤
      wx.showToast({ title: api.friendly({ code: 'E_INTERNAL' }), icon: 'none', duration: 3000 });
      return;
    }
    this._publishing = true;
    var payload = { action: 'publish', meal_id: mealId };
    if (note) payload.note = note;                // 一句话可选：空就不传
    api.callFunction('publish', payload).then(function () {
      that._publishing = false;
      that.setData({ 'shareSheet.show': false });
      // 本会话记住已晒：重开编辑层不再亮「晒这餐」（真状态以云端 feeds 为准）
      var meals = that.data.meals;
      for (var i = 0; i < meals.length; i++) {
        if ((meals[i].meal_id || meals[i].id) === mealId) {
          that.setData({ ['meals[' + i + '].shared']: true });
          break;
        }
      }
      wx.showToast({ title: i18n.t('share.published'), icon: 'none', duration: 3000 });
    }).catch(function (err) {
      that._publishing = false;
      console.warn('[publish] 失败:', err);
      that._shareGateToast(err);                  // 弹层留着：改一句话还能重试
    });
  },

  /** 晒卡失败码 → share.gate.* 词条；认不出的走 api.friendly 雨天文案 */
  _shareGateToast: function (err) {
    var code = err && err.code;
    var msg = (err && (err.message || err.errMsg)) || '';
    var hit = null;
    var i;
    if (code && GATE_KEYS.indexOf(code) >= 0) hit = code;
    else if (msg) {
      for (i = 0; i < GATE_KEYS.length; i++) {
        if (msg.indexOf(GATE_KEYS[i]) >= 0) { hit = GATE_KEYS[i]; break; }
      }
    }
    wx.showToast({
      title: hit ? i18n.t('share.' + hit) : api.friendly(err),
      icon: 'none',
      duration: 3000
    });
  },

  onSheetClose: function () {
    this.setData({ 'sheet.show': false });
  },

  onSheetSave: function (e) {
    var that = this;
    var d = e.detail;
    var idx = this.data.meals.findIndex(function (m) { return (m.meal_id || m.id) === d.id; });
    if (idx < 0) { this.setData({ 'sheet.show': false }); return; }
    var m = this.data.meals[idx];
    var title = d.items.map(function (it) { return it.dish; }).join(' · ') || i18n.t('today.title.empty');

    var applyLocal = function (persisted) {
      var mealType = d.mealType || m.type;
      that.setData({
        ['meals[' + idx + '].items']: d.items,
        ['meals[' + idx + '].portion']: d.portion,
        ['meals[' + idx + '].title']: title,
        ['meals[' + idx + '].type']: mealType,
        ['meals[' + idx + '].thumb']: thumbOf(mealType),
        ['meals[' + idx + '].thumbBg']: thumbBgOf(mealType),
        ['meals[' + idx + '].userNote']: d.note || '',      // v1.2 餐备注
        ['meals[' + idx + '].verified']: persisted,          // 云端落了 verified 才亮「已校对」
        ['meals[' + idx + '].status']: d.items.length ? 'ok' : 'todo',
        ['sheet.show']: false
      });
      wx.showToast({ title: persisted ? i18n.t('today.savedOk') : i18n.t('today.savedLocal'), icon: 'none' });
    };

    // 云端餐：save_meal 落库（纠错/份量/手工补充/餐次 + 校对飞轮数据点）。
    // 识别被超时杀掉时云端没有这餐（本地降级卡无 meal_id）→ allow_create 创建，
    // 照片 fileID 一起带上，别再让手动补的记录重进一次就蒸发（2026-10-18 真机事故）。
    if (m && (m.meal_id || m.id)) {
      var now2 = new Date();
      var mealType2 = d.mealType || m.type;
      api.callFunction('today', {
        action: 'save_meal',
        meal_id: m.meal_id || m.id,
        items: d.items,
        portion: CLIENT_TO_TIER[d.portion] || d.portion || '一份',
        allow_create: !m.meal_id,
        meal_type: mealType2,
        date: now2.getFullYear() + '-' + pad(now2.getMonth() + 1) + '-' + pad(now2.getDate()),
        tz_offset: -now2.getTimezoneOffset(),
        photo_fileID: m.fileID || '',
        thumb_fileID: m.thumbID || '',
        // v1.2 一餐多图：降级手动补录创建时数组一起带上（48h 焚毁按数组清）
        photo_fileIDs: m.photoIDs && m.photoIDs.length ? m.photoIDs : undefined,
        thumb_fileIDs: m.thumbIDs && m.thumbIDs.length ? m.thumbIDs : undefined,
        note: d.note != null ? d.note : undefined
      }).then(function (res) {
        if (res && res.meal_id && !m.meal_id) {
          that.setData({ ['meals[' + idx + '].meal_id']: res.meal_id });
        }
        applyLocal(true);
      }).catch(function (err) {
        console.warn('[save_meal] 失败:', err);
        wx.showToast({ title: i18n.t('today.savefail', { msg: api.friendly(err) }), icon: 'none', duration: 3000 });
      });
      return;
    }
    applyLocal(false);
  },

  onSheetDelete: function (e) {
    var that = this;
    var id = e.detail.id;
    wx.showModal({
      title: i18n.t('today.del.title'),
      content: i18n.t('today.del.body'),
      confirmText: i18n.t('today.del.ok'),
      confirmColor: '#a84a32',
      success: function (res) {
        if (!res.confirm) return;
        // 本地骨架卡（识别降级产物，无云端 id）：直接从界面撤掉
        if (String(id).indexOf('local-') === 0) {
          that._removeMeal(id);
          return;
        }
        api.callFunction('today', { action: 'delete_meal', meal_id: id })
          .then(function () {
            that._removeMeal(id);
            wx.showToast({ title: i18n.t('today.del.done'), icon: 'none' });
          })
          .catch(function (err) {
            console.warn('[delete_meal] 失败:', err);
            wx.showToast({ title: api.friendly(err), icon: 'none' });
          });
      }
    });
  },

  /* ---------------- v1.2 一键存相册（P0）：云端 48h 焚毁不动，原图在世期间用户主动另存进系统相册 ---------------- */
  /** 餐卡缩略图上的小图标入口（×N 角标占右下，小图标落左下避让） */
  onSaveAlbum: function (e) {
    var idx = Number(e.currentTarget.dataset.idx);
    if (isFinite(idx)) this._saveMealAlbum(idx);
  },

  /** edit-sheet 大图右下角「保存到相册」入口（组件 savealbum 事件转回来） */
  onSheetSaveAlbum: function (e) {
    var id = e && e.detail && e.detail.id;
    var idx = this.data.meals.findIndex(function (m) { return (m.meal_id || m.id) === id; });
    if (idx >= 0) this._saveMealAlbum(idx);
  },

  /**
   * 遍历该餐全部在世原图（origIDs 数组）：downloadFile → saveImageToPhotosAlbum，顺序保存。
   * 坑与口径：
   *  - iOS 拒权是静默 fail，errMsg 含 auth/deny 才露头 → modal 引导 openSetting（必须用户手势触发）
   *  - 弱网：下载失败自动重试 1 次，仍败跳过该张不连坐，末尾按实际存上数反馈
   *  - 连点防抖：流程内置 _savingAlbum，跑完才放行下一轮
   *  - 不用 photo_exp 前端算剩余时间（时钟偏差鬼案例），purged 云端实时字段说了算
   */
  _saveMealAlbum: function (idx) {
    var that = this;
    if (this._savingAlbum) return;
    var m = this.data.meals[idx];
    var ids = (m && Array.isArray(m.origIDs) && m.origIDs.length
      ? m.origIDs
      : (m && m.origID ? [m.origID] : [])
    ).filter(function (id) { return typeof id === 'string' && id; });
    // 入口本就不亮无在世原图/已焚毁的餐，这里再拦一道双保险
    if (!ids.length || (m && m.purged === true)) return;
    if (!wx.cloud || !wx.cloud.downloadFile) {
      wx.showToast({ title: i18n.t('photo_save_fail'), icon: 'none' });
      return;
    }
    this._savingAlbum = true;
    var saved = 0;
    var authDeny = false;
    wx.showLoading({ title: i18n.t('photo_loading_orig'), mask: true });

    var downloadOne = function (fileID, retried) {
      return new Promise(function (resolve, reject) {
        wx.cloud.downloadFile({
          fileID: fileID,
          success: function (res) { resolve(res.tempFilePath); },
          fail: reject
        });
      }).catch(function (err) {
        if (retried) throw err;
        return downloadOne(fileID, true);   // 弱网自动重试 1 次
      });
    };

    var i = 0;
    var step = function () {
      if (authDeny || i >= ids.length) return Promise.resolve();
      var fileID = ids[i++];
      return downloadOne(fileID, false)
        .then(function (tempPath) {
          return new Promise(function (resolve, reject) {
            wx.saveImageToPhotosAlbum({
              filePath: tempPath,
              success: resolve,
              fail: reject
            });
          });
        })
        .then(function () { saved++; })
        .catch(function (err) {
          var msg = (err && err.errMsg) || '';
          if (/auth|deny/i.test(msg)) authDeny = true;   // 拒权：停后续张，走引导
          /* 其余失败：跳过该张继续，末尾按实际存上数反馈 */
        })
        .then(step);
    };

    step().then(function () {
      wx.hideLoading();
      that._savingAlbum = false;
      console.log('[save_album]', { fn: 'today', phase: 'save_album', ok: saved > 0, n: saved }); // 打点占位（通道受限，见施工汇报）
      if (authDeny) {
        wx.showModal({
          content: i18n.t('photo_save_auth'),
          success: function (r) {
            if (r.confirm) wx.openSetting();   // openSetting 必须用户手势触发，这里正是确认回调
          }
        });
        return;
      }
      wx.showToast({
        title: saved > 1
          ? i18n.t('photo_save_ok_n', { n: saved })
          : i18n.t(saved === 1 ? 'photo_save_ok' : 'photo_save_fail'),
        icon: 'none'
      });
    });
  },

  _removeMeal: function (id) {
    var meals = this.data.meals.filter(function (m) {
      return (m.meal_id || m.id) !== id && m.id !== id;
    });
    this.setData({ meals: meals, 'sheet.show': false });
  }
});
