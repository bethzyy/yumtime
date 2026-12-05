#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
probe_glm.py — 小食光 M0 · 大脑勘探（GLM-4V-Flash 真图实测）

目的：用 ~20 张真实餐食照片 × 3 轮调用，回答施工图 §07 的三个问题——
  1) 延迟（p50/p95）够不够「随手拍→秒回」；
  2) 返回 JSON 的首解析成功率 / 修复成功率（剥代码围栏 + 追问一次）；
  3) HTTP/配额错误分类。

纪律：
- 读环境变量 ZHIPU_API_KEY，缺 key → 打印说明退出码 0（不崩）；
- --dry-run：不依赖照片目录，用 1×1 假图跑通全链路（有 key 才会真调 API）；
- 每张照片 3 轮独立调用（延迟取分布，不做重试污染样本）；
- 输出 data/dist/probe_report.md（Markdown，延迟表 + p50/p95 + 成功率 + 错误分类 + 结论）。

用法：
  python scripts/probe_glm.py            # 正式：data/probe_photos/ 下放 ~20 张真图
  python scripts/probe_glm.py --dry-run  # 自测链路
"""

import base64
import json
import os
import statistics
import sys
import time
import urllib.error
import urllib.request

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PHOTO_DIR = os.path.join(ROOT, "data", "probe_photos")
DIST = os.path.join(ROOT, "data", "dist")

API_URL = "https://open.bigmodel.cn/api/paas/v4/chat/completions"
MODEL = "glm-4v-flash"
ROUNDS = 3
TIMEOUT = 90
MAX_PHOTOS = 20
IMG_EXTS = (".jpg", ".jpeg", ".png", ".webp", ".bmp")

MIME = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
        ".webp": "image/webp", ".bmp": "image/bmp"}

PROMPT = ("识别图中所有可食用食物。只输出一个 JSON 数组，形如 "
          '[{"dish":"菜名","grams_est":数字,"confidence":0到1之间小数}]，'
          "不要输出任何解释、围栏或其他文字。")

REASK_PROMPT = ("你上一条回复不是纯 JSON。请只输出 JSON 数组 "
                '[{"dish":"菜名","grams_est":数字,"confidence":0到1之间小数}]，'
                "不要包含 ``` 围栏、注释或任何多余文字。")

# 1×1 透明 PNG（dry-run 用）
FAKE_PNG_B64 = ("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk"
                "YPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")

PHOTO_README = """# data/probe_photos · 大脑勘探真图目录

放入 **约 20 张真实餐食照片**（手机随手拍原样即可，不必精修），用于
`scripts/probe_glm.py` 实测 GLM-4V-Flash 的识别/延迟/JSON 稳定性。

## 拍摄建议（覆盖真实场景，不要摆拍）

- 家常一餐（一盘菜/两菜一汤/盖浇饭/面条/饺子……）
- 外卖餐盒（混合多菜、有汤汁）
- 食堂/餐厅餐盘（多格多菜）
- 单品（一碗面/一个包子/一杯奶茶/一份水果）
- 光线差、角度斜、部分遮挡各留 1–2 张（真实长尾）

## 命名

`01.jpg` `02.jpg` ... 任意名字均可，脚本按扩展名抓取（jpg/jpeg/png/webp/bmp），
最多取前 20 张（按文件名排序）。

## 跑法

    # 有 ZHIPU_API_KEY 环境变量时
    python scripts/probe_glm.py

    # 先自测链路（1×1 假图）
    python scripts/probe_glm.py --dry-run

