/**
 * ops —— 运维定时器 + 按需运维（施工图 §04 契约 + v0.6 §5）
 * 定时触发（config.json triggers）：
 *   每小时 cleanup   —— 扫 photo_exp < now 的 meals → 删云存储原图、留缩略图、写 ops_log（48h 销毁可审计）
 *   每日 02:00 prebuild —— 报告预生成（仅规则层 metrics，表达层留给 report 函数现算）
 *   每日 02:30 mapcalc —— 分享地图聚合：map_share=true 用户按 country 分组 → 近 30 天 top5 → upsert map_stats
 * 用户触发（openid 在 wxContext 里才放行 user 级动作）：
 *   export {format:'json'|'csv'} —— 全量数据落云存储临时链接；文件 24h 后由 cleanup 回收
 * 系统动作（cleanup/prebuild/mapcalc）支持 timer 与手工触发两种来源，均幂等。
 */
'use strict';

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const dbm = require('./lib/db');
const rules = require('./lib/rules');
const mapcalcCore = require('./mapcalc_core');

const TZ_DEFAULT = 480;
const EXPORT_TTL_MS = 24 * 3600 * 1000; // 导出件 24h 过期（施工图 §04 ops 卡）
const MAPCALC_WINDOW_MS = 30 * 24 * 3600 * 1000; // mapcalc 统计窗口：近 30 天（v0.6 §5）
const SHARE_SEC_TTL_MS = 48 * 3600 * 1000; // 分享卡 sec 回执超时：pending 超 48h 默认不公开
const QUERY_CHUNK = 100; // _.in 分片步长（TCB 单查询 in 列表过长不稳，分片兜底）

function localDateStr(ts, tzMin) {
  return new Date(ts + tzMin * 60000).toISOString().slice(0, 10);
}
function dayStartUtcMs(dateStr, tzMin) {
  const p = dateStr.split('-').map(Number);
  return Date.UTC(p[0], p[1] - 1, p[2]) - tzMin * 60000;
}
function addDays(dateStr, n) {
  const p = dateStr.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
}
function mondayOf(dateStr) {
  const p = dateStr.split('-').map(Number);
  const dow = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
  const back = dow === 0 ? 6 : dow - 1;
  return addDays(dateStr, -back);
}

async function writeLog(entry) {
  try {
    await dbm.collection('ops_log').add({ data: Object.assign({ ran_at: Date.now() }, entry) });
  } catch (e) {
    /* 日志失败不阻断主流程 */
  }
}

/**
 * cleanup：① 原图到期销毁（留缩略图） ② 导出件到期回收。
 * 幂等性：原图删除后 photo_fileID 置 null 且 photo_purged=true；导出件回收后 purged=true。
 */
async function cleanup() {
  const _ = cloud.database().command;
  const now = new Date();
  let scanned = 0;
  let purgedMeals = 0;
  let deletedFiles = 0;
  const failed = [];

  // ---- 原图 48h ----
  for (let page = 0; page < 20; page++) {
    const batch = await dbm.collection('meals')
      .where({ photo_exp: _.lt(now), photo_purged: _.neq(true) })
      .limit(50)
      .get();
    const rows = batch.data || [];
    scanned += rows.length;
    const todo = rows.filter((m) => m.photo_fileID || (Array.isArray(m.photo_fileIDs) && m.photo_fileIDs.length));
    if (!todo.length) break;

    // v1.2 一餐多图：按 photo_fileIDs 数组全量删（老记录只有单数 photo_fileID）
    const fileList = [];
    for (const m of todo) {
      const ids = Array.isArray(m.photo_fileIDs) && m.photo_fileIDs.length
        ? m.photo_fileIDs
        : [m.photo_fileID];
      for (const fid of ids) if (fid) fileList.push(fid);
    }
    try {
      if (fileList.length) {
        const res = await cloud.deleteFile({ fileList });
        deletedFiles += (res.fileList || []).length;
      }
    } catch (e) {
      failed.push(String(e.message || e).slice(0, 200));
    }
    // 无论文件删除成败，标记该 meal 已处理（下次清理不再扫）；缩略图 thumb_fileID(s) 不动
    for (const m of todo) {
      await dbm.collection('meals').doc(m._id).update({
        data: { photo_fileID: null, photo_fileIDs: [], photo_purged: true },
      });
      purgedMeals++;
    }
    if (rows.length < 50) break;
  }

  // ---- 导出件 24h ----
  let expiredExports = 0;
  try {
    const logs = await dbm.collection('ops_log')
      .where({ action: 'export', ran_at: _.lt(Date.now() - EXPORT_TTL_MS), purged: _.neq(true) })
      .limit(100)
      .get();
    for (const lg of logs.data || []) {
      if (!lg.fileID) continue;
      try {
        await cloud.deleteFile({ fileList: [lg.fileID] });
        expiredExports++;
      } catch (e) {
        failed.push('export-file: ' + String(e.message || e).slice(0, 150));
        continue;
      }
      await dbm.collection('ops_log').doc(lg._id).update({ data: { purged: true } });
    }
  } catch (e) {
    /* ops_log 查询失败（如空集合）忽略 */
  }

  // ---- 分享卡 sec 回执超时（v0.6 §5）：pending 超 48h → reject（sec_callback 没回话的默认不公开）----
  let secTimedOut = 0;
  try {
    const pending = await dbm.collection('feeds').where({ status: 'pending' }).limit(500).get();
    const cutoff = Date.now() - SHARE_SEC_TTL_MS;
    for (const f of pending.data || []) {
      // created_at 可能是 ms 数或 Date（A1 落库口径不一则两兜），归一后判超时
      const created = f.created_at instanceof Date ? f.created_at.getTime() : Number(f.created_at);
      if (!Number.isFinite(created) || created >= cutoff) continue;
      try {
        await dbm.collection('feeds').doc(f._id).update({
          data: {
            status: 'reject',
            reject_reason: 'sec',
            sec_timeout: true,
            updated_at: Date.now(),
          },
        });
        secTimedOut++;
      } catch (e) {
        /* 单条失败不阻断批量 */
      }
    }
  } catch (e) {
    /* feeds 集合不存在（分享未上线/空集合）忽略 */
  }

  const summary = {
    action: 'cleanup',
    scanned_meals: scanned,
    purged_meals: purgedMeals,
    deleted_photo_files: deletedFiles,
    expired_export_files: expiredExports,
    sec_timed_out: secTimedOut,
    failed: failed.slice(0, 10),
  };
  await writeLog(summary); // 可审计「48h 销毁」承诺（R04 验收）
  return { ok: true, ...summary };
}

