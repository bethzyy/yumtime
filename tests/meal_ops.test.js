/**
 * meal_ops.test.js —— 餐记录写操作单测：全部离线，注入假 collection/删文件实现
 * deleteMeal 覆盖：成功链路 / 他人数据 E_AUTH / 不存在 E_DB / 非法 id E_INPUT /
 *       原图已被 48h 清理只删缩略图 / 云存储删除失败不阻断
 * saveMeal 覆盖（2026-10-18 断裂修复④）：纠错删项 / 保留项 verified / 手工项按库配快照 /
 *       份量档位折算克重与营养 / 他人的餐 E_AUTH / 清空 items → 待补
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mealOps = require('../cloudfunctions/_shared/meal_ops');
const { AppError } = require('../cloudfunctions/_shared/db');

const OPENID = 'o-user-1';
const OTHER = 'o-user-2';

/** 假 TCB：meals 用 doc()，meal_items 的 where().remove() 每批最多删 2 条（逼出循环删除路径） */
function makeFakeDeps(meals, items) {
  const calls = { docRemoved: [], cacheRemoved: [], deletedFiles: [], itemsRemoved: 0 };
  const cols = {
    meals: {
      doc(id) {
        return {
          async get() {
            const m = meals.find((x) => x._id === id);
            if (!m) throw new Error('document not exists');
            return { data: m };
          },
          async remove() {
            calls.docRemoved.push(id);
            const i = meals.findIndex((x) => x._id === id);
            if (i >= 0) meals.splice(i, 1);
            return { stats: { removed: 1 } };
          },
        };
      },
    },
    meal_items: {
      where() {
        return {
          async remove() {
            const n = Math.min(2, items.length);
            items.splice(0, n);
            calls.itemsRemoved += n;
            return { stats: { removed: n } };
          },
        };
      },
    },
    cache_today: {
      doc(id) {
        return {
          async remove() {
            calls.cacheRemoved.push(id);
            return { stats: { removed: 1 } };
          },
        };
      },
    },
  };
  return {
    deps: {
      collection: (name) => cols[name],
      deleteFiles: async (ids) => {
        calls.deletedFiles.push(...ids);
        return ids.length;
      },
    },
    calls,
  };
}

function mealDoc(extra) {
  return Object.assign(
    {
      _id: 'm1',
      _openid: OPENID,
      date: '2026-10-17',
      photo_fileID: 'cloud://photo-orig.jpg',
      thumb_fileID: 'cloud://photo-thumb.jpg',
    },
    extra
  );
}

test('成功删除：子项循环删净 + 主记录 + 原图缩略图 + 当日缓存失效', async () => {
  const meals = [mealDoc({})];
  const items = [{ _id: 'i1' }, { _id: 'i2' }, { _id: 'i3' }, { _id: 'i4' }, { _id: 'i5' }];
  const { deps, calls } = makeFakeDeps(meals, items);

  const r = await mealOps.deleteMeal(deps, OPENID, 'm1');

  assert.deepEqual(r, { meal_id: 'm1', items_removed: 5, files_removed: 2 });
  assert.equal(meals.length, 0);
  assert.equal(items.length, 0);
  assert.deepEqual(calls.deletedFiles.sort(), ['cloud://photo-orig.jpg', 'cloud://photo-thumb.jpg']);
  assert.deepEqual(calls.cacheRemoved, ['o-user-1_2026-10-17']);
});

test('不是本人的餐 → E_AUTH，且什么都没删', async () => {
  const meals = [mealDoc({})];
  const items = [{ _id: 'i1' }];
  const { deps, calls } = makeFakeDeps(meals, items);

  await assert.rejects(
    () => mealOps.deleteMeal(deps, OTHER, 'm1'),
    (e) => e instanceof AppError && e.code === 'E_AUTH'
  );
  assert.equal(meals.length, 1);
  assert.equal(calls.itemsRemoved, 0);
  assert.equal(calls.deletedFiles.length, 0);
});

test('记录不存在 → E_DB', async () => {
  const { deps } = makeFakeDeps([], []);
  await assert.rejects(
    () => mealOps.deleteMeal(deps, OPENID, 'nope'),
    (e) => e instanceof AppError && e.code === 'E_DB'
  );
});

