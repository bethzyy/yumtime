/**
 * meal_ops.js —— 餐记录写操作（2026-10-17 需求：用户要能删照片/删整餐；2026-10-18 编辑保存落库）
 *
 * deleteMeal(deps, openid, mealId)
 *   deps.collection      —— TCB collection 句柄工厂（云函数注入 dbm.collection，单测注入假实现）
 *   deps.deleteFiles     —— async (fileIDs[]) => n，云存储批量删（best-effort：失败不阻断，返 0）
 *   步骤：取餐 → assertOwner（只许删本人的）→ 删 meal_items → 删 meals
 *        → 删云存储文件（原图+缩略图，尽力而为）→ 失效当日缓存 cache_today
 *   返回 { meal_id, items_removed, files_removed }
 *   错误：E_INPUT（meal_id 非法）/ E_DB（不存在）/ E_AUTH（不是本人的）
 *
 * saveMeal(deps, openid, payload, kb)
 *   payload = { meal_id, items:[{item_id?, dish, manual?}], portion:'half'|'one'|'double',
 *               allow_create?, meal_type?, date?, tz_offset?, photo_fileID?, thumb_fileID? }
 *   kb      = { dishesByName:Map, foodsByName:Map, portions:[{dish_class,grams}] }（调用方备好，单测可注入）
 *   行为：未勾选的既有项删除；保留项 verified=true（校对飞轮数据点）；
 *        手工补充项按 dishes/foods per100g + portions 一份基准算快照，配不出 → nutrients=null（诚实未知）；
 *        份量档位变化时 grams/nutrients 按档位比例线性折算；全程本人数据；失效当日缓存。
 *        allow_create=true 且库里无此餐（识别被超时杀掉、本地降级卡）→ 创建主记录再落子项；
 *        meal_type ∈ 早餐/午餐/晚餐/加餐 时更新餐次（用户手改优先于时段猜测）。
 */
'use strict';

const { AppError, assertOwner } = require('./db');
const nutrition = require('./nutrition');

const TIER_FROM_CLIENT = { half: '半份', one: '一份', double: '两份' };

const MEAL_TYPES = ['早餐', '午餐', '晚餐', '加餐'];
const PHOTO_TTL_MS = 48 * 3600 * 1000;

function localHour(ts, tzMin) {
  return new Date(ts + tzMin * 60000).getUTCHours();
}
function guessMealType(ts, tzMin) {
  const h = localHour(ts, tzMin);
  if (h < 10) return '早餐';
  if (h < 15) return '午餐';
  if (h < 21) return '晚餐';
  return '加餐';
}

function scaleNutrients(n, f) {
  if (!n) return null;
  return {
    kcal: Math.round(n.kcal * f * 100) / 100,
    protein: Math.round(n.protein * f * 100) / 100,
    fat: Math.round(n.fat * f * 100) / 100,
    cho: Math.round(n.cho * f * 100) / 100,
    fiber: Math.round(n.fiber * f * 100) / 100,
    na_mg: Math.round(n.na_mg * f * 10) / 10,
  };
}

/** 手工项按名字配快照：先 dishes 后 foods（与 identify.attachNutrition 同口径）；俗名先归一（桔子→橘子） */
function snapshotForName(dish, grams, kb) {
  const canon = nutrition.aliasName(dish);
  const dishDoc = kb.dishesByName.get(canon) || kb.dishesByName.get(dish);
  if (dishDoc) {
    const s = nutrition.snapshotForDish(dishDoc, {}, grams);
    if (s) return s;
  }
  const foodDoc = kb.foodsByName.get(canon) || kb.foodsByName.get(dish);
  if (foodDoc) return nutrition.snapshotForFood(foodDoc, grams);
  return null;
}

