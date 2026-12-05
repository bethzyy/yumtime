#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
import_foods.py — 小食光 M0 · 成分表落库（foods.json + foods_sample30.json）

输入：data/raw/sanotsu-cfcd6/food_composition_full.csv
      （Sanotsu《中国食物成分表 第 6 版》增强版全量 CSV，1677 条 × 36 列）
输出：data/dist/foods.json          —— [{code,name,name_en,category,edible,per100g:{...}}]
      data/dist/foods_sample30.json —— seed=42 确定性抽样 30 条（供人工对官方平台抽查）

清洗纪律（施工图 §07）：
- "Tr"/"—"/""/"un" → null（不猜零，不猜均值）；
- 原书估计值（带尾星号，如 "899*"）→ 剥离星号取数值，QC 计数留痕；
- 不做四舍五入：数值按原样入 JSON；
- QC：总条数 / foodCode 去重 / 能量合理区间 0<energy≤900 越界计数（只报不删）。

验收：总条数 ~1677；抽 30 条与 nlc.chinanutri.cn/中国食物成分表(PDF) 人工比对。
"""

import csv
import json
import os
import random
import re
import sys
from collections import Counter

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW_CSV = os.path.join(ROOT, "data", "raw", "sanotsu-cfcd6", "food_composition_full.csv")
DIST = os.path.join(ROOT, "data", "dist")

# 运行时 schema 探索（不硬编码信任）：期望列名 → 输出字段
# 数值列统一 per100g；单位后缀 mg/ug(kcal/kJ 除外) 直接编码在字段名里
COLUMN_MAP = {
    "energyKCal": "energy_kcal",
    "energyKJ": "energy_kj",
    "protein": "protein_g",
    "fat": "fat_g",
    "CHO": "cho_g",
    "dietaryFiber": "fiber_g",
    "cholesterol": "cholesterol_mg",
    "ash": "ash_g",
    "water": "water_g",
    "vitaminA": "vitamina_ugre",
    "carotene": "carotene_ug",
    "retinol": "retinol_ug",
    "thiamin": "thiamin_mg",
    "riboflavin": "riboflavin_mg",
    "niacin": "niacin_mg",
    "vitaminC": "vitaminc_mg",
    "vitaminETotal": "vitamine_mg",
    "Ca": "ca_mg",
    "P": "p_mg",
    "K": "k_mg",
    "Na": "na_mg",
    "Mg": "mg_mg",
    "Fe": "fe_mg",
    "Zn": "zn_mg",
    "Se": "se_ug",
    "Cu": "cu_mg",
    "Mn": "mn_mg",
}

NULL_TOKENS = {"", "-", "—", "–", "Tr", "tr", "un", "N/A", "NA"}
NUM_RE = re.compile(r"^-?\d+(?:\.\d+)?$")


def parse_num(raw):
    """'899*'→899(估计值)；'Tr'/'—'/''→None；非法→None 并计异常。"""
    v = (raw or "").strip()
    if v in NULL_TOKENS:
        return None, "null"
    estimated = v.endswith("*")
    if estimated:
        v = v[:-1].strip()
    if not NUM_RE.match(v):
        return None, "bad"
    return float(v), ("estimated" if estimated else "ok")


def main():
    if not os.path.exists(RAW_CSV):
        print(f"[缺数据] {RAW_CSV} 不存在——先跑 scripts/fetch_data.py")
        return 1
    os.makedirs(DIST, exist_ok=True)

    with open(RAW_CSV, encoding="utf-8-sig") as f:
        rows = list(csv.reader(f))
    header, data = rows[0], rows[1:]

    # 运行时 schema 校验：期望列一个不能少（列序可能变，按名取）
    idx = {h: i for i, h in enumerate(header)}
    missing = [c for c in ["foodCode", "foodName", "englishName", "category"] + list(COLUMN_MAP) if c not in idx]
    if missing:
        print(f"[schema 变更] 缺列: {missing}——请人工核对 CSV 表头: {header}")
        return 1
    print(f"schema 探索: {len(header)} 列，期望列全部就位；数据 {len(data)} 行")

    foods, stat = [], Counter()
    for r in data:
        if len(r) != len(header):
            stat["行宽异常"] += 1
            continue
        per100g = {}
        for col, field in COLUMN_MAP.items():
            val, kind = parse_num(r[idx[col]])
            stat[kind] += 1
            per100g[field] = val
        rec = {
            "code": r[idx["foodCode"]].strip(),
            "name": r[idx["foodName"]].strip(),
            "name_en": r[idx["englishName"]].strip() or None,
            "category": r[idx["category"]].strip(),
            "edible_pct": (lambda v: float(v) if NUM_RE.match((v or "").strip()) else None)(r[idx.get("edible", -1)] if "edible" in idx else ""),
            "per100g": per100g,
        }
        if "remark" in idx and r[idx["remark"]].strip():
            rec["remark"] = r[idx["remark"]].strip()
        foods.append(rec)

    # ---- QC（只报不删） ----
    codes = [f["code"] for f in foods]
    dup = {c: n for c, n in Counter(codes).items() if n > 1}
    energies = [(f["code"], f["name"], f["per100g"]["energy_kcal"]) for f in foods]
    null_energy = [e for e in energies if e[2] is None]
    out_of_range = [e for e in energies if e[2] is not None and not (0 < e[2] <= 900)]
    near_limit = [e for e in energies if e[2] is not None and 890 < e[2] <= 900]

    print("—" * 48)
    print(f"[QC] 总条数: {len(foods)}（预期 ~1677）")
    print(f"[QC] foodCode 重复: {len(dup)} 组 {'PASS' if not dup else sorted(dup)[:5]}")
    print(f"[QC] 能量 null: {len(null_energy)} 条；越界(≤0 或 >900): {len(out_of_range)} 条；贴上限(890,900]: {len(near_limit)} 条（多为油脂，只报不删）")
    print(f"[QC] 数值清洗: null 化 {stat['null']} 格 / 估计值(*) {stat['estimated']} 格 / 非法值 {stat['bad']} 格 / 行宽异常 {stat['行宽异常']} 行")

    # ---- 落盘 foods.json ----
    out = {
        "_meta": {
            "version": "draft-1",
            "source": "Sanotsu/china-food-composition-data · food_composition_full.csv（《中国食物成分表第6版》社区数字化，增强版）",
            "clean_policy": "Tr/—/空/un→null；尾星号估计值剥离星号取值；无四舍五入；per100g 单位编码在字段名（g/mg/ug/kcal/kJ）",
            "count": len(foods),
        },
        "foods": foods,
    }
    path = os.path.join(DIST, "foods.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False)
    print(f"foods.json -> {len(foods)} 条，落盘 {path}")

    # ---- seed=42 抽样 30 条 ----
    sample = random.Random(42).sample(foods, 30)
    spath = os.path.join(DIST, "foods_sample30.json")
    with open(spath, "w", encoding="utf-8") as f:
        json.dump({"_meta": {"seed": 42, "n": 30, "purpose": "人工抽查：逐条与 nlc.chinanutri.cn 中国食物成分查询平台比对"},
                   "sample": sample}, f, ensure_ascii=False, indent=2)
    print(f"foods_sample30.json -> 30 条（seed=42，可复现），落盘 {spath}")
    print("[下一步·人工] 30 条抽样对照官方平台，误差>10% 的字段回填修正口径")

    return 0 if not dup and len(foods) > 1500 else 1


if __name__ == "__main__":
    sys.exit(main())
