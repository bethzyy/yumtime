/**
 * identify —— 识别一餐（施工图 §04 契约；v1.2 一餐多图）
 * IN  {fileID | fileIDs[]（≤4，一顿饭多道菜各拍一张）, tz_offset?, thumb_fileID | thumb_fileIDs[]}
 * OUT {ok, meal_id, items[], warnings[], degraded, err_note?, photos?}
 * 流程：云存储取图 → brain.identify → kb_safety 命中挂警告 → dishes/foods 营养快照
 *      → 写 meals(photo_exp=now+48h, ai_meta, status) + meal_items → 返回。
 * 失败 = degraded:true + meals.status='待补'（照片不丢、记录不丢），前端转手动选菜。
 * confidence < 0.6 的 item 置「待核实」（黄标进编辑弹层，不静默）。
 * 错误码：E_AUTH / E_INPUT / E_BRAIN / E_DB / E_INTERNAL。
 */
'use strict';

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const dbm = require('./lib/db');
const brain = require('./lib/brain');
const nutrition = require('./lib/nutrition');

const CONFIDENCE_THRESHOLD = 0.6;
const PHOTO_TTL_MS = 48 * 3600 * 1000; // 原图 48h 销毁承诺（R04）
const TZ_DEFAULT = 480; // 东八区；tz_offset = UTC 以东分钟数

function localDateStr(ts, tzMin) {
  return new Date(ts + tzMin * 60000).toISOString().slice(0, 10);
}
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

/** config 集合读取当前大脑（施工图 §05：切换=改一条配置，不发版）；读不到回落 env/echo */
async function getActiveBrainName() {
  try {
    const res = await dbm.collection('config').doc('brains').get();
    const active = res && res.data && res.data.active;
    return active || undefined;
  } catch (e) {
    return undefined; // 集合不存在/未初始化 → brain 回落 BRAIN_PROVIDER（默认 echo）
  }
}

async function loadSafetyWarnings(dishNames) {
  if (!dishNames.length) return [];
  try {
    const _ = cloud.database().command;
    const rows = await dbm.collection('kb_safety').where({ item: _.in(dishNames) }).get();
    return (rows.data || []).map((r) => ({ item: r.item, level: r.level, source: r.source }));
  } catch (e) {
    return []; // 安全库不可用不阻断识别（知识是加分项），但日志留痕
  }
}

/** dishes + foods → 每个识别项的营养快照；配不出的 nutrients=null（未知不装 0，R18） */
async function attachNutrition(items) {
  // 俗名归一后查库（识别出「西红柿」→ 查「番茄」）；item.dish 保留模型原词
  const names = [...new Set(items.map((i) => nutrition.aliasName(i.dish)))];
  const dishesByDish = new Map();
  const foodsByCode = new Map();
  try {
    const _ = cloud.database().command;
    if (names.length) {
      const dres = await dbm.collection('dishes').where({ dish: _.in(names) }).get();
      for (const d of dres.data || []) dishesByDish.set(d.dish, d);
      const codes = [];
      for (const d of dishesByDish.values()) {
        for (const r of d.recipe || []) codes.push(r.food_code);
      }
      if (codes.length) {
        const fres = await dbm.collection('foods').where({ code: _.in([...new Set(codes)]) }).get();
        for (const f of fres.data || []) foodsByCode.set(f.code, f);
      }
      // 回落：菜名直接当食物名（如「香蕉」）
      const missing = names.filter((n) => !dishesByDish.has(n));
      if (missing.length) {
        const fres = await dbm.collection('foods').where({ name: _.in(missing) }).get();
        for (const f of fres.data || []) foodsByCode.set('__name__' + f.name, f);
      }
    }
  } catch (e) {
    /* 库不可用 → 快照为 null，item 进待核实 */
  }
  return items.map((it) => {
    const canon = nutrition.aliasName(it.dish);
    const dishDoc = dishesByDish.get(canon) || dishesByDish.get(it.dish);
    let snap = null;
    if (dishDoc) {
      snap = nutrition.snapshotForDish(dishDoc, foodsByCode, it.grams_est);
    }
    if (!snap) {
      const foodDoc = foodsByCode.get('__name__' + canon) || foodsByCode.get('__name__' + it.dish);
      if (foodDoc) snap = nutrition.snapshotForFood(foodDoc, it.grams_est);
    }
    return Object.assign({}, it, {
      nutrients: snap ? snap.nutrients : null,
      groups: snap ? snap.groups : [],
      in_kb: !!snap,
    });
  });
}

/**
 * 用户近 14 天记过的菜名（识别反哺，2026-10-18 真机反馈「手动输入没启发识别」）：
 * 喂进 prompt——照片与「用户真吃过的东西」相符时模型优先用这些名字（如用户手动补过的「桔子」）。
 */