async function saveMeal(deps, openid, payload, kb) {
  const p = payload || {};
  const wantCreate = p.allow_create === true;
  if ((!p.meal_id || typeof p.meal_id !== 'string') && !wantCreate) {
    throw new AppError('E_INPUT', 'meal_id 需为非空字符串');
  }
  if (!Array.isArray(p.items)) {
    throw new AppError('E_INPUT', 'items 需为数组');
  }
  for (const it of p.items) {
    if (!it || typeof it.dish !== 'string' || !it.dish.trim()) {
      throw new AppError('E_INPUT', 'items[].dish 需为非空字符串');
    }
  }
  const ctx = kb || { dishesByName: new Map(), foodsByName: new Map(), portions: [] };
  const newTier =
    TIER_FROM_CLIENT[p.portion] ||
    (nutrition.PORTION_TIERS[p.portion] != null ? p.portion : '一份');

  // ---- 取餐 + 归属校验（识别超时被杀时云端无记录 → allow_create 创建，2026-10-18 真机事故） ----
  let meal;
  try {
    const res = await deps.collection('meals').doc(p.meal_id).get();
    meal = res && res.data;
  } catch (e) {
    meal = null;
  }
  let mealId = typeof p.meal_id === 'string' ? p.meal_id : '';
  let created = false;
  if (!meal) {
    if (!wantCreate) throw new AppError('E_DB', '这餐记录不存在（可能已删除）');
    const tz = Number.isFinite(p.tz_offset) ? p.tz_offset : 480;
    const nowTs = Date.now();
    const date =
      typeof p.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date)
        ? p.date
        : new Date(nowTs + tz * 60000).toISOString().slice(0, 10);
    const mealType = MEAL_TYPES.indexOf(p.meal_type) !== -1 ? p.meal_type : guessMealType(nowTs, tz);
    const doc = {
      _openid: openid,
      ts: new Date(nowTs),
      date,
      tz_offset: tz,
      meal_type: mealType,
      source: 'manual',
      status: '待补',
    };
    if (typeof p.photo_fileID === 'string' && p.photo_fileID.startsWith('cloud://')) {
      doc.photo_fileID = p.photo_fileID;
      if (typeof p.thumb_fileID === 'string' && p.thumb_fileID.startsWith('cloud://')) {
        doc.thumb_fileID = p.thumb_fileID;
      }
      doc.photo_exp = new Date(nowTs + PHOTO_TTL_MS); // R04：手动补录落库的照片同样 48h 承诺
    }
    // v1.2 一餐多图：数组形态（identify 多图降级后手动补录创建时带上）
    if (Array.isArray(p.photo_fileIDs)) {
      const ids = p.photo_fileIDs.filter((s) => typeof s === 'string' && s.startsWith('cloud://'));
      if (ids.length) {
        doc.photo_fileID = doc.photo_fileID || ids[0];
        doc.photo_fileIDs = ids;
        doc.photo_exp = doc.photo_exp || new Date(nowTs + PHOTO_TTL_MS);
      }
    }
    if (Array.isArray(p.thumb_fileIDs)) {
      const tids = p.thumb_fileIDs.filter((s) => typeof s === 'string' && s.startsWith('cloud://'));
      if (tids.length) {
        doc.thumb_fileID = doc.thumb_fileID || tids[0];
        doc.thumb_fileIDs = tids;
      }
    }
    // v1.2 餐备注（用户一句话，≤50 字，可空）
    if (typeof p.note === 'string' && p.note.trim()) {
      doc.note = p.note.trim().slice(0, 50);
    }
    const addedMeal = await deps.collection('meals').add({ data: doc });
    mealId = addedMeal._id;
    created = true;
    meal = Object.assign({ _id: mealId }, doc);
  } else {
    assertOwner(meal, openid);
    // v1.2 餐备注：既有餐也能改/能清（空串=清空，字段留着形状稳定）
    if (p.note != null) {
      const note = String(p.note).trim().slice(0, 50);
      await deps.collection('meals').doc(mealId).update({ data: { note } });
    }
  }

  // ---- 既有子项 ----
  const exRes = await deps.collection('meal_items').where({ meal_id: mealId }).get();
  const existing = (exRes && exRes.data) || [];
  const existingById = new Map(existing.map((e) => [e._id, e]));
  const keptIds = new Set(p.items.filter((i) => i.item_id).map((i) => i.item_id));

  let removed = 0;
  let updated = 0;
  let added = 0;
  const now = Date.now();
  const removedAiDishes = []; // 纠偏记忆（2026-10-18）：被点掉的 AI 项（confidence 非 null）
  const addedDishes = []; // 同一次保存新加的手工项

  // 未勾选的 → 删
  for (const ex of existing) {
    if (!keptIds.has(ex._id)) {
      if (ex.confidence != null && ex.dish) removedAiDishes.push(ex.dish);
      await deps.collection('meal_items').doc(ex._id).remove();
      removed++;
    }
  }

  for (const it of p.items) {
    const ex = it.item_id ? existingById.get(it.item_id) : null;
    if (ex) {
      // 保留项：份量档位变化 → 克重与快照按比例折算；落 verified（校对数据点）
      const oldTier = ex.portion_tier || '一份';
      const f = nutrition.tierFactor(newTier) / nutrition.tierFactor(oldTier);
      const grams =
        Number.isFinite(ex.grams_est) && ex.grams_est > 0 ? Math.round(ex.grams_est * f) : ex.grams_est;
      await deps.collection('meal_items').doc(ex._id).update({
        data: {
          portion_tier: newTier,
          verified: true,
          status: 'ok',
          corrected_from: ex.corrected_from || null,
          grams_est: grams,
          nutrients: f === 1 ? ex.nutrients : scaleNutrients(ex.nutrients, f),
        },
      });
      updated++;
    } else {
      // 手工补充项：一份基准给克重 → per100g 快照；配不出 → grams/nutrients=null（诚实未知）
      const base = nutrition.defaultPortionGrams(it.dish, ctx.portions);
      const grams = base == null ? null : Math.round(base * nutrition.tierFactor(newTier));
      const snap = grams == null ? null : snapshotForName(it.dish, grams, ctx);
      await deps.collection('meal_items').add({
        data: {
          _openid: openid,
          meal_id: mealId,
          dish: it.dish.trim(),
          grams_est: grams,
          portion_tier: newTier,
          confidence: null,
          nutrients: snap ? snap.nutrients : null,
          groups: snap ? snap.groups : [],
          in_kb: !!snap,
          status: 'ok',
          verified: true,
          corrected_from: null,
          manual_added_at: now,
        },
      });
      addedDishes.push(it.dish.trim());
      added++;
    }
  }

  // ---- 主记录状态（餐次可调：2026-10-18 真机反馈「桔子被记成晚餐」） ----
  const patch = { status: p.items.length ? 'ok' : '待补', edited_at: now };
  if (MEAL_TYPES.indexOf(p.meal_type) !== -1 && p.meal_type !== meal.meal_type) {
    patch.meal_type = p.meal_type;
  }
  await deps.collection('meals').doc(mealId).update({ data: patch });

  // ---- 失效当日缓存 ----
  try {
    await deps.collection('cache_today').doc(openid + '_' + meal.date).remove();
  } catch (e) {
    /* 无缓存即无事 */
  }

  // ---- 纠偏记忆（2026-10-18 真机「鸭蛋被认成汤圆」）：同一次保存 删AI项+加手工项 → 记 from→to，
  // 按顺序配对；重复纠同一对 → count 累计。喂回 identify prompt 实现自我进化。失败不阻塞保存。 ----
  let correctionsRecorded = 0;
  const pairs = [];
  const n = Math.min(removedAiDishes.length, addedDishes.length);
  for (let i = 0; i < n; i++) {
    if (removedAiDishes[i] !== addedDishes[i]) pairs.push({ from: removedAiDishes[i], to: addedDishes[i] });
  }
  for (const pr of pairs) {
    try {
      const found = await deps
        .collection('corrections')
        .where({ _openid: openid, from: pr.from, to: pr.to })
        .get();
      if (found && found.data && found.data.length) {
        const ex = found.data[0];
        await deps.collection('corrections').doc(ex._id).update({
          data: { count: (ex.count || 1) + 1, last_ts: now },
        });
      } else {
        await deps.collection('corrections').add({
          data: { _openid: openid, from: pr.from, to: pr.to, count: 1, first_ts: now, last_ts: now },
        });
      }
      correctionsRecorded++;
    } catch (e) {
      /* corrections 集合异常不挡保存 */
    }
  }

  return {
    meal_id: mealId,
    created,
    items_kept: updated,
    items_added: added,
    items_removed: removed,
    corrections_recorded: correctionsRecorded,
  };
}

