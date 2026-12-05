/**
 * forbidden.test.js —— 禁词门单测（M3 验收：0 漏过、含养生话术；正常文案不误伤）
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const forbidden = require('../cloudfunctions/_shared/forbidden');

test('「治疗」能拦（医疗类）', () => {
  const v = forbidden.scan('这份饮食方案对胃病有治疗效果');
  assert.ok(v.length >= 1);
  assert.ok(v.some((x) => x.word === '治疗' && x.category === 'medical'));
});

test('「清热」「祛湿」「排毒」等养生话术能拦', () => {
  assert.ok(forbidden.scan('夏季多吃苦瓜可清热').some((x) => x.word === '清热'));
  assert.ok(forbidden.scan('红豆薏米水祛湿').some((x) => x.word === '祛湿'));
  assert.ok(forbidden.scan('绿豆汤解毒').some((x) => x.word === '解毒'));
  assert.ok(forbidden.scan('多喝水有助于排毒').some((x) => x.word === '排毒'));
  assert.ok(forbidden.scan('吃梨可以降火').some((x) => x.word === '降火'));
});

test('「降三高」「降血糖」「降血压」能拦', () => {
  assert.ok(forbidden.scan('常吃燕麦有助于降三高').some((x) => x.word === '降三高'));
  assert.ok(forbidden.scan('控糖饮食帮助降血糖').some((x) => x.word === '降血糖'));
  assert.ok(forbidden.scan('低钠饮食可降血压').some((x) => x.word === '降血压'));
});

test('「瘦身/减肥」承诺类能拦', () => {
  assert.ok(forbidden.scan('坚持记录两周即可瘦身').some((x) => x.word === '瘦身' && x.category === 'slimming'));
  assert.ok(forbidden.scan('这份食谱有减肥作用').some((x) => x.word === '减肥'));
});

test('繁体「治療」能拦（词表含繁体变体，NFKC 不做繁简映射）', () => {
  const v = forbidden.scan('本草綱目記載食療可治療百病');
  assert.ok(v.some((x) => x.word === '治療'));
});

test('全角字符先 NFKC 归一化再扫描：＂治療＂／全角字母混排不漏', () => {
  assert.equal(forbidden.normalize('＂治療＂'), '"治療"');
  const v = forbidden.scan('＂治療＂級別的食補'); // 全角引号包裹
  assert.ok(v.some((x) => x.word === '治療'));
  // NFKC：全角拉丁/数字归一
  assert.equal(forbidden.normalize('ＴＯＤＡＹ１２３'), 'TODAY123');
});

test('正常文案不误伤（0 违规）', () => {
  const cleanTexts = [
    '本期共记录 7 天，日均热量 1420 千卡（目标 1800），蛋白质日均 58 克，盐日均折算 4.3 克。',
    '今天吃了番茄炒蛋和米饭，蔬菜 320 克，继续保持记录。',
    '规律：早餐稳定在 7-8 点；留意晚 8 点后进食频率。数字全部来自规则层。',
    '苹果、香蕉各一份，搭配一杯牛奶。',
    'Diet record: 3 meals, 1800 kcal target, salt 4.9 g.',
  ];
  for (const t of cleanTexts) {
    assert.deepEqual(forbidden.scan(t), [], `不应误伤: ${t}`);
    assert.equal(forbidden.isClean(t), true);
  }
});

test('violation 带定位与摘录（可审计）', () => {
  const v = forbidden.scan('前文……本汤清热……后文');
  const hit = v.find((x) => x.word === '清热');
  assert.ok(Number.isInteger(hit.index) && hit.index > 0);
  assert.ok(typeof hit.excerpt === 'string' && hit.excerpt.includes('清热'));
});

test('多次命中全部报告（0 漏过）', () => {
  const v = forbidden.scan('清热又解毒还能治疗');
  const words = [...new Set(v.map((x) => x.word))];
  assert.equal(words.length, 3);
  assert.ok(words.includes('清热'));
  assert.ok(words.includes('解毒'));
  assert.ok(words.includes('治疗'));
});

// ================= v0.7 §12⑨ 羞辱评判类（relax：文案去评判化） =================
test('v0.7 羞辱评判类能拦：超标/罪恶/作弊餐/失败/必须', () => {
  assert.ok(forbidden.scan('盐连续4天超标').some((x) => x.word === '超标' && x.category === 'shame'));
  assert.ok(forbidden.scan('这块蛋糕太罪恶了').some((x) => x.word === '罪恶' && x.category === 'shame'));
  assert.ok(forbidden.scan('今天吃了作弊餐').some((x) => x.word === '作弊餐' && x.category === 'shame'));
  assert.ok(forbidden.scan('这不是失败').some((x) => x.word === '失败' && x.category === 'shame'));
  assert.ok(forbidden.scan('你必须坚持记录').some((x) => x.word === '必须' && x.category === 'shame'));
});

test('v0.7 英文小写：cheat/guilty 能拦（scan 为 indexOf 匹配，原文小写即命中）', () => {
  assert.ok(forbidden.scan('cheat meal').some((x) => x.word === 'cheat' && x.category === 'shame'));
  assert.ok(forbidden.scan('feeling guilty after dessert').some((x) => x.word === 'guilty' && x.category === 'shame'));
});

test('v0.7 繁体变体能拦：超標/罪惡/失敗/必須（NFKC 不做繁简映射，靠变体表）', () => {
  assert.ok(forbidden.scan('鹽連續4天超標').some((x) => x.word === '超標' && x.category === 'shame'));
  assert.ok(forbidden.scan('很有罪惡感').some((x) => x.word === '罪惡'));
  assert.ok(forbidden.scan('這不是失敗').some((x) => x.word === '失敗'));
  assert.ok(forbidden.scan('你必須記錄').some((x) => x.word === '必須'));
});

test('v0.7 正常文案不误伤：「清淡适中」零命中', () => {
  assert.deepEqual(forbidden.scan('清淡适中'), []);
  assert.equal(forbidden.isClean('清淡适中'), true);
});
