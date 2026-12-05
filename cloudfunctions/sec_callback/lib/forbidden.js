/**
 * forbidden.js —— 禁词门（M3 验收：扫描 0 漏过，含养生话术；v0.7 §12⑨ 增羞辱评判类）
 * 任何要发给用户的 AI 生成文案，必须先过 scan()；命中即拒发。
 * 流程：NFKC 归一化（全角→半角等兼容分解）→ 逐词扫描（词表含繁/简变体，
 * 因为 NFKC 不做繁→简映射，「治療」这类繁体写法靠变体表拦）。
 */
'use strict';

// 类别：medical=医疗疗效表述 / slimming=瘦身减肥承诺 / wellness=养生话术 / shame=羞辱评判类（v0.7 §12⑨ 文案去评判化）
const WORDS = [
  // ---- 医疗·疗效（含任务书点名词） ----
  { w: '治疗', cat: 'medical' },
  { w: '治療', cat: 'medical' }, // 繁体变体
  { w: '疗效', cat: 'medical' },
  { w: '療效', cat: 'medical' },
  { w: '治愈', cat: 'medical' },
  { w: '治癒', cat: 'medical' },
  { w: '痊愈', cat: 'medical' },
  { w: '根治', cat: 'medical' },
  { w: '包治', cat: 'medical' },
  { w: '治百病', cat: 'medical' },
  { w: '药到病除', cat: 'medical' },
  { w: '降三高', cat: 'medical' },
  { w: '降血糖', cat: 'medical' },
  { w: '降血压', cat: 'medical' },
  { w: '降血脂', cat: 'medical' },
  // ---- 瘦身·减肥承诺类 ----
  { w: '瘦身', cat: 'slimming' },
  { w: '减肥', cat: 'slimming' },
  { w: '燃脂', cat: 'slimming' },
  { w: '暴瘦', cat: 'slimming' },
  { w: '躺瘦', cat: 'slimming' },
  { w: '月瘦', cat: 'slimming' },
  { w: '天瘦', cat: 'slimming' },
  // ---- 养生话术（任务书点名） ----
  { w: '清热', cat: 'wellness' },
  { w: '清熱', cat: 'wellness' },
  { w: '祛湿', cat: 'wellness' },
  { w: '祛濕', cat: 'wellness' },
  { w: '降火', cat: 'wellness' },
  { w: '去火', cat: 'wellness' },
  { w: '解毒', cat: 'wellness' },
  { w: '排毒', cat: 'wellness' },
  // ---- 羞辱·评判（v0.7 §12⑨ · relax：超标/罪恶/作弊餐/失败/必须 + 英文 cheat/guilty） ----
  { w: '超标', cat: 'shame' },
  { w: '超標', cat: 'shame' }, // 繁体变体
  { w: '罪恶', cat: 'shame' },
  { w: '罪惡', cat: 'shame' }, // 繁体变体
  { w: '作弊餐', cat: 'shame' },
  { w: '作弊', cat: 'shame' }, // 单词形态（「作弊」简繁同形，一条即双覆盖）
  { w: '失败', cat: 'shame' },
  { w: '失敗', cat: 'shame' }, // 繁体变体
  { w: '必须', cat: 'shame' },
  { w: '必須', cat: 'shame' }, // 繁体变体
  { w: 'cheat', cat: 'shame' }, // 英文小写（scan 为 indexOf 匹配，原文小写即命中；大写变体不穷举）
  { w: 'guilty', cat: 'shame' },
];

/** NFKC 归一化：全角→半角、兼容字符合一 */
function normalize(text) {
  if (typeof text !== 'string') return '';
  return text.normalize('NFKC');
}

/**
 * scan(text) → violations[]
 * 每条：{word, index, category, excerpt} —— index/excerpt 基于归一化后文本。
 */
function scan(text) {
  const norm = normalize(text);
  const violations = [];
  if (!norm) return violations;
  for (const { w, cat } of WORDS) {
    let from = 0;
    let idx = norm.indexOf(w, from);
    while (idx !== -1) {
      violations.push({
        word: w,
        index: idx,
        category: cat,
        excerpt: norm.slice(Math.max(0, idx - 8), idx + w.length + 8),
      });
      from = idx + w.length;
      idx = norm.indexOf(w, from);
    }
  }
  violations.sort((a, b) => a.index - b.index);
  return violations;
}

/** 便捷判断：是否干净（0 违规） */
function isClean(text) {
  return scan(text).length === 0;
}

module.exports = { scan, isClean, normalize, WORDS };
