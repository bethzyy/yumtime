/**
 * feed_list —— 广场列表 + 我的卡（v0.6 分享三屏 S8 · 契约 §5 feed_list）
 * IN  {action:'list', country?:'全球'|国家码(如 'CN'), page?:0}
 * OUT {ok, cards, my_cards, my_liked, page, has_more, enabled, square_mode}
 *   cards    pass 卡（status='pass'，created_at 倒序，每页 20，limit 21 判 has_more）
 *   my_cards 本人 pending/reject/down 卡（带 reject_reason 码——存疑只自见+可申诉的落点）
 *   my_liked 本人点赞过的 feed_id 数组（前端点亮红心）
 *   enabled=false → cards=[]（前端整页占位 share.off）；my_cards/my_liked 照回（数据是本人的）
 * 纪律：读任何集合必须 try/catch（集合不存在会抛，契约 §0 铁律 9）；
 *       公开字段走 feed_ops.publicFeedCard（剥 _openid/share_fileID），tempURL 单卡失败回 photo=''。
 */
'use strict';

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const dbm = require('./lib/db');
const feedOps = require('./lib/feed_ops');

const PAGE_SIZE = 20;
const MY_CARDS_LIMIT = 50;
const MY_LIKED_LIMIT = 200;

// config 集合读取分享开关（集合/文档可能不存在 → 缺省 enabled:true, square_mode:'trial'）
async function loadShareConfig() {
  try {
    const res = await dbm.collection('config').doc('share').get();
    const d = res && res.data;
    if (!d) return { enabled: true, square_mode: 'trial' };
    return {
      enabled: d.enabled !== false,
      square_mode: d.square_mode === 'strict' ? 'strict' : 'trial',
    };
  } catch (e) {
    return { enabled: true, square_mode: 'trial' };
  }
}

/** 批量换 tempURL（微信 getTempFileURL 每批上限 50；某批失败 → 该批单卡 photo=''） */
async function batchTempURL(fileIDs) {
  const map = new Map();
  const uniq = [...new Set(fileIDs)];
  for (let i = 0; i < uniq.length; i += 50) {
    const chunk = uniq.slice(i, i + 50);
    try {
      const r = await cloud.getTempFileURL({ fileList: chunk });
      for (const f of (r && r.fileList) || []) {
        if (f && f.fileID && f.tempFileURL) map.set(f.fileID, f.tempFileURL);
      }
    } catch (e) {
      /* 本批失败不拖整页 */
    }
  }
  return map;
}

exports.main = async (event) => {
  const t0 = Date.now();
  const openid = dbm.getOpenid();
  if (!openid) return dbm.toErrorResponse(new dbm.AppError('E_AUTH', '缺少调用者身份'));

  try {
    if (event.action !== 'list') {
      throw new dbm.AppError('E_INPUT', `未知 action: ${event.action}`);
    }
    const conf = await loadShareConfig();

    // ---- 国家筛选：'全球'/缺省 = 不过滤；否则必须两位大写国家码 ----
    let country = null;
    const cRaw = event.country;
    if (cRaw !== undefined && cRaw !== null && cRaw !== '' && cRaw !== '全球') {
      if (typeof cRaw !== 'string' || !/^[A-Z]{2}$/.test(cRaw)) {
        throw new dbm.AppError('E_INPUT', 'country 需为两位大写国家码或「全球」');
      }
      country = cRaw;
    }

    let page = Number.isFinite(event.page) ? Math.floor(event.page) : 0;
    if (page < 0) page = 0;
    if (page > 100) page = 100; // skip 上限保护

    const _ = cloud.database().command;
    const out = {
      ok: true,
      page,
      has_more: false,
      enabled: conf.enabled,
      square_mode: conf.square_mode,
      cards: [],
      my_cards: [],
      my_liked: [],
    };

    // ---- pass 卡列表（enabled=false 时不查，前端给占位页） ----
    if (conf.enabled) {
      let rows = [];
      try {
        const where = country ? { status: 'pass', country } : { status: 'pass' };
        const r = await dbm
          .collection('feeds')
          .where(where)
          .orderBy('created_at', 'desc')
          .skip(page * PAGE_SIZE)
          .limit(PAGE_SIZE + 1) // 多取 1 条判 has_more
          .get();
        rows = r.data || [];
      } catch (e) {
        rows = []; // 集合不存在（还没人晒过）→ 空广场
      }
      out.has_more = rows.length > PAGE_SIZE;
      out.cards = rows.slice(0, PAGE_SIZE);
    }

    // ---- 我的卡（pending/reject/down；enabled=false 也回——是本人数据不是广场内容） ----
    let mine = [];
    try {
      const r = await dbm
        .collection('feeds')
        .where({ _openid: openid, status: _.in(['pending', 'reject', 'down']) })
        .orderBy('created_at', 'desc')
        .limit(MY_CARDS_LIMIT)
        .get();
      mine = r.data || [];
    } catch (e) {
      mine = [];
    }

    // ---- 我的赞 ----
    let likedIds = [];
    try {
      const r = await dbm
        .collection('likes')
        .where({ _openid: openid })
        .orderBy('created_at', 'desc')
        .limit(MY_LIKED_LIMIT)
        .get();
      likedIds = (r.data || []).map((l) => l.feed_id).filter(Boolean);
    } catch (e) {
      likedIds = []; // 集合不存在（没赞过任何人）
    }
    const likedSet = new Set(likedIds);

    // ---- 批量换 tempURL（广场卡 + 我的卡一起换；失败的单卡 photo=''） ----
    const needUrl = [...out.cards, ...mine]
      .map((f) => f && f.share_fileID)
      .filter(Boolean);
    const urlMap = await batchTempURL(needUrl);

    // ---- 组装公开卡（publicFeedCard 剥 _openid/share_fileID；photo_url 在克隆上换 tempURL） ----
    out.cards = out.cards.map((f) => {
      const card = feedOps.publicFeedCard(
        Object.assign({}, f, { photo_url: urlMap.get(f.share_fileID) || '' }),
        likedSet.has(f._id)
      );
      if (f._openid === openid) card.mine = true; // 自己过审的卡在广场里也能认出来
      return card;
    });
    out.my_cards = mine.map((f) =>
      Object.assign(
        feedOps.publicFeedCard(
          Object.assign({}, f, { photo_url: urlMap.get(f.share_fileID) || '' }),
          likedSet.has(f._id)
        ),
        { mine: true, status: f.status, reject_reason: f.reject_reason || null }
      )
    );
    out.my_liked = likedIds;

    await dbm.logMetrics('feed_list', 'done', Date.now() - t0, true);
    return out;
  } catch (e) {
    await dbm.logMetrics('feed_list', 'done', Date.now() - t0, false);
    return dbm.toErrorResponse(e);
  }
};