/** prebuild：为每个用户预生成本周规则层报告（无 LLM；表达层在 report 函数打开时现算） */
async function prebuild() {
  const _ = cloud.database().command;
  const users = await dbm.collection('users').limit(100).get();
  let built = 0;
  const todayStr = localDateStr(Date.now(), TZ_DEFAULT);
  for (const u of users.data || []) {
    try {
      const tz = Number.isFinite(u.tz_offset) ? u.tz_offset : TZ_DEFAULT;
      const startStr = mondayOf(localDateStr(Date.now(), tz));
      const startMs = dayStartUtcMs(startStr, tz);
      const endMs = dayStartUtcMs(addDays(startStr, 7), tz);
      const meals = await dbm.collection('meals')
        .where({ _openid: u._openid, ts: _.gte(new Date(startMs)).and(_.lt(new Date(endMs))) })
        .limit(1000)
        .get();
      const ids = (meals.data || []).map((m) => m._id);
      const items = ids.length
        ? await dbm.collection('meal_items').where({ meal_id: _.in(ids) }).limit(1000).get()
        : { data: [] };
      const byMeal = new Map();
      for (const it of items.data || []) {
        if (!byMeal.has(it.meal_id)) byMeal.set(it.meal_id, []);
        byMeal.get(it.meal_id).push(it);
      }
      const shaped = (meals.data || []).map((m) => ({
        meal_id: m._id,
        ts: m.ts,
        date: m.date || localDateStr(new Date(m.ts).getTime(), tz),
        items: (byMeal.get(m._id) || []).map((it) => ({
          item_id: it._id,
          dish: it.dish,
          grams_est: it.grams_est,
          nutrients: it.nutrients,
          groups: it.groups || [],
          verified: !!it.verified,
        })),
      }));
      const ev = rules.evaluatePeriod(shaped, u.targets || {}, { days_total: 7 });
      // 已有更新的缓存就不重复写（幂等）
      const existing = await dbm.collection('reports')
        .where({ _openid: u._openid, kind: 'week', 'period.start': startStr })
        .orderBy('generated_at', 'desc')
        .limit(1)
        .get();
      const latestTs = shaped.length ? new Date(shaped[shaped.length - 1].ts).getTime() : 0;
      const prev = existing.data && existing.data[0];
      if (prev && prev.generated_at > latestTs && prev.prebuilt) continue;
      await dbm.collection('reports').add({
        data: {
          _openid: u._openid,
          kind: 'week',
          period: { start: startStr, end: addDays(startStr, 7), label: `${startStr} 起 7 天`, index: 0 },
          metrics: ev,
          breakdown: { days: ev.days, err: ev.err, rules: rules.RULES },
          ai_text: null,
          template_text: null,
          err_note: ev.err.note,
          ai_meta: null,
          prebuilt: true,
          generated_at: Date.now(),
          latest_meal_ts: latestTs,
        },
      });
      built++;
    } catch (e) {
      /* 单个用户失败不阻断批量 */
    }
  }
  await writeLog({ action: 'prebuild', users: (users.data || []).length, reports_built: built });
  return { ok: true, users: (users.data || []).length, reports_built: built };
}