test('meal_id 非法（空串/非字符串）→ E_INPUT', async () => {
  const { deps } = makeFakeDeps([mealDoc({})], []);
  await assert.rejects(() => mealOps.deleteMeal(deps, OPENID, ''), (e) => e.code === 'E_INPUT');
  await assert.rejects(() => mealOps.deleteMeal(deps, OPENID, 123), (e) => e.code === 'E_INPUT');
});

test('原图已被 48h 定时清理（photo_fileID=null）→ 只删缩略图', async () => {
  const meals = [mealDoc({ photo_fileID: null })];
  const { deps, calls } = makeFakeDeps(meals, []);
  const r = await mealOps.deleteMeal(deps, OPENID, 'm1');
  assert.equal(r.files_removed, 1);
  assert.deepEqual(calls.deletedFiles, ['cloud://photo-thumb.jpg']);
});

test('云存储删除抛错不阻断（记录照删，files_removed=0）', async () => {
  const meals = [mealDoc({})];
  const { deps } = makeFakeDeps(meals, []);
  deps.deleteFiles = async () => {
    throw new Error('storage down');
  };
  const r = await mealOps.deleteMeal(deps, OPENID, 'm1');
  assert.equal(meals.length, 0);
  assert.equal(r.files_removed, 0);
});

// ---------------------------------------------------------------------------
// saveMeal —— 假 TCB 比 deleteMeal 强：meal_items 需要 where().get() /
// doc().update / doc().remove / add()；meals.doc().update 也要记录调用
// ---------------------------------------------------------------------------

/** 假 TCB（saveMeal 版）：update 把 data 合并进内存对象并记录，add 自造 _id */
function makeSaveDeps(meals, items, corrections) {
  const corr = corrections || [];
  const calls = {
    mealUpdates: [], // {id, data}
    mealAdded: [], // 创建的主记录文档（allow_create 路径）
    itemUpdates: [], // {id, data}
    itemRemoved: [], // id
    itemAdded: [], // 落库后的完整文档
    cacheRemoved: [], // id
    correctionAdded: [], // 纠偏记忆新文档
    correctionUpdates: [], // {id, data} 纠偏记忆累计
  };
  let seq = 0;
  const cols = {
    meals: {
      doc(id) {
        return {
          async get() {
            const m = meals.find((x) => x._id === id);
            if (!m) throw new Error('document not exists');
            return { data: m };
          },
          async update({ data }) {
            calls.mealUpdates.push({ id, data });
            const m = meals.find((x) => x._id === id);
            if (m) Object.assign(m, data);
            return { stats: { updated: 1 } };
          },
          async remove() {
            const i = meals.findIndex((x) => x._id === id);
            if (i >= 0) meals.splice(i, 1);
            return { stats: { removed: 1 } };
          },
        };
      },
      async add({ data }) {
        const doc = Object.assign({ _id: 'meal-new-' + ++seq }, data);
        meals.push(doc);
        calls.mealAdded.push(doc);
        return { _id: doc._id };
      },
    },
    meal_items: {
      where(cond) {
        return {
          async get() {
            return { data: items.filter((x) => x.meal_id === cond.meal_id) };
          },
        };
      },
      doc(id) {
        return {
          async update({ data }) {
            calls.itemUpdates.push({ id, data });
            const it = items.find((x) => x._id === id);
            if (it) Object.assign(it, data);
            return { stats: { updated: 1 } };
          },
          async remove() {
            calls.itemRemoved.push(id);
            const i = items.findIndex((x) => x._id === id);
            if (i >= 0) items.splice(i, 1);
            return { stats: { removed: 1 } };
          },
        };
      },
      async add({ data }) {
        const doc = Object.assign({ _id: 'new-' + ++seq }, data);
        items.push(doc);
        calls.itemAdded.push(doc);
        return { _id: doc._id };
      },
    },
    cache_today: {
      doc(id) {
        return {
          async remove() {
            calls.cacheRemoved.push(id);
            return { stats: { removed: 1 } };
          },
        };
      },
    },
    corrections: {
      where(cond) {
        return {
          async get() {
            return {
              data: corr.filter(
                (x) => x._openid === cond._openid && x.from === cond.from && x.to === cond.to
              ),
            };
          },
        };
      },
      doc(id) {
        return {
          async update({ data }) {
            calls.correctionUpdates.push({ id, data });
            const c = corr.find((x) => x._id === id);
            if (c) Object.assign(c, data);
            return { stats: { updated: 1 } };
          },
        };
      },
      async add({ data }) {
        const doc = Object.assign({ _id: 'corr-' + ++seq }, data);
        corr.push(doc);
        calls.correctionAdded.push(doc);
        return { _id: doc._id };
      },
    },
  };
  return {
    deps: {
      collection: (name) => cols[name],
      deleteFiles: async (ids) => ids.length,
    },
    calls,
  };
}

