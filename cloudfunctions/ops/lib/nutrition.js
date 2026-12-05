/**
 * nutrition.js —— 营养换算（纯函数，不碰 db；查库在云函数侧做好再喂进来）
 * 口径（product-design-v0.4 §04）：营养按入库时刻的 foods/dishes 快照冻结，
 * 后改库不影响历史 —— 所以 meal_items 里存的是算好的 nutrients 快照。
 * 纪律：算不出的字段保留 null（R18：计数未知不显示 0，不假装知道）。
 */
'use strict';

/** 快照字段（与 meal_items.nutrients 对齐） */
const NUTRIENT_KEYS = ['kcal', 'protein', 'fat', 'cho', 'fiber', 'na_mg'];

/** 盐折算：salt_g = na_mg × 2.5 / 1000（对齐设计文档「盐（按钠折算）<5g/日」口径） */
function salt_g_from_na_mg(na_mg) {
  if (!Number.isFinite(na_mg) || na_mg == null) return null;
  return (na_mg * 2.5) / 1000;
}

/** 份量档位 → 倍率（R-005：默认「一份」不追问；档位 = 半份/一份/两份） */
const PORTION_TIERS = { 半份: 0.5, 一份: 1, 两份: 2 };
function tierFactor(tier) {
  return PORTION_TIERS[tier] == null ? 1 : PORTION_TIERS[tier];
}

/**
 * 俗名归一（2026-10-18 真机反馈：用户写「桔子」库里只有规范名）。
 * 只映射「同一食物、库里实际收录的是后者」的形态——右值都已在 import 数据里验证存在。
 * 库里没有的（如 橘子/桔子 本身未收录）照样返回原名，快照诚实为 null（R18）。
 */
const ALIAS = {
  西红柿: '番茄',
  马铃薯: '土豆',
  凤梨: '菠萝',
  红薯: '地瓜',
  番薯: '地瓜',
  苞谷: '玉米',
  桔子: '橘子',
};
function aliasName(name) {
  const n = typeof name === 'string' ? name.trim() : '';
  return ALIAS[n] || n;
}

/**
 * 由 dishes 配方 + foods per100g 算一道菜的营养快照。
 * @param dishDoc  {dish, recipe:[{food_code, grams_per_份}], tags?}
 * @param foodsByCode {code → {per100g:{energy,protein,fat,cho,fiber,na}}}
 * @param grams 用户实际吃的菜总克重（AI 估或档位推）
 * @return {nutrients:{kcal,protein,fat,cho,fiber,na_mg}, groups:[..]} 或 null（配不上）
 */
/**
 * per100g 兼容读取 —— 两套键名都认（R-012 数据形状）：
 *   老口径 energy/protein/fat/cho/fiber/na
 *   foodwake 导入口径 energy_kcal/protein_g/fat_g/cho_g/fiber_g/na_mg
 */
function per100gRow(p) {
  if (!p) return null;
  const pick = (a, b) => (p[a] != null ? p[a] : p[b]);
  return {
    energy: pick('energy', 'energy_kcal'),
    protein: pick('protein', 'protein_g'),
    fat: pick('fat', 'fat_g'),
    cho: pick('cho', 'cho_g'),
    fiber: pick('fiber', 'fiber_g'),
    na: pick('na', 'na_mg'),
  };
}

function snapshotForDish(dishDoc, foodsByCode, grams) {
  if (!dishDoc) return null;
  if (!Number.isFinite(grams) || grams <= 0) return null;

  // 路径 A（当前数据）：foodwake 口径菜品表直接带 per100g（无 recipe）
  const row = per100gRow(dishDoc.per100g);
  if (row) {
    const k = grams / 100;
    return {
      nutrients: {
        kcal: round2(num(row.energy) * k),
        protein: round2(num(row.protein) * k),
        fat: round2(num(row.fat) * k),
        cho: round2(num(row.cho) * k),
        fiber: round2(num(row.fiber) * k),
        na_mg: round1(num(row.na) * k),
      },
      groups: normalizeGroups(dishDoc.tags, dishDoc.type),
    };
  }

  // 路径 B（正式菜品库上线后）：配方式菜品按 recipe 逐料折算
  if (!Array.isArray(dishDoc.recipe) || dishDoc.recipe.length === 0) return null;

  const totalRecipeGrams = dishDoc.recipe.reduce(
    (s, r) => s + (Number.isFinite(r.grams_per_份) ? r.grams_per_份 : 0),
    0
  );
  if (totalRecipeGrams <= 0) return null;

  const scale = grams / totalRecipeGrams; // 吃了 X 克 → 配方按比例折算
  const acc = { kcal: 0, protein: 0, fat: 0, cho: 0, fiber: 0, na_mg: 0 };
  let matched = 0;
  for (const r of dishDoc.recipe) {
    const food = foodsByCode[r.food_code];
    const row = per100gRow(food && food.per100g);
    if (!row) continue;
    matched++;
    const gramsOfFood = (Number.isFinite(r.grams_per_份) ? r.grams_per_份 : 0) * scale;
    const k = gramsOfFood / 100;
    acc.kcal += num(row.energy) * k;
    acc.protein += num(row.protein) * k;
    acc.fat += num(row.fat) * k;
    acc.cho += num(row.cho) * k;
    acc.fiber += num(row.fiber) * k;
    acc.na_mg += num(row.na) * k;
  }
  if (matched === 0) return null;

  return {
    nutrients: {
      kcal: round2(acc.kcal),
      protein: round2(acc.protein),
      fat: round2(acc.fat),
      cho: round2(acc.cho),
      fiber: round2(acc.fiber),
      na_mg: round1(acc.na_mg),
    },
    groups: normalizeGroups(dishDoc.tags),
  };
}

