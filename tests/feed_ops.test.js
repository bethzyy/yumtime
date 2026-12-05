/**
 * feed_ops.test.js —— 分享平台纯函数单测（v0.6）
 * 口径：product-design-v0.6.html §02+（实拍门/一句话≤30/pHash/四档/公开字段/图鉴/陪伴计数/昵称/双语菜名）
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ops = require('../cloudfunctions/_shared/feed_ops');

// ================= 一句话 ≤30 =================
test('validateNote：空/未传 → 放行（可选字段）', () => {
  assert.deepEqual(ops.validateNote(null), { ok: true, note: '' });
  assert.deepEqual(ops.validateNote(undefined), { ok: true, note: '' });
  assert.deepEqual(ops.validateNote(''), { ok: true, note: '' });
  assert.deepEqual(ops.validateNote('   '), { ok: true, note: '' });
});

test('validateNote：30 字整 → 放行；31 字 → 拒', () => {
  const s30 = '外'.repeat(30);
  const s31 = '外'.repeat(31);
  assert.equal(ops.validateNote(s30).ok, true);
  assert.equal(ops.validateNote(s31).ok, false);
  assert.equal(ops.validateNote(s31).code, 'gate.note.len');
});

test('validateNote：emoji 按码点算 1 字（≤30 放行）', () => {
  const s = '🍜'.repeat(30); // 30 个码点（60 个 UTF-16 单元）
  assert.equal(ops.validateNote(s).ok, true);
  const s31 = '🍜'.repeat(31);
  assert.equal(ops.validateNote(s31).ok, false);
});

test('validateNote：禁词 → 拒（广场同走禁词门）', () => {
  const r = ops.validateNote('这个能降三高');
  assert.equal(r.ok, false);
  assert.equal(r.code, 'gate.note.word');
});

// ================= 实拍门·入库溯源 =================
function okMeal(over) {
  return Object.assign(
    {
      _id: 'm1', ts: new Date(Date.now() - 3600 * 1000), status: 'ok',
      photo_fileID: 'cloud://xxx/photos/a.jpg', photo_purged: false,
      items: [{ dish: '麻婆豆腐' }, { dish: '米饭' }],
    },
    over
  );
}

test('canShareMeal：1h 前的合格餐 → ok', () => {
  assert.deepEqual(ops.canShareMeal(okMeal(), Date.now()), { ok: true });
});

test('canShareMeal：49h 前 → gate.48h（48h 窗口=隐私承诺+实拍溯源）', () => {
  const m = okMeal({ ts: new Date(Date.now() - 49 * 3600 * 1000) });
  assert.deepEqual(ops.canShareMeal(m, Date.now()), { ok: false, code: 'gate.48h' });
});

test('canShareMeal：47h59m → 仍可晒（边界内）', () => {
  const m = okMeal({ ts: new Date(Date.now() - (48 * 3600 - 60) * 1000) });
  assert.deepEqual(ops.canShareMeal(m, Date.now()), { ok: true });
});

test('canShareMeal：原图已焚毁 → gate.purged', () => {
  assert.deepEqual(ops.canShareMeal(okMeal({ photo_fileID: null, photo_purged: true }), Date.now()), { ok: false, code: 'gate.purged' });
});

test('canShareMeal：待补/待核实餐 → gate.status', () => {
  assert.deepEqual(ops.canShareMeal(okMeal({ status: '待补' }), Date.now()), { ok: false, code: 'gate.status' });
});

test('canShareMeal：空餐无菜名 → gate.items', () => {
  assert.deepEqual(ops.canShareMeal(okMeal({ items: [] }), Date.now()), { ok: false, code: 'gate.items' });
});

// ================= dHash + 汉明距 =================
/** 造 9×8 灰度（值=行号，水平恒定 → 全 0 bit） */
function flatGray() {
  const g = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 9; x++) g.push(y * 10);
  return g;
}

test('dHashPixels：恒定图 → 全 0（0000000000000000）', () => {
  assert.equal(ops.dHashPixels(flatGray(), 9, 8), '0000000000000000');
});

test('dHashPixels：水平递减梯度 → 全 1（每对 left>right）', () => {
  const g = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 9; x++) g.push(255 - x * 20);
  assert.equal(ops.dHashPixels(g, 9, 8), 'ffffffffffffffff');
});

test('dHashPixels：单列跳变只在第 4 列出 1（位序=行主序 x 优先）', () => {
  const g = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 9; x++) g.push(x < 5 ? 255 : 0);
  assert.equal(ops.dHashPixels(g, 9, 8), '0808080808080808');
});

test('hamming：同串=0；全反=64；异长=Infinity', () => {
  assert.equal(ops.hamming('0000000000000000', '0000000000000000'), 0);
  assert.equal(ops.hamming('0000000000000000', 'ffffffffffffffff'), 64);
  assert.equal(ops.hamming('abc', 'abcd'), Infinity);
});

test('phashDup：距离 ≤10 判搬运；远图不误伤', () => {
  const base = 'a5a5a5a5a5a5a5a5';
  // 翻 3 个 hex 位（最多 12 bit，翻转位选低位 → 距离 3）
  const near = 'a4a4a5a5a5a5a5a6';
  assert.deepEqual(ops.phashDup(base, [near]), { dup: true, of: near });
  assert.equal(ops.phashDup(base, ['0123456789abcdef']).dup, false);
  assert.equal(ops.phashDup(null, [base]).dup, false);
});