/** kb 组装（与云函数侧 prepare 等价：dishes/foods 建名字索引，portions 原样） */
function makeKb({ dishes = [], foods = [], portions = [] } = {}) {
  return {
    dishesByName: new Map(dishes.map((d) => [d.dish, d])),
    foodsByName: new Map(foods.map((f) => [f.name, f])),
    portions,
  };
}

function itemDoc(extra) {
  return Object.assign(
    {
      _id: 'i1',
      _openid: OPENID,
      meal_id: 'm1',
      portion_tier: '一份',
      grams_est: 200,
      status: 'ok',
      nutrients: { kcal: 232, protein: 8, fat: 1, cho: 50, fiber: 1, na_mg: 200 },
    },
    extra
  );
}

test('saveMeal 成功链路：保留项折两份 + 删未勾项 + 手工项按库配快照 + 缓存失效', async () => {
  const meals = [mealDoc({})];
  const items = [
    itemDoc({ _id: 'i1', dish: '米饭', confidence: 0.9 }),
    itemDoc({ _id: 'i2', dish: '紫菜汤', grams_est: 250, confidence: 0.8, nutrients: { kcal: 30, protein: 2, fat: 1, cho: 3, fiber: 0.5, na_mg: 300 } }),
  ];
  const { deps, calls } = makeSaveDeps(meals, items);
  const kb = makeKb({
    dishes: [
      { dish: '凉拌黄瓜', type: '蔬菜', per100g: { energy_kcal: 16, protein_g: 0.8, fat_g: 0.2, cho_g: 3, fiber_g: 0.5, na_mg: 16 } },
    ],
    portions: [{ dish_class: '黄瓜', grams: 100 }],
  });

  const r = await mealOps.saveMeal(
    deps,
    OPENID,
    { meal_id: 'm1', items: [{ item_id: 'i1', dish: '米饭' }, { dish: '凉拌黄瓜' }], portion: 'double' },
    kb
  );

  // 返回计数
  assert.deepEqual(r, { meal_id: 'm1', created: false, items_kept: 1, items_added: 1, items_removed: 1, corrections_recorded: 1 });

  // i1 保留：一份→两份，克重与营养 ×2，verified 落 true
  const i1 = items.find((x) => x._id === 'i1');
  assert.ok(i1);
  assert.equal(i1.grams_est, 400);
  assert.equal(i1.nutrients.kcal, 464); // 232 × 2
  assert.equal(i1.nutrients.na_mg, 400); // 200 × 2
  assert.equal(i1.portion_tier, '两份');
  assert.equal(i1.verified, true);
  assert.equal(i1.status, 'ok');

  // i2 未勾选 → 删
  assert.ok(!items.some((x) => x._id === 'i2'));
  assert.deepEqual(calls.itemRemoved, ['i2']);

  // 手工项 凉拌黄瓜：黄瓜基准 100g × 两份 2 = 200g；per100g 16kcal × 2 = 32kcal
  const added = calls.itemAdded[0];
  assert.equal(added.dish, '凉拌黄瓜');
  assert.equal(added.grams_est, 200);
  assert.equal(added.nutrients.kcal, 32);
  assert.ok(added.groups.includes('vegetable'));
  assert.equal(added.in_kb, true);
  assert.equal(added.confidence, null);
  assert.equal(added.verified, true);
  assert.equal(added.status, 'ok');

  // 主记录 status='ok'；当日缓存失效
  assert.equal(calls.mealUpdates.length, 1);
  assert.equal(calls.mealUpdates[0].id, 'm1');
  assert.equal(calls.mealUpdates[0].data.status, 'ok');
  assert.deepEqual(calls.cacheRemoved, ['o-user-1_2026-10-17']);
});

