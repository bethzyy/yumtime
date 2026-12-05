# -*- coding: utf-8 -*-
"""probe_quality_peek.py —— 抽 4 张餐照，打印 GLM-4V-flash 实际识别出的菜名（准确度人工核对用）
用法: python scripts/probe_quality_peek.py  （Key 读环境变量 ZHIPU_API_KEY）"""
import base64
import json
import os
import sys
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from probe_glm import API_URL, MODEL, PROMPT, call_api  # noqa: E402

SAMPLES = [
    "breakfast_baozi_04.jpg",
    "breakfast_congee_03.jpg",
    "lunch_bento_09.jpg",
    "dinner_steak_14.jpg",
    "noodle_soup_18.jpg",
]


def main():
    key = os.environ.get("ZHIPU_API_KEY", "")
    if not key:
        print("缺 ZHIPU_API_KEY")
        sys.exit(1)
    root = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                        "data", "probe_photos")
    for name in SAMPLES:
        p = os.path.join(root, name)
        if not os.path.exists(p):
            print(f"[{name}] 不存在，跳过")
            continue
        with open(p, "rb") as f:
            b64 = base64.b64encode(f.read()).decode("ascii")
        ms, text, err, _ = call_api(key, b64, "image/jpeg", PROMPT)
        if err:
            print(f"[{name}] 调用失败: {err}")
            continue
        # 剥围栏
        t = text.strip()
        if t.startswith("```"):
            t = t.split("```")[1] if t.count("```") >= 2 else t
            t = t[4:] if t.startswith("json") else t
        try:
            items = json.loads(t)
            pretty = "；".join(
                f"{i.get('dish')}({i.get('grams_est')}g,置信{i.get('confidence')})"
                for i in items)
        except Exception:
            pretty = "解析失败: " + t[:120]
        print(f"[{name}] {ms}ms -> {pretty}")


if __name__ == "__main__":
    main()
