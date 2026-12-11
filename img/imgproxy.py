#!/usr/bin/env python3
# =====================================================================
# RedNight image proxy
#   GET /?u=<url-ảnh-gốc>&w=<chiều-rộng>
#   → resize + chuyển WEBP + cache ra đĩa
#
# Chạy sau nginx (127.0.0.1:8791), không mở ra ngoài.
#   systemd: rednight-img.service  (xem file cùng thư mục)
#   Test:    curl -sI 'http://127.0.0.1:8791/?u=https://.../a.jpg&w=300'
# =====================================================================
import hashlib
import io
import ipaddress
import os
import socket
import sys
import time
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    from PIL import Image
except Exception:                                    # pragma: no cover
    print('Thiếu Pillow: sudo apt-get install -y python3-pil', file=sys.stderr)
    raise

CACHE = os.environ.get('IMG_CACHE', '/var/cache/rednight-img')
HOST = os.environ.get('IMG_HOST', '127.0.0.1')
PORT = int(os.environ.get('IMG_PORT', '8791'))
TTL = int(os.environ.get('IMG_TTL', str(7 * 86400)))       # 7 ngày
MAX_W = int(os.environ.get('IMG_MAX_W', '900'))            # chặn resize khổng lồ
MAX_BYTES = int(os.environ.get('IMG_MAX_BYTES', str(8 * 1024 * 1024)))
TIMEOUT = float(os.environ.get('IMG_TIMEOUT', '8'))
UA = ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/124.0 Safari/537.36')

os.makedirs(CACHE, exist_ok=True)


def host_is_public(host: str) -> bool:
    """Chặn SSRF: không cho proxy chạm vào IP nội bộ / loopback / link-local."""
    if not host:
        return False
    try:
        infos = socket.getaddrinfo(host, None)
    except Exception:
        return False
    if not infos:
        return False
    for info in infos:
        try:
            ip = ipaddress.ip_address(info[4][0])
        except ValueError:
            return False
        if (ip.is_private or ip.is_loopback or ip.is_link_local
                or ip.is_reserved or ip.is_multicast or ip.is_unspecified):
            return False
    return True


def cache_path(key: str) -> str:
    d = os.path.join(CACHE, key[:2])
    os.makedirs(d, exist_ok=True)
    return os.path.join(d, key + '.webp')


def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={
        'User-Agent': UA,
        'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8',
        'Referer': '',                     # nhiều CDN chặn referer lạ
    })
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        ctype = (r.headers.get('Content-Type') or '').lower()
        if ctype and not ctype.startswith('image/') and 'octet-stream' not in ctype:
            raise ValueError('not an image: ' + ctype)
        buf = r.read(MAX_BYTES + 1)
    if len(buf) > MAX_BYTES:
        raise ValueError('image too large')
    return buf


def to_webp(data: bytes, width: int) -> bytes:
    im = Image.open(io.BytesIO(data))
    im.load()
    if im.mode in ('RGBA', 'LA', 'P'):
        im = im.convert('RGBA')
        bg = Image.new('RGB', im.size, (11, 8, 9))
        bg.paste(im, mask=im.split()[-1])
        im = bg
    elif im.mode != 'RGB':
        im = im.convert('RGB')
    w, h = im.size
    if w > width:
        im = im.resize((width, max(1, round(h * width / w))), Image.LANCZOS)
    out = io.BytesIO()
    im.save(out, 'WEBP', quality=78, method=4)
    return out.getvalue()


class Handler(BaseHTTPRequestHandler):
    server_version = 'RedNightImg/1.0'

    def log_message(self, fmt, *args):        # log gọn, khỏi spam journal
        pass

    def _redirect(self, url: str):
        self.send_response(302)
        self.send_header('Location', url)
        self.send_header('Cache-Control', 'public, max-age=600')
        self.end_headers()

    def do_GET(self):
        try:
            q = urllib.parse.urlparse(self.path)
            if q.path == '/healthz':               # Render health check
                data = b'ok'
                self.send_response(200)
                self.send_header('Content-Type', 'text/plain')
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            if q.path not in ('/', '/img', '/img/'):
                self.send_error(404)
                return
            args = urllib.parse.parse_qs(q.query)
            url = (args.get('u') or [''])[0].strip()
            if not url:
                self.send_error(400, 'missing u')
                return
            try:
                width = int((args.get('w') or ['300'])[0])
            except ValueError:
                width = 300
            width = max(60, min(MAX_W, width))

            p = urllib.parse.urlparse(url)
            if p.scheme not in ('http', 'https') or not p.hostname:
                self.send_error(400, 'bad url')
                return

            key = hashlib.sha1(f'{url}|{width}'.encode()).hexdigest()
            fp = cache_path(key)

            if os.path.exists(fp) and time.time() - os.path.getmtime(fp) < TTL:
                data = open(fp, 'rb').read()
            else:
                if not host_is_public(p.hostname):
                    # host nội bộ hoặc không resolve được → trả ảnh gốc cho trình duyệt tự lấy
                    self._redirect(url)
                    return
                try:
                    raw = fetch(url)
                    data = to_webp(raw, width)
                except Exception:
                    # nguồn ảnh chết / chặn → để trình duyệt thử lấy trực tiếp, không hiện ô trắng
                    self._redirect(url)
                    return
                tmp = fp + '.tmp'
                with open(tmp, 'wb') as f:
                    f.write(data)
                os.replace(tmp, fp)

            self.send_response(200)
            self.send_header('Content-Type', 'image/webp')
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Cache-Control', 'public, max-age=604800, immutable')
            self.end_headers()
            self.wfile.write(data)
        except BrokenPipeError:
            pass
        except Exception as e:
            try:
                self.send_error(500, str(e)[:120])
            except Exception:
                pass


if __name__ == '__main__':
    print(f'rednight-img on {HOST}:{PORT}, cache={CACHE}', flush=True)
    ThreadingHTTPServer.daemon_threads = True
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    srv.serve_forever()
