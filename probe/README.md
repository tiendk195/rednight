# Zaka Probe Nguồn — công cụ dò API phim MacCMS (苹果CMS)

Bộ script dò **采集接口 (API thu thập)** của các resource site MacCMS: kiểm tra domain còn sống,
đếm số phim, đọc danh mục, tự phân loại **18+ / phim thường**, gom **mirror trùng nội dung**,
xuất ra danh sách dùng được ngay cho web phim.

Không tải phim nào về máy — chỉ đọc JSON metadata từ API công khai của các resource site.

---

## 1. Cài đặt

```bash
pip install aiohttp          # chỉ cần 1 thư viện
python3 probe_sources.py     # chạy thử
```

Yêu cầu: Python 3.8+.

---

## 2. Chạy cơ bản

```bash
# dò toàn bộ danh sách có sẵn (~90 domain, đã lọc sẵn nguồn sống)
python3 probe_sources.py

# chỉ lấy nguồn 18+
python3 probe_sources.py --adult-only

# dò thêm danh sách domain của mày
python3 probe_sources.py -f domains.txt

# dò vài domain lẻ
python3 probe_sources.py -d abc.com,xyz.net

# dò + tự thử domain anh em (đổi số đuôi: abc1 → abc2, abc3...) để tìm mirror
python3 probe_sources.py --expand

# thử xem nguồn có phát được thật không (HEAD file m3u8 đầu tiên)
python3 probe_sources.py --test-play

# chỉ giữ nguồn phát được
python3 probe_sources.py --test-play --require-play

# kiểm tra 1 nguồn duy nhất, in chi tiết
python3 probe_sources.py --check https://apiyutu.com

# bới domain từ 1 trang bất kỳ (trang nav, blog, forum...)
python3 probe_sources.py --crawl https://trang-nav-cua-may.com

# nhanh hơn / chậm hơn
python3 probe_sources.py -c 80 -t 6      # 80 request song song, timeout 6s
```

### Bảng tham số

| Flag | Ý nghĩa |
|---|---|
| `-f, --file` | File danh sách domain (mỗi dòng 1 cái, `#` là comment) |
| `-d, --domains` | Domain cách nhau dấu phẩy |
| `-o, --out` | Thư mục xuất (mặc định `out`) |
| `-c, --concurrency` | Số request song song (mặc định 40) |
| `-t, --timeout` | Timeout mỗi request, giây (mặc định 10) |
| `--adult-only` | Chỉ in nguồn 18+ |
| `--min-total` | Chỉ giữ nguồn có ≥ N phim |
| `--test-play` | Thử phát 1 phim mỗi nguồn (đánh dấu, không loại) |
| `--require-play` | Loại nguồn không phát được (dùng kèm `--test-play`) |
| `--expand` | Tự sinh & dò domain anh em để tìm mirror |
| `--crawl` | Bới domain từ 1 URL |
| `--check` | Dò đúng 1 domain, in JSON chi tiết |
| `--no-seed` | Không dùng danh sách có sẵn |
| `--no-dedupe` | Không gom mirror, giữ tất cả |
| `--top N` | Chỉ in N nguồn đầu |

---

## 3. Kết quả (`./out/`)

| File | Dùng làm gì |
|---|---|
| `sources.json` | Dữ liệu đầy đủ: url, số phim, danh mục, phân loại, latency, mirror, ảnh mẫu |
| `sources.txt` | URL còn sống, mỗi dòng 1 cái — **dùng trực tiếp cho `.api-proxy` khi deploy** |
| `sources-all.txt` | Tất cả endpoint (kể cả mirror) |
| `sources-adult.txt` | Riêng nguồn 18+ kèm số phim + danh mục |
| `sources.js` | Mảng `const SOURCES = [...]` nhúng thẳng vào frontend |
| `report.md` | Báo cáo bảng biểu, đọc bằng mắt |
| `dead.txt` | Domain chết + lý do (lần sau khỏi dò lại) |