test('saveMeal 份量不变（一份→一份）：nutrients 原样不变、verified 仍置 true', async () => {
  const meals = [mealDoc({})];
  const items = [itemDoc({ dish: '米饭', verified: false })];
  const { deps } = makeSaveDeps(meals, items);

  const r = await mealOps.saveMeal(
    deps,
    OPENID,
    { meal_id: 'm1', items: [{ item_id: 'i1', dish: '米饭' }], portion: 'one' },
    makeKb()
  );

  assert.deepEqual(r, { meal_id: 'm1', created: false, items_kept: 1, items_added: 0, items_removed: 0, corrections_recorded: 0 });
  const i1 = items[0];
  assert.equal(i1.grams_est, 200);
  assert.deepEqual(i1.nutrients, { kcal: 232, protein: 8, fat: 1, cho: 50, fiber: 1, na_mg: 200 });
  assert.equal(i1.verified, true);
});

test('saveMeal 手工项库里配不到（portions/dishes/foods 全空）→ grams/nutrients=null、in_kb=false', async () => {
  const meals = [mealDoc({})];
  const items = [];
  const { deps, calls } = makeSaveDeps(meals, items);

  const r = await mealOps.saveMeal(
    deps,
    OPENID,
    { meal_id: 'm1', items: [{ dish: '外婆家私房神秘菜' }], portion: 'one' },
    makeKb()
  );

  assert.deepEqual(r, { meal_id: 'm1', created: false, items_kept: 0, items_added: 1, items_removed: 0, corrections_recorded: 0 });
  const added = calls.itemAdded[0];
  assert.equal(added.dish, '外婆家私房神秘菜');
  assert.equal(added.grams_est, null);
  assert.equal(added.nutrients, null);
  assert.equal(added.in_kb, false);
  assert.equal(added.confidence, null);
  assert.equal(added.verified, true);
  assert.equal(added.status, 'ok');
});

test('saveMeal 不是本人的餐 → E_AUTH，子项零删改', async () => {
  const meals = [mealDoc({})];
  const items = [itemDoc({ dish: '米饭' })];
  const { deps, calls } = makeSaveDeps(meals, items);

  await assert.rejects(
    () => mealOps.saveMeal(deps, OTHER, { meal_id: 'm1', items: [{ item_id: 'i1', dish: '米饭' }], portion: 'double' }, makeKb()),
    (e) => e instanceof AppError && e.code === 'E_AUTH'
  );
  assert.equal(calls.itemRemoved.length, 0);
  assert.equal(calls.itemUpdates.length, 0);
  assert.equal(calls.itemAdded.length, 0);
  assert.equal(calls.mealUpdates.length, 0); // 主记录也没动
  assert.equal(items.length, 1);
  assert.equal(items[0].verified, undefined); // 原对象未被碰过
  assert.equal(calls.cacheRemoved.length, 0);
});

test('saveMeal items=[] 清空 → 全部子项删除、主记录 status=待补', async () => {
  const meals = [mealDoc({})];
  const items = [itemDoc({ _id: 'i1', dish: '米饭' }), itemDoc({ _id: 'i2', dish: '紫菜汤', grams_est: 250 })];
  const { deps, calls } = makeSaveDeps(meals, items);

  const r = await mealOps.saveMeal(deps, OPENID, { meal_id: 'm1', items: [], portion: 'one' }, makeKb());

  assert.deepEqual(r, { meal_id: 'm1', created: false, items_kept: 0, items_added: 0, items_removed: 2, corrections_recorded: 0 });
  assert.equal(items.length, 0);
  assert.deepEqual(calls.itemRemoved.slice().sort(), ['i1', 'i2']);
  assert.equal(calls.mealUpdates.length, 1);
  assert.equal(calls.mealUpdates[0].data.status, '待补');
  assert.deepEqual(calls.cacheRemoved, ['o-user-1_2026-10-17']);
});

/* ---------------- 2026-10-18 真机事故三连：创建模式 / 餐次可调 / 俗名归一 ---------------- */

