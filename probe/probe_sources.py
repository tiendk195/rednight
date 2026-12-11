#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
MacCMS 采集接口探测器 / Công cụ dò nguồn phim MacCMS  v1.2
----------------------------------------------------------
Dò hàng loạt domain MacCMS (苹果CMS), kiểm tra sống/chết, đếm phim, đọc danh mục,
tự phân loại 18+ / phim thường, gom mirror trùng nội dung, xuất nhiều định dạng.

Dùng nhanh:
    python3 probe_sources.py                        # dò danh sách có sẵn (~90 domain)
    python3 probe_sources.py -f domains.txt         # dò thêm danh sách của mày
    python3 probe_sources.py -d abc.com,xyz.net     # dò domain chỉ định
    python3 probe_sources.py --adult-only           # chỉ lấy nguồn 18+
    python3 probe_sources.py --expand               # tự dò thêm domain anh em (mirror)
    python3 probe_sources.py --test-play            # thử phát thật 1 phim mỗi nguồn
    python3 probe_sources.py --check https://xx.com/api.php/provide/vod/
    python3 probe_sources.py --crawl https://trang-nav.com   # bới domain từ 1 trang

Kết quả -> ./out/
    sources.json        dữ liệu đầy đủ (kèm mirror)
    sources.txt         URL còn sống, mỗi dòng 1 cái  → dùng cho .api-proxy / deploy
    sources-all.txt     tất cả kể cả mirror
    sources-adult.txt   riêng nguồn 18+ (kèm số phim + danh mục)
    sources.js          mảng JS nhúng thẳng frontend
    report.md           báo cáo đọc bằng mắt
    dead.txt            domain chết (lần sau khỏi dò lại)
"""

import argparse
import asyncio
import hashlib
import json
import os
import random
import re
import sys
import time
from dataclasses import dataclass, field, asdict
from datetime import datetime, timezone, timedelta
from urllib.parse import urlparse

try:
    import aiohttp
except ImportError:
    sys.exit("Thiếu aiohttp. Cài: pip install aiohttp")

# ═════════════════════════════════════════════════════════════
# 1. SEED — danh sách nguồn có sẵn (đã kiểm tra sống 12/2026)
#    Cứ thêm domain vào đây, chết không sao.
# ═════════════════════════════════════════════════════════════
SEED_DOMAINS = """
# ─── NGUỒN 18+ ───
lbapi9.com
fhapi9.com
slapibf.com
apiyutu.com
apilsbzy1.com
apilsbzy3.com
apilsbzy5.com
aosikazy.com
aosikazy6.com
155api.com
madouse.la
jkunzyapi.com
jingpinx.com
jingpinx2.com
91md.me
bt4.cc
vnzyz.com
api.ddapi.cc
apilj.com
api.11bat.com

# ─── PHIM THƯỜNG / TỔNG HỢP ───
bfzyapi.com
app.bfzyapi.com
lzzyapi.com
lzizy1.com
cj.lziapi.com
suoniapi.com
api.wujinapi.com
api.guangsuapi.com
hongniuzy2.com
hhzyapi.com
jszyapi.com
ffzy.tv
ffzy1.tv
api.ffzyapi.com
cj.ffzyapi.com
caiji.dyttzyapi.com
tyyszy.com
api.ukuapi.com
api.apibdzy.com
ckzy.me
haiwaikan.com
caiji.qhzyapi.com
kekezy1.com
49zy1.com
wolongzyw.com
www.feisuzyapi.com
zy.jinchancaiji.com