/**
 * mapcalc：分享地图聚合（v0.6 §5 · 幂等，timer 'map-stats-daily' 每日 02:30 + 手动 action）。
 * users 里 map_share=true 的按 country 分组 → 每组近 30 天 meals→meal_items → dish 计数 top5
 * → translateDish 双语 → upsert map_stats 每国一文档；已无人分享的国家顺手清掉旧文档
 * （幂等=重跑收敛到同一状态）。users 读取失败则整体放弃，绝不误清 map_stats。
 */
async function mapcalc() {
  const _ = cloud.database().command;
  const now = Date.now();
  const since = new Date(now - MAPCALC_WINDOW_MS);

  // 1. 分页取 map_share=true 用户（缺 map_share 字段的老档案不匹配 true，天然默认 false）
  let users = [];
  for (let page = 0; page < 20; page++) {
    const res = await dbm.collection('users')
      .where({ map_share: true })
      .skip(page * 1000)
      .limit(1000)
      .get();
    users = users.concat(res.data || []);
    if (!res.data || res.data.length < 1000) break;
  }

  // 2. 纯逻辑分组（非法国家码/缺 openid 的由 core 跳过）
  const { groups } = mapcalcCore.groupUsersByCountry(users);

  // 3. 每组近 30 天 meals → meal_items（_.in 分片；单组单片失败降级为空，不阻断其他组）
  const itemsByCode = {};
  for (const g of groups) {
    const mealIds = [];
    for (let i = 0; i < g.openids.length; i += QUERY_CHUNK) {
      try {
        const res = await dbm.collection('meals')
          .where({ _openid: _.in(g.openids.slice(i, i + QUERY_CHUNK)), ts: _.gte(since) })
          .limit(1000)
          .get();
        for (const m of res.data || []) mealIds.push(m._id);
      } catch (e) {
        /* 单片失败跳过 */
      }
    }
    const items = [];
    for (let i = 0; i < mealIds.length; i += QUERY_CHUNK) {
      try {
        const res = await dbm.collection('meal_items')
          .where({ meal_id: _.in(mealIds.slice(i, i + QUERY_CHUNK)) })
          .limit(1000)
          .get();
        items.push(...(res.data || []));
      } catch (e) {
        /* 单片失败跳过 */
      }
    }
    itemsByCode[g.code] = items;
  }

  // 4. 词典 + 国名（kb_food_notes 全量；集合缺失 → 空表，国名回码本身、翻译走兜底）
  let noteDocs = [];
  try {
    const res = await dbm.collection('kb_food_notes').limit(1000).get();
    noteDocs = res.data || [];
  } catch (e) {
    noteDocs = [];
  }
  const notesByCode = {};
  for (const d of noteDocs) {
    if (d && d._id) notesByCode[d._id] = d;
  }

  // 5. 纯逻辑出文档（top5 计数 + 双语 + tier 四档）
  const docs = mapcalcCore.buildAllCountryDocs({ groups, itemsByCode, notesByCode, now });

  // 6. upsert（doc(id).set：不存在则建、存在则整文档替换）+ 清理已无人分享的国家
  let existingIds = [];
  try {
    const res = await dbm.collection('map_stats').limit(1000).get();
    existingIds = (res.data || []).map((d) => d._id);
  } catch (e) {
    existingIds = []; // 集合还没建 → 无旧文档可清
  }
  for (const doc of docs) {
    const data = Object.assign({}, doc);
    delete data._id; // _id 由 doc(id) 承载，不进 data
    await dbm.collection('map_stats').doc(doc._id).set({ data });
  }
  const keep = new Set(docs.map((d) => d._id));
  let removedStale = 0;
  for (const id of existingIds) {
    if (keep.has(id)) continue;
    try {
      await dbm.collection('map_stats').doc(id).remove();
      removedStale++;
    } catch (e) {
      /* 单条失败下次再清 */
    }
  }

  const summary = {
    action: 'mapcalc',
    countries: docs.length,
    users: groups.reduce((s, g) => s + g.users, 0),
    removed_stale: removedStale,
  };
  await writeLog(summary);
  return { ok: true, ...summary };
}

