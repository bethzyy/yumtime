/**
 * 小食光 · mock 数据（M0 骨架用）
 * 数字与文案口径逐字复刻产品设计 v0.4 原型（iPhone 原型区 + 页面脚本 WD/MD/QD/YD）：
 *   - 热量目标 1800 千卡/日（我的页目标档位）
 *   - 今日 1420/1800 千卡 · 蛋白质 58g · 盐 5.8g（偏重红显，阈值 5g/日）· 膳食纤维 16g
 *   - 节气卡 = 霜降 10.23（2026-10-17 视角）
 * 云函数失败时页面回落到这里，界面标注「演示数据」。
 */

/* ---------------- 今日页 ---------------- */
function getToday() {
  return {
    header: {
      greeting: '早上好，今天吃了什么？',
      sub: '10月17日 · 连续记录 12 天'
    },
    kcal: {
      sum: 1420,
      target: 1800,
      protein: '58g',
      salt: '5.8g',
      saltBad: true,          // 盐 5.8g > 5g/日 → 红显（R-003）
      fiber: '16g'
    },
    rhythm: {
      title: '达标 5 / 7 天',
      note: '口味连着 4 天偏重一点，多来自外卖与酱菜'
    },
    solar: {
      term: '霜降将至（10.23）',
      title: '深秋干燥 · 润燥家常',
      note: '传统食养参考：梨 · 百合 · 银耳粥 —— 摘自食养语料，出处可查 · 北京已入干季 · 因人：痰湿质，条目排序侧重化湿',
      source: '食养语料（霜降条）'
    },
    action: {
      title: '拍一张，就记完了',
      note: '零追问 · 默认一份 · 事后可点卡片修改'
    },
    meals: [
      {
        id: 'm1', time: '08:12', type: '早餐', emoji: '粥', thumbBg: '#fde9d9',
        title: '小米粥 · 水煮蛋', note: '', status: 'ok', verified: false,
        items: [
          { dish: '小米粥', confidence: 91, checked: true },
          { dish: '水煮蛋', confidence: 89, checked: true }
        ]
      },
      {
        id: 'm2', time: '12:31', type: '午餐', emoji: '饭', thumbBg: '#ffe3df',
        title: '米饭 · 番茄炒蛋 · 紫菜汤', note: '', status: 'ok', verified: true,
        items: [
          { dish: '米饭', confidence: 92, checked: true },
          { dish: '番茄炒蛋', confidence: 84, checked: true },
          { dish: '紫菜蛋花汤', confidence: 71, checked: true }
        ]
      },
      {
        id: 'm3', time: '15:40', type: '加餐', emoji: '🌰', thumbBg: '#dff2e9',
        title: '一把坚果', note: '按默认一份记', status: 'ok', verified: false,
        items: [
          { dish: '一把坚果', confidence: 78, checked: true }
        ]
      },
      {
        id: 'm4', time: '18:47', type: '晚餐', emoji: '🐟', thumbBg: '#e3ecfd',
        title: '糙米饭 · 清蒸鲈鱼 · 蒜蓉西兰花', note: '', status: 'ok', verified: false,
        items: [
          { dish: '糙米饭', confidence: 87, checked: true },
          { dish: '清蒸鲈鱼', confidence: 81, checked: true },
          { dish: '蒜蓉西兰花', confidence: 76, checked: true }
        ]
      }
    ]
  };
}

/** 拍照识别的演示结果（骨架先上 → 异步回填这条） */
function getIdentifyResult() {
  return {
    meal_id: 'demo-' + Date.now(),
    items: [
      { dish: '米饭', grams_est: 200, confidence: 92, checked: true },
      { dish: '番茄炒蛋', grams_est: 180, confidence: 84, checked: true },
      { dish: '紫菜蛋花汤', grams_est: 240, confidence: 71, checked: true }
    ],
    warnings: [],
    degraded: false,
    ai_meta: { provider: 'glm', model: 'glm-4v-flash', ts: 'demo' }
  };
}

/* ---------------- 报告页（WD/MD/QD/YD/全部，照原型脚本） ---------------- */