# ─── ỨNG VIÊN (có thể chết, script tự loại) ───
api.kuaifan.tv
api.tiankongapi.com
api.hongniuzy.com
api.lziapi.com
suoniapi.net
bfzy.tv
lziapi.com
"""

API_PATH = "/api.php/provide/vod/"

UA_POOL = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
]

ADULT_KEYWORDS = [
    "麻豆", "传媒", "无码", "無碼", "有码", "有碼", "自拍", "偷拍", "探花",
    "福利", "里番", "成人", "三级", "三級", "写真", "女优", "女優", "素人",
    "中文字幕", "国产", "國產", "自慰", "网黄", "約炮", "约炮", "情色",
    "淫", "h漫", "jav", "fc2", "一本道", "东京热", "東京熱", "加勒比",
    "糖心", "果冻", "果凍", "天美", "星空", "精东", "精東", "大象", "蜜桃",
    "swag", "onlyfans", "网红", "網紅", "主播", "露出", "调教", "調教",
    "群交", "乱伦", "亂倫", "人妻", "熟女", "巨乳", "口交", "肛",
    "换脸", "換臉", "视频一区", "视频二区", "视频三区", "视频四区",
]
GENERAL_KEYWORDS = ["电影", "電影", "电视剧", "電視劇", "连续剧", "連續劇", "综艺", "綜藝",
                    "动漫", "動漫", "纪录片", "紀錄片", "动作片", "喜剧片", "爱情片",
                    "科幻片", "恐怖片", "剧情片", "战争片", "动画片"]


@dataclass
class Source:
    url: str
    domain: str = ""
    alive: bool = False
    error: str = ""
    total: int = 0
    pagecount: int = 0
    classes: list = field(default_factory=list)
    class_names: list = field(default_factory=list)
    adult: bool = False
    adult_score: float = 0.0
    general_score: float = 0.0
    latency_ms: int = 0
    sample: list = field(default_factory=list)
    play_ok: int = 0
    play_test: int = 0
    scheme: str = "https"
    fingerprint: str = ""
    mirrors: list = field(default_factory=list)


def norm_domain(raw):
    raw = raw.strip()
    if not raw or raw.startswith("#"):
        return ""
    if "://" not in raw:
        raw = "https://" + raw
    host = urlparse(raw).netloc.lower().strip("/")
    if host.startswith("www."):
        host = host[4:]
    if not host or "." not in host:
        return ""
    return host


def classify(class_names):
    adult_hit = general_hit = 0
    for name in class_names:
        low = str(name).lower()
        if any(kw in low for kw in ADULT_KEYWORDS):
            adult_hit += 1
        if any(kw in low for kw in GENERAL_KEYWORDS):
            general_hit += 1
    total = max(1, len(class_names))
    return adult_hit / total, general_hit / total, adult_hit, general_hit


def human(n):
    return f"{n:,}".replace(",", ".")


def fp_of(src):
    """Vân tay nội dung: tổng phim + tên danh mục → phát hiện mirror."""
    key = f"{src.total}|{'/'.join(src.class_names[:8])}"
    return hashlib.md5(key.encode()).hexdigest()[:10]


async def fetch_json(session, url, timeout):
    headers = {
        "User-Agent": random.choice(UA_POOL),
        "Accept": "application/json,text/plain,*/*",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8,vi;q=0.7",
    }
    async with session.get(url, headers=headers, timeout=timeout, ssl=False,
                           allow_redirects=True) as r:
        if r.status != 200:
            raise RuntimeError(f"HTTP {r.status}")
        text = (await r.text(errors="ignore")).strip()
        if not text:
            raise RuntimeError("rỗng")
        if text[0] not in "{[":
            raise RuntimeError("không phải JSON")
        return json.loads(text)


async def probe(session, domain, timeout, sem, test_play=False):
    src = Source(url=f"https://{domain}{API_PATH}", domain=domain)
    async with sem:
        for scheme in ("https", "http"):
            url = f"{scheme}://{domain}{API_PATH}?ac=list"
            t0 = time.perf_counter()
            try:
                data = await fetch_json(session, url, timeout)
                elapsed = int((time.perf_counter() - t0) * 1000)
                rows = data.get("list") or []
                classes = data.get("class") or []
                if not classes and not rows:
                    raise RuntimeError("JSON rỗng")
                src.alive = True
                src.scheme = scheme
                src.url = f"{scheme}://{domain}{API_PATH}"
                src.latency_ms = elapsed
                src.total = int(data.get("total") or 0)
                src.pagecount = int(data.get("pagecount") or 0)
                src.classes = [{"id": c.get("type_id"), "name": c.get("type_name")} for c in classes]
                src.class_names = [str(c.get("type_name", "")) for c in classes]
                for row in rows[:5]:
                    src.sample.append({
                        "id": row.get("vod_id"),
                        "name": str(row.get("vod_name", ""))[:60],
                        "type": row.get("type_name", ""),
                        "pic": row.get("vod_pic", ""),
                    })
                if not src.total and src.pagecount:
                    src.total = src.pagecount * int(data.get("limit") or 20)
                a_score, g_score, a_hit, g_hit = classify(src.class_names)
                src.adult_score = round(a_score, 3)
                src.general_score = round(g_score, 3)
                src.adult = a_score >= 0.2 and a_hit > g_hit
                src.fingerprint = fp_of(src)
                break
            except Exception as e:
                src.error = f"{type(e).__name__}: {e}"[:120]
                continue

        if test_play and src.alive:
            try:
                d = await fetch_json(session, f"{src.url}?ac=detail&pg=1&pagesize=1", timeout)
                for row in (d.get("list") or [])[:1]:
                    src.play_test = 1
                    for m in re.finditer(r"(https?://[^\s#$]+\.(?:m3u8|mp4)[^\s#$]*)",
                                         str(row.get("vod_play_url", ""))):
                        try:
                            async with session.head(m.group(1), ssl=False,
                                                    timeout=aiohttp.ClientTimeout(total=8),
                                                    headers={"User-Agent": random.choice(UA_POOL)}) as hr:
                                if hr.status in (200, 206):
                                    src.play_ok = 1
                                    break
                        except Exception:
                            continue
            except Exception:
                pass
    return src


async def crawl_domains(session, page_url, timeout):
    headers = {"User-Agent": random.choice(UA_POOL)}
    async with session.get(page_url, headers=headers, timeout=timeout, ssl=False) as r:
        html = await r.text(errors="ignore")
    found = set()
    for m in re.finditer(r"(?:https?://)?([a-z0-9][a-z0-9\-\.]{2,60}\.[a-z]{2,10})/api\.php", html, re.I):
        found.add(m.group(1).lower())
    for m in re.finditer(r"\b([a-z0-9][a-z0-9\-]{2,50}\.(?:com|net|cc|tv|xyz|top|vip|io|me|cn|org|info|site|online|club|app|link|pro|pw))\b",
                         html, re.I):
        found.add(m.group(1).lower())
    return sorted(found)


def dedupe(sources):
    """Gom nguồn trùng nội dung: giữ cái nhanh nhất, còn lại thành mirror."""
    groups = {}
    for s in sources:
        groups.setdefault(s.fingerprint, []).append(s)
    unique = []
    for fp, group in groups.items():
        group.sort(key=lambda x: (x.latency_ms, -x.total))
        best = group[0]
        best.mirrors = [{"domain": g.domain, "url": g.url, "latency_ms": g.latency_ms} for g in group[1:]]
        unique.append(best)
    return unique


def write_outputs(sources, dead, outdir, args):
    os.makedirs(outdir, exist_ok=True)
    alive = [s for s in sources if s.alive]
    if args.min_total:
        alive = [s for s in alive if s.total >= args.min_total]
    if args.require_play:
        alive = [s for s in alive if s.play_ok]
    unique = dedupe(alive) if not args.no_dedupe else alive
    unique.sort(key=lambda x: -x.total)
    adult = [s for s in unique if s.adult]
    general = [s for s in unique if not s.adult]
    all_urls = [s.url for s in alive]

    with open(os.path.join(outdir, "sources.json"), "w", encoding="utf-8") as f:
        json.dump({
            "generated_at": datetime.now(timezone(timedelta(hours=7))).strftime("%Y-%m-%d %H:%M:%S +07"),
            "unique": len(unique), "adult": len(adult), "general": len(general),
            "endpoints_alive": len(alive),
            "total_videos": sum(s.total for s in unique),
            "sources": [asdict(s) for s in unique],
        }, f, ensure_ascii=False, indent=2)

    with open(os.path.join(outdir, "sources.txt"), "w", encoding="utf-8") as f:
        for s in unique:
            f.write(s.url + "\n")
    with open(os.path.join(outdir, "sources-all.txt"), "w", encoding="utf-8") as f:
        for u in all_urls:
            f.write(u + "\n")
    with open(os.path.join(outdir, "sources-adult.txt"), "w", encoding="utf-8") as f:
        for s in adult:
            f.write(f"{s.url}\t{s.total}\t{','.join(s.class_names[:8])}\n")

    with open(os.path.join(outdir, "sources.js"), "w", encoding="utf-8") as f:
        f.write("// Tự sinh bởi probe_sources.py — dán vào app.js\n")
        f.write("const SOURCES = [\n")
        for s in unique:
            mirrors = ",".join(f'"{m["url"]}"' for m in s.mirrors)
            f.write(f'  {{ url: "{s.url}", name: "{s.domain}", total: {s.total}, '
                    f'adult: {str(s.adult).lower()}, mirrors: [{mirrors}] }},\n')
        f.write("];\n")

    with open(os.path.join(outdir, "dead.txt"), "w", encoding="utf-8") as f:
        for d, err in sorted(dead):
            f.write(f"{d}\t{err}\n")

    L = []
    L.append("# Báo cáo dò nguồn MacCMS\n")
    L.append(f"- Thời điểm: {datetime.now(timezone(timedelta(hours=7))).strftime('%d/%m/%Y %H:%M')} (giờ VN)")
    L.append(f"- Đã dò **{len(sources) + len(dead)}** domain · sống **{len(alive)}** endpoint")
    L.append(f"- Nguồn riêng biệt (đã gom mirror): **{len(unique)}** — 18+: **{len(adult)}** · phim thường: **{len(general)}**")
    L.append(f"- Tổng phim đếm được: **{human(sum(s.total for s in unique))}**\n")
    for title, group in (("Nguồn 18+", adult), ("Nguồn phim thường", general)):
        L.append(f"## {title}\n")
        L.append("| # | API | Phim | Danh mục | ms | Mirror |")
        L.append("|---|-----|------|----------|----|--------|")
        for i, s in enumerate(group, 1):
            cats = ", ".join(s.class_names[:6])
            L.append(f"| {i} | `{s.url}` | {human(s.total)} | {cats} | {s.latency_ms} | {len(s.mirrors)} |")
        L.append("")
    if dead:
        L.append(f"## Chết ({len(dead)})\n")
        L.append(", ".join(f"`{d}`" for d, _ in dead[:100]))
    with open(os.path.join(outdir, "report.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(L) + "\n")
    return unique, adult, general


async def main():
    ap = argparse.ArgumentParser(description="Dò nguồn phim MacCMS 采集接口")
    ap.add_argument("-f", "--file")
    ap.add_argument("-d", "--domains")
    ap.add_argument("-o", "--out", default="out")
    ap.add_argument("-c", "--concurrency", type=int, default=40)
    ap.add_argument("-t", "--timeout", type=float, default=10)
    ap.add_argument("--adult-only", action="store_true")
    ap.add_argument("--min-total", type=int, default=0)
    ap.add_argument("--crawl")
    ap.add_argument("--check")
    ap.add_argument("--test-play", action="store_true", help="thử phát 1 phim mỗi nguồn (chỉ đánh dấu)")
    ap.add_argument("--require-play", action="store_true", help="chỉ giữ nguồn phát được (dùng kèm --test-play)")
    ap.add_argument("--no-seed", action="store_true")
    ap.add_argument("--no-dedupe", action="store_true")
    ap.add_argument("--expand", action="store_true",
                    help="sau khi dò, tự thử domain anh em (đổi số đuôi) để tìm mirror")
    ap.add_argument("--top", type=int, default=0)
    args = ap.parse_args()

    timeout = aiohttp.ClientTimeout(total=args.timeout, connect=min(6, args.timeout))
    connector = aiohttp.TCPConnector(limit=args.concurrency * 2, ssl=False, force_close=True)
    sem = asyncio.Semaphore(args.concurrency)

    async with aiohttp.ClientSession(connector=connector) as session:
        if args.check:
            target = norm_domain(args.check)
            if not target:
                sys.exit("URL/domain không hợp lệ")
            print(f"Đang dò {target} ...")
            s = await probe(session, target, timeout, sem, test_play=True)
            print(json.dumps(asdict(s), ensure_ascii=False, indent=2))
            return

        cands = []
        if not args.no_seed:
            cands += [norm_domain(x) for x in SEED_DOMAINS.splitlines()]
        if args.file:
            cands += [norm_domain(x) for x in open(args.file, encoding="utf-8")]
        if args.domains:
            cands += [norm_domain(x) for x in args.domains.split(",")]
        if args.crawl:
            print(f"[crawl] bới domain từ {args.crawl} ...")
            try:
                found = await crawl_domains(session, args.crawl, timeout)
                print(f"[crawl] thấy {len(found)} domain")
                cands += found
            except Exception as e:
                print(f"[crawl] lỗi: {e}")
        cands = sorted({c for c in cands if c})
        if not cands:
            sys.exit("Không có domain nào để dò")

        print(f"\nDò {len(cands)} domain · song song {args.concurrency} · timeout {args.timeout}s")
        print("-" * 62)

        async def run_batch(domains, label=""):
            tasks = [asyncio.create_task(probe(session, d, timeout, sem, args.test_play)) for d in domains]
            srcs, deads, done = [], [], 0
            for coro in asyncio.as_completed(tasks):
                s = await coro
                done += 1
                if s.alive:
                    srcs.append(s)
                    print(f"[{done:>3}/{len(domains)}] SỐNG {s.domain:<30} {human(s.total):>9} phim "
                          f"{'18+' if s.adult else '   '} {s.latency_ms:>5}ms {label}")
                else:
                    deads.append((s.domain, s.error))
            return srcs, deads

        sources, dead = await run_batch(cands)

        if args.expand:
            live_domains = [s.domain for s in sources]
            variants = set()
            for d in live_domains:
                m = re.match(r"^(.*?)(\d+)?(\.[a-z]{2,10})$", d)
                if not m:
                    continue
                base, _, tld = m.groups()
                for n in range(1, 11):
                    v = f"{base}{n}{tld}"
                    if v not in live_domains:
                        variants.add(v)
            variants -= {c for c in cands}
            if variants:
                print(f"\n[expand] thử {len(variants)} domain anh em ...")
                more, more_dead = await run_batch(sorted(variants), "[mirror]")
                sources += more
                dead += more_dead

    unique, adult, general = write_outputs(sources, dead, args.out, args)

    show = adult if args.adult_only else unique
    show = sorted(show, key=lambda x: -x.total)
    if args.top:
        show = show[:args.top]

    print("\n" + "=" * 62)
    print(f"XONG · nguồn riêng {len(unique)} (18+ {len(adult)} · thường {len(general)}) "
          f"· tổng {human(sum(s.total for s in unique))} phim")
    print("=" * 62)
    for s in show:
        mir = f" (+{len(s.mirrors)} mirror)" if s.mirrors else ""
        print(f"  {s.url:<50} {human(s.total):>9} {'[18+]' if s.adult else ''}{mir}")
    print(f"\nXuất ./{args.out}/: sources.json · sources.txt · sources-all.txt · "
          f"sources-adult.txt · sources.js · report.md · dead.txt")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nDừng.")
