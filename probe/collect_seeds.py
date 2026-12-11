#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
collect_seeds.py — bới domain MacCMS từ các repo config TVBox công khai trên GitHub.
Chạy: python3 collect_seeds.py  → ghi ra seed_extra.txt (mỗi dòng 1 domain)
"""
import json
import re
import sys
import urllib.request

REPOS = [
    "gaotianliuyun/gao",
    "liu673cn/box",
    "qist/tvbox",
    "xyq254245/xyqonlinerule",
    "PizazzGY/TVBox",
    "FongMi/TV",
    "takagen99/Box",
    "CatVodTVOfficial/TVBoxOSC",
    "yuanhv520/TVBox",
    "lizongying/tvbox",
]

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0"}

RE_API = re.compile(r"(?:https?:)?//([a-z0-9][a-z0-9\-\.]{2,60}\.[a-z]{2,8})/api\.php/provide/vod", re.I)
RE_ANY = re.compile(r"(?:https?:)?//([a-z0-9][a-z0-9\-\.]{2,60}\.[a-z]{2,8})/(?:api\.php|api\.php/provide)", re.I)


def get(url, timeout=20):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "ignore")


def list_files(repo, branch="main"):
    out = []
    for br in (branch, "master", "release"):
        try:
            data = json.loads(get(f"https://api.github.com/repos/{repo}/contents/?ref={br}"))
            if isinstance(data, list):
                out = [(repo, br, f["name"]) for f in data
                       if f.get("type") == "file" and f["name"].lower().endswith((".json", ".txt"))]
                if out:
                    return out
        except Exception:
            continue
    return out


def main():
    found = set()
    for repo in REPOS:
        files = list_files(repo)
        if not files:
            print(f"[skip] {repo}")
            continue
        print(f"[{repo}] {len(files)} file")
        for r, br, name in files:
            if name.lower() in ("package.json", "tsconfig.json", "package-lock.json"):
                continue
            url = f"https://raw.githubusercontent.com/{r}/{br}/{name}"
            try:
                txt = get(url, timeout=15)
            except Exception:
                continue
            for m in RE_API.finditer(txt):
                found.add(m.group(1).lower())
    with open("seed_extra.txt", "w") as f:
        f.write("\n".join(sorted(found)) + "\n")
    print(f"\nTổng: {len(found)} domain → seed_extra.txt")
    for d in sorted(found):
        print(" ", d)


if __name__ == "__main__":
    main()
