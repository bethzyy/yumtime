#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
fetch_data.py — 小食光 M0 · 开源数据下载（仅 Python 标准库）

目标 A：github.com/Sanotsu/china-food-composition-data
        《中国食物成分表 第 6 版》社区数字化数据（增强版 fixed_en：61 个类别 json
        + food_composition_full.csv + GI 数据）。策略：GitHub API git/trees 定位
        「增强版」目录（名字含 fixed_en，退化到 fixed），raw.githubusercontent.com
        逐文件下载，不克隆整个仓库（仓库里大量截图很重）。
目标 B：github.com/LuckyHookin/foodwake
        菜品营养数据（food-table.json，约 1643 条，仓库极小，逐文件 raw 下载）。

落位：data/raw/<来源名>/，另写 manifest.json 记录原始路径/URL/commit（出处纪律）。
幂等：目标文件已存在且非空则跳过。
兜底：网络彻底不通 → 写 data/raw/README.md 说明人肉下载步骤，退出码 0，不崩。
"""

import json
import os
import sys
import time
import urllib.parse
import urllib.request
import urllib.error

# ---------- 控制台 UTF-8（Windows GBK 控制台兜底） ----------
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # 项目根
RAW = os.path.join(ROOT, "data", "raw")

UA = {"User-Agent": "diet-snap-m0-fetch/1.0", "Accept": "*/*"}
API_HEADERS = dict(UA, Accept="application/vnd.github+json")

SANOTSU_REPO = "Sanotsu/china-food-composition-data"
SANOTSU_DIR = os.path.join(RAW, "sanotsu-cfcd6")
FOODWAKE_REPO = "LuckyHookin/foodwake"
FOODWAKE_DIR = os.path.join(RAW, "foodwake")

RETRIES = 4
TIMEOUT = 90


def log(msg):
    print(msg, flush=True)


def http_get(url, headers=None, binary=False):
    """带重试的 GET。返回 bytes / str，失败抛最后一个异常。"""
    last = None
    for i in range(RETRIES):
        try:
            req = urllib.request.Request(url, headers=headers or UA)
            with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
                data = r.read()
            return data if binary else data.decode("utf-8", errors="replace")
        except Exception as e:  # noqa: BLE001 统一重试
            last = e
            wait = 2 * (i + 1)
            log(f"    [重试 {i + 1}/{RETRIES - 1}] {url[:90]} -> {e}（{wait}s 后重试）")
            time.sleep(wait)
    raise last


def get_default_branch(repo):
    d = json.loads(http_get(f"https://api.github.com/repos/{repo}", API_HEADERS))
    return d.get("default_branch", "main")


def get_tree(repo, branch):
    url = f"https://api.github.com/repos/{repo}/git/trees/{branch}?recursive=1"
    d = json.loads(http_get(url, API_HEADERS))
    return d.get("tree", []), d.get("truncated", False)


def get_head_commit(repo, branch):
    """优先 commits 接口（响应大，弱网易 IncompleteRead），兜底 git/refs（响应极小）。"""
    for url in (f"https://api.github.com/repos/{repo}/commits/{branch}",
                f"https://api.github.com/repos/{repo}/git/refs/heads/{branch}"):
        try:
            d = json.loads(http_get(url, API_HEADERS))
            if isinstance(d, dict):
                if d.get("sha"):
                    return d["sha"]
                obj = d.get("object")
                if isinstance(obj, dict) and obj.get("sha"):
                    return obj["sha"]
        except Exception:
            continue
    return None


def download_raw(repo, branch, repo_path, local_path):
    """从 raw.githubusercontent 下载单文件。幂等。返回 (状态, 字节数)。

    注意：repo_path 可能含中文（如 merged_乳类及其制品-奶油.json），
    必须百分号编码，否则 urllib 直接抛 UnicodeEncodeError。
    """
    if os.path.exists(local_path) and os.path.getsize(local_path) > 0:
        return "skip", os.path.getsize(local_path)
    url = f"https://raw.githubusercontent.com/{repo}/{urllib.parse.quote(branch)}/{urllib.parse.quote(repo_path)}"
    data = http_get(url, UA, binary=True)
    os.makedirs(os.path.dirname(local_path), exist_ok=True)
    tmp = local_path + ".part"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, local_path)
    return "ok", len(data)


def write_manifest(source_dir, repo, branch, commit, files, extra=None):
    man = {
        "source_repo": f"https://github.com/{repo}",
        "branch": branch,
        "commit": commit,
        "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "files": files,
        "note": "本目录为社区数字化数据，体验版（个人研究）期内使用；正式商用前须买书比对或谈授权（施工图 §07 授权线）。",
    }
    if extra:
        man.update(extra)
    p = os.path.join(source_dir, "manifest.json")
    with open(p, "w", encoding="utf-8") as f:
        json.dump(man, f, ensure_ascii=False, indent=2)
    log(f"  manifest -> {os.path.relpath(p, ROOT)}")


# ---------- 目标 A：Sanotsu 成分表 ----------

def pick_enhanced_dir(tree):
    """定位增强版目录：优先 *fixed_en*，退化 *fixed*，再退化主数据目录。"""
    dirs = [t["path"] for t in tree if t["type"] == "tree"]
    for key in ("fixed_en", "fixed"):
        cand = [d for d in dirs if key in d]
        if cand:
            return max(cand, key=len)  # 名字最长的视为最完整版本
    cand = [d for d in dirs if d.startswith("json_data_v3")]
    if cand:
        return max(cand, key=len)
    return None


def fetch_sanotsu():
    log("=" * 64)
    log("[A] Sanotsu 《中国食物成分表 第 6 版》社区数据")
    branch = get_default_branch(SANOTSU_REPO)
    tree, truncated = get_tree(SANOTSU_REPO, branch)
    log(f"  branch={branch} tree={len(tree)} 项 (truncated={truncated})")

    enhanced = pick_enhanced_dir(tree)
    if not enhanced:
        log("  [警告] 未找到增强版目录（fixed_en/fixed）")
    else:
        log(f"  增强版目录: {enhanced}")

    # 选文件：增强版目录里的 merged_*.json + food_composition_full.csv；GI 目录全部 json；README
    want = []  # (repo_path, local_name)
    if enhanced:
        for t in tree:
            p = t["path"]
            if t["type"] != "blob" or not p.startswith(enhanced + "/"):
                continue
            name = os.path.basename(p)
            if name.startswith("merged_") and name.endswith(".json"):
                want.append((p, os.path.join("fixed_en", name)))
            elif name == "food_composition_full.csv":
                want.append((p, name))
    for t in tree:
        p = t["path"]
        if t["type"] == "blob" and p.startswith("json_gi_of_foods/") and p.endswith(".json"):
            want.append((p, os.path.basename(p)))
    for t in tree:
        if t["path"] == "README.md" and t["type"] == "blob":
            want.append((t["path"], "README.md"))

    log(f"  计划下载 {len(want)} 个文件（{sum(1 for _, n in want if n.startswith('fixed_en'))} 个类别 json）")

    files, failed, total_bytes, ok_n = [], [], 0, 0
    for i, (repo_path, local_name) in enumerate(want, 1):
        local_path = os.path.join(SANOTSU_DIR, local_name)
        try:
            st, n = download_raw(SANOTSU_REPO, branch, repo_path, local_path)
            total_bytes += n
            ok_n += 1
            mark = "已有" if st == "skip" else "下载"
            log(f"  [{i:>2}/{len(want)}] {mark} {local_name} ({n:,} B)")
            files.append({"name": local_name, "repo_path": repo_path,
                          "url": f"https://raw.githubusercontent.com/{SANOTSU_REPO}/{branch}/{repo_path}",
                          "bytes": n, "status": st})
        except Exception as e:  # noqa: BLE001
            failed.append(repo_path)
            log(f"  [{i:>2}/{len(want)}] 失败 {repo_path}: {e}")

    if files:
        commit = get_head_commit(SANOTSU_REPO, branch)
        write_manifest(SANOTSU_DIR, SANOTSU_REPO, branch, commit, files,
                       {"enhanced_dir": enhanced})
    return ok_n, len(failed), total_bytes, failed


# ---------- 目标 B：foodwake ----------

def fetch_foodwake():
    log("=" * 64)
    log("[B] foodwake 菜品营养数据")
    branch = get_default_branch(FOODWAKE_REPO)
    tree, _ = get_tree(FOODWAKE_REPO, branch)
    blobs = [t for t in tree if t["type"] == "blob"]
    log(f"  branch={branch} 仓库共 {len(blobs)} 个文件")

    # 仓库极小：下载全部 json / md / LICENSE，单文件上限 20MB 防御
    want = [(t["path"], os.path.basename(t["path"])) for t in blobs
            if t.get("size", 0) < 20 * 1024 * 1024]
    files, failed, total_bytes, ok_n = [], [], 0, 0
    for i, (repo_path, local_name) in enumerate(want, 1):
        local_path = os.path.join(FOODWAKE_DIR, local_name)
        try:
            st, n = download_raw(FOODWAKE_REPO, branch, repo_path, local_path)
            total_bytes += n
            ok_n += 1
            mark = "已有" if st == "skip" else "下载"
            log(f"  [{i}/{len(want)}] {mark} {local_name} ({n:,} B)")
            files.append({"name": local_name, "repo_path": repo_path,
                          "url": f"https://raw.githubusercontent.com/{FOODWAKE_REPO}/{branch}/{repo_path}",
                          "bytes": n, "status": st})
        except Exception as e:  # noqa: BLE001
            failed.append(repo_path)
            log(f"  [{i}/{len(want)}] 失败 {repo_path}: {e}")

    if files:
        commit = get_head_commit(FOODWAKE_REPO, branch)
        write_manifest(FOODWAKE_DIR, FOODWAKE_REPO, branch, commit, files)
    return ok_n, len(failed), total_bytes, failed


# ---------- 兜底说明 ----------

FALLBACK_README = """# data/raw · 开源数据落盘说明

