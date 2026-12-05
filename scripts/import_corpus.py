#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
import_corpus.py — 小食光 M0 · 食养语料入库（kb_corpus.json）

输入：data/manual/corpus_input.csv —— 五字段：id,content,source,category,tags
      （content 含逗号属正常，务必用标准 csv 引号规则；tags 用 | 分隔多标签）
输出：data/dist/kb_corpus.json

纪律（施工图 §03/§07）：
- 五字段校验：任一为空 → 打印行号跳过（不猜、不补）；
- id 重复 → 保留首条、打印冲突行号；
- 出处（source）必填且必须可回溯——【不编造】任何功效表述；
- 若 corpus_input.csv 不存在：生成含 3 条克制示例的起步文件（占位条目自我声明为占位），
  并照常产出 kb_corpus.json（M0 索引壳口径，正式 52 条食养语料后补）。

验收：kb_corpus 每条五字段、出处 100% 可回溯；示例不捏造功效。
"""

import csv
import json
import os
import sys
from collections import Counter

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MANUAL = os.path.join(ROOT, "data", "manual")
INPUT_CSV = os.path.join(MANUAL, "corpus_input.csv")
EXAMPLE_CSV = os.path.join(MANUAL, "corpus_input.example.csv")
DIST = os.path.join(ROOT, "data", "dist")

FIELDS = ["id", "content", "source", "category", "tags"]

# 3 条克制示例：①真实指南的原则性转述（不引申、不细化数值）；②③占位自声明。
EXAMPLE_ROWS = [
    {
        "id": "snss-ztnss-2023-p01",
        "content": "食养原则（转述）：食物多样，限制精制糖及含糖饮料摄入；规律进餐，定时定量。",
        "source": "《成人糖尿病食养指南（2023年版）》原则章节转述（国家卫生健康委办公厅发布）",
        "category": "食养指南原则",
        "tags": "糖尿病|原则|转述",
    },
    {
        "id": "snss-sy52-placeholder",
        "content": "（占位）食养语料 52 条正式录入位：本条为占位条目，不含任何营养/功效表述，正式内容待人工按出处录入。",
        "source": "占位（待人工录入，须附可回溯出处）",
        "category": "食养语料",
        "tags": "占位",
    },
    {
        "id": "snss-jq24-placeholder",
        "content": "（占位）二十四节气通用食养条目录入位：本条为占位条目，不含任何功效表述，正式内容待人工按出处录入。",
        "source": "占位（待人工录入，须附可回溯出处）",
        "category": "节气通用",
        "tags": "占位",
    },
]


def write_csv(path, rows):
    with open(path, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        for r in rows:
            w.writerow(r)


def main():
    os.makedirs(MANUAL, exist_ok=True)
    os.makedirs(DIST, exist_ok=True)

    # 示例 CSV 永远刷新（克制的 3 条）
    write_csv(EXAMPLE_CSV, EXAMPLE_ROWS)
    print(f"示例语料 -> {EXAMPLE_CSV}（3 条：1 条指南原则转述 + 2 条占位自声明）")

    # 起步：主输入不存在则用示例文件复制一份（占位条目自我声明，不算编造）
    if not os.path.exists(INPUT_CSV):
        write_csv(INPUT_CSV, EXAMPLE_ROWS)
        print(f"[起步] corpus_input.csv 不存在，已用示例生成 -> {INPUT_CSV}")
        print("       （正式 52 条食养语料请人工按出处录入后重跑本脚本，幂等）")

    corpus, skipped, seen = [], [], set()
    with open(INPUT_CSV, encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        hdr = reader.fieldnames or []
        missing_cols = [c for c in FIELDS if c not in hdr]
        if missing_cols:
            print(f"[列缺失] 表头 {hdr} 缺 {missing_cols}——请按五字段模板修正后重跑")
            return 1
        for ln, row in enumerate(reader, start=2):  # +1 表头
            empty = [c for c in FIELDS if not (row.get(c) or "").strip()]
            if empty:
                print(f"[跳过] 第 {ln} 行：字段为空 {empty}（id={row.get('id', '')!r}）")
                skipped.append((ln, empty))
                continue
            rid = row["id"].strip()
            if rid in seen:
                print(f"[跳过] 第 {ln} 行：id 重复 {rid!r}（保留首条）")
                skipped.append((ln, ["dup_id"]))
                continue
            seen.add(rid)
            corpus.append({
                "id": rid,
                "content": row["content"].strip(),
                "source": row["source"].strip(),
                "category": row["category"].strip(),
                "tags": [t.strip() for t in row["tags"].split("|") if t.strip()],
            })

    out = {
        "_meta": {
            "version": "draft-1",
            "generated_by": "scripts/import_corpus.py",
            "rule": "五字段（id,content,source,category,tags）；出处必填可回溯；不编造功效表述",
            "count": len(corpus),
            "skipped": len(skipped),
            "note": "占位条目为 M0 索引壳；正式 52 条食养语料由人工按出处录入 corpus_input.csv 后重跑",
        },
        "corpus": corpus,
    }
    path = os.path.join(DIST, "kb_corpus.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)

    cats = Counter(c["category"] for c in corpus)
    print("—" * 48)
    print(f"[QC] 入库 {len(corpus)} 条 / 跳过 {len(skipped)} 行")
    for cat, n in cats.most_common():
        print(f"      {cat}: {n}")
    print(f"kb_corpus.json -> {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