/** 单一食物直算（dishes 未收录时回落：把菜名当食物名查 foods） */
function snapshotForFood(foodDoc, grams) {
  if (!foodDoc) return null;
  if (!Number.isFinite(grams) || grams <= 0) return null;
  const row = per100gRow(foodDoc.per100g);
  if (!row) return null;
  const k = grams / 100;
  return {
    nutrients: {
      kcal: round2(num(row.energy) * k),
      protein: round2(num(row.protein) * k),
      fat: round2(num(row.fat) * k),
      cho: round2(num(row.cho) * k),
      fiber: round2(num(row.fiber) * k),
      na_mg: round1(num(row.na) * k),
    },
    groups: normalizeGroups(foodDoc.tags, foodDoc.category),
  };
}

/**
 * tags/kind → 规范分组（蔬菜/水果），中英文写法都认。
 * tags：数组（菜品 tags / 未来人工标注）；kindHint：字符串（dishes.type 或 foods.category，
 * 如 '蔬菜'、'蔬菜类及其制品'、'水果类及其制品' —— 注意 '坚果种子类' 含'果'字但不属于水果）。
 */
function normalizeGroups(tags, kindHint) {
  const out = [];
  const t = Array.isArray(tags) ? tags : [];
  for (const tag of t) {
    const s = String(tag).toLowerCase();
    if (s === 'vegetable' || String(tag).indexOf('蔬菜') !== -1) out.push('vegetable');
    if (s === 'fruit' || String(tag).indexOf('水果') !== -1) out.push('fruit');
  }
  const hint = kindHint == null ? '' : String(kindHint);
  if (hint) {
    if (hint.indexOf('蔬菜') !== -1) out.push('vegetable');
    if (hint.indexOf('水果') !== -1) out.push('fruit');
  }
  return [...new Set(out)];
}

/** 汇总若干 item 的快照（null 快照跳过并单独返回，供 trace 标注 unknown） */
function sumSnapshots(items) {
  const acc = { kcal: 0, protein: 0, fat: 0, cho: 0, fiber: 0, na_mg: 0 };
  const unknown = [];
  for (const it of items) {
    const n = it && it.nutrients;
    if (!n) {
      unknown.push(it && (it.item_id || it.dish));
      continue;
    }
    for (const key of NUTRIENT_KEYS) {
      if (Number.isFinite(n[key])) acc[key] += n[key];
    }
  }
  return { sum: acc, unknown };
}

function num(v) {
  return Number.isFinite(v) ? v : 0; // per100g 缺项按 0 计（成分表本身标注为 0 的痕迹值）
}
function round2(v) {
  return Math.round(v * 100) / 100;
}
function round1(v) {
  return Math.round(v * 10) / 10;
}

/** portions「一份」基准表里找匹配 dish_class 的默认克重（俗名先归一：西红柿→番茄）；找不到 → null（诚实未知，不拍脑袋） */
function defaultPortionGrams(dish, portionsList) {
  if (!dish) return null;
  const n = aliasName(dish);
  const list = Array.isArray(portionsList) ? portionsList : [];
  for (const p of list) {
    if (p && p.dish_class && (String(n).indexOf(p.dish_class) !== -1 || String(dish).indexOf(p.dish_class) !== -1)) {
      return Number.isFinite(p.grams) ? p.grams : null;
    }
  }
  return null;
}

module.exports = {
  NUTRIENT_KEYS,
  salt_g_from_na_mg,
  PORTION_TIERS,
  tierFactor,
  per100gRow,
  defaultPortionGrams,
  snapshotForDish,
  snapshotForFood,
  normalizeGroups,
  sumSnapshots,
  ALIAS,
  aliasName,
};
