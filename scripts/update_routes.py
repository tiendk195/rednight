#!/usr/bin/env python3
"""Đồng bộ 3 destination trong render.yaml với kết quả dò nguồn mới nhất (probe/out).

Nguyên tắc:
- Nguồn cũ còn sống → giữ nguyên vị trí (ít churn, client failover không bị đổi line).
- Nguồn chết → thay bằng nguồn sống tốt nhất (nhiều phim nhất) chưa được dùng.
- Không đủ 3 nguồn sống, hoặc không có gì đổi → thoát không sửa file.
"""
import os
import re
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RENDER_YAML = os.path.join(REPO, "render.yaml")
PROBE_OUT = os.path.join(REPO, "probe", "out", "sources-adult.txt")
MIN_SOURCES = 3


def set_output(key, value):
    gi = os.environ.get("GITHUB_OUTPUT")
    if gi:
        with open(gi, "a", encoding="utf-8") as f:
            f.write(f"{key}={value}\n")


def canonical(url):
    """URL so sánh được: bỏ đuôi wildcard /* và dấu / cuối."""
    u = re.sub(r"/\*$", "", url.strip())
    return u.rstrip("/")


def with_wild(url):
    """Destination đầy đủ cho render.yaml: canonical + /* (wildcard truyền path)."""
    return canonical(url) + "/*"


# Chỉ khớp block rewrite /api*/ — đừng đụng vào route /img/* (service ảnh).
# destination đầy đủ có đuôi /* (wildcard truyền phần path của /api/*);
# so sánh với nguồn dò được qua canonical().
RE_API_BLOCK = re.compile(
    r"(source:\s*/api\d*/\*\s*\n\s*destination:\s*)(https?://\S+)")


def main():
    with open(RENDER_YAML, encoding="utf-8") as f:
        text = f.read()
    cur = [m.group(2) for m in RE_API_BLOCK.finditer(text)]
    if len(cur) < MIN_SOURCES:
        sys.exit(f"render.yaml chỉ có {len(cur)} route rewrite, cần {MIN_SOURCES}")
    cur_base = [canonical(d) for d in cur]

    alive = []
    if os.path.exists(PROBE_OUT):
        with open(PROBE_OUT, encoding="utf-8") as f:
            for line in f:
                url = line.split("\t")[0].strip()
                if url.startswith("http"):
                    alive.append(url)
    if len(alive) < MIN_SOURCES:
        sys.exit(f"Chỉ dò được {len(alive)} nguồn sống (<{MIN_SOURCES}) — giữ nguyên config cũ")

    # Giữ nguồn cũ còn sống theo đúng vị trí, đánh dấu chỗ chết = None
    alive = [canonical(u) for u in alive]
    new_base, used = [], set()
    for u in cur_base:
        if u in alive:
            new_base.append(u)
            used.add(u)
        else:
            new_base.append(None)
    pool = [u for u in alive if u not in used]
    dead_slots = sum(1 for n in new_base if n is None)
    if len(pool) < dead_slots:
        sys.exit(f"Chỉ còn {len(pool)} nguồn mới cho {dead_slots} chỗ chết — giữ nguyên config cũ")
    new_base = [n if n is not None else pool.pop(0) for n in new_base]
    if any(n is None for n in new_base):
        sys.exit("Không đủ nguồn sống để thay thế — giữ nguyên config cũ")

    # Gắn lại đuôi /* (wildcard truyền phần path của /api/*)
    new = [with_wild(n) for n in new_base]

    if new == cur:
        print("Không có nguồn nào chết — render.yaml giữ nguyên")
        set_output("changed", "false")
        return

    it = iter(new)
    out = RE_API_BLOCK.sub(lambda m: m.group(1) + next(it), text)
    with open(RENDER_YAML, "w", encoding="utf-8") as f:
        f.write(out)
    print("Đã đổi nguồn:")
    for old, nw in zip(cur_base, new_base):
        mark = "giữ" if old == nw else f"{old} -> {nw}"
        print(f"  {mark}")
    set_output("changed", "true")
    set_output("sources", " ".join(new))


if __name__ == "__main__":
    main()