var RLABEL = {
  week: ['2026年 · 第41周（10.5–10.11）', '2026年 · 第42周（10.12–10.18）', '2026年 · 第43周（10.19–10.25）'],
  month: ['2026年9月', '2026年10月', '2026年11月（进行中）'],
  quarter: ['2026 Q3（7–9月）', '2026 Q4（10–12月 · 进行中）'],
  year: ['2025 年', '2026 年'],
  all: ['2023.3 – 至今 · 共 3.4 年']
};

var WD = [
  {
    metrics: [
      { label: '热量 · 达标 4/7 天', value: '1655/1800', pct: 92, color: 'green' },
      { label: '蛋白质 · 达标 3/7 天', value: '54g/日均值', pct: 54, color: 'blue' },
      { label: '盐 · 偏重', value: '近期偏重 6 天', pct: 100, color: 'coral', warn: true },
      { label: '蔬菜 · 出场 1 天', value: '260g/日均值', pct: 30, color: 'violet' }
    ],
    top: { text: '国庆假期外食扎堆，口味连着 6 天偏重，蔬菜出场也少了。', src: '《膳食指南 2022》食盐 <5g/日' },
    err: { text: '21 餐你校对过 2 餐，19 餐按默认份量估算，误差约 ±25%；只有拍了的才被统计。', src: '诚实边界 R-006' }
  },
  {
    metrics: [
      { label: '热量 · 达标 5/7 天', value: '1420/1800', pct: 71, color: 'green' },
      { label: '蛋白质 · 达标 4/7 天', value: '58g/日均值', pct: 57, color: 'blue' },
      { label: '盐 · 适中', value: '近期偏重 4 天', pct: 88, color: 'coral', warn: false },
      { label: '蔬菜 · 出场 2 天', value: '310g/日均值', pct: 29, color: 'violet' }
    ],
    top: { text: '口味偏重的天多了一点，主要来自外卖与酱菜。', src: '《膳食指南 2022》食盐 <5g/日' },
    err: { text: '21 餐你校对过 3 餐，18 餐按默认份量估算，误差约 ±25%；只有拍了的才被统计。', src: '诚实边界 R-006' }
  },
  {
    metrics: [
      { label: '热量 · 达标 3/4 天', value: '1505/1800', pct: 75, color: 'green' },
      { label: '蛋白质 · 达标 2/4 天', value: '60g/日均值', pct: 60, color: 'blue' },
      { label: '盐 · 偏清淡', value: '近期偏重 1 天', pct: 78, color: 'coral', warn: false },
      { label: '蔬菜 · 出场 2 天', value: '340g/日均值', pct: 34, color: 'violet' }
    ],
    top: { text: '本周自炊变多，口味也轻下来了。', src: '《膳食指南 2022》食盐 <5g/日' },
    err: { text: '12 餐你校对过 1 餐，本周进行中，误差约 ±25%；只有拍了的才被统计。', src: '诚实边界 R-006' }
  }
];