async function loadRecentFoods(openid) {
  try {
    const _ = cloud.database().command;
    const since = new Date(Date.now() - 14 * 24 * 3600 * 1000);
    const mres = await dbm
      .collection('meals')
      .where({ _openid: openid, ts: _.gte(since) })
      .orderBy('ts', 'desc')
      .limit(12)
      .get();
    const ids = (mres.data || []).map((m) => m._id);
    if (!ids.length) return [];
    const ires = await dbm
      .collection('meal_items')
      .where({ meal_id: _.in(ids) })
      .limit(100)
      .get();
    const seen = new Set();
    const out = [];
    for (const it of ires.data || []) {
      if (it && typeof it.dish === 'string' && it.dish && !seen.has(it.dish)) {
        seen.add(it.dish);
        out.push(it.dish);
      }
    }
    return out.slice(0, 15);
  } catch (e) {
    return []; // 反哺是加分项，不阻断识别
  }
}

/**
 * 纠偏记忆（2026-10-18 真机「鸭蛋被认成汤圆」）：用户改过的错认 from→to，
 * 按 last_ts 倒序取最近 8 条喂进 prompt——同样的照片下次优先怀疑纠正后的名称。
 */
async function loadCorrections(openid) {
  try {
    const res = await dbm
      .collection('corrections')
      .where({ _openid: openid })
      .orderBy('last_ts', 'desc')
      .limit(8)
      .get();
    return (res.data || [])
      .filter((c) => c && c.from && c.to && c.from !== c.to)
      .map((c) => ({ from: c.from, to: c.to, count: c.count || 1 }));
  } catch (e) {
    return []; // 无纠偏记录（集合还没建）→ 空记忆，不挡识别
  }
}

async function invalidateTodayCache(openid, dateStr) {
  try {
    await dbm.collection('cache_today').doc(openid + '_' + dateStr).remove();
  } catch (e) {
    /* 缓存不存在即无事 */
  }
}