/** export：本人全量数据 → 云存储临时链接（24h 后 cleanup 回收） */
async function doExport(openid, format) {
  const _ = cloud.database().command;
  const [users, meals, items, reports, feeds, likes] = await Promise.all([
    dbm.collection('users').where({ _openid: openid }).get(),
    dbm.collection('meals').where({ _openid: openid }).limit(1000).get(),
    dbm.collection('meal_items').where({ _openid: openid }).limit(1000).get(),
    dbm.collection('reports').where({ _openid: openid }).limit(1000).get(),
    // v0.6 验收矩阵偏差修复：导出承诺「含晒卡与点赞 · 一并处理」，此前 JSON 里缺这两块
    dbm.collection('feeds').where({ _openid: openid }).limit(1000).get().catch(() => ({ data: [] })),
    dbm.collection('likes').where({ _openid: openid }).limit(1000).get().catch(() => ({ data: [] })),
  ]);

  let fileContent;
  let ext;
  if (format === 'csv') {
    ext = 'csv';
    const rows = [['date', 'ts', 'meal_type', 'meal_status', 'dish', 'portion_tier', 'grams_est', 'kcal', 'protein_g', 'fat_g', 'cho_g', 'fiber_g', 'na_mg', 'verified']];
    const byMeal = new Map();
    for (const it of items.data || []) {
      if (!byMeal.has(it.meal_id)) byMeal.set(it.meal_id, []);
      byMeal.get(it.meal_id).push(it);
    }
    for (const m of meals.data || []) {
      for (const it of byMeal.get(m._id) || []) {
        const n = it.nutrients || {};
        rows.push([
          m.date || '',
          m.ts instanceof Date ? m.ts.toISOString() : String(m.ts || ''),
          m.meal_type || '',
          m.status || '',
          it.dish || '',
          it.portion_tier || '',
          it.grams_est == null ? '' : it.grams_est,
          n.kcal == null ? '' : n.kcal,
          n.protein == null ? '' : n.protein,
          n.fat == null ? '' : n.fat,
          n.cho == null ? '' : n.cho,
          n.fiber == null ? '' : n.fiber,
          n.na_mg == null ? '' : n.na_mg,
          it.verified ? '1' : '0',
        ]);
      }
    }
    fileContent = Buffer.from('\ufeff' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n'), 'utf8');
  } else {
    ext = 'json';
    fileContent = Buffer.from(
      JSON.stringify(
        {
          exported_at: new Date().toISOString(),
          user: users.data || [],
          meals: meals.data || [],
          meal_items: items.data || [],
          reports: reports.data || [],
          feeds: feeds.data || [],   // 我晒出的卡（含状态/一句话/时间）
          likes: likes.data || [],   // 我点过的赞
        },
        null,
        2
      ),
      'utf8'
    );
  }

  const cloudPath = `exports/${openid}/${Date.now()}.${ext}`;
  const up = await cloud.uploadFile({ cloudPath, fileContent });
  const tmp = await cloud.getTempFileURL({ fileList: [up.fileID] });
  const url = tmp.fileList && tmp.fileList[0] && tmp.fileList[0].tempFileURL;

  await writeLog({
    action: 'export',
    openid,
    format,
    fileID: up.fileID,
    url,
    exp_at: Date.now() + EXPORT_TTL_MS,
  });
  return {
    ok: true,
    fileID: up.fileID,
    url,
    exp_at: new Date(Date.now() + EXPORT_TTL_MS).toISOString(),
    counts: {
      meals: (meals.data || []).length,
      meal_items: (items.data || []).length,
      reports: (reports.data || []).length,
    },
  };
}
function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

const TIMER_ACTION_MAP = {
  'photo-cleanup-hourly': 'cleanup',
  'report-prebuild-daily': 'prebuild',
  'map-stats-daily': 'mapcalc',
};

/** 系统动作分发表（timer 与手工共用；cleanup/prebuild 逻辑只增不改） */
async function runSystemAction(action) {
  if (action === 'prebuild') return prebuild();
  if (action === 'mapcalc') return mapcalc();
  return cleanup();
}

exports.main = async (event) => {
  const t0 = Date.now();
  try {
    // 定时触发器：无用户身份，只跑系统动作
    if (event && event.Type === 'Timer') {
      const action = TIMER_ACTION_MAP[event.TriggerName] || 'cleanup';
      const res = await runSystemAction(action);
      await dbm.logMetrics('ops', action, Date.now() - t0, true);
      return res;
    }

    const action = event.action;
    if (action === 'cleanup' || action === 'prebuild' || action === 'mapcalc') {
      const res = await runSystemAction(action);
      await dbm.logMetrics('ops', action, Date.now() - t0, true);
      return res;
    }

    if (action === 'export') {
      const openid = dbm.getOpenid(); // 导出仅限本人数据（R10：仅创建者，天然隔离）
      if (!openid) return dbm.toErrorResponse(new dbm.AppError('E_AUTH', '缺少调用者身份'));
      const format = event.format === 'csv' ? 'csv' : 'json';
      const res = await doExport(openid, format);
      await dbm.logMetrics('ops', 'export', Date.now() - t0, true);
      return res;
    }

    return dbm.toErrorResponse(new dbm.AppError('E_INPUT', `未知 action: ${action}`));
  } catch (e) {
    return dbm.toErrorResponse(e);
  }
};
