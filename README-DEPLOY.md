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
