/**
 * publish —— 晒这餐（v0.6 分享平台 · 契约 §5 publish）
 * IN  {action:'publish', meal_id, note?}   note ≤30 字可选，禁词门同源（feed_ops.validateNote）
 * OUT {ok, feed:{feed_id, status, reject_reason?}}
 *   status: 'pending'（mediaCheckAsync 回执等待中）/ 'pass'（trial 降级放行）/ 'reject'
 *   reject_reason: 'phash' | 'ai' | 'sec'（前端映射 share.gate.* 文案）
 * 流程：归属+canShareMeal → 幂等(feeds _openid+meal_id 未撤回) → config share 总开关
 *   → nickname 缺则 genNickname 落档 → 下载原图 → jimp 1080px q80 分享版 → 上传 shares/<openid>/<ts>.jpg
 *   → dHash 指纹 + 近 200 条 pass 查重(≤10 判搬运) → AI 实拍鉴别(GLM-4V 判别式)
 *   → msgSecCheck(note 有内容时) + mediaCheckAsync(分享版 tempURL)
 *   → flow.decideStatus 出终态（trial 降级写 ops_log share_sec_trial 审计）
 * 设计口径：实拍门三重=入库溯源(主)+AI 检测+pHash 查重(兜底)；存疑不进广场只自见可申诉
 *   —— reject 卡保留分享版与原因，本人可见、可撤（feed_op withdraw）。
 * 错误码：E_AUTH / E_INPUT（msg=gate.* 码）/ E_DB / E_INTERNAL。
 */
'use strict';

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const Jimp = require('jimp'); // 锁 0.x（package.json ^0.22.12）：1.x 改了 API（read/quality 签名变了）

const dbm = require('./lib/db');
const feedOps = require('./lib/feed_ops');
const flow = require('./flow');
const aiCheck = require('./ai_check');

const PHASH_SCAN_LIMIT = 200; // 近 200 条 pass 卡参与查重
const SHARE_MAX_EDGE = 1080; // 分享版最长边（设计 §02+：现场生成的展示规格）

// config 集合读取当前大脑（与 identify 同款：切模型=改一条配置不发版；读不到回落 env/echo）
async function getActiveBrainName() {
  try {
    const res = await dbm.collection('config').doc('brains').get();
    return (res && res.data && res.data.active) || undefined;
  } catch (e) {
    return undefined; // 集合不存在/未初始化 → brain 回落 BRAIN_PROVIDER（默认 echo mock）
  }
}

// config 集合读取分享开关（读集合必须 try/catch——集合/文档可能不存在；契约 §2：缺省 enabled+trial）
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

async function writeOpsLog(entry) {
  try {
    await dbm.collection('ops_log').add({ data: Object.assign({ ran_at: Date.now() }, entry) });
  } catch (e) {
    /* 审计失败不阻断主流程 */
  }
}

