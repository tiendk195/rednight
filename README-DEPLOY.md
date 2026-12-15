# Deploy RedNight lên Render

Site tĩnh, không build. Render đọc `render.yaml` và tự dựng **2 service**:

- `rednight` — web tĩnh + 5 route rewrite `/api/` `/api2/` `/api3/` `/api4/` `/api5/` làm proxy
  cùng-origin (thay vai nginx trên VPS) + route `/img/*` trỏ sang service ảnh.
- `rednight-img` — Python nhỏ chạy `img/imgproxy.py`: lấy ảnh gốc từ CDN nguồn,
  resize về webp ~300px (nhẹ hơn 5-6 lần), trả kèm header cache 7 ngày. Kèm theo
  lợi ích phụ: fetch server-side không gửi Referer nên **ảnh bị chống trả lien
  (hotlink) của CDN nguồn vẫn hiện được** — ảnh qua browser trực tiếp thì bị chặn.

Video m3u8 KHÔNG qua proxy — browser gọi thẳng CDN nguồn (như thiết kế gốc).

Fallback: nếu service ảnh ngủ/chết, app.js v2 tự bỏ qua `/img/` và load ảnh gốc
trực tiếp (`img.onerror`), hoặc tắt hẳn bằng cách sửa `CFG.imgProxy = false`
trong `web/app.js` rồi push lại.

## Các bước

1. **Đẩy repo này lên GitHub** (private là được):

   ```bash
   cd render-repo
   git remote add origin git@github.com:<user>/rednight.git   # hoặc URL https
   git push -u origin main
   ```

2. **Render Dashboard** → https://dashboard.render.com
   - **New +** → **Blueprint** → chọn repo `rednight` → **Connect**
   - Render đọc `render.yaml`, hiện 2 service (`rednight` + `rednight-img`)
     → **Apply**
   - Đợi ~2-3 phút build → site sống tại `https://rednight.onrender.com`
     (trùng tên thì Render thêm số đuôi, xem URL trên dashboard).
     **Nếu service ảnh bị đổi tên** (vd `rednight-img-x4k2`) → sửa
     `destination:` của route `/img/*` trong `render.yaml` cho khớp rồi push.

