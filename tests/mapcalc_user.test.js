/**
 * mapcalc_user.test.js —— A2 聚合与账号云单测（v0.6）
 * 覆盖：ops/mapcalc_core 的编排（用户分组/国家人数/<50 判 dim/top5 计数/词典翻译命中与兜底/tier 判档）。
 * 纯逻辑直测（mapcalc_core 零 wx-server-sdk 依赖，裸 Node 可跑）；
 * companionDays/collectAtlas 等纯函数批次 0 已测（feed_ops.test.js），此处只测 A2 的编排层。
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../cloudfunctions/ops/mapcalc_core');

function mkUser(openid, country, mapShare) {
  return { _openid: openid, country, map_share: mapShare === undefined ? true : mapShare };
}

// ================= 国家码校验 =================
test('isValidCountryCode：2 位大写放行；小写/3 位/空/非串拒绝', () => {
  assert.equal(core.isValidCountryCode('CN'), true);
  assert.equal(core.isValidCountryCode('JP'), true);
  assert.equal(core.isValidCountryCode('cn'), false);
  assert.equal(core.isValidCountryCode('CHN'), false);
  assert.equal(core.isValidCountryCode(''), false);
  assert.equal(core.isValidCountryCode(null), false);
  assert.equal(core.isValidCountryCode(42), false);
});

// ================= 用户分组 / 国家人数 =================
test('groupUsersByCountry：按国家分组+人数；未开分享/没国家/码非法者跳过', () => {
  const users = [
    mkUser('o1', 'CN'),
    mkUser('o2', 'CN'),
    mkUser('o3', 'JP'),
    mkUser('o4', 'US', false), // 未开分享 → 不进聚合
    mkUser('o5', undefined),   // 没国家 → 跳过
    mkUser('o6', 'cn'),        // 小写非法 → 跳过
    mkUser('o7', 'CHN'),       // 3 位非法 → 跳过
    { country: 'GB' },         // 没 _openid → 跳过
  ];
  const { groups, skipped } = core.groupUsersByCountry(users);
  assert.equal(groups.length, 2);
  const cn = groups.find((g) => g.code === 'CN');
  assert.equal(cn.users, 2);
  assert.deepEqual(cn.openids, ['o1', 'o2']);
  const jp = groups.find((g) => g.code === 'JP');
  assert.equal(jp.users, 1);
  assert.equal(skipped, 5);
});

test('groupUsersByCountry：人数降序排列；空输入 → 零组（mapcalc 幂等清空的依据）', () => {
  const users = [];
  for (let i = 0; i < 3; i++) users.push(mkUser('jp' + i, 'JP'));
  for (let i = 0; i < 7; i++) users.push(mkUser('cn' + i, 'CN'));
  const { groups } = core.groupUsersByCountry(users);
  assert.deepEqual(groups.map((g) => g.code), ['CN', 'JP']); // 7 人 > 3 人
  assert.deepEqual(core.groupUsersByCountry([]), { groups: [], skipped: 0 });
  assert.equal(core.groupUsersByCountry([mkUser('o1', 'CN', false)]).groups.length, 0);
});

// ================= top5 计数 =================
test('topDishes：计数降序取 top5；并列按菜名升序（确定性）', () => {
  const items = [];
  const push = (dish, n) => {
    for (let i = 0; i < n; i++) items.push({ meal_id: 'm', dish });
  };
  push('米饭', 5);
  push('麻婆豆腐', 3);
  push('粥', 3);
  push('饺子', 2);
  push('沙拉', 1);
  push('火锅', 1);
  push('贝果', 1); // 并列第 5 出局（贝 U+8D1D 排 沙拉/火锅 之后）
  const top = core.topDishes(items, 5);
  assert.deepEqual(top, [
    { zh: '米饭', count: 5 },
    { zh: '粥', count: 3 },       // 粥 U+7CA5 < 麻婆豆腐 麻 U+9EBB
    { zh: '麻婆豆腐', count: 3 },
    { zh: '饺子', count: 2 },
    { zh: '沙拉', count: 1 },     // 并列 1：沙 U+6C99 < 火 U+706B < 贝 U+8D1D，火锅/贝果出局
  ]);
});

test('topDishes：空名/非字符串/空数组不计；默认取 5 条', () => {
  assert.deepEqual(core.topDishes([]), []);
  assert.deepEqual(core.topDishes([{ dish: '' }, { dish: '  ' }, { dish: null }, {}]), []);
  assert.deepEqual(core.topDishes([{ dish: ' 粥 ' }]), [{ zh: '粥', count: 1 }]); // trim 后计数
  const many = ['一', '二', '三', '四', '五', '六'].map((d) => ({ dish: d }));
  assert.equal(core.topDishes(many).length, 5); // 默认 TOP_N=5
});

// ================= 词典翻译命中与兜底 =================
test('translateTop：词典命中 > 内置表 > 兜底 en=zh（诚实不硬翻）', () => {
  const dict = [
    { zh: '麻婆豆腐', en: 'Mapo tofu' },
    { zh: '贝果', en: 'Bagel' },
  ];
  const out = core.translateTop(
    [
      { zh: '麻婆豆腐', count: 3 },
      { zh: '米饭', count: 2 },
      { zh: '外婆的私房菜', count: 1 },
      { zh: '贝果', count: 1 },
    ],
    dict
  );
  assert.deepEqual(out[0], { zh: '麻婆豆腐', en: 'Mapo tofu', count: 3 }); // kb_food_notes 词典
  assert.deepEqual(out[1], { zh: '米饭', en: 'Rice', count: 2 });           // COMMON_DISH_EN 内置表
  assert.deepEqual(out[2], { zh: '外婆的私房菜', en: '外婆的私房菜', count: 1 }); // 兜底 en=zh
  assert.deepEqual(out[3], { zh: '贝果', en: 'Bagel', count: 1 });
});

test('dishDict：kb_food_notes 全量展平（zh/en 双全才收）；数组/字典两种容器都认', () => {
  const notes = [
    { _id: 'CN', dishes: [{ zh: '米饭', en: 'Rice' }, { zh: '火锅', en: 'Hotpot' }, { zh: '残缺', en: '' }] },
    { _id: 'JP', dishes: [{ zh: '寿司', en: 'Sushi' }] },
  ];
  const fromArray = core.dishDict(notes);
  assert.equal(fromArray.length, 3); // 残缺（en 空）不收
  const fromMap = core.dishDict({ CN: notes[0], JP: notes[1] });
  assert.deepEqual(fromMap, fromArray);
  assert.ok(fromArray.some((d) => d.zh === '寿司' && d.en === 'Sushi'));
});

// ================= 编排落文档（tier 判档 + <50 过滤口径） =================
test('buildAllCountryDocs：国名/双语/top_foods/时间戳齐落；无词典国家回码本身', () => {
  const users = [];
  for (let i = 0; i < 60; i++) users.push(mkUser('cn' + i, 'CN'));
  for (let i = 0; i < 30; i++) users.push(mkUser('jp' + i, 'JP'));
  const { groups } = core.groupUsersByCountry(users);
  const itemsByCode = {
    CN: [{ dish: '米饭' }, { dish: '米饭' }, { dish: '麻婆豆腐' }],
    JP: [{ dish: '寿司' }],
  };
  const notesByCode = {
    CN: { _id: 'CN', country: '中国', country_en: 'China', dishes: [{ zh: '麻婆豆腐', en: 'Mapo tofu' }] },
    // JP 故意没有词典文档 → 国名回码本身、翻译走兜底
  };
  const docs = core.buildAllCountryDocs({ groups, itemsByCode, notesByCode, now: 1770000000000 });
  assert.equal(docs.length, 2);

  const cn = docs.find((d) => d._id === 'CN');
  assert.equal(cn.country, '中国');
  assert.equal(cn.country_en, 'China');
  assert.equal(cn.users, 60);
  assert.equal(cn.tier, 'mid'); // 50–99
  assert.equal(cn.updated_at, 1770000000000);
  assert.deepEqual(cn.top_foods[0], { zh: '米饭', en: 'Rice', count: 2 });       // 内置表
  assert.deepEqual(cn.top_foods[1], { zh: '麻婆豆腐', en: 'Mapo tofu', count: 1 }); // 词典

  const jp = docs.find((d) => d._id === 'JP');
  assert.equal(jp.country, 'JP');     // 无词典 → 回码本身
  assert.equal(jp.country_en, 'JP');
  assert.equal(jp.tier, 'dim');       // 30 < 50：dim 也落库，读侧展示层才过滤
  assert.deepEqual(jp.top_foods, [{ zh: '寿司', en: '寿司', count: 1 }]); // 词典兜底 en=zh
});

test('buildAllCountryDocs：tier 全边界 49dim/50mid/99mid/100lit/499lit/500hot（<50=dim 不落展示层）', () => {
  const cases = [
    ['XA', 49, 'dim'],
    ['XB', 50, 'mid'],
    ['XC', 99, 'mid'],
    ['XD', 100, 'lit'],
    ['XE', 499, 'lit'],
    ['XF', 500, 'hot'],
  ];
  const users = [];
  for (const [code, n] of cases) {
    for (let i = 0; i < n; i++) users.push(mkUser(code + '-' + i, code));
  }
  const { groups } = core.groupUsersByCountry(users);
  const docs = core.buildAllCountryDocs({ groups, itemsByCode: {}, notesByCode: {}, now: 1 });
  const byCode = new Map(docs.map((d) => [d._id, d]));
  assert.equal(docs.length, 6);
  for (const [code, , tier] of cases) {
    assert.equal(byCode.get(code).tier, tier, `${code} 的 tier 应为 ${tier}`);
  }
});

test('buildAllCountryDocs：纯函数幂等（同入参两次深相等）；空组零文档', () => {
  const users = [mkUser('o1', 'CN'), mkUser('o2', 'CN')];
  const { groups } = core.groupUsersByCountry(users);
  const args = {
    groups,
    itemsByCode: { CN: [{ dish: '米饭' }] },
    notesByCode: { CN: { _id: 'CN', country: '中国', country_en: 'China', dishes: [] } },
    now: 1770000000000,
  };
  assert.deepEqual(core.buildAllCountryDocs(args), core.buildAllCountryDocs(args));
  assert.deepEqual(core.buildAllCountryDocs({ groups: [], itemsByCode: {}, notesByCode: {}, now: 1 }), []);
});
