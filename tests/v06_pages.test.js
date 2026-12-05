/**
 * v06_pages.test.js —— A4 既有页改造单测（v0.6 温度七件前端件）
 * 覆盖 miniprogram/utils/share_flow.js 全部导出：
 *   meal_type 口径统一（10/15/21）/ 实拍门前端镜像四门 / 陪伴计数 /
 *   R-007 多样性句 / 建议回头看全分支。
 * 口径正本：docs/product-design-v0.6.html §02+/§05 + docs/BUILD-v06.md §0 铁律 11。
 * 词条锁法：迷你 t 直接吃真实语言包（zh/en），函数逻辑与 i18n 词条一起回归。
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sf = require('../miniprogram/utils/share_flow');
const zh = require('../miniprogram/i18n/zh.js');
const en = require('../miniprogram/i18n/en.js');

/** 迷你 t：与 i18n/index.js 同形（{n} 替换、缺词回空），直接喂真实语言包 */
function tOf(pack) {
  return function (key, vars) {
    let s = pack[key];
    if (s == null) return '';
    if (vars) {
      for (const k of Object.keys(vars)) s = s.split('{' + k + '}').join(String(vars[k]));
    }
    return s;
  };
}
const t = tOf(zh);
const tEn = tOf(en);

// ================= guessMealTypeV06（口径统一：h<10 早 / h<15 午 / h<21 晚 / else 加餐） =================
test('guessMealTypeV06 边界：9:59→早餐 / 10:00→午餐（h=9 / h=10）', () => {
  assert.equal(sf.guessMealTypeV06(9), '早餐');
  assert.equal(sf.guessMealTypeV06(10), '午餐');
});

test('guessMealTypeV06 边界：14:59→午餐 / 15:00→晚餐（h=14 / h=15）', () => {
  assert.equal(sf.guessMealTypeV06(14), '午餐');
  assert.equal(sf.guessMealTypeV06(15), '晚餐');
});

test('guessMealTypeV06 边界：20:59→晚餐 / 21:00→加餐（h=20 / h=21）', () => {
  assert.equal(sf.guessMealTypeV06(20), '晚餐');
  assert.equal(sf.guessMealTypeV06(21), '加餐');
});

test('guessMealTypeV06 两端：0 点→早餐 / 23 点→加餐', () => {
  assert.equal(sf.guessMealTypeV06(0), '早餐');
  assert.equal(sf.guessMealTypeV06(23), '加餐');
});

// ================= canShareMealClient（实拍门四门 · 视图模型字段） =================
function vmMeal(over) {
  return Object.assign(
    {
      id: 'm1',
      meal_id: 'm1',
      time: '12:31',
      type: '午餐',
      title: '米饭 · 番茄炒蛋',
      note: '',
      photo: 'cloud://demo/thumbs/t.jpg',
      fileID: 'cloud://demo/photos/a.jpg', // 在世原图（视图模型字段，≠云端 photo_fileID）
      status: 'ok',
      verified: false,
      portion: 'one',
      ts: Date.now() - 3600 * 1000,
      items: [{ dish: '米饭' }, { dish: '番茄炒蛋' }],
    },
    over
  );
}

test('canShareMealClient：1h 前识别完成的餐 → ok', () => {
  assert.deepEqual(sf.canShareMealClient(vmMeal(), Date.now()), { ok: true });
});

test('canShareMealClient：47h59m → 窗口内仍可晒（边界含）', () => {
  const m = vmMeal({ ts: Date.now() - (48 * 3600 - 60) * 1000 });
  assert.deepEqual(sf.canShareMealClient(m, Date.now()), { ok: true });
});

test('canShareMealClient：49h 前 → gate.48h（48h 窗口=隐私承诺+实拍溯源）', () => {
  const m = vmMeal({ ts: Date.now() - 49 * 3600 * 1000 });
  assert.deepEqual(sf.canShareMealClient(m, Date.now()), { ok: false, code: 'gate.48h' });
});

test('canShareMealClient：未来 2h（时钟偏差）→ gate.48h', () => {
  const m = vmMeal({ ts: Date.now() + 2 * 3600 * 1000 });
  assert.deepEqual(sf.canShareMealClient(m, Date.now()), { ok: false, code: 'gate.48h' });
});

test('canShareMealClient：无 ts（mock/骨架卡）→ gate.48h', () => {
  const m = vmMeal({ ts: undefined });
  assert.deepEqual(sf.canShareMealClient(m, Date.now()), { ok: false, code: 'gate.48h' });
});

test('canShareMealClient：待补/待核实/识别中 → gate.status（视图 status 口径）', () => {
  for (const s of ['todo', 'check', 'identifying']) {
    assert.deepEqual(
      sf.canShareMealClient(vmMeal({ status: s }), Date.now()),
      { ok: false, code: 'gate.status' },
      `status=${s} 应拦在 gate.status`
    );
  }
});

test('canShareMealClient：原图不在世（fileID 空=未上传或已焚毁）→ gate.purged', () => {
  const m = vmMeal({ fileID: '' });
  assert.deepEqual(sf.canShareMealClient(m, Date.now()), { ok: false, code: 'gate.purged' });
});