exports.main = async (event) => {
  const t0 = Date.now();
  const openid = dbm.getOpenid();
  if (!openid) return dbm.toErrorResponse(new dbm.AppError('E_AUTH', '缺少调用者身份'));

  try {
    if (event.action !== 'publish') {
      throw new dbm.AppError('E_INPUT', `未知 action: ${event.action}`);
    }
    const mealId = typeof event.meal_id === 'string' ? event.meal_id.trim() : '';
    if (!mealId) throw new dbm.AppError('E_INPUT', 'meal_id 必填');

    // ---- 1. 一句话校验（≤30 字 + 禁词门；msg 直接给 gate 码，前端 i18n 映射） ----
    const noteCheck = feedOps.validateNote(event.note);
    if (!noteCheck.ok) throw new dbm.AppError('E_INPUT', noteCheck.code);

    // ---- 2. 餐归属 + canShareMeal（48h 内 & status='ok' & 原图在世 & 有菜名） ----
    let meal = null;
    try {
      meal = (await dbm.collection('meals').doc(mealId).get()).data;
    } catch (e) {
      meal = null; // doc 不存在会抛
    }
    if (!meal) throw new dbm.AppError('E_DB', '记录不存在');
    if (meal._openid !== openid) throw new dbm.AppError('E_AUTH', '无权访问他人数据');

    let items = [];
    try {
      const r = await dbm.collection('meal_items').where({ meal_id: mealId }).limit(20).get();
      items = r.data || [];
    } catch (e) {
      items = []; // 集合不存在会抛——canShareMeal 的 gate.items 会拦
    }
    const gate = feedOps.canShareMeal(Object.assign({}, meal, { items }), Date.now());
    if (!gate.ok) throw new dbm.AppError('E_INPUT', gate.code);

    // ---- 3. 幂等：同餐已有未撤回卡 → gate.dup（复合索引 {_openid+meal_id} 对齐） ----
    const _ = cloud.database().command;
    const dupWhere = flow.dupFilter(openid, mealId); // {openid+meal_id}，status 排除条件在这补
    if (!dupWhere) throw new dbm.AppError('E_INPUT', 'meal_id 必填');
    try {
      const dup = await dbm
        .collection('feeds')
        .where(Object.assign({ status: _.neq('withdrawn') }, dupWhere))
        .limit(1)
        .get();
      if ((dup.data || []).length) throw new dbm.AppError('E_INPUT', 'gate.dup');
    } catch (e) {
      if (e instanceof dbm.AppError) throw e;
      /* feeds 集合还没建（首条卡）→ 视为无重复 */
    }

    // ---- 4. 分享总开关 + 广场模式 ----
    const conf = await loadShareConfig();
    if (!conf.enabled) throw new dbm.AppError('E_INPUT', 'gate.off');

    // ---- 5. 昵称缺则生成落档（广场快照用；country/city 同为发布时快照，没设置就空串） ----
    let user = await dbm.getOwnDoc('users', openid);
    let nickname = (user && user.nickname) || '';
    if (!nickname) {
      nickname = feedOps.genNickname(openid); // 种子=openid：可复现，用户不改就稳定
      if (user && user._id) {
        await dbm.collection('users').doc(user._id).update({
          data: { nickname, updated_at: Date.now() },
        });
      } else {
        await dbm.collection('users').add({
          data: {
            _openid: openid, nickname, lang: 'zh', consent: {},
            created_at: Date.now(), updated_at: Date.now(),
          },
        });
      }
    }
    const country = (user && user.country) || '';
    const city = (user && user.city) || '';

    // ---- 6. 下载原图 → 分享版（最长边 1080 · q80 · JPEG） ----
    const dl = await cloud.downloadFile({ fileID: meal.photo_fileID });
    if (!dl || !dl.fileContent || !dl.fileContent.length) {
      throw new dbm.AppError('E_DB', '原图读取失败');
    }
    const img = await Jimp.read(dl.fileContent);
    if (img.bitmap.width > SHARE_MAX_EDGE || img.bitmap.height > SHARE_MAX_EDGE) {
      img.resize(SHARE_MAX_EDGE, Jimp.AUTO); // 保比例缩到最长边 1080
    }
    img.quality(80);
    const jpegBuf = await img.getBufferAsync(Jimp.MIME_JPEG);

    // ---- 7. dHash 指纹（9×8 灰度差分；从分享版 bitmap 算，和查重库同源） ----
    const hashImg = img.clone().resize(9, 8);
    const gray = flow.grayFromRGBA(hashImg.bitmap.data, 9, 8);
    const phash = feedOps.dHashPixels(gray, 9, 8);

    // ---- 8. 上传分享版 ----
    const ts = Date.now();
    const cloudPath = flow.sharePath(openid, ts);
    const up = await cloud.uploadFile({ cloudPath, fileContent: jpegBuf });
    const shareFileID = up.fileID;

    const baseDoc = {
      _openid: openid,
      meal_id: mealId,
      meal_ts: meal.ts,
      dish_names: items.map((it) => it.dish).filter(Boolean).slice(0, 6), // 发布时快照
      note: noteCheck.note,
      share_fileID: shareFileID,
      phash: phash || null,
      country,
      city,
      nickname,
      likes: 0,
      sec_trace_id: null,
      created_at: ts,
      updated_at: ts,
    };

    // ---- 9. pHash 查重（近 200 条 pass；≤10 判搬运 → reject 'phash'，卡保留可申诉可撤） ----
    let recent = [];
    try {
      const r = await dbm
        .collection('feeds')
        .where({ status: 'pass' })
        .orderBy('created_at', 'desc')
        .limit(PHASH_SCAN_LIMIT)
        .get();
      recent = r.data || [];
    } catch (e) {
      recent = []; // 集合不存在/查询失败 → 查重这重先放行（AI 门还守着）
    }
    const dup = flow.phashGate(phash, recent);
    if (dup.dup) {
      const added = await dbm
        .collection('feeds')
        .add({ data: Object.assign({}, baseDoc, { status: 'reject', reject_reason: 'phash' }) });
      await writeOpsLog({
        action: 'share_phash_reject', openid, feed_id: added._id,
        detail: { phash, of: dup.of || null },
      });
      await dbm.logMetrics('publish', 'phash_reject', Date.now() - t0, true);
      return { ok: true, feed: { feed_id: added._id, status: 'reject', reject_reason: 'phash' } };
    }

    // ---- 10. AI 实拍鉴别（原图全画质喂 GLM-4V；失败/超时交 decideStatus 走 trial/strict） ----
    let ai = { verdict: null, error: 'not run' };
    try {
      await dbm.ensureBrainKey(); // 环境变量优先，缺则回落 config/secrets
      ai = await aiCheck.checkRealPhoto(dl.fileContent.toString('base64'), {
        getActiveProviderName: getActiveBrainName,
      });
    } catch (e) {
      ai = { verdict: null, error: String((e && e.message) || e).slice(0, 200) };
    }

    // ---- 11. msgSecCheck（note 有内容时）+ mediaCheckAsync（分享版 tempURL） ----
    let msgSec = 'skip';
    let msgSecDetail = null;
    if (noteCheck.note) {
      try {
        const res = await cloud.openapi.security.msgSecCheck({
          openid, scene: 2, version: 2, content: noteCheck.note, // scene 2=评论类文本
        });
        const suggest = res && res.result && res.result.suggest;
        msgSec = suggest && suggest !== 'pass' ? 'risky' : 'pass';
        msgSecDetail = suggest || null;
      } catch (e) {
        // 个人主体没权限/没配置/参数错 —— 是「API 不可用」不是「内容违规」，交 decideStatus 降级
        msgSec = 'api_error';
        msgSecDetail = String((e && e.message) || e).slice(0, 200);
      }
    }

    let media = { ok: false, error: 'not run' };
    try {
      const tmp = await cloud.getTempFileURL({ fileList: [shareFileID] });
      const url = tmp && tmp.fileList && tmp.fileList[0] && tmp.fileList[0].tempFileURL;
      if (!url) throw new Error('getTempFileURL 未返回 tempFileURL');
      const res = await cloud.openapi.security.mediaCheckAsync({
        media_url: url, media_type: 2, version: 2, scene: 1, openid, // media_type 2=图片
      });
      const trace =
        res && (res.trace_id || res.traceId || (res.result && (res.result.trace_id || res.result.traceId)));
      if (!trace) throw new Error('mediaCheckAsync 未返回 trace_id');
      media = { ok: true, trace_id: trace };
    } catch (e) {
      media = { ok: false, error: String((e && e.message) || e).slice(0, 200) };
    }

    // ---- 12. 终态决策（纯函数 flow.decideStatus）+ 落库 ----
    const decision = flow.decideStatus({ ai, msgSec, media }, conf.square_mode);
    const added = await dbm.collection('feeds').add({
      data: Object.assign({}, baseDoc, {
        status: decision.status,
        reject_reason: decision.reject_reason,
        sec_trace_id: decision.sec_trace_id,
      }),
    });

    // trial 降级审计：API 不可用被放行的每一单都要可追责（契约 §2 share 文档注释）
    if (decision.audits && decision.audits.length) {
      await writeOpsLog({
        action: 'share_sec_trial',
        openid,
        feed_id: added._id,
        detail: {
          audits: decision.audits,
          status: decision.status,
          ai_verdict: ai.verdict || null,
          ai_error: ai.error || null,
          msg_sec: msgSec,
          msg_sec_detail: msgSecDetail,
          media_error: media.ok ? null : media.error,
        },
      });
    }

    await dbm.logMetrics('publish', 'done', Date.now() - t0, true);
    return {
      ok: true,
      feed: {
        feed_id: added._id,
        status: decision.status,
        reject_reason: decision.reject_reason || undefined,
      },
    };
  } catch (e) {
    await dbm.logMetrics('publish', 'done', Date.now() - t0, false);
    return dbm.toErrorResponse(e);
  }
};
