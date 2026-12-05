# -*- coding: utf-8 -*-
"""Fetch ~20 real meal photos from Wikimedia Commons into probe_photos/.

Categories cover breakfast/lunch/dinner, meat & veggie dishes, noodles/rice,
bento and takeout boxes. Images are free-licensed (Commons), downloaded via
local Clash proxy. Run:  python fetch_probe_photos.py
"""
import json
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

PROXY = "http://127.0.0.1:7897"
UA = "diet-snap-probe/0.1 (personal project testing)"
OUT_DIR = Path(__file__).resolve().parent / "probe_photos"
API = "https://commons.wikimedia.org/w/api.php"
TARGET = 20
THUMB_W = 1024

# (slug, search terms)
TERMS = [
    ("breakfast_eggs", "breakfast eggs toast plate"),
    ("breakfast_congee", "congee breakfast bowl"),
    ("breakfast_baozi", "baozi steamed bun breakfast"),
    ("lunch_sandwich", "sandwich lunch plate"),
    ("lunch_plate", "restaurant lunch dish plate"),
    ("lunch_bento", "bento box lunch"),
    ("dinner_chinese", "chinese dinner table dishes"),
    ("dinner_steak", "steak dinner plate"),
    ("dinner_fish", "steamed fish dish plate"),
    ("noodle_soup", "noodle soup bowl"),
    ("fried_rice", "fried rice plate"),
    ("dumplings", "jiaozi dumplings plate"),
    ("takeout_box", "takeout food box container"),
    ("salad_bowl", "salad bowl vegetables"),
]

BAD_TITLE = re.compile(r"logo|icon|map|diagram|chart|menu|svg|drawing|coat of arms", re.I)
opener = urllib.request.build_opener(
    urllib.request.ProxyHandler({"http": PROXY, "https": PROXY})
)


def api_search(term, limit=15):
    params = {
        "action": "query", "format": "json",
        "generator": "search",
        "gsrsearch": term + " filetype:bitmap",
        "gsrnamespace": "6",
        "gsrlimit": str(limit),
        "prop": "imageinfo",
        "iiprop": "url|size|mime",
        "iiurlwidth": str(THUMB_W),
    }
    url = API + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with opener.open(req, timeout=30) as r:
        data = json.loads(r.read().decode("utf-8"))
    pages = data.get("query", {}).get("pages", {})
    out = []
    for p in pages.values():
        info = (p.get("imageinfo") or [{}])[0]
        w, h, mime = info.get("width", 0), info.get("height", 0), info.get("mime", "")
        if mime not in ("image/jpeg", "image/png"):
            continue
        if w < 700 or h < 500:          # skip tiny images
            continue
        if h > w * 1.4 or w > h * 2.2:  # skip extreme aspect ratios
            continue
        if BAD_TITLE.search(p.get("title", "")):
            continue
        out.append({
            "title": p["title"],
            "url": info.get("thumburl") or info.get("url"),
            "mime": mime,
        })
    return out


def download(url, dest):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with opener.open(req, timeout=60) as r:
        blob = r.read()
    if len(blob) < 15000:
        raise ValueError("too small (%d bytes)" % len(blob))
    if not (blob[:3] == b"\xff\xd8\xff" or blob[:4] == b"\x89PNG"):
        raise ValueError("not a jpg/png image")
    dest.write_bytes(blob)


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    seen, saved, counter = set(), [], 0
    # round-robin: 1st pass one per term, 2nd pass fills up to TARGET
    for round_no in range(3):
        for slug, term in TERMS:
            if len(saved) >= TARGET:
                break
            try:
                cands = api_search(term)
            except Exception as e:
                print("SEARCH FAIL %-18s %s" % (slug, e))
                continue
            got = 0
            for c in cands:
                if len(saved) >= TARGET or got >= 2:
                    break
                if c["title"] in seen:
                    continue
                seen.add(c["title"])
                ext = "jpg" if c["mime"] == "image/jpeg" else "png"
                counter += 1
                dest = OUT_DIR / ("%s_%02d.%s" % (slug, counter, ext))
                try:
                    download(c["url"], dest)
                except Exception as e:
                    print("DL FAIL  %-28s %s" % (dest.name, e))
                    dest.unlink(missing_ok=True)
                    continue
                saved.append(dest.name)
                got += 1
                print("OK       %-28s <- %s" % (dest.name, c["title"][5:70]))
        if len(saved) >= TARGET:
            break
    print("\nSaved %d/%d photos into %s" % (len(saved), TARGET, OUT_DIR))
    if len(saved) < TARGET:
        sys.exit(1)


if __name__ == "__main__":
    main()
