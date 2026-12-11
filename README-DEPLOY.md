# Deploy RedNight lên Render

Site tĩnh, không build. Render đọc `render.yaml` và tự dựng: web tĩnh + 3 route
rewrite `/api/` `/api2/` `/api3/` làm proxy cùng-origin (thay vai nginx trên VPS).
Video m3u8 KHÔNG qua proxy — browser gọi thẳng CDN nguồn (như thiết kế gốc).

## Các bước

1. **Đẩy repo này lên GitHub** (private là được):

   ```bash
   cd render-repo
   git remote add origin git@github.com:<user>/rednight.git   # hoặc URL https
   git push -u origin main
   ```

2. **Render Dashboard** → https://dashboard.render.com
   - **New +** → **Blueprint** → chọn repo `rednight` → **Connect**
   - Render đọc `render.yaml`, hiện 1 static site tên `rednight` → **Apply**
   - Đợi ~1 phút build → site sống tại `https://rednight.onrender.com`
     (trùng tên thì Render thêm số đuôi, xem URL trên dashboard)

3. **Kiểm tra sống chết:**

   ```bash
   curl -s "https://<url-site>/api/?ac=list" | head -c 200
   # PHẢI thấy {"list":[...],"class":[...]}
   ```

   Mở site, bấm 1 phim, xem video phát thật (console không đỏ).

4. **Custom domain (tuỳ chọn):** Site → Settings → Custom Domains → thêm domain,
   trỏ CNAME về `rednight.onrender.com`. SSL tự động.

## Đổi nguồn phim

Sửa 3 dòng `destination:` trong `render.yaml` (lấy từ kết quả dò của
`probe/probe_sources.py`), push lại → Render tự deploy lại (~1 phút).

## Tự động đổi nguồn (GitHub Actions) — bật sẵn

Workflow `.github/workflows/update-sources.yml` chạy lúc **04:30 sáng mỗi ngày**
(giờ VN):

1. Chạy `probe/probe_sources.py --adult-only` — dò ~90 seed domain nhúng sẵn,
   lọc nguồn 18+ sống, sắp theo số phim giảm dần.
2. `scripts/update_routes.py` ghép vào `render.yaml`: nguồn cũ **còn sống giữ
   nguyên vị trí** (client failover không bị xáo trộn), nguồn chết được thay
   bằng nguồn tốt nhất chưa dùng. Không có gì đổi → không commit.
3. Nếu đổi → commit bằng `github-actions[bot]` → Render tự sync blueprint và
   deploy lại trong ~1 phút.

Xem báo cáo dò nguồn: tab **Actions** → chạy mới nhất → artifact `probe-report`
(chứa `report.md`, `sources.json`, danh sách chết). Chạy tay bất cứ lúc nào:
**Actions → update-sources → Run workflow** (tick *Dò kỹ* để test cả phát
thật + dò mở rộng domain anh em, ~15 phút).

Lưu ý:
- Repo private: mỗi lần chạy tốn ~5 phút trong gói free 2000 phút/tháng — dư.
- GitHub tắt lịch của repo private không có commit gì 60 ngày. Nghỉ >60 ngày
  thì vào Actions bấm Run workflow một lần là bật lại.
- Nếu site ngưng chạy (Render xoá service) workflow vẫn chạy vô ích — không
  gây hại, chỉ tốn phút.

## Nếu `/api/` trả 404 / HTML thay vì JSON

Nghĩa là rewrite của Render không proxy được nguồn đó → chuyển sang phương án
Docker ở `~/projects/rednight/fallback-docker/` (nginx trong container, config
giống hệt VPS: UA giả lập Chrome + cache 5 phút). Push thư mục đó lên 1 repo
riêng, trên Render tạo **New + → Web Service**, runtime tự nhận Docker.

## Lưu ý chi phí

- Static site: **free**, luôn chạy (không sleep như web service), 100GB băng
  thông/tháng. Ảnh bìa KHÔNG qua Render (browser load trực tiếp từ nguồn),
  nên 100GB là rất dư.
- Custom domain + SSL free cho static site.
