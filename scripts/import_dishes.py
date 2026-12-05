#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
import_dishes.py — 小食光 M0 · foodwake 菜品草稿（dishes_draft.json）

输入：data/raw/foodwake/food-table.json
      ⚠ 实测该文件是 NDJSON（每行一个 JSON 对象，共 1643 行），并非单一 JSON 数组；
        任务书里写的 "data.json" 在仓库中实际叫 food-table.json——运行时已自适应两种形态。
输出：data/dist/dishes_draft.json

字段口径（施工图 §03：foodwake 1643 → 人工筛选 top 300-500 菜品库）：
- dish：菜名/食名（foodwake name）；
- per100g：每 100g 营养（foodwake 全表即 per100g 口径；"每份"口径后续由 portions.json 折算）；
- is_dish_candidate：关键词启发式（任务书指定：炒/烧/煲/汤/饭/面/饺子/包子/盖浇），
  命中任一即 True，并记录命中词——这是草稿筛选线索，不是终判，人工复核后入库。

清洗纪律：
- info 值形如 "37千卡"/"1.5克"/"25毫克"/"1.2微克"；缺值形态是"只剩单位"（如 "克"/"毫克"）→ null；
- 不四舍五入；解析不出数值 → null（不猜）。

QC 打印：总数 / 候选数 / 非候选数 / 候选词命中分布 / 重名计数（只报不删）。
"""

import json
import os
import re
import sys
from collections import Counter

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data", "raw", "foodwake", "food-table.json")
DIST = os.path.join(ROOT, "data", "dist")

# 任务书指定的候选关键词（不擅自增删）
CANDIDATE_KEYWORDS = ["炒", "烧", "煲", "汤", "饭", "面", "饺子", "包子", "盖浇"]

# info 中文名 → 输出字段（M0 草稿取主宏量+关键矿物，全量字段留原始 JSON 可后补）
NUTRIENT_MAP = {
    "能量": ("energy_kcal", "千卡"),
    "蛋白质": ("protein_g", "克"),
    "脂肪": ("fat_g", "克"),
    "碳水化合物": ("cho_g", "克"),
    "粗纤维": ("fiber_g", "克"),
    "胆固醇": ("cholesterol_mg", "毫克"),
    "钠": ("na_mg", "毫克"),
    "钙": ("ca_mg", "毫克"),
    "镁": ("mg_mg", "毫克"),
    "钾": ("k_mg", "毫克"),
    "磷": ("p_mg", "毫克"),
    "铁": ("fe_mg", "毫克"),
    "锌": ("zn_mg", "毫克"),
    "硒": ("se_ug", "微克"),
    "维生素C": ("vitaminc_mg", "毫克"),
}

VAL_RE = re.compile(r"^(\d+(?:\.\d+)?)\s*(千卡|克|毫克|微克|%)\s*$")


def parse_val(raw):
    """'37千卡'→37.0；'克'(缺值)→None；异常→None。单位与映射不符时以解析值为准并留痕由 QC 报。"""
    if not isinstance(raw, str):
        return None
    m = VAL_RE.match(raw.strip())
    return float(m.group(1)) if m else None


def load_ndjson_or_json(path):
    """自适应：先按整文件 JSON 读，失败则按 NDJSON 逐行读。"""
    text = open(path, encoding="utf-8").read()
    try:
        v = json.loads(text)
        return v if isinstance(v, list) else [v]
    except json.JSONDecodeError:
        out = []
        for i, ln in enumerate(text.splitlines(), 1):
            ln = ln.strip()
            if not ln:
                continue
            out.append((i, json.loads(ln)))
        return out


def main():
    if not os.path.exists(SRC):
        print(f"[缺数据] {SRC} 不存在——先跑 scripts/fetch_data.py")
        return 1
    os.makedirs(DIST, exist_ok=True)

    records = load_ndjson_or_json(SRC)
    # 统一成 (行号, dict)；整文件 JSON 形态时行号置 0
    if records and isinstance(records[0], dict):
        records = [(0, r) for r in records]
    print(f"schema 探索: {len(records)} 条（形态：{'NDJSON 每行一对象' if records[0][0] else '单一 JSON 数组'}）")
    sample_keys = Counter()
    for _, r in records:
        sample_keys.update(r.keys())
    print(f"            键频次: {sample_keys.most_common(8)}")

    dishes, unit_mismatch = [], Counter()
    for ln, r in records:
        info = r.get("info") or {}
        per100g = {}
        for cn, (field, expect_unit) in NUTRIENT_MAP.items():
            val = parse_val(info.get(cn, ""))
            per100g[field] = val
            raw = (info.get(cn) or "").strip()
            m = VAL_RE.match(raw)
            if m and m.group(2) != expect_unit:
                unit_mismatch[f"{cn}:{m.group(2)}"] += 1
        name = (r.get("name") or "").strip()
        hits = [kw for kw in CANDIDATE_KEYWORDS if kw in name]
        rec = {
            "dish": name,
            "type": r.get("type"),
            "per100g": per100g,
            "basis": "per100g",
            "is_dish_candidate": bool(hits),
        }
        if hits:
            rec["candidate_keywords"] = hits
        oid = (r.get("_id") or {}).get("$oid")
        if oid:
            rec["source_id"] = oid
        if r.get("url"):
            rec["source_url"] = r["url"]
        dishes.append(rec)

    # ---- QC ----
    cand = [d for d in dishes if d["is_dish_candidate"]]
    non = [d for d in dishes if not d["is_dish_candidate"]]
    kw_dist = Counter(kw for d in cand for kw in d["candidate_keywords"])
    name_dup = {n: c for n, c in Counter(d["dish"] for d in dishes).items() if c > 1}
    null_energy = sum(1 for d in dishes if d["per100g"]["energy_kcal"] is None)

    print("—" * 48)
    print(f"[QC] 总数 {len(dishes)}（预期 1643）/ 候选 {len(cand)} / 非候选 {len(non)}")
    print(f"[QC] 候选词命中分布: {dict(kw_dist.most_common())}")
    print(f"[QC] 能量 null: {null_energy} 条；重名: {len(name_dup)} 组（只报不删）{list(name_dup)[:5]}")
    if unit_mismatch:
        print(f"[QC] 单位与映射不符(以解析值为准): {dict(unit_mismatch)}")

    out = {
        "_meta": {
            "version": "draft-1",
            "source": "LuckyHookin/foodwake · food-table.json（foodwake.com 食物营养数据社区抓取；NDJSON 1643 行）",
            "note": "is_dish_candidate 为关键词草稿筛选（炒/烧/煲/汤/饭/面/饺子/包子/盖浇），非终判；人工筛选 top 300-500 后入正式菜品库",
            "clean_policy": "缺值(仅剩单位)→null；不四舍五入；per100g 口径，每份口径由 portions.json 折算",
            "count": len(dishes),
            "candidate_count": len(cand),
        },
        "dishes": dishes,
    }
    path = os.path.join(DIST, "dishes_draft.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False)
    print(f"dishes_draft.json -> {len(dishes)} 条（候选 {len(cand)}），落盘 {path}")
    print("[下一步·人工] 按候选词+type 复筛 300-500 条成正式菜品库；纯食材条目归 foods 侧")
    return 0


if __name__ == "__main__":
    sys.exit(main())