本目录存放两条流水线的原始数据（由 `scripts/fetch_data.py` 自动下载，幂等可重跑）。

## 来源 A：Sanotsu/china-food-composition-data（成分表，foods 流水线）

- 仓库: https://github.com/Sanotsu/china-food-composition-data
- 内容: 《中国食物成分表 第 6 版》社区数字化数据（增强版，含英文对照与 GI）
- 自动下载位置: `sanotsu-cfcd6/fixed_en/merged_*.json`（61 个类别）、
  `sanotsu-cfcd6/food_composition_full.csv`、`sanotsu-cfcd6/glycemic_index_of_foods.json`
- 出处记录: `sanotsu-cfcd6/manifest.json`（含 commit 与逐文件 URL）

人肉下载步骤（自动下载失败时）:
1. 浏览器打开 https://github.com/Sanotsu/china-food-composition-data
2. 进入 `json_data_v3_20260825_qwen38max_kimi_k3_fixed_en/` 目录
3. 逐个点开 `merged_*.json` 与 `food_composition_full.csv`，右上角 Raw/Download 保存
4. 全部放到 `data/raw/sanotsu-cfcd6/fixed_en/`（CSV 放 `data/raw/sanotsu-cfcd6/`）
5. 再下载 `json_gi_of_foods/glycemic_index_of_foods.json` 与根目录 `README.md` 放到
   `data/raw/sanotsu-cfcd6/`