exports.main = async (event) => {
  const t0 = Date.now();
  const openid = dbm.getOpenid();
  if (!openid) return dbm.toErrorResponse(new dbm.AppError('E_AUTH', '缺少调用者身份'));

  // v1.2 一餐多图：fileIDs[]（≤4）；单图老参数 fileID 照收（兼容旧客户端）
  const validID = (s) => (typeof s === 'string' && s.trim().startsWith('cloud://') ? s.trim() : null);
  let fileIDs = Array.isArray(event.fileIDs) ? event.fileIDs.map(validID).filter(Boolean) : [];
  const single = validID(event.fileID);
  if (!fileIDs.length && single) fileIDs = [single];
  fileIDs = [...new Set(fileIDs)].slice(0, 4);
  if (!fileIDs.length) {
    return dbm.toErrorResponse(new dbm.AppError('E_INPUT', 'fileID/fileIDs 必须是 cloud:// 开头的云存储路径'));
  }
  const thumbFileIDs = [...new Set(
    (Array.isArray(event.thumb_fileIDs) ? event.thumb_fileIDs : [event.thumb_fileID])
      .map(validID).filter(Boolean)
  )].slice(0, 4);
  const tzOffset = Number.isFinite(event.tz_offset) ? event.tz_offset : TZ_DEFAULT;

  const now = new Date();
  const nowMs = now.getTime();
  const dateStr = localDateStr(nowMs, tzOffset);
  const mealBase = {
    _openid: openid,
    ts: now,
    date: dateStr,
    tz_offset: tzOffset,
    meal_type: guessMealType(nowMs, tzOffset),
    source: 'photo',
    photo_fileID: fileIDs[0],   // 首张=兼容位（publish 晒卡、老读端都看它）
    photo_fileIDs: fileIDs,     // v1.2 全部原图（48h 焚毁按数组清）
    thumb_fileID: thumbFileIDs[0] || null,
    thumb_fileIDs: thumbFileIDs,
    photo_exp: new Date(nowMs + PHOTO_TTL_MS), // R04：48h 后 ops 定时清理原图、留缩略图
  };

  // ---------- 阶段1：取图 + 识别（多图并行各过模型；任何失败 → 降级待补，照片不丢记录不丢） ----------
  let mergedItems = null; // null = 识别没成（降级）；[] 同样降级（图里没认出任何菜）
  let identifyMeta = {};
  let degradeReason = null;
  try {
    await dbm.ensureBrainKey(); // 环境变量优先，缺则回落 config/secrets（M0 部署期兜底）
    // 纠偏与反哺的仲裁（2026-10-18 鸭蛋事件二幕）：曾被用户改掉的错名（from）不得再进
    // 「近期记录」名单——否则反哺会把已纠正的错反复喂回模型（glm_46v 裸测认对、
    // 被 recentFoods 里的「汤圆」又带偏的实测教训）。纠偏 > 反哺。
    const corrections = await loadCorrections(openid);
    const banned = new Set(corrections.map((c) => c.from));
    const recentFoods = (await loadRecentFoods(openid)).filter((d) => !banned.has(d));

    // 每张照片独立识别（并行，互不拖累）：任一张失败不连坐——有一张认出来这餐就成立
    const per = await Promise.all(
      fileIDs.map((fid) =>
        (async () => {
          const dl = await cloud.downloadFile({ fileID: fid });
          if (!dl || !dl.fileContent || !dl.fileContent.length) {
            throw new brain.BrainError('云存储文件为空');
          }
          return brain.identify(dl.fileContent.toString('base64'), {
            getActiveProviderName: getActiveBrainName,
            recentFoods,
            corrections,
          });
        })().then(
          (r) => ({ ok: true, r }),
          (e) => ({ ok: false, err: e })
        )
      )
    );
    const good = per.filter((x) => x.ok);
    if (!good.length) throw per[0] && per[0].err ? per[0].err : new brain.BrainError('识别全部失败');
    // 合并 + 按菜名去重（同一道菜出现在两张照片 → 留置信度高的那次，克重不叠加热菜）
    const byDish = new Map();
    for (const g of good) {
      for (const it of g.r.items || []) {
        if (!it || !it.dish) continue;
        const cur = byDish.get(it.dish);
        if (!cur || (it.confidence || 0) > (cur.confidence || 0)) byDish.set(it.dish, it);
      }
    }
    mergedItems = [...byDish.values()];
    identifyMeta = {
      meta: good[0].r.meta || {},
      photos: fileIDs.length,
      photos_ok: good.length,
      partial: good.length < fileIDs.length, // 有照片没认出来（如实进 ai_meta，不瞒）
    };
  } catch (e) {
    degradeReason = e && e.message ? e.message : String(e);
  }

  // ---------- 降级路径：meals.status='待补'，无 items，photo_exp 照设 ----------
  if (!mergedItems || !mergedItems.length) {
    if (!degradeReason && mergedItems) degradeReason = '图中未识别出任何菜品';
    const added = await dbm.collection('meals').add({
      data: Object.assign({}, mealBase, {
        status: '待补',
        ai_meta: {
          degraded: true,
          reason: String(degradeReason).slice(0, 300),
          photos: fileIDs.length,
          ts: now.toISOString(),
        },
      }),
    });
    await invalidateTodayCache(openid, dateStr);
    await dbm.logMetrics('identify', 'degraded', Date.now() - t0, true);
    return {
      ok: true,
      meal_id: added._id,
      items: [],
      warnings: [],
      degraded: true,
      photos: fileIDs.length,
      err_note: '识别暂不可用，已保存照片生成待补记录，请手动补录。',
    };
  }

  // ---------- 阶段2：安全库警告 + 营养快照 ----------
  let items = mergedItems;
  const warnings = await loadSafetyWarnings(items.map((i) => i.dish));
  items = await attachNutrition(items);

  // 全水果/纯零食性的内容不作正餐记（2026-10-18 真机反馈「桔子被记成晚餐」）：
  // 每样都属水果组 → 时段猜出的 午餐/晚餐 改记 加餐；用户事后仍可在编辑层改回。
  const allFruit =
    items.length > 0 && items.every((it) => (it.groups || []).indexOf('fruit') !== -1);
  let mealType = mealBase.meal_type;
  if (allFruit && (mealType === '晚餐' || mealType === '午餐')) mealType = '加餐';

  const itemStatus = (it) => {
    if (!it.in_kb) return '待核实'; // 未收录菜：AI 估+标待核实（施工图 §03 dishes 注记）
    if (!Number.isFinite(it.confidence) || it.confidence < CONFIDENCE_THRESHOLD) return '待核实';
    return 'ok';
  };
  const anyPending = items.some((it) => itemStatus(it) === '待核实');
  const mealStatus = anyPending ? '待核实' : 'ok';

  // ---------- 阶段3：入库（营养按此刻快照冻结，R05） ----------
  const aiMeta = Object.assign({}, identifyMeta.meta, {
    photos: identifyMeta.photos || 1,
    photos_ok: identifyMeta.photos_ok || 1,
    partial: !!identifyMeta.partial,
    warnings: warnings.length,
  });
  const mealAdded = await dbm.collection('meals').add({
    data: Object.assign({}, mealBase, {
      status: mealStatus,
      ai_meta: aiMeta,
      meal_type: mealType,
    }),
  });
  const mealId = mealAdded._id;

  const savedItems = [];
  for (const it of items) {
    const added = await dbm.collection('meal_items').add({
      data: {
        _openid: openid,
        meal_id: mealId,
        dish: it.dish,
        portion_tier: '一份', // R-005：默认份量「一份」，不追问
        grams_est: it.grams_est,
        nutrients: it.nutrients, // null = 未知，不显示 0
        groups: it.groups,
        verified: false, // 用户改过才 true（校对飞轮）
        confidence: it.confidence,
        status: itemStatus(it),
        corrected_from: null,
      },
    });
    savedItems.push({
      item_id: added._id,
      dish: it.dish,
      grams_est: it.grams_est,
      portion_tier: '一份',
      confidence: it.confidence,
      nutrients: it.nutrients,
      status: itemStatus(it),
    });
  }

  await invalidateTodayCache(openid, dateStr);
  await dbm.logMetrics('identify', 'done', Date.now() - t0, true);

  return {
    ok: true,
    meal_id: mealId,
    meal_type: mealType,
    items: savedItems,
    warnings,
    degraded: false,
    ai_meta: aiMeta,
  };
};