var MD = [
  {
    ai: {
      text: '规律：早餐稳定 7–8 点，蛋白质达标 22 天。留意：①外食占比 45%（假期聚餐多）②口味偏重了一阵 ③蔬菜出场 11 天。',
      note: '数字全部来自规则层，AI 只负责措辞。'
    },
    metrics: [
      { label: '晚间进食占比', value: '18%', pct: 18, color: 'violet' },
      { label: '外食占比', value: '45%', pct: 45, color: 'coral', warn: true }
    ],
    sug: {
      text: '建议（中西医结合）：① 外食点餐备注「少盐」② 每天多一份蔬菜 —— 以上出自指南；③ 秋分前后煮梨百合粥 —— 传统食养参考。',
      src: '指南 2022 准则三/五 · 食养语料（秋分条）'
    },
    kb: {
      title: '📖 小知识',
      content: '黑豆枸杞茶是科普语料里的常见家膳 —— 原文转载、带出处，不做背书。',
      source: '科普·食疗语料 LitData'
    }
  },
  {
    ai: {
      text: '规律：早餐稳定 7–8 点，蛋白质周中好于周末。留意：①晚 8 点后进食 14 次；②蔬菜出场 9 天；③口味偏重与外食相关（外食日均折盐 5.4g，自炊 3.2g）。',
      note: '数字全部来自规则层，AI 只负责措辞。'
    },
    metrics: [
      { label: '晚间进食占比', value: '16%', pct: 16, color: 'violet' },
      { label: '外食占比', value: '38%', pct: 38, color: 'coral', warn: true }
    ],
    sug: {
      text: '建议（中西医结合）：① 晚餐提前 1 小时 ② 每天多一份蔬菜 —— 以上出自指南；③ 深秋加一份百合银耳羹当加餐 —— 传统食养参考。',
      src: '指南 2022 准则三/六 · 食养语料（霜降条）'
    },
    kb: {
      title: '📖 小知识',
      content: '黑豆枸杞茶是科普语料里的常见家膳 —— 原文转载、带出处，不做背书。',
      source: '科普·食疗语料 LitData'
    }
  },
  {
    ai: {
      text: '本月进行中（至 11.17）：早餐规律保持。留意：①晚 8 点后进食 6 次；②蔬菜出场 5 天。',
      note: '数字全部来自规则层，AI 只负责措辞。'
    },
    metrics: [
      { label: '晚间进食占比', value: '21%', pct: 21, color: 'violet' },
      { label: '外食占比', value: '33%', pct: 33, color: 'coral', warn: true }
    ],
    sug: {
      text: '建议（中西医结合）：① 晚餐提前 1 小时 ② 每天多一份蔬菜 —— 以上出自指南；③ 立冬后萝卜白菜炖汤当家常 —— 传统食养参考。',
      src: '指南 2022 准则三/六 · 食养语料（立冬条）'
    },
    kb: {
      title: '📖 小知识',
      content: '黑豆枸杞茶是科普语料里的常见家膳 —— 原文转载、带出处，不做背书。',
      source: '科普·食疗语料 LitData'
    }
  }
];

var QD = [
  {
    metrics: [
      { label: '热量达标', value: '55 / 92 天', pct: 60, color: 'green' },
      { label: '盐 · 偏重', value: '近期偏重 41 天', pct: 45, color: 'coral', warn: true },
      { label: '蔬菜 · 出场 33 天', value: '—', pct: 36, color: 'violet' }
    ],
    spark: { title: '周均折盐摄入', note: '橙 = 口味偏重', data: [62, 58, 88, 85, 90, 72, 68, 55, 60, 84, 78, 52, 66] },
    conc: { text: '季度结论：暑期外食占比 45%，口味偏重的天多一点 —— Q4 已开始回落。', src: '趋势由规则层逐周复算' },
    err: { text: '276 餐中 52 餐经校对，季度均值误差约 ±13% —— 估算有误差，记录越多，参考越稳。', src: 'R-006' }
  },
  {
    metrics: [
      { label: '热量达标', value: '12 / 17 天', pct: 71, color: 'green' },
      { label: '盐 · 适中', value: '近期偏重 6 天', pct: 35, color: 'coral', warn: false },
      { label: '蔬菜 · 出场 5 天', value: '—', pct: 29, color: 'violet' }
    ],
    spark: { title: '周均折盐摄入', note: '橙 = 口味偏重', data: [70, 82, 58] },
    conc: { text: '季度结论：外食占比 35%，口味偏重的只有 6 天 —— 自炊变多，继续保持。', src: '趋势由规则层逐周复算' },
    err: { text: '68 餐中 9 餐经校对，季度均值误差约 ±18% —— 估算有误差，记录越多，参考越稳。', src: 'R-006' }
  }
];