**Kết quả lần chạy 11/12/2026:** 28 nguồn riêng biệt — 14 nguồn 18+ · 14 nguồn phim thường —
tổng **3.921.000 phim**, 21/28 nguồn phát được thật.

---

## 4. Cách nhúng vào web phim (quan trọng)

### 4.1 Lấy danh sách phim → phải qua proxy same-origin

Trình duyệt gọi thẳng domain nguồn sẽ bị **CORS chặn**. Cách gọn nhất: nginx reverse proxy
trong chính site của mày.

`out/sources.txt` (3 dòng đầu) → dùng cho file cấu hình proxy:

```
https://apiyutu.com/api.php/provide/vod/
https://lbapi9.com/api.php/provide/vod/
https://slapibf.com/api.php/provide/vod/
```

nginx:

```nginx
location /api/ {
    proxy_pass https://apiyutu.com/api.php/provide/vod/;
    proxy_set_header Host apiyutu.com;
    proxy_set_header User-Agent "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0";
    proxy_ssl_server_name on;
    resolver 8.8.8.8 1.1.1.1 valid=300s;
    proxy_cache apicache;
    proxy_cache_valid 200 5m;
}
```

Frontend chỉ gọi `/api/?ac=videolist&pg=1&pagesize=24` → same-origin, không CORS,
không cần server Node, deploy thuần static.

### 4.2 Video (m3u8) → TUYỆT ĐỐI không proxy

Để **browser gọi thẳng** domain nguồn. Proxy m3u8/ts qua server = băng thông nổ + IP datacenter
bị 403 (防盗链). HLS player không tự chạy m3u8 trên Chrome → dùng `hls.js`:

```js
if (Hls.isSupported()) {            // check cái này TRƯỚC
  hls = new Hls(); hls.loadSource(url); hls.attachMedia(video);
} else { video.src = url; }         // Safari/iOS native
```

Đặt timeout ~12s, `readyState < 2` thì báo lỗi + nhảy nguồn khác.

### 4.3 Failover phải làm ở frontend

Server không biết phim có phát được không (nó bị 403, chỉ browser khách mới biết). Nên:

```js
const S = { line: 0, dead: new Set() };
// fetch lỗi → thử line kế tiếp → được thì giữ; chết thì S.dead.add(i)
```

---

## 5. Thêm nguồn mới

1. **Sửa `SEED_DOMAINS`** trong `probe_sources.py` — thêm domain, chạy lại.
2. Hoặc tạo `domains.txt` rồi `-f domains.txt`.
3. Hoặc `--crawl <url>` bới từ trang nav / group chia sẻ.
4. `collect_seeds.py` — bới domain từ các repo config TVBox công khai trên GitHub:

```bash
python3 collect_seeds.py        # → seed_extra.txt
python3 probe_sources.py -f seed_extra.txt
```

Cách nhận diện nguồn 18+: đọc danh mục trả về, có **麻豆 / 传媒 / 无码 / 自拍 / 探花 / 主播 / 换脸**
≥2 mục → script tự xếp vào nhóm 18+. Chỉ có 伦理 / 写真 lẻ tẻ thì không tính.

---

## 6. Chạy định kỳ (domain chết liên tục)

Domain mấy nguồn này đổi/tháng là bình thường. Cron 1 lần/ngày, tự cập nhật danh sách:

```bash
0 4 * * * cd /path/to/probe && python3 probe_sources.py --expand >/dev/null 2>&1
```

Rồi script deploy đọc `out/sources.txt` sinh lại config proxy.

---

## 7. Ghi chú

- Chỉ đọc metadata công khai (`?ac=list`, `?ac=videolist`, `?ac=detail`), **không tải phim**.
- Nguồn chết/xoay domain là chuyện thường — cứ chạy lại script.
- `--test-play` dùng HEAD nên đôi khi báo fail oan (server chặn HEAD) — mở web thử là biết.
- Tên phim phần lớn là tiếng Trung vì nằm bên nguồn, không phải bên mình.
