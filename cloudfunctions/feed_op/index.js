/**
 * feed_op —— 广场卡操作（v0.6 只赞不评 · 契约 §5 feed_op）
 * IN  {action:'like'|'unlike'|'withdraw'|'report', feed_id, note?（report 可选理由）}
 * OUT {ok, likes, idempotent?}（like/unlike）/ {ok, withdrawn, likes_removed}（withdraw）/ {ok, reported}（report）
 *   like     先查后写一人一赞（重复调用幂等 ok）；feeds.likes 用 db.command.inc
 *   unlike   删 likes + 读回再 set（floor 0；并发窗口可接受——点赞数非关键账务）
 *   withdraw 仅本人卡：cloud.deleteFile 分享版 → 删 feeds 文档 → 删该 feed 全部 likes（可能 0 条，try/catch）
 *   report   status='down' + reject_reason='report' + ops_log 转人工（设计：举报即时下架）
 * 错误码：E_AUTH / E_INPUT / E_DB / E_INTERNAL；openid 只信 dbm.getOpenid()。
 */
'use strict';

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const dbm = require('./lib/db');

async function writeOpsLog(entry) {
  try {
    await dbm.collection('ops_log').add({ data: Object.assign({ ran_at: Date.now() }, entry) });
  } catch (e) {
    /* 审计失败不阻断主流程 */
  }
}

/** 删某 feed 的全部 likes（TCB where().remove() 有批量上限，循环到删净；0 条也 ok） */
async function removeAllLikes(feedId) {
  let total = 0;
  try {
    for (let i = 0; i < 100; i++) {
      const r = await dbm.collection('likes').where({ feed_id: feedId }).remove();
      const n = (r && r.stats && r.stats.removed) || 0;
      total += n;
      if (n === 0) break;
    }
  } catch (e) {
    /* likes 集合不存在（从没人赞过）→ 无事 */
  }
  return total;
}

exports.main = async (event) => {
  const t0 = Date.now();
  const openid = dbm.getOpenid();
  if (!openid) return dbm.toErrorResponse(new dbm.AppError('E_AUTH', '缺少调用者身份'));

  const action = event.action;
  const feedId = typeof event.feed_id === 'string' ? event.feed_id.trim() : '';

  try {
    if (!feedId) throw new dbm.AppError('E_INPUT', 'feed_id 必填');

    // ---- 统一取卡（doc 不存在会抛 → E_DB） ----
    let feed = null;
    try {
      feed = (await dbm.collection('feeds').doc(feedId).get()).data;
    } catch (e) {
      feed = null;
    }
    if (!feed) throw new dbm.AppError('E_DB', '记录不存在');
    const _ = cloud.database().command;

    // ================= like：先查后写，一人一赞 =================
    if (action === 'like') {
      if (feed.status !== 'pass') throw new dbm.AppError('E_INPUT', '只有过审的卡能点赞');
      let existing = [];
      try {
        existing =
          (await dbm.collection('likes').where({ feed_id: feedId, _openid: openid }).limit(1).get())
            .data || [];
      } catch (e) {
        existing = []; // likes 集合还没建 → 没赞过
      }
      if (existing.length) {
        return { ok: true, likes: feed.likes || 0, idempotent: true }; // 重复点赞幂等 ok
      }
      await dbm.collection('likes').add({
        data: { _openid: openid, feed_id: feedId, created_at: Date.now() },
      });
      await dbm
        .collection('feeds')
        .doc(feedId)
        .update({ data: { likes: _.inc(1), updated_at: Date.now() } });
      await dbm.logMetrics('feed_op', 'like', Date.now() - t0, true);
      return { ok: true, likes: (feed.likes || 0) + 1 };
    }

    // ================= unlike：删赞 + floor 0 =================
    if (action === 'unlike') {
      let existing = [];
      try {
        existing =
          (await dbm.collection('likes').where({ feed_id: feedId, _openid: openid }).limit(1).get())
            .data || [];
      } catch (e) {
        existing = [];
      }
      if (!existing.length) {
        return { ok: true, likes: feed.likes || 0, idempotent: true }; // 没赞过 → 幂等 ok
      }
      await dbm.collection('likes').doc(existing[0]._id).remove();
      // 读回再 set（比 inc(-1) 稳：不会扣成负数；并发窗口丢一次计数可接受）
      let cur = null;
      try {
        cur = (await dbm.collection('feeds').doc(feedId).get()).data;
      } catch (e) {
        cur = null;
      }
      const baseLikes = cur && Number.isFinite(cur.likes) ? cur.likes : feed.likes || 0;
      const likes = Math.max(0, baseLikes - 1);
      await dbm.collection('feeds').doc(feedId).update({
        data: { likes, updated_at: Date.now() },
      });
      await dbm.logMetrics('feed_op', 'unlike', Date.now() - t0, true);
      return { ok: true, likes };
    }

    // ================= withdraw：仅本人卡，三步删净 =================
    if (action === 'withdraw') {
      dbm.assertOwner(feed, openid); // 仅本人卡可撤（pending/reject/down/pass 都可撤）
      // 1. 删分享版文件（文件已不存在/失败不阻断删档——孤儿文件由存储侧审计）
      if (feed.share_fileID) {
        try {
          await cloud.deleteFile({ fileList: [feed.share_fileID] });
        } catch (e) {
          /* 继续删档：卡先消失，文件孤儿可容忍 */
        }
      }
      // 2. 删 feeds 文档
      await dbm.collection('feeds').doc(feedId).remove();
      // 3. 删该 feed 全部 likes
      const likesRemoved = await removeAllLikes(feedId);
      await dbm.logMetrics('feed_op', 'withdraw', Date.now() - t0, true);
      return { ok: true, withdrawn: true, likes_removed: likesRemoved };
    }

    // ================= report：举报即时下架 + 转人工 =================
    if (action === 'report') {
      const note = typeof event.note === 'string' ? event.note.trim().slice(0, 100) : '';
      await dbm.collection('feeds').doc(feedId).update({
        data: { status: 'down', reject_reason: 'report', updated_at: Date.now() },
      });
      await writeOpsLog({
        action: 'share_report',
        reporter: openid,
        feed_owner: feed._openid, // 转人工复核用（服务端可见，不出前端）
        feed_id: feedId,
        note,
      });
      await dbm.logMetrics('feed_op', 'report', Date.now() - t0, true);
      return { ok: true, reported: true };
    }

    throw new dbm.AppError('E_INPUT', `未知 action: ${action}`);
  } catch (e) {
    await dbm.logMetrics('feed_op', action || 'unknown', Date.now() - t0, false);
    return dbm.toErrorResponse(e);
  }
};