3. **Kiểm tra sống chết:**

   ```bash
   curl -s "https://<url-site>/api/?ac=list" | head -c 200
   # PHẢI thấy {"list":[...],"class":[...]}
   curl -s "https://<url-site>/img/?u=https://www.google.com/favicon.ico&w=60" -o /dev/null -w '%{http_code} %{content_type}\n'
   # PHẢI thấy 200 image/webp (hoặc 302 khi ảnh nguồn không lấy được)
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

## Đăng nhập 18+ (khóa nội dung)

Site bắt đăng nhập trước khi xem: `admin` / mật khẩu riêng. Đăng nhập đúng 1 lần,
trình duyệt nhớ phiên (localStorage `rednight_auth`); nút **Thoát** trên header để đăng xuất.

- Mật khẩu KHÔNG nằm trong code — chỉ có hash SHA-256 có salt (`rednight$v1:` + mật khẩu)
  tại `CFG.auth` trong `web/app.js`.
- **Đổi mật khẩu**: chạy lệnh dưới, dán kết quả vào `CFG.auth.hash` rồi push:
  ```bash
  python3 -c "import hashlib;print(hashlib.sha256(('rednight\$v1:'+__import__('getpass').getpass('mat khau moi: ')).encode()).hexdigest())"
  ```
- Đây là khóa **mức ngăn người lạ** (gate client-side): người biết URL nhưng không có
  mật khẩu sẽ không xem được nội dung; không phải bảo mật máy chủ (file tĩnh vẫn tải
  được nếu ai đó chủ ý mổ xẻ code). Đủ cho mục đích cá nhân.
- Script kiểm thử `web/verify.js` qua cửa bằng biến môi trường: `GATE_PASS=... node verify.js`.

## Lưu ý chi phí

- Static site `rednight`: **free**, luôn chạy (không sleep), 100GB băng
  thông/tháng. Chỉ trả JSON API (nhỏ) — rất dư.
- Service ảnh `rednight-img`: plan **free** nhưng là web service nên
  **ngủ sau 15 phút** không ai xem; lần vào đầu sau giấc ngủ chậm ~30-60s
  (ảnh hiện chậm một đợt rồi bình thường). Free tier dùng chung 750 giờ
  instance/tháng — 1 service chạy 24/7 tốn ~744 giờ, vừa đủ 1 cái.
- Băng thông ảnh (webp ~15-40KB/tấm, browser cache 7 ngày) tính vào 100GB
  của Render; traffic lớn bất thường thì tắt proxy ảnh (`CFG.imgProxy = false`)
  để ảnh load trực tiếp từ nguồn.
- Custom domain + SSL free cho static site.

## Lọc theo vùng miền (Nhật / Âu Mỹ / Việt / Đài / Thái / Latin / Hàn / Trung)

Trang có thanh chọn vùng ngay dưới header. Bấm 1 vùng là toàn bộ lưới phim đổi sang
đúng kho của vùng đó — **gộp song song nhiều nguồn** rồi bỏ trùng, không phải đổi tên
category cho đẹp.

### Nó chạy thế nào

| File | Vai trò |
|---|---|
| `render.yaml` | 13 route `/api/` … `/api13/`, mỗi route là 1 nguồn MacCMS (proxy cùng-origin) |
| `web/.api-proxy` | 8 dòng y hệt, để deploy kiểu VPS/nginx cũng ra đúng 8 block |
| `web/region-map.js` | **tự sinh** — bảng `route + type_id` nào thuộc vùng nào (nạp trước `app.js`) |
| `probe/region_probe.py` | dò từng nguồn, kiểm tra nội dung 10 phim mẫu, sinh `region-map.js` |
| `scripts/update_routes.py` | đổi nguồn chết → cập nhật `render.yaml` + `.api-proxy` + gọi `region_probe` |

Vì sao phải sinh tự động: `type_id` của "日本无码" mỗi nguồn một khác (aosikazy là 24,
apilsbzy5 là 27…). Nguồn chết → đổi nguồn → `type_id` phải map lại, không hardcode được.

### Hai kiểu vùng

- **Theo category** (Nhật, Âu Mỹ, Trung): nguồn có sẵn mục `日本无码` / `欧美无码` / `国产主播`…
  Script lấy 10 phim mẫu, chấm điểm theo kana/JAV/latin… để loại category gắn nhãn sai
  (đã gặp: `fhapi9.com` để mục "欧美性爱" nhưng toàn phim JAV → bị loại).
- **Theo từ khoá** (Việt, Đài, Thái, Latin, Hàn): nguồn không có category riêng, phim chỉ ghi
  trong tên (`越南…`, `台湾SWAG…`). Script dò `?wd=越南` xem nguồn nào có bao nhiêu phim,
  vùng đó = tìm theo từ khoá rồi gộp + bỏ trùng. Đây là lý do vùng Việt vẫn ra phim Việt
  dù không nguồn nào có mục "Việt Nam".

### Chạy tay

```bash
python3 probe/region_probe.py --report   # dò + in bảng, ghi web/region-map.js
python3 scripts/update_routes.py         # đổi nguồn chết + sinh lại bảng vùng
```

Workflow `.github/workflows/update-sources.yml` đã chạy sẵn 04:30 mỗi ngày và commit cả
`render.yaml`, `web/.api-proxy`, `web/region-map.js` → Render tự deploy. Nguồn chết là bảng
vùng tự lành, không phải sửa tay.

### Thêm / bớt vùng

Sửa `CAT_RULES` (vùng có category) hoặc `KW_REGIONS` (vùng theo từ khoá) trong
`probe/region_probe.py`, chạy lại script, commit `web/region-map.js`. Muốn thêm nguồn thứ 9
thì thêm 1 route `/api9/` trong `render.yaml` + 1 dòng trong `web/.api-proxy` +
`'/api9/'` vào `CFG.apis` trong `web/app.js`.