var YD = [
  {
    metrics: [
      { label: '全年记录', value: '64 天 · 245 餐', pct: 22, color: 'green' },
      { label: '盐 · 年均（前年 5.0 ↓）', value: '4.7 g/日', pct: 78, color: 'green' }
    ],
    spark: { title: '月均盐', note: '橙 = 口味偏重月', data: [92, 78, 72, 68, 75, 70, 65, 72, 84, 90, 80, 70] },
    conc: { text: '年度结论：记录断续（64 天），但 11–12 月连上 60 天 —— 习惯在 2026 年成型。', src: '指南 2022 准则三/五' }
  },
  {
    metrics: [
      { label: '全年记录', value: '187 天 · 760 餐', pct: 65, color: 'green' },
      { label: '盐 · 年均（去年 4.7 ↓）', value: '4.3 g/日', pct: 72, color: 'green' }
    ],
    spark: { title: '月均盐', note: '橙 = 口味偏重月', data: [88, 72, 66, 60, 55, 62, 58, 52, 56, 92] },
    conc: { text: '年度最佳变化：外食折盐 5.1 → 4.4g；蔬菜这一年出场 61 天，还能再请它多来。', src: '指南 2022 准则三/五' }
  }
];

var AD = [
  {
    metrics: [
      { label: '累计记录', value: '1,622 餐 · 421 天 · 3.4 年', pct: 87, color: 'green' },
      { label: '盐 · 长期趋势', value: '5.2 → 4.3 g/日', pct: 78, color: 'violet' }
    ],
    conc: { text: '长期结论：三年日均折盐持续下降，已接近指南 5g；下一个目标是蔬菜达标天数的拐点。', src: '所有历史周期均可复算、可导出' }
  }
];

var RBODY = { week: WD, month: MD, quarter: QD, year: YD, all: AD };

/**
 * 取某周期第 index 份报告（index 0 = 最近的下一期？与原型一致：数组序=时间序）
 * 原型 RSTART = {week:1, month:1, quarter:1, year:1, all:0}，
 * 即默认展示倒数第二份（本周/本月进行中的前一份）。
 */
function getReport(kind, index) {
  var labels = RLABEL[kind] || [];
  var bodies = RBODY[kind] || [];
  if (!labels.length || !bodies.length) return null;
  var i = Math.max(0, Math.min(index || 0, labels.length - 1));
  var body = bodies[i];
  body.label = labels[i];
  body.kind = kind;
  body.index = i;
  body.count = labels.length;
  return body;
}

function getReportLabels(kind) { return RLABEL[kind] || []; }
function getReportStartIndex(kind) {
  return ({ week: 1, month: 1, quarter: 1, year: 1, all: 0 })[kind] || 0;
}

/* ---------------- 历史页（月/年，照原型 HSAMPLE + 确定性生成器） ---------------- */

/* 原型锚点月份：逐字复刻；其余月份用确定性伪随机补（演示用） */
var HFIXED = {
  '2026-10': { has: [1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14, 15, 16, 17], warn: [9, 16], days: 21 },
  '2026-09': { has: [2, 5, 8, 11, 14, 17, 20, 23, 26, 29], warn: [19, 26], days: 16 },
  '2026-05': { has: [3, 10, 17, 24, 31], warn: [], days: 5 },
  '2025-10': { has: [6, 13, 20, 27], warn: [18], days: 4 }
};

/* 首次记录 2023年3月（原型跳年弹窗口径）；当前时间视角 2026-10 */
var FIRST = { y: 2023, m: 3 };
var NOW = { y: 2026, m: 10 };

function hkey(y, m) { return y + '-' + (m < 10 ? '0' : '') + m; }

