#!/usr/bin/env python3
"""Đồng bộ route proxy trong render.yaml + web/.api-proxy với kết quả dò nguồn mới nhất.

Nguyên tắc:
- Nguồn cũ còn sống → giữ nguyên vị trí (client failover không bị xáo trộn).
- Nguồn chết → thay bằng nguồn sống tốt nhất chưa dùng.
- Không đủ nguồn sống → thoát, giữ nguyên config cũ.
- Xong thì sinh lại web/region-map.js (bảng vùng Nhật / Âu Mỹ / Việt…) theo nguồn mới,
  vì type_id của mỗi vùng là do từng nguồn quy định — đổi nguồn là phải map lại.

Số route KHÔNG cố định: đọc đúng số route đang có trong render.yaml (hiện 8).
"""
import os
import re
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RENDER_YAML = os.path.join(REPO, "render.yaml")
PROXY_FILE = os.path.join(REPO, "web", ".api-proxy")
PROBE_OUT = os.path.join(REPO, "probe", "out", "sources-adult.txt")
REGION_PROBE = os.path.join(REPO, "probe", "region_probe.py")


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
    return canonical(url) + "/*"


def route_name(i):
    return "/api/" if i == 0 else f"/api{i + 1}/"


# Chỉ khớp block rewrite /api*/ — đừng đụng route /img/* (service ảnh).
RE_API_BLOCK = re.compile(
    r"(source:\s*/api\d*/\*\s*\n\s*destination:\s*)(https?://\S+)")


def write_proxy_file(bases):
    with open(PROXY_FILE, "w", encoding="utf-8") as f:
        f.write("\n".join(bases) + "\n")


def regen_region_map():
    """Sinh lại bảng vùng miền theo route mới (cần mạng: hỏi class từng nguồn)."""
    if not os.path.exists(REGION_PROBE):
        print("! thiếu probe/region_probe.py — bỏ qua bảng vùng")
        return False
    try:
        r = subprocess.run([sys.executable, REGION_PROBE], cwd=REPO,
                           capture_output=True, text=True, timeout=900)
        print(r.stdout.strip())
        if r.returncode != 0:
            print(r.stderr.strip()[-500:])
            return False
        return True
    except Exception as e:
        print(f"! lỗi sinh bảng vùng: {e}")
        return False


def main():
    with open(RENDER_YAML, encoding="utf-8") as f:
        text = f.read()
    cur = [m.group(2) for m in RE_API_BLOCK.finditer(text)]
    if not cur:
        sys.exit("render.yaml không có route proxy /api* nào")
    cur_base = [canonical(d) for d in cur]

    alive = []
    if os.path.exists(PROBE_OUT):
        with open(PROBE_OUT, encoding="utf-8") as f:
            for line in f:
                url = line.split("\t")[0].strip()
                if url.startswith("http"):
                    alive.append(canonical(url))

    if len(alive) < len(cur_base):
        # thiếu nguồn thì giữ nguyên cái đang chạy, chỉ bù chỗ chết nếu đủ
        pool = [u for u in alive if u not in cur_base]
        dead_slots = sum(1 for u in cur_base if u not in alive) if alive else 0
        if dead_slots and len(pool) < dead_slots:
            sys.exit(f"Chỉ dò được {len(alive)} nguồn sống — giữ nguyên config cũ")

    new_base, used = [], set()
    for u in cur_base:
        if u in alive:
            new_base.append(u)
            used.add(u)
        else:
            new_base.append(None)
    pool = [u for u in alive if u not in used]
    for i, n in enumerate(new_base):
        if n is None and pool:
            new_base[i] = pool.pop(0)
    if any(n is None for n in new_base):
        sys.exit("Không đủ nguồn sống để thay thế — giữ nguyên config cũ")

    new = [with_wild(n) for n in new_base]
    changed = new != cur

    if changed:
        it = iter(new)
        out = RE_API_BLOCK.sub(lambda m: m.group(1) + next(it), text)
        with open(RENDER_YAML, "w", encoding="utf-8") as f:
            f.write(out)
        write_proxy_file(new_base)
        print("Đã đổi nguồn:")
        for old, nw in zip(cur_base, new_base):
            print(f"  {'giữ' if old == nw else old + ' -> ' + nw}")
    else:
        print("Không có nguồn nào chết — giữ nguyên route")

    # Đổi nguồn là type_id theo vùng đổi theo → luôn sinh lại bảng vùng.
    # (Không đổi nguồn thì bảng cũ vẫn đúng, nhưng chạy lại cũng rẻ.)
    ok = regen_region_map()
    if ok and not changed:
        # bảng vùng có thể đổi (nguồn tự thêm/bớt category) → vẫn cần commit
        changed = subprocess.run(["git", "status", "--porcelain", "web/region-map.js"],
                                 cwd=REPO, capture_output=True, text=True).stdout.strip() != ""

    set_output("changed", "true" if changed else "false")


if __name__ == "__main__":
    main()
