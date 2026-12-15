#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
region_probe.py — Sinh bảng "vùng miền" cho web: Nhật / Âu Mỹ / Việt / Trung / Hàn / Đài / Thái / Latin
-----------------------------------------------------------------------------------------------
Vì sao cần: các nguồn MacCMS đều là tiếng Trung, nhưng bên trong mỗi nguồn chia category
theo vùng (日本无码 / 欧美无码 / 韩国主播 …) và cả kho từ khoá (越南/台湾/泰国…).
Chỉ cần map đúng (route proxy → type_id) là người xem lọc được phim theo vùng thật,
không phải đổi tên cho đẹp.

Chạy:
    python3 probe/region_probe.py              # đọc route trong render.yaml, ghi web/region-map.js
    python3 probe/region_probe.py --no-verify  # nhanh, không kiểm tra nội dung từng category
    python3 probe/region_probe.py --report     # in bảng ra màn hình

Kết quả: web/region-map.js  (nạp trước app.js, không cần build)
"""
import argparse
import asyncio
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone

try:
    import aiohttp
except ImportError:
    sys.exit("Thiếu aiohttp. Cài: pip install aiohttp")

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RENDER_YAML = os.path.join(REPO, "render.yaml")
PROXY_FILE = os.path.join(REPO, "web", ".api-proxy")
OUT_JS = os.path.join(REPO, "web", "region-map.js")

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

# ── Luật nhận diện category theo vùng ───────────────────────────────────────
CAT_RULES = {
    "jp": r"日本|日韩|日韓|JAV|jav|无码专区|無碼專區|亚洲无码|亞洲無碼|亚洲有码|亞洲有碼|日本有码|日本無碼|日本无码|中文字幕|日本女优|日本片商|AV明星|AV解说|素人",
    "us": r"欧美|歐美|西方|洋妞|欧美无码|欧美极品|欧美激情|欧美精品|欧美情色|欧美系列|欧美性爱",
    "cn": r"国产|國產|国产精品|国产人妻|自拍|主播|探花|麻豆|传媒|傳媒|网曝|泄密|偷拍",
    "kr": r"韩国|韓國|韩|韓",
    "tw": r"台湾|台灣|SWAG|swag",
}

# ── Từ khoá cho vùng không có category riêng (nguồn chỉ gắn trong tên phim) ──
KW_REGIONS = {
    "vn": {"name": "Việt", "flag": "🇻🇳", "kws": ["越南", "越南妹"], "min": 8},
    "tw": {"name": "Đài Loan", "flag": "🇹🇼", "kws": ["台湾", "台灣"], "min": 8},
    "th": {"name": "Thái", "flag": "🇹🇭", "kws": ["泰国", "泰妹"], "min": 5},
    "la": {"name": "Latin", "flag": "🌎", "kws": ["拉丁", "巴西"], "min": 5},
    "kr": {"name": "Hàn", "flag": "🇰🇷", "kws": ["韩国"], "min": 8},
}

# Ưu tiên nhãn category đúng vùng (3 = chuẩn nhất)
PREF = {
    "jp": lambda l: 3 if re.search(r"日本|JAV", l) else 2 if re.search(r"有码|无码|無碼|素人|女优", l) else 1,
    "us": lambda l: 3 if re.search(r"欧美|歐美", l) else 1,
    "cn": lambda l: 3 if re.search(r"国产|國產|麻豆|传媒", l) else 2,
    "kr": lambda l: 3 if re.search(r"韩国|韓國", l) else 1,
    "tw": lambda l: 3 if re.search(r"台湾|台灣|SWAG", l) else 1,
}

REGION_META = {
    "jp":  {"name": "Nhật", "flag": "🇯🇵"},
    "us":  {"name": "Âu Mỹ", "flag": "🇺🇸"},
    "cn":  {"name": "Trung", "flag": "🇨🇳"},
}

# ── Chấm điểm nội dung mẫu để loại category gắn nhãn sai ────────────────────
KANA = re.compile(r"[\u3040-\u30ff]")
LATIN = re.compile(r"[A-Za-z]{3,}")
SCORE_PAT = {
    "jp": re.compile(r"[\u3040-\u30ff]|有码|无码|無碼|JAV|HEYZO|加勒比|一本道|素人|女优|女優|番号|東京|东京热|FC2"),
    "us": re.compile(r"[A-Za-z]{3,}|欧美|歐美|老外|黑人|白妈|英文"),
    "cn": re.compile(r"自拍|主播|探花|国产|國產|网红|網紅|约炮|撩|酒店|偷拍|泄密|流出|连麦"),
    "kr": re.compile(r"韩国|韓國|韩|韓|오빠|主播|御姐"),
    "tw": re.compile(r"台湾|台灣|SWAG|swag|本土"),
}


async def get_json(sess, url, timeout=12):
    try:
        async with sess.get(url, timeout=aiohttp.ClientTimeout(total=timeout),
                            headers={"User-Agent": UA, "Accept": "application/json"}) as r:
            if r.status != 200:
                return None
            txt = await r.text(errors="ignore")
            if not txt.lstrip().startswith("{"):
                return None
            return json.loads(txt)
    except Exception:
        return None


def routes_from_render():
    """[(route, base_api_url)] đọc từ render.yaml, fallback web/.api-proxy."""
    out = []
    if os.path.exists(RENDER_YAML):
        text = open(RENDER_YAML, encoding="utf-8").read()
        for m in re.finditer(r"source:\s*(/api\d*)/\*\s*\n\s*destination:\s*(https?://\S+)", text):
            out.append((m.group(1) + "/", m.group(2).replace("/*", "")))
    if not out and os.path.exists(PROXY_FILE):
        lines = [l.strip() for l in open(PROXY_FILE, encoding="utf-8") if l.strip()]
        for i, base in enumerate(lines):
            out.append(("/api/" if i == 0 else f"/api{i + 1}/", base))
    # route chưa có /* ở cuối? chuẩn hoá
    return [(r, b if b.endswith("/") else b + "/") for r, b in out]


async def probe_route(sess, route, base, verify=True):
    info = {"route": route, "base": base, "domain": re.sub(r"^https?://([^/]+).*$", r"\1", base),
            "alive": False, "total": 0, "cats": {}, "kws": {}}
    d = await get_json(sess, base + "?ac=list")
    if not d or "class" not in d:
        return info
    info["alive"] = True
    lst = await get_json(sess, base + "?ac=videolist&pg=1&pagesize=1")
    info["total"] = int((lst or {}).get("total") or 0)

    # category theo vùng
    for reg, pat in CAT_RULES.items():
        cand = [c for c in d["class"] if re.search(pat, c.get("type_name", ""))]
        picked = []
        for c in cand:
            tid, cname = c.get("type_id"), c.get("type_name", "")
            ent = {"api": route, "tid": int(tid), "label": cname, "src": info["domain"], "n": 0}
            if verify:
                sub = await get_json(sess, f"{base}?ac=videolist&t={tid}&pg=1&pagesize=10")
                rows = (sub or {}).get("list") or []
                ent["n"] = int((sub or {}).get("total") or 0)
                if not rows:
                    continue
                names = [x.get("vod_name") or "" for x in rows]
                hit = sum(1 for n in names if SCORE_PAT[reg].search(n))
                # category Nhật/Âu mà toàn tên tiếng Trung kiểu amateur → loại
                if hit / max(1, len(names)) < 0.4:
                    continue
            picked.append(ent)
        picked.sort(key=lambda x: -x["n"])
        info["cats"][reg] = picked[:4]

    # vùng dựa trên từ khoá
    for reg, cfg in KW_REGIONS.items():
        best = {"api": route, "kw": cfg["kws"][0], "label": cfg["kws"][0],
                "src": info["domain"], "n": 0}
        for kw in cfg["kws"]:
            sub = await get_json(sess, f"{base}?ac=videolist&wd={kw}&pg=1&pagesize=5")
            n = int((sub or {}).get("total") or 0)
            if n > best["n"]:
                best = {"api": route, "kw": kw, "label": kw, "src": info["domain"], "n": n}
        if best["n"] >= cfg["min"]:
            info["kws"][reg] = best
    return info


def build_map(infos):
    """Gom theo NHÃN: '日本有码' của 4 nguồn → 1 mục, bấm vào là trộn cả 4."""
    regions = []
    for reg in ["jp", "us", "vn", "tw", "th", "la", "kr", "cn"]:
        if reg in KW_REGIONS:
            cfg = KW_REGIONS[reg]
            bucket = {}
            for i in infos:
                if reg not in i["kws"]:
                    continue
                k = i["kws"][reg]
                lab = cfg["kws"][0] if k["kw"] in cfg["kws"][:1] else cfg["kws"][0]
                d = bucket.setdefault(lab, {"label": lab, "kw": k["kw"], "n": 0, "srcs": []})
                d["srcs"].append({"api": k["api"], "n": k["n"], "src": k["src"]})
                d["n"] += k["n"]
            cats = sorted(bucket.values(), key=lambda x: -x["n"])
            for c in cats:
                c["srcs"].sort(key=lambda x: -x["n"])
                c["srcs"] = c["srcs"][:4]
            kind = "kw"
        else:
            cfg = REGION_META[reg]
            bucket = {}
            for i in infos:
                for c in i["cats"].get(reg, []):
                    d = bucket.setdefault(c["label"], {"label": c["label"], "n": 0, "srcs": []})
                    # 1 nguồn chỉ góp 1 lần cho mỗi nhãn
                    if any(x["api"] == c["api"] for x in d["srcs"]):
                        continue
                    d["srcs"].append({"api": c["api"], "tid": c["tid"], "n": c["n"], "src": c["src"]})
                    d["n"] += c["n"]
            cats = sorted(bucket.values(), key=lambda x: (-PREF[reg](x["label"]), -x["n"]))[:5]
            for c in cats:
                c["srcs"].sort(key=lambda x: -x["n"])
                c["srcs"] = c["srcs"][:4]
            kind = "cat"
        if not cats:
            continue
        regions.append({"id": reg, "name": cfg["name"], "flag": cfg["flag"],
                        "kind": kind, "cats": cats})
    return regions


def write_js(regions, infos):
    tz = timezone(timedelta(hours=7))
    stamp = datetime.now(tz).strftime("%Y-%m-%d %H:%M")
    body = json.dumps({"at": stamp, "regions": regions}, ensure_ascii=False, indent=1)
    with open(OUT_JS, "w", encoding="utf-8") as f:
        f.write("/* AUTO-GENERATED bởi probe/region_probe.py — đừng sửa tay.\n"
                "   Bảng vùng miền: route proxy → category / từ khoá của nguồn.\n"
                f"   Cập nhật: {stamp} (giờ VN)\n*/\n")
        f.write("window.REGION_MAP = " + body + ";\n")
    print(f"→ ghi {os.path.relpath(OUT_JS, REPO)} ({len(regions)} vùng)")


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-verify", action="store_true", help="không kiểm tra nội dung từng category")
    ap.add_argument("--report", action="store_true", help="in báo cáo ra màn hình")
    args = ap.parse_args()

    routes = routes_from_render()
    if not routes:
        sys.exit("Không đọc được route nào trong render.yaml")
    print("Route: " + ", ".join(f"{r} → {b.split('/')[2]}" for r, b in routes))

    conn = aiohttp.TCPConnector(limit=20, ssl=False)
    async with aiohttp.ClientSession(connector=conn) as sess:
        infos = await asyncio.gather(*[probe_route(sess, r, b, not args.no_verify) for r, b in routes])

    infos = list(infos)
    dead = [i["domain"] for i in infos if not i["alive"]]
    if dead:
        print(f"⚠ chết/không trả JSON: {', '.join(dead)}")

    regions = build_map(infos)
    write_js(regions, infos)

    if args.report:
        for r in regions:
            print(f"\n{r['flag']} {r['name']} ({r['kind']})")
            for c in r["cats"]:
                tag = c.get("label")
                srcs = ",".join(s["src"] for s in c["srcs"][:3])
                print(f"   {c['n']:>8}  {tag:<16} {srcs}")


if __name__ == "__main__":
    asyncio.run(main())