6. 重跑 `python scripts/fetch_data.py` 校验补漏（幂等，已有文件会跳过）

## 来源 B：LuckyHookin/foodwake（菜品营养，dishes 流水线）

- 仓库: https://github.com/LuckyHookin/foodwake （极小，只有 3 个文件）
- 内容: 食物/菜品营养数据（food-table.json，约 1643 条）
- 自动下载位置: `foodwake/food-table.json`（附 README.md 与 LICENSE）

人肉下载步骤（自动下载失败时）:
1. 浏览器打开 https://github.com/LuckyHookin/foodwake
2. 分别下载 `food-table.json`、`README.md`、`LICENSE`（Raw 链接）
3. 放到 `data/raw/foodwake/`

## 授权线（施工图 §07）

两个来源均为社区数据：体验版（个人研究）期内可用；正式商用前必须买官方书
比对录入或谈授权 —— 上线解冻前挂账处理。
"""


def write_fallback_readme():
    os.makedirs(RAW, exist_ok=True)
    p = os.path.join(RAW, "README.md")
    with open(p, "w", encoding="utf-8") as f:
        f.write(FALLBACK_README)
    log(f"兜底说明 -> {os.path.relpath(p, ROOT)}")


def main():
    os.makedirs(RAW, exist_ok=True)
    log(f"项目根: {ROOT}")
    log(f"落盘目录: {RAW}")

    stats = {}
    for name, fn in (("sanotsu", fetch_sanotsu), ("foodwake", fetch_foodwake)):
        try:
            stats[name] = fn()
        except Exception as e:  # noqa: BLE001 网络彻底不通等：不崩，走兜底
            log(f"  [兜底] {name} 获取失败: {e}")
            stats[name] = (0, 1, 0, [str(e)])

    write_fallback_readme()  # 始终写：既是兜底也是出处说明

    log("=" * 64)
    any_ok = False
    for name, (ok_n, fail_n, total_bytes, failed) in stats.items():
        any_ok = any_ok or ok_n > 0
        log(f"[汇总] {name}: 成功 {ok_n} 个 / 失败 {fail_n} 个 / {total_bytes:,} 字节")
        if failed and ok_n == 0:
            log(f"        失败原因: {failed[:3]}")
    if not any_ok:
        log("[兜底] 一个文件都没下下来——请按 data/raw/README.md 的人肉步骤下载后重跑本脚本。")
    else:
        log("[完成] 下载战果已记录在各自 manifest.json；重跑本脚本幂等（已有文件跳过）。")
    return 0  # 兜底纪律：不因网络问题报错崩


if __name__ == "__main__":
    sys.exit(main())