// ================= 四档 =================
test('toTier：500/499/100/99/50/49 → hot/lit/lit/mid/mid/dim', () => {
  assert.equal(ops.toTier(500), 'hot');
  assert.equal(ops.toTier(499), 'lit');
  assert.equal(ops.toTier(100), 'lit');
  assert.equal(ops.toTier(99), 'mid');
  assert.equal(ops.toTier(50), 'mid');
  assert.equal(ops.toTier(49), 'dim');
  assert.equal(ops.toTier(0), 'dim');
});

// ================= 公开字段 =================
test('publicFeedCard：剥 _openid/fileID；标题=note 优先；likes/liked 透传', () => {
  const card = ops.publicFeedCard(
    {
      _id: 'f1', _openid: 'secret-openid', share_fileID: 'cloud://secret',
      photo_url: 'https://tmp/x.jpg', dish_names: ['麻婆豆腐', '米饭', '紫菜汤'],
      note: '外婆的味道', country: 'CN', city: '成都', nickname: '食光客#2847',
      meal_ts: 1770000000000, likes: 23,
    },
    true
  );
  assert.equal(card.feed_id, 'f1');
  assert.equal(card.title, '外婆的味道');
  assert.ok(!('share_fileID' in card));
  assert.ok(!('_openid' in card));
  assert.equal(card.photo, 'https://tmp/x.jpg');
  assert.equal(card.likes, 23);
  assert.equal(card.liked, true);
  assert.equal(card.mine, false);
});

test('publicFeedCard：无 note → 标题=菜名 join（数据值不翻译）', () => {
  const card = ops.publicFeedCard({ _id: 'f2', dish_names: ['鸡胸沙拉', '糙米饭'] }, false);
  assert.equal(card.title, '鸡胸沙拉·糙米饭');
});

// ================= 食物图鉴（私有收集册） =================
test('collectAtlas：同菜跨餐去重计数+最近缩略图', () => {
  const meals = [
    { _id: 'm1', ts: new Date('2026-10-01'), thumb_fileID: 't1' },
    { _id: 'm2', ts: new Date('2026-10-20'), thumb_fileID: 't2' },
    { _id: 'm3', ts: new Date('2026-10-10'), thumb_fileID: 't3' },
  ];
  const items = [
    { meal_id: 'm1', dish: '番茄炒蛋' },
    { meal_id: 'm2', dish: '番茄炒蛋' },
    { meal_id: 'm3', dish: '粥' },
  ];
  const atlas = ops.collectAtlas(meals, items);
  assert.equal(atlas.length, 2);
  const fanqie = atlas.find((a) => a.dish === '番茄炒蛋');
  assert.equal(fanqie.count, 2);
  assert.equal(fanqie.first_ts, new Date('2026-10-01').getTime());
  assert.equal(fanqie.thumb, 't2'); // 最近一餐的缩略图
  assert.equal(atlas[0].dish, '番茄炒蛋'); // 按最近出场排序
});

test('collectAtlas：孤儿 item（meal 已删）不炸不计', () => {
  const atlas = ops.collectAtlas([{ _id: 'm1', ts: new Date(), thumb_fileID: '' }], [
    { meal_id: 'mX', dish: '幽灵菜' },
    { meal_id: 'm1', dish: '' }, // 空名不计
  ]);
  assert.equal(atlas.length, 0);
});

// ================= 陪伴计数（断签不清零） =================
test('companionDays：第 1 天 / 跨 420 天 / 断签不清零（只看首末）', () => {
  const now = new Date('2026-10-24T12:00:00Z').getTime();
  assert.equal(ops.companionDays(new Date('2026-10-24T00:00:00Z'), now), 1);
  assert.equal(ops.companionDays(new Date('2025-08-26T00:00:00Z'), now), 425); // 设计稿「第 421 天」量级
  assert.equal(ops.companionDays(null, now), null);
  assert.equal(ops.companionDays(new Date('2027-01-01'), now), null); // 未来=无效
});

// ================= 昵称 =================
test('genNickname：食光客#XXXX 可复现 · 随机模式合法', () => {
  assert.equal(ops.genNickname('seed-1'), ops.genNickname('seed-1'));
  assert.match(ops.genNickname('seed-1'), /^食光客#\d{4}$/);
  assert.match(ops.genNickname(), /^食光客#\d{4}$/);
});

// ================= 菜名双语 =================
test('translateDish：常见主食走内置表；词典命中优先；查不到 en=zh', () => {
  assert.deepEqual(ops.translateDish('米饭'), { zh: '米饭', en: 'Rice' });
  assert.deepEqual(ops.translateDish('麻婆豆腐', [{ zh: '麻婆豆腐', en: 'Mapo tofu' }]), { zh: '麻婆豆腐', en: 'Mapo tofu' });
  assert.deepEqual(ops.translateDish('外婆的私房菜'), { zh: '外婆的私房菜', en: '外婆的私房菜' });
});
