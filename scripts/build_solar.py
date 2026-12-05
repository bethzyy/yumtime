#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_solar.py — 小食光 M0 · 二十四节气 × 气候区知识库索引壳（kb_solar.json）

生成 data/dist/kb_solar.json：
- 24 节气 × 5 个简化气候区（东北/华北/江南/华南/西南）的条目索引壳：
  每格只有 entry_ids:[] ——【条目后补，不硬凑】（施工图 §03/§07：索引先行）。
- 附 2026–2027 两年节气交节时间表（北京时间 UTC+8），带 source/precision 标注。

日期口径（已交叉核实，见下方 SOURCES）：
- 2026：香港天文台官方《二零二六年二十四节气》表（天文资料依英国皇家航海曆書局
  及美国海军天文气象局数据计算），已与年际漂移规律（平年 +~5h50m）互验。
- 2027：紫金山天文台口径（历书年表转引），抽验 立秋/处暑/霜降/冬至 与 2026 年
  漂移一致（约 +5h51m），判定可信。
- 验收硬指标：霜降 2026 = 10 月 23 日（17:38）——脚本内置断言自检。

验收（施工图 §07）：索引壳完整（24×5=120 格）；霜降 2026-10-23 正确；不编造条目。
"""

import json
import os
import sys

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "data", "dist")

TERMS = [
    "立春", "雨水", "惊蛰", "春分", "清明", "谷雨",
    "立夏", "小满", "芒种", "夏至", "小暑", "大暑",
    "立秋", "处暑", "白露", "秋分", "寒露", "霜降",
    "立冬", "小雪", "大雪", "冬至", "小寒", "大寒",
]

ZONES = ["东北", "华北", "江南", "华南", "西南"]

# 2026 年节气交节时刻（北京时间 UTC+8）
# 来源：香港天文台《二零二六年二十四节气》官方表。
SOLAR_2026 = {
    "小寒":  "2026-01-05 16:23",
    "大寒":  "2026-01-20 09:45",
    "立春":  "2026-02-04 04:02",
    "雨水":  "2026-02-18 23:52",
    "惊蛰":  "2026-03-05 21:59",
    "春分":  "2026-03-20 22:46",
    "清明":  "2026-04-05 02:40",
    "谷雨":  "2026-04-20 09:39",
    "立夏":  "2026-05-05 19:49",
    "小满":  "2026-05-21 08:37",
    "芒种":  "2026-06-05 23:48",
    "夏至":  "2026-06-21 16:25",
    "小暑":  "2026-07-07 09:57",
    "大暑":  "2026-07-23 03:13",
    "立秋":  "2026-08-07 19:43",
    "处暑":  "2026-08-23 10:19",
    "白露":  "2026-09-07 22:41",
    "秋分":  "2026-09-23 08:05",
    "寒露":  "2026-10-08 14:29",
    "霜降":  "2026-10-23 17:38",
    "立冬":  "2026-11-07 17:52",
    "小雪":  "2026-11-22 15:23",
    "大雪":  "2026-12-07 10:53",
    "冬至":  "2026-12-22 04:50",
}

# 2027 年节气交节时刻（北京时间 UTC+8）
# 来源：紫金山天文台历书口径（历书年表转引），已抽验年际漂移一致性。
SOLAR_2027 = {
    "小寒":  "2027-01-05 22:14",
    "大寒":  "2027-01-20 15:36",
    "立春":  "2027-02-04 09:46",
    "雨水":  "2027-02-19 05:33",
    "惊蛰":  "2027-03-06 03:39",
    "春分":  "2027-03-21 04:24",
    "清明":  "2027-04-05 08:17",
    "谷雨":  "2027-04-20 15:17",
    "立夏":  "2027-05-06 01:24",
    "小满":  "2027-05-21 14:17",
    "芒种":  "2027-06-06 05:25",
    "夏至":  "2027-06-21 22:10",
    "小暑":  "2027-07-07 15:36",
    "大暑":  "2027-07-23 09:04",
    "立秋":  "2027-08-08 01:26",
    "处暑":  "2027-08-23 16:13",
    "白露":  "2027-09-08 04:28",
    "秋分":  "2027-09-23 14:01",
    "寒露":  "2027-10-08 20:16",
    "霜降":  "2027-10-23 23:32",
    "立冬":  "2027-11-07 23:38",
    "小雪":  "2027-11-22 21:15",
    "大雪":  "2027-12-07 16:37",
    "冬至":  "2027-12-22 10:41",
}

SOURCES = {
    "2026": {
        "source": "香港天文台《二零二六年二十四节气》官方表",
        "url": "https://www.hko.gov.hk/tc/gts/astronomy/Solar_Term_2026c.htm",
        "note": "天文资料根据英国皇家航海曆書局及美国海军天文气象局数据计算；时刻为北京时间（UTC+8）。",
        "precision": "分（分钟级）",
    },
    "2027": {
        "source": "紫金山天文台历书口径（历书年表转引，多源交叉）",
        "url": "https://www.huangli123.net/zhishi/2027jieqi.html",
        "note": "2027 年官方年历尚未公开发布期，采用紫金山天文台历书口径转引表；已抽验 立秋/处暑/霜降/冬至 与 2026 年年际漂移（约 +5h51m/平年）一致。",
        "precision": "分（分钟级，转引，上线前建议再对一次官历）",
    },
}


def build_dates(year_table, year):
    """节气日期表：按历法顺序（立春起）输出 {term, date, time}。"""
    order = ["立春", "雨水", "惊蛰", "春分", "清明", "谷雨",
             "立夏", "小满", "芒种", "夏至", "小暑", "大暑",
             "立秋", "处暑", "白露", "秋分", "寒露", "霜降",
             "立冬", "小雪", "大雪", "冬至", "小寒", "大寒"]
    out = []
    for t in order:
        dt = year_table[t]  # "YYYY-MM-DD HH:MM"
        date_s, time_s = dt.split(" ")
        out.append({"term": t, "date": date_s, "time": time_s})
    return {"year": year, "entries": out}


def main():
    os.makedirs(DIST, exist_ok=True)

    # 自检 1：两年表各 24 条、日期格式合法
    for name, tbl in (("2026", SOLAR_2026), ("2027", SOLAR_2027)):
        assert len(tbl) == 24, f"{name} 节气数 {len(tbl)} != 24"
        for t, v in tbl.items():
            assert len(v) == 16 and v[4] == "-" and v[10] == " ", f"{name} {t} 日期格式异常: {v}"
        assert set(tbl) == set(TERMS), f"{name} 节气名集合不一致"

    # 自检 2（验收硬指标）：霜降 2026 = 10-23
    assert SOLAR_2026["霜降"].startswith("2026-10-23"), "验收失败：霜降 2026 不是 10-23"

    # 自检 3：年际漂移抽验（平年约 +5h40m ~ +6h，跨 2 月底规则此处仅抽验不跨日界的锚点）
    anchors = ["大暑", "霜降", "冬至", "立春"]
    from datetime import datetime
    for t in anchors:
        d26 = datetime.strptime(SOLAR_2026[t], "%Y-%m-%d %H:%M")
        d27 = datetime.strptime(SOLAR_2027[t], "%Y-%m-%d %H:%M")
        # 同名节气 2026→2027 间隔应约 365d5h49m（+/-30min 容差）
        delta = (d27 - d26).total_seconds()
        expect = (365 * 24 + 5) * 3600 + 49 * 60
        ok = abs(delta - expect) < 30 * 60
        print(f"漂移校验 {t}: {(delta / 3600):.2f}h（期望 ~{expect / 3600:.2f}h）{'OK' if ok else 'FAIL'}")
        assert ok, f"年际漂移异常: {t} {delta / 3600:.2f}h"

    # 24 × 5 索引壳：entry_ids 全空 —— 条目后补，不硬凑
    grid = []
    for term in TERMS:
        for zone in ZONES:
            grid.append({"term": term, "zone": zone, "entry_ids": []})

    out = {
        "_meta": {
            "version": "draft-1",
            "generated_by": "scripts/build_solar.py",
            "notice": "索引壳：entry_ids 为空是设计如此——节气×气候区条目后补，不硬凑。日期表已交叉核实（霜降 2026-10-23 断言通过）。",
            "terms": TERMS,
            "zones": ZONES,
            "grid_count": len(grid),
            "sources": SOURCES,
        },
        "dates": {
            "2026": build_dates(SOLAR_2026, 2026),
            "2027": build_dates(SOLAR_2027, 2027),
        },
        "index_grid": grid,
    }

    path = os.path.join(DIST, "kb_solar.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)

    print(f"kb_solar.json -> {len(grid)} 格索引壳（{len(TERMS)} 节气 × {len(ZONES)} 气候区）")
    print(f"日期表: 2026({SOURCES['2026']['source']}) + 2027({SOURCES['2027']['source']})")
    print(f"霜降 2026 = {SOLAR_2026['霜降']}（验收硬指标，断言通过）")
    print(f"落盘: {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