/** 确定性伪随机（同月同结果，演示数据可复现） */
function seeded(y, m) {
  var s = y * 12 + m;
  return function () {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

/** 某月记录概况：{has:[日], warn:[日], days:天数}；无记录月份返回 null */
function getMonth(y, m) {
  var k = hkey(y, m);
  if (HFIXED[k]) return HFIXED[k];
  if (y < FIRST.y || (y === FIRST.y && m < FIRST.m)) return null;
  if (y > NOW.y || (y === NOW.y && m > NOW.m)) return null; // 未到的月份
  var rnd = seeded(y, m);
  if (rnd() < 0.35) return null; // 空月不假装有数据
  var has = [], warn = [];
  var nd = new Date(y, m, 0).getDate();
  for (var d = 1; d <= nd; d++) {
    if (rnd() < 0.45) {
      has.push(d);
      if (rnd() < 0.25) warn.push(d);
    }
  }
  if (!has.length) return null;
  return { has: has, warn: warn, days: has.length };
}

/** 月视图的日历格子（周一开头，与原型 (getDay()+6)%7 同口径） */
function getMonthCells(y, m) {
  var s = getMonth(y, m);
  var off = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  var nd = new Date(y, m, 0).getDate();
  var cells = [];
  var seq = 0;
  for (var i = 0; i < off; i++) cells.push({ blank: true, i: seq++ });
  for (var d = 1; d <= nd; d++) {
    cells.push({
      i: seq++,
      d: d,
      has: !!(s && s.has.indexOf(d) >= 0),
      warn: !!(s && s.warn.indexOf(d) >= 0),
      today: y === NOW.y && m === NOW.m && d === 17
    });
  }
  return { cells: cells, stat: s };
}

/** 当前月（2026-10）的当天卡与近 7 天折盐 spark，照原型 */
function getCurrentDaycard() {
  return {
    title: '10月17日（今天）',
    sub: '3 餐 1 加餐 · 1420 千卡',
    spark: [40, 55, 62, 48, 70, 58, 92],
    note: '近 7 天口味轻重（橙 = 偏重的日子）· 绿点 = 有记录',
    tip: '橙色那天是周六外食 —— 点回看当天的照片与记录。'
  };
}

/** 年视图：12 个月汇总行 */
function getYearCells(y) {
  var cells = [], total = 0;
  for (var m = 1; m <= 12; m++) {
    var s = getMonth(y, m);
    var future = (y > NOW.y) || (y === NOW.y && m > NOW.m);
    if (s) total += s.days;
    cells.push({
      m: m,
      state: future ? 'future' : (s ? 'ok' : 'none'),
      days: s ? s.days : 0,
      warn: s ? s.warn.length : 0
    });
  }
  return { cells: cells, total: total };
}

/** 跳年弹窗列表（原型：2026→2023，各年记录天数） */
function getYearList() {
  return [
    { y: 2026, note: '记录 ' + getYearCells(2026).total + ' 天' },
    { y: 2025, note: '记录 64 天' },
    { y: 2024, note: '记录 112 天' },
    { y: 2023, note: '记录 58 天 · 3月起步' }
  ];
}

/* ---------------- 我的页 ---------------- */
function getMe() {
  return {
    wechat: '微信用户（自动同步）',
    targetKcal: 1800,
    targetText: '1800 千卡/日',
    streakText: '12 天',
    city: '北京',
    cityNote: '北京 · 深秋干季',
    constitution: '痰湿质 · 血糖关注',
    lang: 'zh',
    langText: '简体中文'
  };
}

/** 手工补充搜索用的演示菜名（真实数据源=云数据库 dishes 公共表） */
function searchDishes(keyword) {
  var all = [
    '米饭', '小米粥', '水煮蛋', '番茄炒蛋', '紫菜蛋花汤', '清蒸鲈鱼',
    '蒜蓉西兰花', '一把坚果', '糙米饭', '百合银耳羹', '梨', '黑豆枸杞茶',
    '豆腐脑', '阳春面', '红烧鸡腿', '凉拌黄瓜', '蒸南瓜', '酸奶'
  ];
  var k = (keyword || '').trim();
  if (!k) return all.slice(0, 8);
  return all.filter(function (d) { return d.indexOf(k) >= 0; });
}

module.exports = {
  getToday: getToday,
  getIdentifyResult: getIdentifyResult,
  getReport: getReport,
  getReportLabels: getReportLabels,
  getReportStartIndex: getReportStartIndex,
  getMonth: getMonth,
  getMonthCells: getMonthCells,
  getCurrentDaycard: getCurrentDaycard,
  getYearCells: getYearCells,
  getYearList: getYearList,
  getMe: getMe,
  searchDishes: searchDishes,
  TARGET_KCAL: 1800,
  SALT_LIMIT: 5,
  FIRST: FIRST,
  NOW: NOW
};
