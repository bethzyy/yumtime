/**
 * nutrition.test.js —— 营养快照 × 真实数据形状（2026-10-18 断裂修复①的回归）
 * 线上数据（foodwake 导入）：
 *   dishes = {dish, type, per100g:{energy_kcal,protein_g,fat_g,cho_g,fiber_g,na_mg}}（无 recipe）
 *   foods  = {code, name, category, per100g:{energy_kcal,...,na_mg}}
 * 曾断：snapshotForDish 恒 null、snapshotForFood 全 0（键名不匹配）。
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nutrition = require('../cloudfunctions/_shared/nutrition');

// foodwake 口径的番茄炒蛋（数字为构造样例，比例关系真实）
const DISH_FANQIECHAODAN = {
  dish: '番茄炒蛋',
  type: '蔬菜',
  per100g: {
    energy_kcal: 86.0, protein_g: 4.8, fat_g: 5.9, cho_g: 4.6, fiber_g: 0.9, na_mg: 380.0,
  },
};
const FOOD_XIAOMIZHOU = {
  code: '0404042',
  name: '小米粥',
  category: '谷类及其制品-粥',
  per100g: {
    energy_kcal: 46.0, protein_g: 1.4, fat_g: 0.7, cho_g: 9.7, fiber_g: null, na_mg: 4.3,
  },
};
const FOOD_APPLE = {
  code: '064006',
  name: '苹果',
  category: '水果类及其制品-仁果类',
  per100g: { energy_kcal: 53.0, protein_g: 0.2, fat_g: 0.2, cho_g: 13.7, fiber_g: 1.7, na_mg: 1.2 },
};

test('菜品（foodwake per100g 直给，无 recipe）：180g 番茄炒蛋 → 按比例折算出真数字', () => {
  const snap = nutrition.snapshotForDish(DISH_FANQIECHAODAN, {}, 180);
  assert.ok(snap, '不应再是 null（recipe 缺失不再一票否决）');
  assert.equal(Math.round(snap.nutrients.kcal), Math.round(86.0 * 1.8)); // 154.8
  assert.equal(Math.round(snap.nutrients.na_mg), Math.round(380.0 * 1.8)); // 684
  assert.ok(snap.nutrients.protein > 0);
  assert.deepEqual(snap.groups, ['vegetable']); // type='蔬菜' → 蔬菜组（R-004 蔬果统计的入口）
});

test('食物回落（energy_kcal 键名）：250g 小米粥 → 有数字且非全 0（旧断裂=全 0）', () => {
  const snap = nutrition.snapshotForFood(FOOD_XIAOMIZHOU, 250);
  assert.ok(snap);
  assert.equal(Math.round(snap.nutrients.kcal), Math.round(46.0 * 2.5)); // 115
  assert.ok(snap.nutrients.protein > 0, 'protein 不应再读错键名得 0');
  assert.equal(snap.groups.length, 0); // 粥不进蔬果组
});

test('groups 从 foods.category 推断：苹果 → fruit（含「水果类及其制品」前缀）', () => {
  const snap = nutrition.snapshotForFood(FOOD_APPLE, 200);
  assert.deepEqual(snap.groups, ['fruit']);
});

test('老键名（energy/protein/na）仍兼容：不因双轨回归', () => {
  const snap = nutrition.snapshotForFood(
    { per100g: { energy: 100, protein: 5, fat: 1, cho: 20, fiber: 2, na: 100 } },
    100
  );
  assert.equal(snap.nutrients.kcal, 100);
  assert.equal(snap.nutrients.na_mg, 100);
});

test('「坚果种子类」含「果」字但不是水果（防误归类）', () => {
  const snap = nutrition.snapshotForFood(
    { category: '坚果种子类', per100g: { energy_kcal: 600, protein_g: 20, fat_g: 50, cho_g: 20, fiber_g: 8, na_mg: 10 } },
    10
  );
  assert.deepEqual(snap.groups, []);
});

test('配方式菜品（recipe）路径保留：正式菜品库上线后仍可用', () => {
  const dishDoc = {
    dish: '测试套餐',
    tags: [],
    recipe: [
      { food_code: 'A', grams_per_份: 150 },
      { food_code: 'B', grams_per_份: 50 },
    ],
  };
  const foodsByCode = {
    A: { per100g: { energy_kcal: 100, protein_g: 5, fat_g: 1, cho_g: 20, fiber_g: 1, na_mg: 50 } },
    B: { per100g: { energy: 200, protein: 10, fat: 5, cho: 20, fiber: 2, na: 200 } },
  };
  // 一份 = 150g A + 50g B → 150 + 100 = 250 kcal
  const snap = nutrition.snapshotForDish(dishDoc, foodsByCode, 200);
  assert.ok(snap);
  assert.equal(snap.nutrients.kcal, 250);
});

test('defaultPortionGrams：portions 基准表按 dish_class 命中；命中不了 → null', () => {
  const portions = [
    { dish_class: '米饭', grams: 130 },
    { dish_class: '粥', grams: 250 },
  ];
  assert.equal(nutrition.defaultPortionGrams('小米粥', portions), 250); // 「小米粥」含「粥」
  assert.equal(nutrition.defaultPortionGrams('米饭', portions), 130);
  assert.equal(nutrition.defaultPortionGrams('空气', portions), null);
  assert.equal(nutrition.defaultPortionGrams('米饭', null), null);
});

test('aliasName 俗名归一：映射表命中与原样返回', () => {
  const nutrition = require('../cloudfunctions/_shared/nutrition');
  assert.equal(nutrition.aliasName('西红柿'), '番茄');
  assert.equal(nutrition.aliasName('桔子'), '橘子');
  assert.equal(nutrition.aliasName(' 马铃薯 '), '土豆');
  assert.equal(nutrition.aliasName('番茄'), '番茄'); // 已是规范名原样
  assert.equal(nutrition.aliasName('自创菜'), '自创菜'); // 未收录原样
  assert.equal(nutrition.aliasName('  '), ''); // 空串安全
});