/** where().remove() 在 TCB 有单批上限，循环删到干净（对齐 db.removeAllOwned 的做法） */
async function removeAllWhere(collection, name, where) {
  let total = 0;
  for (let i = 0; i < 100; i++) {
    const res = await collection(name).where(where).remove();
    const n = (res && res.stats && res.stats.removed) || 0;
    total += n;
    if (n === 0) break;
  }
  return total;
}

async function deleteMeal(deps, openid, mealId) {
  if (typeof mealId !== 'string' || !mealId.trim()) {
    throw new AppError('E_INPUT', 'meal_id 不能为空');
  }

  // ---- 取餐（doc 不存在时 TCB 会 reject，统一折成 E_DB）----
  let meal;
  try {
    const res = await deps.collection('meals').doc(mealId).get();
    meal = res && res.data;
  } catch (e) {
    meal = null;
  }
  if (!meal) throw new AppError('E_DB', '这餐记录不存在（可能已删除）');
  assertOwner(meal, openid); // 只许删本人的

  // ---- 删子项与主记录 ----
  const itemsRemoved = await removeAllWhere(deps.collection, 'meal_items', {
    meal_id: mealId,
    _openid: openid,
  });
  await deps.collection('meals').doc(mealId).remove();

  // ---- 删云存储文件（原图+缩略图；48h 自动清理之外的即时删除，失败不回滚记录删除）----
  const fileIDs = [meal.photo_fileID, meal.thumb_fileID].filter(
    (f) => typeof f === 'string' && f.startsWith('cloud://')
  );
  let filesRemoved = 0;
  if (fileIDs.length) {
    try {
      filesRemoved = (await deps.deleteFiles(fileIDs)) || 0;
    } catch (e) {
      filesRemoved = 0; // 孤儿文件风险可接受：记录已删，不再出现在任何界面
    }
  }

  // ---- 失效当日缓存（today 聚合 5 分钟缓存，删完立刻生效）----
  try {
    await deps.collection('cache_today').doc(openid + '_' + meal.date).remove();
  } catch (e) {
    /* 无缓存即无事 */
  }

  return { meal_id: mealId, items_removed: itemsRemoved, files_removed: filesRemoved };
}

module.exports = { deleteMeal, saveMeal };