报告落在 data/dist/probe_report.md。
"""


def classify_error(e):
    if isinstance(e, urllib.error.HTTPError):
        code = e.code
        if code == 401:
            return "401 鉴权失败(key无效)"
        if code == 429:
            return "429 限流/配额不足"
        if 500 <= code < 600:
            return f"{code} 服务端错误"
        return f"{code} HTTP错误"
    if isinstance(e, urllib.error.URLError):
        reason = str(getattr(e, "reason", e))
        if "timed out" in reason.lower():
            return "超时"
        return "网络错误(URLError)"
    if isinstance(e, TimeoutError):
        return "超时"
    return f"其他({type(e).__name__})"


def extract_content(resp_json):
    try:
        return resp_json["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError):
        return None


def strip_fences(text):
    t = (text or "").strip()
    if t.startswith("```"):
        # 去 ```json 开头围栏与结尾 ```
        first_nl = t.find("\n")
        if first_nl != -1:
            t = t[first_nl + 1:]
        if t.rstrip().endswith("```"):
            t = t.rstrip()[:-3]
    # 兜底：截取第一个 [ 到最后一个 ]
    if "[" in t and "]" in t:
        t = t[t.index("["):t.rindex("]") + 1]
    return t.strip()


def try_parse(text):
    """返回 (ok, repaired_used)。repaired: 剥围栏后可解析。"""
    try:
        v = json.loads((text or "").strip())
        return (isinstance(v, list)), False
    except (json.JSONDecodeError, TypeError):
        pass
    try:
        v = json.loads(strip_fences(text))
        return (isinstance(v, list)), True
    except (json.JSONDecodeError, TypeError):
        return False, False


def call_api(key, b64, mime, prompt):
    """单次调用。返回 (latency_ms, content_text | None, error_class | None, resp_json)。"""
    payload = {
        "model": MODEL,
        "messages": [{
            "role": "user",
            "content": [
                {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}},
                {"type": "text", "text": prompt},
            ],
        }],
        "temperature": 0.1,
        "max_tokens": 512,
    }
    req = urllib.request.Request(
        API_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json",
                 "Authorization": f"Bearer {key}",
                 "User-Agent": "diet-snap-probe/1.0"},
        method="POST",
    )
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            body = json.loads(r.read().decode("utf-8", errors="replace"))
        ms = (time.perf_counter() - t0) * 1000
        return ms, extract_content(body), None, body
    except Exception as e:  # noqa: BLE001 错误分类后继续
        ms = (time.perf_counter() - t0) * 1000
        return ms, None, classify_error(e), None


def percentile(vals, p):
    if len(vals) < 2:
        return vals[0] if vals else float("nan")
    q = statistics.quantiles(vals, n=100, method="inclusive")
    return q[p - 1]


def main():
    dry = "--dry-run" in sys.argv
    key = os.environ.get("ZHIPU_API_KEY", "").strip()
    if not key:
        print("[缺 key] 未设置环境变量 ZHIPU_API_KEY——勘探跳过（退出码 0，不崩）。")
        print("         拿到 key 后：set ZHIPU_API_KEY=xxx && python scripts/probe_glm.py")
        return 0

    os.makedirs(PHOTO_DIR, exist_ok=True)
    os.makedirs(DIST, exist_ok=True)
    readme = os.path.join(PHOTO_DIR, "README.md")
    if not os.path.exists(readme):
        with open(readme, "w", encoding="utf-8") as f:
            f.write(PHOTO_README)
        print(f"photo README -> {readme}")

    # 组装照片清单
    photos = []  # (name, b64, mime)
    if dry:
        photos.append(("<dry-run-1x1>", FAKE_PNG_B64, "image/png"))
    else:
        names = sorted(n for n in os.listdir(PHOTO_DIR)
                       if n.lower().endswith(IMG_EXTS))[:MAX_PHOTOS]
        for n in names:
            with open(os.path.join(PHOTO_DIR, n), "rb") as f:
                photos.append((n, base64.b64encode(f.read()).decode("ascii"),
                               MIME.get(os.path.splitext(n)[1].lower(), "image/jpeg")))
        if not photos:
            print(f"[缺照片] {PHOTO_DIR} 下没有 jpg/png/webp——请按目录内 README.md 放 ~20 张真实餐食照片。")
            print("         链路自测可先跑：python scripts/probe_glm.py --dry-run")
            return 0

    print(f"勘探开始：{len(photos)} 张 × {ROUNDS} 轮 · 模型 {MODEL} · 模式 {'dry-run' if dry else '真图'}")

    rows, latencies, errors = [], [], []
    n_first_ok = n_repaired = n_reask_ok = n_total = 0

    for name, b64, mime in photos:
        for rnd in range(1, ROUNDS + 1):
            ms, text, err, _ = call_api(key, b64, mime, PROMPT)
            n_total += 1
            if err:
                errors.append((name, rnd, err, ms))
                rows.append((name, rnd, ms, "ERROR:" + err, None))
                print(f"  [{name} #{rnd}] {ms:8.0f} ms  ERROR {err}")
                continue
            ok, repaired = try_parse(text)
            latencies.append(ms)
            if ok:
                if repaired:
                    n_repaired += 1
                    rows.append((name, rnd, ms, "repaired(剥围栏后可解析)", True))
                    print(f"  [{name} #{rnd}] {ms:8.0f} ms  JSON·repaired")
                else:
                    n_first_ok += 1
                    rows.append((name, rnd, ms, "ok", True))
                    print(f"  [{name} #{rnd}] {ms:8.0f} ms  JSON·ok")
            else:
                # 修复第二招：追问一次
                ms2, text2, err2, _ = call_api(key, b64, mime, REASK_PROMPT)
                ok2, _ = try_parse(text2)
                if err2 is None:
                    latencies.append(ms2)
                if ok2:
                    n_reask_ok += 1
                    rows.append((name, rnd, ms + ms2, "re-ask后可解析", True))
                    print(f"  [{name} #{rnd}] {ms:8.0f}+{ms2:.0f} ms  re-ask后JSON·ok")
                else:
                    why = err2 or "仍非JSON"
                    errors.append((name, rnd, f"追问失败({why})", ms2))
                    rows.append((name, rnd, ms + (ms2 if err2 is None else 0), f"FAIL({why})", False))
                    print(f"  [{name} #{rnd}] {ms:8.0f} ms  FAIL {why}")

    # ---- 统计 ----
    p50 = percentile(latencies, 50) if latencies else float("nan")
    p95 = percentile(latencies, 95) if latencies else float("nan")
    mean = statistics.mean(latencies) if latencies else float("nan")
    n_json_ok = n_first_ok + n_repaired + n_reask_ok
    err_cls = {}
    for _, _, c, _ in errors:
        err_cls[c] = err_cls.get(c, 0) + 1

    lines = []
    ap = lines.append
    ap("# probe_report.md — GLM-4V-Flash 勘探报告（小食光 M0）")
    ap("")
    ap(f"- 时间：{time.strftime('%Y-%m-%d %H:%M:%S')}  模式：{'dry-run(1×1 假图)' if dry else '真图'}")
    ap(f"- 模型：`{MODEL}`  照片：{len(photos)} 张 × {ROUNDS} 轮 = {n_total} 次调用")
    ap(f"- 端点：`{API_URL}`")
    ap("")
    ap("## 延迟")
    ap("")
    ap("| 照片 | 轮 | 延迟(ms) | 结果 |")
    ap("|---|---|---:|---|")
    for name, rnd, ms, status, _ in rows:
        ap(f"| {name} | {rnd} | {ms:.0f} | {status} |")
    ap("")
    ap(f"- 成功调用 {len(latencies)} 次：均值 **{mean:.0f} ms** · p50 **{p50:.0f} ms** · p95 **{p95:.0f} ms**（statistics.quantiles, inclusive）")
    ap("")
    ap("## JSON 稳定性")
    ap("")
    ap(f"- 首次解析成功：**{n_first_ok}/{n_total}**（{100 * n_first_ok / max(n_total, 1):.0f}%）")
    ap(f"- 剥围栏修复成功：{n_repaired}/{n_total}")
    ap(f"- 追问一次后成功：{n_reask_ok}/{n_total}")
    ap(f"- 修复后总成功：**{n_json_ok}/{n_total}**（{100 * n_json_ok / max(n_total, 1):.0f}%）")
    ap("")
    ap("## 错误分类")
    ap("")
    if err_cls:
        ap("| 类别 | 次数 |")
        ap("|---|---:|")
        for c, n in sorted(err_cls.items(), key=lambda kv: -kv[1]):
            ap(f"| {c} | {n} |")
    else:
        ap("无错误。")
    ap("")
    ap("## 结论（口径：随手拍→秒回）")
    ap("")
    if latencies:
        verdict_lat = "达标" if p95 < 8000 else ("边界" if p95 < 15000 else "不达标")
        ap(f"1. 延迟：p95={p95:.0f}ms → **{verdict_lat}**（口径参考：p95<8s 达标，8–15s 边界）")
    else:
        ap("1. 延迟：无成功调用，无法评估。")
    rate = n_json_ok / max(n_total, 1)
    verdict_json = "达标" if rate >= 0.9 else ("可修复兜底" if rate >= 0.7 else "不达标")
    ap(f"2. JSON 稳定性：修复后成功率 {100 * rate:.0f}% → **{verdict_json}**（口径：≥90% 达标；70–90% 靠兜底解析/追问）")
    ap("3. 建议：" + (
        "链路可用，冻结大脑适配器接口，进入 M1。" if (latencies and rate >= 0.7 and not err_cls)
        else "按上方错误分类处理（换 key/加限流退避/加结构化输出约束）后再复测。"))
    ap("")
    ap("> dry-run 的 1×1 假图仅验证链路，其延迟/识别结果不代表真图表现；正式结论以真图模式为准。")

    path = os.path.join(DIST, "probe_report.md")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print("—" * 48)
    print(f"[汇总] 调用 {n_total} 次 · 成功 {len(latencies)} · 首解析 {n_first_ok} · 修复后 {n_json_ok} · 错误 {len(errors)}")
    print(f"[汇总] 延迟 mean={mean:.0f}ms p50={p50:.0f}ms p95={p95:.0f}ms")
    print(f"报告 -> {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