test('saveMeal allow_create：库里无此餐（识别被超时杀）→ 创建主记录再落子项，照片与 48h 期限带上', async () => {
  const meals = [];
  const items = [];
  const { deps, calls } = makeSaveDeps(meals, items);

  const r = await mealOps.saveMeal(
    deps,
    OPENID,
    {
      meal_id: 'local-1760890000000', // 前端本地降级卡的假 id，云端不存在
      items: [{ dish: '桔子' }],
      portion: 'one',
      allow_create: true,
      meal_type: '加餐',
      date: '2026-10-18',
      tz_offset: 480,
      photo_fileID: 'cloud://photos/2026/10/xxx.jpg',
    },
    makeKb()
  );

  assert.equal(r.created, true);
  assert.equal(r.items_added, 1);
  assert.equal(r.meal_id, 'meal-new-1'); // 返回真实 id，前端回填

  const meal = meals[0];
  assert.equal(meal._openid, OPENID);
  assert.equal(meal.source, 'manual');
  assert.equal(meal.meal_type, '加餐'); // 用户手改的餐次优先于时段猜测
  assert.equal(meal.date, '2026-10-18');
  assert.equal(meal.photo_fileID, 'cloud://photos/2026/10/xxx.jpg');
  assert.ok(meal.photo_exp instanceof Date); // 48h 承诺随创建生效
  assert.equal(meal.status, 'ok'); // 收尾 update 落 ok

  const item = items[0];
  assert.equal(item.meal_id, 'meal-new-1');
  assert.equal(item.dish, '桔子'); // 用户的叫法保留
  assert.equal(item.nutrients, null); // 库里没有橘子 → 诚实 null（R18）
  assert.equal(item.in_kb, false);

  assert.deepEqual(calls.cacheRemoved, ['o-user-1_2026-10-18']); // 新餐当日缓存失效
});

test('saveMeal 无 meal_id 且未 allow_create → E_INPUT；有 id 不存在且未 allow_create → E_DB（旧行为不变）', async () => {
  const a = makeSaveDeps([], []);
  await assert.rejects(
    () => mealOps.saveMeal(a.deps, OPENID, { items: [{ dish: '米饭' }], portion: 'one' }, makeKb()),
    (e) => e instanceof AppError && e.code === 'E_INPUT'
  );
  const b = makeSaveDeps([], []);
  await assert.rejects(
    () => mealOps.saveMeal(b.deps, OPENID, { meal_id: 'ghost', items: [{ dish: '米饭' }], portion: 'one' }, makeKb()),
    (e) => e instanceof AppError && e.code === 'E_DB'
  );
});

test('saveMeal meal_type 更新：已有餐传「加餐」→ 主记录 meal_type 被改写（桔子≠晚餐）', async () => {
  const meals = [mealDoc({ meal_type: '晚餐' })];
  const items = [];
  const { deps, calls } = makeSaveDeps(meals, items);

  await mealOps.saveMeal(
    deps,
    OPENID,
    { meal_id: 'm1', items: [{ dish: '桔子' }], portion: 'one', meal_type: '加餐' },
    makeKb()
  );

  assert.equal(calls.mealUpdates[0].data.meal_type, '加餐');
  assert.equal(meals[0].meal_type, '加餐');
});

test('saveMeal 俗名归一：用户写「西红柿」→ 按「番茄」配库快照，dish 仍保留用户原词', async () => {
  const meals = [mealDoc({})];
  const items = [];
  const { deps, calls } = makeSaveDeps(meals, items);
  const kb = makeKb({
    foods: [
      { name: '番茄', per100g: { energy_kcal: 20, protein_g: 0.9, fat_g: 0.2, cho_g: 4, fiber_g: 0.5, na_mg: 5 } },
    ],
    portions: [{ dish_class: '番茄', grams: 150 }],
  });

  await mealOps.saveMeal(
    deps,
    OPENID,
    { meal_id: 'm1', items: [{ dish: '西红柿' }], portion: 'one' },
    kb
  );

  const added = calls.itemAdded[0];
  assert.equal(added.dish, '西红柿'); // 身份词不动
  assert.equal(added.in_kb, true); // 但快照按别名「番茄」配上
  assert.equal(added.nutrients.kcal, 30); // 150g × 20kcal/100g
});