test('canShareMealClient：空餐（无可晒菜名）→ gate.items', () => {
  const m = vmMeal({ items: [] });
  assert.deepEqual(sf.canShareMealClient(m, Date.now()), { ok: false, code: 'gate.items' });
});

test('canShareMealClient：四门判定顺序 status > purged > 48h > items（与云端 feed_ops 同序）', () => {
  // 三门同时不满足 → 只报第一个（status）
  const m = vmMeal({ status: 'todo', fileID: '', ts: Date.now() - 72 * 3600 * 1000, items: [] });
  assert.deepEqual(sf.canShareMealClient(m, Date.now()), { ok: false, code: 'gate.status' });
});

// ================= formatCompanion（陪伴计数 · 断签不清零） =================
test('formatCompanion：null/undefined/非数/0 → 空串（days null 不渲染）', () => {
  assert.equal(sf.formatCompanion(null), '');
  assert.equal(sf.formatCompanion(undefined), '');
  assert.equal(sf.formatCompanion('x'), '');
  assert.equal(sf.formatCompanion(0), '');
});

test('formatCompanion：1 → 第 1 天；421 → 第 421 天（设计稿 S1/S6 示例数）', () => {
  assert.equal(sf.formatCompanion(1), '第 1 天');
  assert.equal(sf.formatCompanion(421), '第 421 天');
});

// ================= diversityLine（R-007 周期 ≥25 种 · 唯一夸人句） =================
test('diversityLine：31 种 → 「本周吃了 31 种食物 ✓ 超指南 25 种」（设计稿 S1 节奏卡原文）', () => {
  assert.equal(sf.diversityLine(31, t), '本周吃了 31 种食物 ✓ 超指南 25 种');
});

test('diversityLine：24 种 → 不带 ✓（未达 25）', () => {
  assert.equal(sf.diversityLine(24, t), '本周吃了 24 种食物');
});

test('diversityLine：25 种整 → ✓（边界含，≥25 即达标）', () => {
  assert.equal(sf.diversityLine(25, t), '本周吃了 25 种食物 ✓ 超指南 25 种');
});

test('diversityLine：kinds=null → 空串（近 7 天无菜名数据不渲染）', () => {
  assert.equal(sf.diversityLine(null, t), '');
  assert.equal(sf.diversityLine(undefined, t), '');
});

test('diversityLine：注入 EN 词条 → 英文行（多语言：词条跟查看者语言走）', () => {
  assert.equal(sf.diversityLine(31, tEn), "31 kinds of food this week ✓ above the guideline's 25");
});

// ================= lookbackText（建议回头看 · 全分支） =================
test('lookbackText：设计稿 S4 示例（蔬果 2→4）→ 「见效了 ✓」', () => {
  const lb = { focus: 'vegFruit', prev_pass_days: 2, curr_pass_days: 4, improved: true };
  assert.equal(
    sf.lookbackText(lb, t),
    '上周说「每天多一份蔬菜」→ 本周蔬果达标 2→4 天，见效了 ✓'
  );
});

test('lookbackText：improved=false → 「还差一点」', () => {
  const lb = { focus: 'vegFruit', prev_pass_days: 3, curr_pass_days: 3, improved: false };
  assert.equal(
    sf.lookbackText(lb, t),
    '上周说「每天多一份蔬菜」→ 本周蔬果达标 3→3 天，还差一点'
  );
});

test('lookbackText：四个 focus 的建议短语与指标名映射全锁定', () => {
  const mk = (focus, a, b, imp) => ({ focus, prev_pass_days: a, curr_pass_days: b, improved: imp });
  assert.equal(
    sf.lookbackText(mk('salt', 3, 3, false), t),
    '上周说「盐再少一点」→ 本周盐达标 3→3 天，还差一点'
  );
  assert.equal(
    sf.lookbackText(mk('energy', 1, 5, true), t),
    '上周说「热量回到档位」→ 本周热量达标 1→5 天，见效了 ✓'
  );
  assert.equal(
    sf.lookbackText(mk('protein', 2, 6, true), t),
    '上周说「蛋白质补够」→ 本周蛋白质达标 2→6 天，见效了 ✓'
  );
});

test('lookbackText：null / 未知 focus → 空串（云端没给就不渲染）', () => {
  assert.equal(sf.lookbackText(null, t), '');
  assert.equal(sf.lookbackText(undefined, t), '');
  assert.equal(
    sf.lookbackText({ focus: 'bmi', prev_pass_days: 1, curr_pass_days: 2, improved: true }, t),
    ''
  );
});

test('lookbackText：verdict 走注入词条（EN 注入 → 英文尾句）', () => {
  const lb = { focus: 'salt', prev_pass_days: 2, curr_pass_days: 5, improved: true };
  assert.equal(sf.lookbackText(lb, tEn), '上周说「盐再少一点」→ 本周盐达标 2→5 天，It worked ✓');
});