// ---------- 纠偏记忆（2026-10-18 真机「鸭蛋被认成汤圆」→ 自我进化闭环） ----------
test('纠偏记忆: 同一次保存 删AI项+加手工项 → corrections 记 汤圆→鸭蛋；再次纠同对 count 累计', async () => {
  const meals = [
    { _id: 'm1', _openid: OPENID, date: '2026-10-18', meal_type: '晚餐', status: 'ok' },
    { _id: 'm2', _openid: OPENID, date: '2026-10-18', meal_type: '晚餐', status: 'ok' },
  ];
  const items = [
    { _id: 'i1', _openid: OPENID, meal_id: 'm1', dish: '汤圆', confidence: 0.9, grams_est: 100, portion_tier: '一份' },
    { _id: 'i2', _openid: OPENID, meal_id: 'm2', dish: '汤圆', confidence: 0.8, grams_est: 100, portion_tier: '一份' },
  ];
  const corrections = [];
  const { deps, calls } = makeSaveDeps(meals, items, corrections);

  // 第一次纠偏：m1 点掉汤圆、手写鸭蛋
  const r1 = await mealOps.saveMeal(deps, OPENID, {
    meal_id: 'm1',
    items: [{ dish: '鸭蛋' }],
    portion: '一份',
    meal_type: '晚餐',
  });
  assert.equal(r1.corrections_recorded, 1);
  assert.equal(corrections.length, 1);
  assert.equal(corrections[0].from, '汤圆');
  assert.equal(corrections[0].to, '鸭蛋');
  assert.equal(corrections[0].count, 1);

  // 第二次（另一餐又犯同错再纠）→ 不新增文档，count 累计到 2
  const r2 = await mealOps.saveMeal(deps, OPENID, {
    meal_id: 'm2',
    items: [{ dish: '鸭蛋' }],
    portion: '一份',
    meal_type: '晚餐',
  });
  assert.equal(r2.corrections_recorded, 1);
  assert.equal(corrections.length, 1); // 仍是同一条
  assert.equal(corrections[0].count, 2);
  assert.equal(calls.correctionUpdates.length, 1);
});

test('纠偏记忆: 只删不加（纯去掉误认）或只加不删 → 不记；手工项被换掉也不记', async () => {
  const meals = [
    { _id: 'm1', _openid: OPENID, date: '2026-10-18', meal_type: '晚餐', status: 'ok' },
    { _id: 'm2', _openid: OPENID, date: '2026-10-18', meal_type: '晚餐', status: 'ok' },
    { _id: 'm3', _openid: OPENID, date: '2026-10-18', meal_type: '晚餐', status: 'ok' },
  ];
  const items = [
    { _id: 'i1', _openid: OPENID, meal_id: 'm1', dish: '汤圆', confidence: 0.9, grams_est: 100, portion_tier: '一份' }, // AI 项
    { _id: 'i2', _openid: OPENID, meal_id: 'm2', dish: '手工面条', confidence: null, grams_est: 300, portion_tier: '一份' }, // 手工项
    { _id: 'i3', _openid: OPENID, meal_id: 'm3', dish: '汤圆', confidence: 0.7, grams_est: 100, portion_tier: '一份' },
  ];
  const corrections = [];
  const { deps } = makeSaveDeps(meals, items, corrections);

  // m1: 只删不加
  const r1 = await mealOps.saveMeal(deps, OPENID, { meal_id: 'm1', items: [], portion: '一份', meal_type: '晚餐' });
  assert.equal(r1.corrections_recorded, 0);
  // m2: 删的是手工项（confidence null）+ 加新项 → 不记
  const r2 = await mealOps.saveMeal(deps, OPENID, { meal_id: 'm2', items: [{ dish: '鸭蛋' }], portion: '一份', meal_type: '晚餐' });
  assert.equal(r2.corrections_recorded, 0);
  // m3: 只保留不加不删
  const r3 = await mealOps.saveMeal(deps, OPENID, { meal_id: 'm3', items: [{ item_id: 'i3', dish: '汤圆' }], portion: '一份', meal_type: '晚餐' });
  assert.equal(r3.corrections_recorded, 0);
  assert.equal(corrections.length, 0);
});
