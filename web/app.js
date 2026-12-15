/* ============================================================
   站点配置 —— 换站只需改这一段
   ============================================================ */
const CFG = {
  // 线路表：/api/ 是主源，/api2/…/api5/ 是备源（.api-proxy 写第2…5行才有）。
  // 主源拿不到数据时自动往后切；只配了一个源的站，后几条会 404，跳过即可。
  apis: ['/api/', '/api2/', '/api3/', '/api4/', '/api5/', '/api6/', '/api7/', '/api8/', '/api9/', '/api10/', '/api11/', '/api12/', '/api13/'],
  pageSize: 24,              // so video moi trang
  hotCats: 14,               // so muc toi da tren thanh danh muc
  regionMix: 3,              // vùng "Tất cả": gộp tối đa bao nhiêu nhóm thể loại
  regionSrcs: 4,             // mỗi lần gộp tối đa bao nhiêu nguồn
  autoSyncHours: 8,          // tu dong cap nhat phim moi moi 8 tieng

  // Ảnh bìa đi qua proxy resize của site (img/imgproxy.py) → webp ~300px, nhẹ hơn 5-6 lần.
  // Chưa dựng service thì đổi thành false, ảnh tự lấy trực tiếp từ nguồn.
  imgProxy: true,
  imgWidth: 300,             // thumbnail lưới
  imgWidthBig: 480,          // poster trang chi tiết

  // Khóa 18+: bắt đăng nhập trước khi xem nội dung. Chỉ lưu hash SHA-256 có salt
  // của mật khẩu — KHÔNG lưu mật khẩu gốc trong code. Đổi mật khẩu: tính hash mới
  // bằng lệnh trong README-DEPLOY.md (mục "Đăng nhập") rồi thay giá trị hash dưới đây.
  auth: {
    user: 'admin',
    salt: 'rednight$v1',
    hash: 'dce34064908a9002cf1aa147a42a6098cb63216cdbcb04c1e3e37a1af7faf96d',
    key: 'rednight_auth',    // localStorage nhớ phiên đã đăng nhập
  },

  // ⚠️ 题材站必填：用户点了具体题材（黑人 / 校服 / 男男GV / 熟女…）时，
  // 把题材词写在这里，全站内容都会被限定在这个题材内。
  // 留空 = 通用站（展示源站全量）。不填会被部署闸门拦下来。
  topic: '',                 // 例：'黑人'
  // 题材站的分类条：写这个题材内部的细分词，别照搬源站分类
  topicCats: [],
};

/* ── 工具 ───────────────────────────── */
const $ = (s, p = document) => p.querySelector(s);
const $$ = (s, p = document) => [...p.querySelectorAll(s)];
const esc = t => String(t ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// bỏ dấu tiếng Việt + lowercase, để so khớp từ điển
const deaccent = s => String(s ?? '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/đ/g, 'd').replace(/Đ/g, 'D')
  .toLowerCase().trim();

const fmtCount = n => n >= 1000 ? Math.round(n / 1000) + 'k' : String(n || '');

const fmtTime = s => {
  s = Math.max(0, Math.floor(+s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`
           : `${m}:${String(x).padStart(2, '0')}`;
};

// ảnh: qua proxy resize của site, lỗi thì tự quay về ảnh gốc
const imgUrl = (u, w = CFG.imgWidth) => {
  if (!u) return '';
  if (!CFG.imgProxy || !/^https?:\/\//i.test(u)) return u;
  return `/img/?u=${encodeURIComponent(u)}&w=${w}`;
};

async function api(params, allowFailover = true) {
  const u = new URL(CFG.apis[S.line], location.origin);
  Object.entries(params).forEach(([k, v]) => v != null && u.searchParams.set(k, v));
  try {
    const r = await fetch(u, { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } catch (e) {
    // 当前线路拿不到数据 → 顺次试下一条，全试完才真报错
    if (allowFailover) {
      for (let i = S.line + 1; i < CFG.apis.length; i++) {
        if (S.dead.has(i)) continue;
        try {
          const u2 = new URL(CFG.apis[i], location.origin);
          Object.entries(params).forEach(([k, v]) => v != null && u2.searchParams.set(k, v));
          const r2 = await fetch(u2, { headers: { Accept: 'application/json' } });
          if (!r2.ok) { S.dead.add(i); continue; }
          S.line = i;                       // 切过去，后续都走这条
          return await r2.json();
        } catch (_) { S.dead.add(i); }
      }
    }
    throw e;
  }
}

// Gọi 1 route cụ thể (/api6/…) mà KHÔNG đổi线路 hiện tại — dùng cho bảng vùng miền,
// vì mỗi vùng nằm ở một nguồn khác nhau, không thể đi theo kiểu failover tuần tự.
async function apiRoute(route, params) {
  const u = new URL(route, location.origin);
  Object.entries(params).forEach(([k, v]) => v != null && u.searchParams.set(k, v));
  const r = await fetch(u, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

/* ── Vùng miền ──────────────────────── */
// Bảng do probe/region_probe.py sinh ra (web/region-map.js) — đổi nguồn là nó tự cập nhật.
const REGIONS = () => (window.REGION_MAP?.regions || []);
const regById = id => REGIONS().find(r => r.id === id) || null;

function renderRegions() {
  const box = $('#regions');
  if (!box) return;
  const list = REGIONS();
  if (!list.length) { box.hidden = true; return; }
  box.hidden = false;
  const items = [{ id: '', name: 'Tất cả', flag: '🌏' }, ...list];
  box.innerHTML = items.map(r =>
    `<button type="button" class="rg${String(r.id) === String(S.region) ? ' on' : ''}" data-rg="${r.id}">
       <span class="rg-f" aria-hidden="true">${r.flag}</span>${esc(r.name)}</button>`).join('');
}

/* ── 状态 ───────────────────────────── */
const S = {
  view: 'home',              // home | detail
  cat: '', kw: '', page: 1, pages: 1, total: 0, list: [], cats: [], loading: false,
  detail: null,
  line: 0, dead: new Set(),   // line=当前线路下标，dead=已确认不可用的线路
  listLine: 0,               // 当前列表是用哪条线路拉的（防止换源后 ID 混着用）
  searchTerms: [],           // từ khoá đã dịch sang tiếng Trung
  refreshing: false,
  resumeLine: 0,
  region: '',                // '' = tất cả, hoặc id vùng: jp / us / vn / tw / th / la / kr / cn
  regionCats: {},            // type_id giả ('r0','r1'…) → nhóm thể loại của vùng
  catSrc: null,              // nhóm đang chọn (null = gộp cả vùng)
  srcOf: {},                 // vod_id → route nguồn (để mở đúng nguồn khi bấm vào phim)
  year: '',                  // lọc theo năm phát hành: '' = tất cả, '2026'…, 'pre' = trước đó
  area: '',                  // lọc theo quốc gia (vod_area): '' = tất cả, hoặc id trong AREA_OPTS
  sort: 'year',              // 'year' = năm phát hành mới nhất trước (mặc định), 'time' = mới cập nhật
  homeScroll: 0,             // vị trí cuộn trang danh sách (quay lại đúng chỗ sau khi xem phim)
};

/* ── 骨架屏 ─────────────────────────── */
const skeleton = (n = 18) =>
  `<div class="grid">${'<div class="sk"></div>'.repeat(n)}</div>`;

const detailSkeleton = () => `<div class="detail d-sk">
  <div class="d-poster sk"></div>
  <div class="d-sklines">
    <div class="sk-line w70"></div>
    <div class="sk-line w40"></div>
    <div class="sk-line w90"></div>
    <div class="sk-line w90"></div>
    <div class="sk-line w60"></div>
  </div>
</div>`;

/* ── 卡片 ───────────────────────────── */
function card(v) {
  const tag = v.vod_remarks || '';
  const cat = v.type_name || '';
  const yr = yearOf(v) || (v.vod_time || '').slice(0, 4);
  const code = (v.vod_name || '').match(/^[A-Z]{2,5}[-\s]?\d{2,5}/i);
  return `<article class="card" data-id="${v.vod_id}" tabindex="0">
    <div class="thumb">
      ${code ? `<span class="badge badge-tag">${esc(code[0])}</span>` : ''}
      ${tag ? `<span class="badge badge-hd">${esc(tag)}</span>` : ''}
      <img data-src="${esc(imgUrl(v.vod_pic))}" data-raw="${esc(v.vod_pic || '')}" alt="${esc(v.vod_name)}" loading="lazy">
      <span class="play-hint"><span>
        <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
      </span></span>
    </div>
    <div class="c-name">${esc(v.vod_name)}</div>
    <div class="c-sub">
      ${cat ? `<span class="c-cat">${esc(viName({ type_id: v.type_id, type_name: cat }))}</span>` : ''}
      ${yr ? `<span>${yr}</span>` : ''}
    </div>
  </article>`;
}

/* ── 懒加载 ─────────────────────────── */
const io = new IntersectionObserver(es => {
  es.forEach(e => {
    if (!e.isIntersecting) return;
    const img = e.target;
    io.unobserve(img);
    const src = img.dataset.src;
    if (!src) return;
    img.onload = () => img.classList.add('in');
    // proxy 挂了 / 图 404 → 退回 ảnh gốc，绝不留一块空图
    img.onerror = () => {
      const raw = img.dataset.raw;
      if (raw && img.src !== raw) { img.removeAttribute('data-raw'); img.src = raw; }
      else img.style.display = 'none';
    };
    img.src = src;
  });
}, { rootMargin: '260px' });

const bindLazy = root => $$('img[data-src]', root).forEach(i => io.observe(i));

/* ── 搜索：Việt → Trung ─────────────── */
// Nguồn phim là tiếng Trung. Người xem gõ "vú to", "không che" mà search thẳng thì ra 0 kết quả.
// Bảng dưới đây dịch từ khoá Việt sang từ tương ứng bên nguồn (key đã bỏ dấu).
const VI_ZH = {
  // che / không che / phụ đề
  'khong che': '无码', 'uncensored': '无码', 'co che': '有码', 'censored': '有码',
  'phu de': '字幕', 'vietsub': '字幕', 'viet sub': '字幕', 'sub viet': '字幕', 'khong phu de': '无字幕',
  'jav': 'JAV', 'hd': 'HD', 'full hd': 'HD', '4k': '4K',
  // hành vi
  'loạn luân': '乱伦', 'loan luan': '乱伦', 'ngoai tinh': '出轨', 'ngoại tình': '出轨',
  'cuong hiep': '强奸', 'hiep dam': '强奸', 'hiep dam tap the': '轮奸', 'tap the hiep dam': '轮奸',
  'quay len': '偷拍', 'trom quay': '偷拍', 'tu quay': '自拍', 'quay lai': '自拍',
  'khau dam': '口交', 'oral': '口交', 'liem': '舔', 'xuat tinh': '射精',
  'xuat trong': '中出', 'creampie': '中出', 'xuat ngoai': '颜射', 'nuot tinh': '吞精',
  'anal': '肛交', 'duong hau': '肛交', '3p': '3P', 'thac loan': '3P', 'tap the': '群交',
  'sm': 'SM', 'bung troi': '捆绑', 'troi': '捆绑', 'bao dam': '调教', 'ban tinh': '调教',
  // tuổi / ngoại hình
  'hoc sinh': '学生', 'nu sinh': '学生', 'sinh vien': '大学生',
  'tre': '少女', 'thieu nu': '少女', 'non': '萝莉', 'loli': '萝莉',
  'may bay ba gia': '熟女', 'gai gia': '熟女', 'chi dep': '熟女', 'milf': '熟女', 'chinh chin': '熟女',
  'nguc to': '巨乳', 'vu to': '巨乳', 'buoi to': '巨乳', 'big tits': '巨乳',
  'nguc nho': '贫乳', 'vu nho': '贫乳', 'mong to': '美臀',
  'chan dai': '长腿', 'da trang': '白皙', 'toc dai': '长发',
  'xinh dep': '美女', 'gai xinh': '美女', 'my nu': '美女', 'dep gai': '美女',
  'de thuong': '可爱', 'cute': '可爱', 'quyen ru': '诱惑', 'sexy': '性感', 'goi cam': '性感',
  // trang phục
  'dong phuc': '制服', 'dong phuc hoc sinh': '学生制服', 'tat': '丝袜', 'vo': '丝袜',
  'ol': 'OL', 'van phong': 'OL', 'cong so': 'OL', 'noi y': '内衣', 'do lot': '内衣', 'lingerie': '内衣',
  'bikini': '比基尼', 'boi loi': '泳装',
  // nghề
  'giao vien': '女教师', 'nu giao vien': '女教师', 'y ta': '护士', 'nurse': '护士',
  'canh sat': '女警', 'nu canh sat': '女警', 'tiep vien': '空姐', 'thu ky': '秘书',
  'nguoi mau': '模特', 'model': '模特', 'dien vien': '演员', 'idol': '偶像',
  'gai goi': '妓女', 'massage': '按摩', 'spa': 'spa',
  // quan hệ
  'vo nguoi ta': '人妻', 'vo chong': '夫妻', 'nhan tinh': '情人',
  'me ke': '继母', 'me ghe': '继母', 'chi dau': '嫂子', 'em dau': '弟媳',
  'em gai': '妹妹', 'chi gai': '姐姐', 'me': '母亲', 'con gai': '女儿',
  'gia dinh': '家庭', 'hang xom': '邻居', 'dong nghiep': '同事', 'ban than': '闺蜜',
  'ban trai': '男友', 'ban gai': '女友', 'chong': '丈夫',
  'me don than': '单亲妈妈', 'goa phu': '寡妇',
  'dong tinh nu': '女同', 'lesbian': '女同', 'dong tinh nam': '男同', 'gay': '男同',
  // quốc gia / thể loại
  'nhat ban': '日本', 'japan': '日本', 'japanese': '日本', 'trung quoc': '中国', 'china': '中国',
  'han quoc': '韩国', 'korea': '韩国', 'viet nam': '越南', 'au my': '欧美', 'phuong tay': '欧美',
  'chau a': '亚洲', 'asian': '亚洲', 'dai loan': '台湾', 'hong kong': '香港', 'thai lan': '泰国',
  'hoat hinh': '动漫', 'anime': '动漫', 'hentai': '动漫', 'co trang': '古装',
  'phim cap 3': '三级', 'phim 18': '18+',
  'moi nhat': '最新', 'hot': '热门', 'noi tieng': '热门', 'popular': '热门', 'xem nhieu': '热门',
  'tuyen chon': '精选', 'khoa than': '裸', 'nude': '裸', 'live': '直播', 'livestream': '直播',
  'khach san': '酒店', 'phong tam': '厕所', 'nha ve sinh': '厕所', 'ngoai troi': '户外', 'xe hoi': '车震',
};

const ZH_KEYS = Object.keys(VI_ZH).sort((a, b) => b.length - a.length);

// dịch 1 câu tiếng Việt sang các từ khoá tiếng Trung (tối đa 4 cụm)
function viToZh(kw) {
  let s = ' ' + deaccent(kw).replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  if (s.trim() === '') return [];
  const out = [];
  for (const k of ZH_KEYS) {
    if (out.length >= 4) break;
    const re = new RegExp('(^| )' + k + '( |$)');
    if (re.test(s)) {
      out.push(VI_ZH[k]);
      s = s.replace(re, ' ');
    }
  }
  return out;
}

const searchQueries = kw => {
  const raw = String(kw || '').trim();
  if (!raw) return [];
  const zh = viToZh(raw);
  return zh.length ? [...new Set(zh)] : [raw];
};

// tìm song song cả 3 nguồn, gộp + bỏ trùng (cùng phim ở nhiều nguồn chỉ hiện 1)
async function searchAll(kw, routes = CFG.apis) {
  const terms = searchQueries(kw);
  const seen = new Map();
  let order = 0;
  const jobs = [];
  routes.forEach(base => {
    terms.forEach(t => {
      const u = new URL(base, location.origin);
      u.searchParams.set('ac', 'videolist');
      u.searchParams.set('wd', t);
      u.searchParams.set('pagesize', 48);
      jobs.push(fetch(u, { headers: { Accept: 'application/json' } })
        .then(r => (r.ok ? r.json() : null))
        .then(d => ({ d, api: base }))
        .catch(() => null));
    });
  });
  const res = await Promise.all(jobs);
  for (const hit of res) {
    const d = hit?.d;
    if (!d?.list) continue;
    for (const v of d.list) {
      v._src = v._src || hit.api;
      const k = codeOf(v.vod_name) || normName(v.vod_name);
      if (!k) continue;
      const cur = seen.get(k);
      if (cur) {
        cur.score += 1;
        // bản ghi nào có ảnh / metadata đầy đủ hơn thì lấy
        if ((!cur.v.vod_pic && v.vod_pic) || (!cur.v.vod_play_url && v.vod_play_url)) cur.v = v;
      } else {
        S.srcOf[String(v.vod_id)] = v._src;
        seen.set(k, { v, score: 1, order: order++ });
      }
    }
  }
  let vals = [...seen.values()];
  if (filterActive()) vals = vals.filter(x => matchFilters(x.v));
  vals.sort(S.sort === 'year'
    ? (a, b) => yearOf(b.v) - yearOf(a.v) || b.score - a.score || a.order - b.order
    : (a, b) => b.score - a.score || a.order - b.order);
  const items = vals.map(x => x.v);
  return { items, terms };
}

const HOT_KWS = ['Không che', 'Vú to', 'Loạn luân', 'Học sinh', 'Vợ người ta', 'JAV',
  'SM', 'Đồng tính nữ', 'Máy bay bà già', 'Phụ đề', 'Xe hơi', 'Ngoại tình'];

const sugBox = () => `<div class="sug">
  <p class="sug-t">Thử mấy từ khoá đang hot:</p>
  <div class="sug-list">${HOT_KWS.map(k =>
    `<button type="button" class="chip chip-kw" data-kw="${esc(k)}">${esc(k)}</button>`).join('')}</div>
  <small class="sug-n">Gõ tiếng Việt không dấu hay có dấu đều được — hệ thống tự dịch sang từ khoá của nguồn.</small>
</div>`;

/* ── Lịch sử xem (Xem tiếp) ─────────── */
const HKEY = 'rednight_hist';
const histAll = () => {
  try { const a = JSON.parse(localStorage.getItem(HKEY) || '[]'); return Array.isArray(a) ? a : []; }
  catch (_) { return []; }
};
const histGet = id => histAll().find(x => String(x.id) === String(id)) || null;
function histPut(rec) {
  const list = histAll().filter(x => String(x.id) !== String(rec.id));
  list.unshift(rec);
  try { localStorage.setItem(HKEY, JSON.stringify(list.slice(0, 24))); } catch (_) {}
}
function histDel(id) {
  try { localStorage.setItem(HKEY, JSON.stringify(histAll().filter(x => String(x.id) !== String(id)))); }
  catch (_) {}
}

function histCard(h) {
  const pct = h.d > 0 ? Math.min(100, Math.round(h.t / h.d * 100)) : 0;
  return `<div class="hist-item" data-id="${esc(h.id)}">
    <div class="hist-thumb">
      <img data-src="${esc(imgUrl(h.pic))}" data-raw="${esc(h.pic || '')}" alt="${esc(h.name)}" loading="lazy">
      <span class="hist-bar"><i style="width:${pct}%"></i></span>
      <span class="hist-go"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></span>
    </div>
    <div class="hist-name">${esc(h.name)}</div>
    <div class="hist-sub">${esc(fmtTime(h.t))}${h.d ? ' / ' + esc(fmtTime(h.d)) : ''}${h.epName ? ' · ' + esc(h.epName) : ''}</div>
    <button type="button" class="hist-del" data-del="${esc(h.id)}" aria-label="Xoá khỏi danh sách">✕</button>
  </div>`;
}

function histRow() {
  const h = histAll().slice(0, 10);
  if (!h.length) return '';
  return `<section class="hist">
    <div class="sec-hd"><h2>Xem tiếp</h2><span class="meta">Mở lại đúng chỗ đang xem</span></div>
    <div class="hist-list">${h.map(histCard).join('')}</div>
  </section>`;
}

/* ── 分类 ───────────────────────────── */
// 苹果CMS 只有 ac=list 会返回 class 分类表，videolist 不带，所以单独拉一次
// Tên chuyên mục dịch sang tiếng Việt (khớp theo type_id, không khớp thì giữ nguyên)
const VI_CATS = {
  '20': 'Tuyển chọn', '21': 'Nội địa Trung', '22': 'Livestream', '23': 'JAV có che',
  '24': 'JAV không che', '25': 'Phụ đề', '26': 'Mặt non bưởi to', '27': 'Vợ người ta',
  '28': 'Loạn luân', '29': 'Âu Mỹ', '31': 'Phim cấp 3', '32': 'Hoạt hình',
  '33': 'Tất & OL', '35': 'Tự quay lén', '36': 'Hãng Nhật', '44': 'Có cốt truyện',
  '56': 'Clip lộ', '57': 'Madou', '60': 'Ghép mặt sao', '61': 'Loạn luân Trung',
  '62': 'Tất Trung', '63': 'SM Trung', '64': 'Vợ Trung', '65': 'Gọi gái', '66': 'Đồng tính'
};
const viName = c => VI_CATS[String(c.type_id)] || c.type_name;

async function loadCats() {
  try {
    // Đang lọc theo vùng: danh mục = các nhóm thể loại của vùng đó (Nhật: 有码/无码/女优…)
    const reg = S.region ? regById(S.region) : null;
    if (reg) {
      S.regionCats = {};
      S.cats = reg.cats.map((c, i) => {
        const id = 'r' + i;
        S.regionCats[id] = c;
        return { type_id: id, type_name: c.label, _n: c.n };
      });
      renderCats();
      return;
    }
    // 题材站用自己的细分词当分类条（源站分类跟用户要的题材没关系）
    if (CFG.topic && CFG.topicCats.length) {
      S.cats = CFG.topicCats.map(w => ({ type_id: 'kw:' + w, type_name: w }));
      renderCats();
      return;
    }
    const d = await api({ ac: 'list' });
    if (d.class?.length) { S.cats = leafCats(d.class).map(c => ({ ...c, type_name: viName(c) })); renderCats(); }
  } catch (e) { /* 分类拉不到不影响列表 */ }
}

// 苹果CMS 的父分类（如「日本AV」）本身挂 0 部片，片子全在子分类里。
// 点父分类会出现空白页，所以只展示叶子分类；源没有父子结构时回退全量。
function leafCats(all) {
  const parents = new Set(all.map(c => String(c.type_pid)));
  const leaves = all.filter(c => !parents.has(String(c.type_id)));
  return leaves.length ? leaves : all;
}

function renderCats() {
  const box = $('#catsIn');
  if (!box) return;
  const items = [{ type_id: '', type_name: 'Tất cả' }, ...S.cats];
  box.innerHTML = items.map(c => {
    const n = c._n ? `<i class="cat-n">${fmtCount(c._n)}</i>` : '';
    return `<button class="cat${String(c.type_id) === String(S.cat) ? ' on' : ''}" data-id="${c.type_id}">${esc(c.type_name)}${n}</button>`;
  }).join('');
  renderFilters();
}

/* ── Sidebar: drawer trượt trên mobile ── */
function toggleSide() {
  const side = $('#cats'), mask = $('#sideMask'), btn = $('#menuBtn');
  if (!side) return;
  const open = !side.classList.contains('open');
  side.classList.toggle('open', open);
  if (mask) mask.hidden = !open;
  btn?.setAttribute('aria-expanded', String(open));
}
function closeSide() {
  const side = $('#cats'), mask = $('#sideMask'), btn = $('#menuBtn');
  if (!side) return;
  side.classList.remove('open');
  if (mask) mask.hidden = true;
  btn?.setAttribute('aria-expanded', 'false');
}

/* ── Bộ lọc: năm phát hành · quốc gia · thể loại ── */
// Nguồn MacCMS không đồng đều: có nguồn nghe tham số year=/area=, có nguồn bỏ qua,
// có nguồn trả 0 vì trường trống. Chiến lược: gửi tham số cho nguồn chịu nghe,
// đồng thời lọc + sắp xếp lại ở client cho chắc (nguồn nào cũng đúng).
const CUR_YEAR = new Date().getFullYear();
const yearOf = v => { const y = parseInt(v?.vod_year, 10); return y >= 1900 ? y : 0; };

const AREA_OPTS = [
  { id: 'jp', label: 'Nhật Bản', vals: ['日本'] },
  { id: 'us', label: 'Mỹ', vals: ['美国'] },
  { id: 'cn', label: 'Trung Quốc', vals: ['中国大陆', '中国'] },
  { id: 'tw', label: 'Đài Loan', vals: ['台湾'] },
  { id: 'hk', label: 'Hồng Kông', vals: ['香港'] },
  { id: 'kr', label: 'Hàn Quốc', vals: ['韩国'] },
  { id: 'th', label: 'Thái Lan', vals: ['泰国'] },
  { id: 'vn', label: 'Việt Nam', vals: ['越南'] },
];
const areaOpt = id => AREA_OPTS.find(a => a.id === id) || null;
const filterActive = () => !!(S.year || S.area);

// Lọc mềm: nguồn không điền năm/khu vực (để trống) thì không loại phim đó —
// lọc cứng sẽ ra trang trống trên đa số nguồn MacCMS. Nguồn có dữ liệu vẫn lọc đúng.
function matchFilters(v) {
  if (S.year) {
    const y = yearOf(v);
    if (y > 0) {
      if (S.year === 'pre') { if (!(y < CUR_YEAR - 6)) return false; }
      else if (y !== +S.year) return false;
    }
  }
  if (S.area) {
    const opt = areaOpt(S.area);
    const a = String(v.vod_area || '').trim();
    if (a && opt && !opt.vals.some(x => a.includes(x))) return false;
  }
  return true;
}

// gửi tham số lọc cho nguồn chịu nghe (nguồn không nghe thì client lọc lại ở dưới)
function filterParams() {
  return {
    year: /^\d{4}$/.test(S.year) ? S.year : null,
    area: S.area ? (areaOpt(S.area)?.vals[0] || null) : null,
  };
}

function applyListFilters(list) {
  let out = (S.year || S.area) ? list.filter(matchFilters) : list;
  if (S.sort === 'year') {
    out = [...out].sort((a, b) =>
      yearOf(b) - yearOf(a) || String(b.vod_time || '').localeCompare(String(a.vod_time || '')));
  }
  return out;
}

// Nguồn trả 0 khi gửi year=/area= (trường trống/không hỗ trợ) → thử lại không tham số rồi lọc client
async function fetchVideoList(baseParams) {
  const fp = filterParams();
  let d = await api({ ...baseParams, ...fp });
  let rows = d.list || [];
  if ((fp.year || fp.area) && !rows.length) {
    d = await api(baseParams);
    rows = d.list || [];
  }
  return { d, rows };
}

function yearOptions() {
  const opts = [{ v: '', t: 'Mọi năm' }];
  for (let y = CUR_YEAR; y >= CUR_YEAR - 6; y--) opts.push({ v: String(y), t: String(y) });
  if (CUR_YEAR - 6 > 2015) opts.push({ v: 'pre', t: 'Trước đó' });
  return opts;
}

function renderFilters() {
  const box = $('#filters');
  if (!box) return;
  const genres = [{ type_id: '', type_name: 'Mọi thể loại' }, ...S.cats];
  const sel = (id, lab, opts, val) =>
    `<label class="f-lab">${lab}<select class="f-sel" id="${id}" aria-label="${lab}">${
      opts.map(o => `<option value="${esc(o.v ?? o.type_id)}"${String(o.v ?? o.type_id) === String(val) ? ' selected' : ''}>${esc(o.t ?? o.type_name)}</option>`).join('')
    }</select></label>`;
  box.innerHTML =
    sel('fYear', 'Năm', yearOptions(), S.year) +
    sel('fArea', 'Quốc gia', [{ v: '', t: 'Mọi quốc gia' }, ...AREA_OPTS.map(a => ({ v: a.id, t: a.label }))], S.area) +
    sel('fGenre', 'Thể loại', genres, S.cat) +
    sel('fSort', 'Sắp xếp', [{ v: 'year', t: 'Năm mới nhất' }, { v: 'time', t: 'Mới cập nhật' }], S.sort) +
    ((filterActive() || S.cat) ? '<button type="button" class="f-reset" id="fReset">✕ Xoá lọc</button>' : '');
}

/* ── 列表 ───────────────────────────── */
async function load(reset = false) {
  if (S.region) return loadRegion(reset);
  if (S.loading) return;
  S.loading = true;
  S.view = 'home';
  const app = $('#app');
  if (reset) { S.page = 1; S.list = []; app.innerHTML = skeleton(); }

  try {
    // ── 有 từ khoá → tìm song song 3 nguồn + dịch Việt→Trung ──
    if (S.kw) {
      const { items, terms } = S.region ? await searchRegion(S.kw) : await searchAll(S.kw);
      S.searchTerms = terms;
      S.list = items;
      S.total = items.length;
      S.pages = 1;
      S.page = 1;
      S.listLine = S.line;
      render();
      return;
    }

    // videolist 返回完整字段（含 vod_pic 封面 + vod_play_url 播放地址）；
    // ac=list 只有 8 个字段没有图，用它列表页会全是空白
    // pagesize 是苹果CMS 控制每页条数的参数（不是 limit）；不支持的源会自动忽略，无害
    // 题材站：topic 始终参与筛选，用户搜索时叠加在题材之内
    const wd = CFG.topic || null;
    // Bộ lọc năm/quốc gia: có thể gửi kèm tham số cho nguồn chịu nghe;
    // nguồn không nghe sẽ bị lọc ở client — trang trắng thì tự lật trang tiếp (tối đa 2 lần)
    let guard = 0;
    for (;;) {
      const { d, rows } = await fetchVideoList({ ac: 'videolist', pg: S.page, pagesize: CFG.pageSize,
                            t: (CFG.topic ? null : (S.cat || null)), wd });
      // 半路 failover 到别的源 → 前一页的 ID 属于另一个源，混着点会「打不开」，直接重来
      if (S.listLine !== S.line) { S.list = []; S.listLine = S.line; }
      S.pages = d.pagecount || 1;
      S.total = d.total || 0;
      const clean = applyListFilters(rows);
      S.list.push(...clean);
      if (clean.length || !filterActive() || S.page >= S.pages || guard++ >= 4) break;
      S.page++;
    }
    render();
  } catch (e) {
    app.innerHTML = state('load-fail', 'Không tải được nội dung', 'Kiểm tra kết nối rồi thử lại');
  } finally {
    S.loading = false;
  }
}

/* ── Vùng miền: gộp nhiều nguồn ─────── */
// Mỗi vùng nằm rải ở nhiều nguồn (Nhật: aosikazy + apiyutu + apilsbzy…).
// Lấy song song rồi trộn đều từng nguồn một phim — không để một nguồn chiếm hết trang.
function regionJobs(reg) {
  const out = [];
  const seen = new Set();
  const push = (api, params) => {
    const k = api + '|' + (params.t ?? '') + '|' + (params.wd ?? '');
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ api, params });
  };
  const cat = S.catSrc;
  const groups = cat ? [cat] : reg.cats.slice(0, CFG.regionMix);
  for (const g of groups) {
    for (const s of g.srcs.slice(0, cat ? CFG.regionSrcs : 2)) {
      const params = { ac: 'videolist', pg: S.page, pagesize: CFG.pageSize };
      if (reg.kind === 'kw') params.wd = g.kw || s.kw;
      else params.t = s.tid;
      Object.assign(params, filterParams());
      push(s.api, params);
    }
  }
  return out.slice(0, CFG.regionSrcs + 2);
}

// gộp danh sách nhiều nguồn: trộn đều + bỏ trùng theo mã phim/tên
function mixSource(lanes) {
  const mixed = [];
  const max = Math.max(0, ...lanes.map(l => l.length));
  for (let i = 0; i < max; i++) for (const lane of lanes) if (lane[i]) mixed.push(lane[i]);
  return mixed;
}

async function loadRegion(reset = false) {
  if (S.loading) return;
  S.loading = true;
  S.view = 'home';
  const app = $('#app');
  if (reset) { S.page = 1; S.list = []; app.innerHTML = skeleton(); }
  const reg = regById(S.region);
  try {
    if (!reg) throw new Error('no-region');
    const jobs = regionJobs(reg);
    if (!jobs.length) throw new Error('no-src');

    const res = await Promise.all(jobs.map(j =>
      apiRoute(j.api, j.params).then(d => ({ d, api: j.api })).catch(() => null)));

    const lanes = res.map(r => (r?.d?.list || []).map(v => ({ v, api: r.api })));
    const seen = new Set(), add = [];
    for (const { v, api } of mixSource(lanes)) {
      const k = codeOf(v.vod_name) || normName(v.vod_name);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      v._src = api;
      S.srcOf[String(v.vod_id)] = api;
      add.push(v);
    }
    S.pages = Math.max(0, ...res.map(r => +(r?.d?.pagecount || 0))) || 1;
    S.total = res.reduce((n, r) => n + (+(r?.d?.total || 0)), 0);
    const cleanAdd = applyListFilters(add);
    S.list.push(...cleanAdd);

    if (!cleanAdd.length && !S.list.length) {
      app.innerHTML = filterActive()
        ? state('empty', 'Không có phim khớp bộ lọc', 'Thử bỏ bớt Năm/Quốc gia, hoặc bấm Xoá lọc')
        : state('empty', 'Vùng này đang trống', 'Nguồn có thể đang bảo trì — thử vùng khác hoặc bấm Làm mới');
      return;
    }
    render();
  } catch (_) {
    app.innerHTML = state('load-fail', 'Không tải được vùng này', 'Thử vùng khác, hoặc bấm Làm mới nhé');
  } finally {
    S.loading = false;
  }
}

// Tìm trong 1 vùng: vùng thể loại → tìm trên các nguồn của vùng;
// vùng từ khoá (Việt / Đài / Thái / Latin / Hàn) → lấy kho vùng rồi lọc theo từ người dùng gõ.
async function searchRegion(kw) {
  const reg = regById(S.region);
  const terms = searchQueries(kw);
  if (!reg) return searchAll(kw);

  if (reg.kind === 'kw') {
    const pool = [];
    const jobs = [];
    reg.cats.slice(0, 2).forEach(c => c.srcs.slice(0, 3).forEach(s => jobs.push((async () => {
      try {
        const d = await apiRoute(s.api, { ac: 'videolist', wd: c.kw, pagesize: 100 });
        for (const v of (d.list || [])) { v._src = s.api; pool.push(v); }
      } catch (_) { /* nguồn lỗi thì bỏ */ }
    })())));
    await Promise.all(jobs);
    const needles = [kw, ...terms].map(deaccent).filter(Boolean);
    const hit = pool.filter(v => {
      const n = deaccent(v.vod_name || '');
      if (!needles.some(x => n.includes(x))) return false;
      return !filterActive() || matchFilters(v);
    });
    const seen = new Set(), items = [];
    for (const v of hit) {
      const k = codeOf(v.vod_name) || normName(v.vod_name);
      if (seen.has(k)) continue;
      seen.add(k);
      S.srcOf[String(v.vod_id)] = v._src;
      items.push(v);
    }
    // Gõ từ tiếng Việt ("vú to") thì lọc theo tên phim tiếng Trung sẽ trượt hết
    // → tìm thêm bằng bộ dịch Việt→Trung trên đúng các nguồn của vùng
    if (items.length < 8) {
      const apiSet = [...new Set(reg.cats.flatMap(c => c.srcs.map(s => s.api)))];
      const extra = await searchAll(kw, apiSet);
      for (const v of extra.items) {
        const k = codeOf(v.vod_name) || normName(v.vod_name);
        if (seen.has(k)) continue;
        seen.add(k);
        items.push(v);
      }
    }
    return { items: applyListFilters(items), terms };
  }
  const apiSet = [...new Set(reg.cats.flatMap(c => c.srcs.map(s => s.api)))];
  return searchAll(kw, apiSet);
}

function state(kind, title, sub) {
  const ico = kind === 'empty'
    ? '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'
    : '<circle cx="12" cy="12" r="10"/><path d="M12 8v5M12 16h.01"/>';
  return `<div class="state">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">${ico}</svg>
    <p>${esc(title)}</p><small>${esc(sub)}</small></div>`;
}

function render() {
  const app = $('#app');
  S.view = 'home';
  if (!S.list.length) {
    app.innerHTML = (S.kw
      ? state('empty', `Không tìm thấy “${S.kw}”`, 'Thử từ khoá khác, hoặc bấm một gợi ý bên dưới')
      : state('empty', 'Mục này hiện chưa có video', 'Thử từ khoá hoặc mục khác nhé')) + sugBox();
    return;
  }
  const atHome = !S.kw && !S.cat && !S.year && !S.area && S.page === 1;
  const regName = S.region ? (regById(S.region)?.name || '') : '';
  let title = S.kw ? `Tìm: ${S.kw}` : (S.cats.find(c => String(c.type_id) === String(S.cat))?.type_name || 'Mới cập nhật');
  if (!S.kw && regName) title = S.cat ? `${regName} · ${title}` : `${regName} · tất cả`;
  if (!S.kw && (S.year || S.area)) {
    const bits = [];
    if (S.year) bits.push(S.year === 'pre' ? 'Trước đó' : `Năm ${S.year}`);
    if (S.area) bits.push(areaOpt(S.area)?.label || '');
    title += ` · ${bits.filter(Boolean).join(' · ')}`;
  }
  const translated = S.kw && S.searchTerms.length && deaccent(S.searchTerms.join(' ')) !== deaccent(S.kw)
    ? ` · <span class="tr-note">đã dịch: ${esc(S.searchTerms.join(' + '))}</span>` : '';
  app.innerHTML = `
    ${atHome ? histRow() : ''}
    <div class="sec-hd">
      <h2>${esc(title)}</h2>
      <span class="meta">${S.total.toLocaleString()} video${S.pages > 1 ? ` · Trang ${S.page}/${S.pages}` : ''}${translated} · <span id="syncInfo">${syncLabel()}</span></span>
    </div>
    <div class="grid">${S.list.map(card).join('')}</div>
    ${S.page < S.pages ? '<div class="more"><button id="moreBtn">Xem thêm</button></div>' : ''}`;
  bindLazy(app);
}

/* ── 做 mới / cập nhật phim ─────────── */
const SYNC_KEY = 'rednight_lastSync';
const lastSync = () => +localStorage.getItem(SYNC_KEY) || 0;
const fmtClock = ts => {
  const d = new Date(ts);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const syncLabel = () => lastSync() ? `Cập nhật ${fmtClock(lastSync())}` : 'Chưa cập nhật';
function paintSync() { const el = $('#syncInfo'); if (el) el.textContent = syncLabel(); }

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 3400);
}

function openConfirm() {
  $('#cfmask').hidden = false;
  $('#cfYes').focus();
}
function closeConfirm() { $('#cfmask').hidden = true; }

// 拉一次最新一页，跟前一页对比出「新增了几部」
async function doRefresh(manual = false) {
  if (S.refreshing) return;
  // Đang lọc theo vùng: làm mới = tải lại đúng vùng đang xem (không nhảy về nguồn chính)
  if (S.region) {
    S.refreshing = true;
    try {
      await load(true);
      localStorage.setItem(SYNC_KEY, Date.now());
      paintSync();
      if (manual) toast('Đã cập nhật phim mới cho vùng này 🔥');
    } finally { S.refreshing = false; }
    return;
  }
  S.refreshing = true;
  const btn = $('#refreshBtn');
  btn?.classList.add('spin');
  btn?.setAttribute('disabled', '');

  const had = S.list.length > 0;
  const before = new Set(S.list.map(v => String(v.vod_id)));

  try {
    // _=缓存穿透参数：不带它可能拿到反代里 5 分钟前的旧缓存
    const d = await api({ ac: 'videolist', pg: 1, pagesize: CFG.pageSize, _: Date.now(), ...filterParams() });
    const list = d.list || [];
    if (!list.length) throw new Error('empty');
    // 「新片」只在首页第一页、没筛分类、没搜索时才算得准（其它视图拿到的是另一批片）
    const atHome = S.view === 'home' && !S.detail && !S.cat && !S.kw && !S.year && !S.area && S.page === 1;
    const fresh = (atHome && had) ? list.filter(v => !before.has(String(v.vod_id))) : [];

    if (atHome) {
      S.list = applyListFilters(list);
      S.listLine = S.line;
      S.total = d.total || S.total;
      S.pages = d.pagecount || S.pages;
      render();
    } else if (S.view === 'home') {
      load(true);            // đang ở trang danh mục / tìm kiếm → tải lại đúng khung đó
    }
    localStorage.setItem(SYNC_KEY, Date.now());
    paintSync();

    if (manual) {
      if (S.view === 'detail') toast('Đã cập nhật danh sách phim mới nhất');
      else toast(fresh.length ? `Đã cập nhật ${fresh.length} phim mới 🔥` : (atHome ? 'Không có phim mới — danh sách đã là mới nhất' : 'Đã làm mới danh sách'));
    }
    else if (fresh.length) toast(`Tự động cập nhật: +${fresh.length} phim mới 🔥`);
  } catch (e) {
    if (manual) toast('Không kết nối được nguồn phim, thử lại sau ít phút');
  } finally {
    S.refreshing = false;
    btn?.classList.remove('spin');
    btn?.removeAttribute('disabled');
  }
}

// 每 8 小时自动更新一次；页面开着不动也算
function autoSync() {
  if (Date.now() - lastSync() >= CFG.autoSyncHours * 3600 * 1000) doRefresh(false);
}

/* ── 详情页 ─────────────────────────── */
const cleanText = t => String(t || '')
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'")
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

// diễn viên trong nguồn hay viết "A,B,C" / "A、B" / "A / B"
function people(raw) {
  const seen = new Set();
  return String(raw || '')
    .split(/[,，、\/|]+/)
    .map(s => s.replace(/\s+/g, ' ').trim())
    .filter(s => s && s.length < 40 && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()));
}

// mã phim kiểu YMDD-475 / SSIS-001 / FC2-1234567
const codeOf = name => {
  const m = String(name || '').match(/([A-Za-z]{2,5})[-_\s]?(\d{2,6})/);
  return m ? (m[1].toUpperCase() + '-' + m[2]) : '';
};
const normName = t => String(t || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '');

const actorChips = list => list
  .map(a => `<button type="button" class="actor" data-name="${esc(a)}">${esc(a)}</button>`).join('');

// 播放地址：多线路用 $$$ 分隔，每线路内集用 # 分隔，集名/地址用最后一个 $ 切
// ⚠️ 原来只取第一条线路，线路 1 挂了整部片就「死」了 —— 现在把全部线路都留着，播放器里可切
function parseLines(playUrl) {
  const raw = String(playUrl || '').trim();
  if (!raw) return [];
  return raw.split('$$$').map(seg => seg.split('#').map(s => {
    const i = s.lastIndexOf('$');
    if (i < 0) return null;
    const url = s.slice(i + 1).trim();
    if (!url) return null;
    return { name: s.slice(0, i).replace(/\$/g, '').trim() || 'Phát', url };
  }).filter(Boolean)).filter(l => l.length);
}

const lineNames = from => String(from || '').split('$$$').map(s => s.trim()).filter(Boolean);

// giữ tên cũ cho chỗ khác dùng (chỉ lấy线路 đầu)
const parseEps = playUrl => parseLines(playUrl)[0] || [];

function detailHTML(v) {
  const name = v.vod_name || 'Phim';
  const desc = cleanText(v.vod_content);
  const actors = people(v.vod_actor);
  const dirs = people(v.vod_director);
  const lines = parseLines(v.vod_play_url);
  const eps = lines[0] || [];
  const epTotal = lines.reduce((n, l) => Math.max(n, l.length), 0);
  const score = String(v.vod_score || '');
  const hist = histGet(v.vod_id);
  const pills = [
    v.vod_year ? `<span class="pill">${esc(v.vod_year)}</span>` : '',
    v.vod_area ? `<span class="pill">${esc(v.vod_area)}</span>` : '',
    v.type_name ? `<span class="pill">${esc(viName({ type_id: v.type_id, type_name: v.type_name }))}</span>` : '',
    (score && score !== '0.0' && score !== '0') ? `<span class="pill pill-score">★ ${esc(score)}</span>` : '',
    v.vod_remarks ? `<span class="pill pill-hot">${esc(v.vod_remarks)}</span>` : '',
  ].filter(Boolean).join('');

  return `
  <button class="back" id="backBtn" type="button">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
    Quay lại
  </button>

  <div class="detail">
    <div class="d-poster">
      <img data-src="${esc(imgUrl(v.vod_pic, CFG.imgWidthBig))}" data-raw="${esc(v.vod_pic || '')}" alt="${esc(name)}" loading="eager">
      <span class="badge badge-tag">18+</span>
      ${v.vod_remarks ? `<span class="badge badge-hd">${esc(v.vod_remarks)}</span>` : ''}
    </div>

    <div class="d-info">
      <h1 class="d-title" id="dTitle">${esc(name)}</h1>
      <div class="d-meta">${pills}</div>

      <div class="d-row" id="dActorsRow"><b>Diễn viên</b>
        <span class="d-val" id="dActors">${actors.length
          ? actorChips(actors)
          : '<i class="d-none" id="dActorsLoad">Đang tìm thông tin diễn viên…</i>'}</span>
      </div>
      <div class="d-row" id="dDirectorsRow"${dirs.length ? '' : ' hidden'}><b>Đạo diễn</b>
        <span class="d-val" id="dDirectors">${actorChips(dirs)}</span>
      </div>
      ${codeOf(name) ? `<div class="d-row"><b>Mã phim</b><span class="d-val">${esc(codeOf(name))}</span></div>` : ''}
      ${v.vod_lang ? `<div class="d-row"><b>Ngôn ngữ</b><span class="d-val">${esc(v.vod_lang)}</span></div>` : ''}
      ${v.vod_time ? `<div class="d-row"><b>Cập nhật</b><span class="d-val">${esc(String(v.vod_time).slice(0, 16))}</span></div>` : ''}

      <div class="d-desc${desc.length > 260 ? '' : ' open'}" id="dDesc">${esc(desc || 'Phim này chưa có mô tả từ nguồn.')}</div>
      ${desc.length > 260 ? '<button type="button" class="d-more" id="dMore">Xem thêm ▾</button>' : ''}

      <div class="d-actions">
        <button class="btn-play" id="dPlay" type="button">
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>
          ${hist ? `Xem tiếp ${fmtTime(hist.t)}` : 'Xem phim'}
        </button>
        ${hist && hist.t > 5 ? `<button class="btn-again" id="dFromStart" type="button">Xem từ đầu</button>` : ''}
        <span class="d-count">${epTotal} tập${lines.length > 1 ? ` · ${lines.length} nguồn` : ''}${v.vod_total ? " · " + esc(v.vod_total) + " lượt xem" : ""}</span>
      </div>

      ${eps.length > 1 ? `<div class="d-eps">${eps.map((e, i) =>
        `<button type="button" class="d-ep" data-i="${i}">${esc(e.name)}</button>`).join('')}</div>` : ''}
    </div>
  </div>

  <section class="related">
    <div class="sec-hd"><h2>Phim liên quan</h2><span class="meta">Cùng thể loại</span></div>
    <div id="relatedBox">${skeleton(6)}</div>
  </section>`;
}

const goHome = () => { location.hash = '#/'; };

async function renderDetail(id) {
  // Rời danh sách sang trang phim → nhớ vị trí cuộn để bấm back quay lại đúng chỗ.
  if (S.view === 'home') S.homeScroll = window.scrollY;
  S.view = 'detail';
  S.detail = { vod_id: String(id) };
  const app = $('#app');
  app.innerHTML = detailSkeleton();
  window.scrollTo({ top: 0 });

  // phim có thể đến từ bất kỳ nguồn nào trong bảng vùng → mở đúng nguồn đó,
  // không thì ids của nguồn này đem hỏi nguồn khác sẽ ra phim khác hoặc rỗng
  const route = (S.list.find(x => String(x.vod_id) === String(id))?._src)
    || S.srcOf[String(id)] || histGet(id)?.src || CFG.apis[S.line];
  let v = S.list.find(x => String(x.vod_id) === String(id)) || null;
  if (!v || !v.vod_content) {
    try {
      const d = await apiRoute(route, { ac: 'detail', ids: id });
      v = d.list?.[0] || v;
    } catch (_) { /* giữ dữ liệu cũ nếu có */ }
  }
  if (v) { v._src = route; S.srcOf[String(id)] = route; }
  if (String(S.detail?.vod_id) !== String(id)) return;   // 用户已经跳走了
  if (!v) {
    app.innerHTML = state('load-fail', 'Không tải được thông tin phim', 'Đường dẫn nguồn đang lỗi, thử lại sau ít phút');
    return;
  }
  S.detail = v;
  app.innerHTML = detailHTML(v);
  bindLazy(app);
  const img = $('.d-poster img', app);
  if (img) {
    img.onload = () => img.classList.add('in');
    img.onerror = () => {
      const raw = img.dataset.raw;
      if (raw && img.src !== raw) { img.removeAttribute('data-raw'); img.src = raw; }
      else img.style.display = 'none';
    };
  }
  loadRelated(v);
  enrichDetail(v);

  // bấm "Xem tiếp" từ danh sách lịch sử → mở phim rồi vào thẳng chỗ đang xem
  if (String(S.pendingAuto?.id) === String(id)) {
    const p = S.pendingAuto; S.pendingAuto = null;
    S.resumeLine = p.line || 0;
    play(id, v, p.ep || 0, p.t || 0);
  }
}

async function loadRelated(v) {
  const box = $('#relatedBox');
  if (!box) return;
  try {
    const route = v._src || CFG.apis[S.line];
    const d = await apiRoute(route, { ac: 'videolist', t: v.type_id || null, pagesize: 18 });
    let list = (d.list || []).filter(x => String(x.vod_id) !== String(v.vod_id));
    if (S.sort === 'year') list.sort((a, b) => yearOf(b) - yearOf(a) || String(b.vod_time || '').localeCompare(String(a.vod_time || '')));
    list = list.slice(0, 12);
    list.forEach(x => { x._src = route; S.srcOf[String(x.vod_id)] = route; });
    if (!box) return;
    box.innerHTML = list.length
      ? `<div class="grid">${list.map(card).join('')}</div>`
      : '<p class="d-none">Chưa có phim cùng thể loại.</p>';
    bindLazy(box);
  } catch (_) {
    if (box) box.innerHTML = '';
  }
}

// 有些 nguồn（尤其 18+）không điền diễn viên / mô tả. Thử hỏi 2 đường còn lại
// xem có bản ghi cùng phim với metadata đầy đủ hơn thì bù vào, không thì thôi.
async function enrichDetail(v) {
  const needActor = !people(v.vod_actor).length;
  const needDesc = cleanText(v.vod_content).length < 60;
  if (!needActor && !needDesc) return;

  const code = codeOf(v.vod_name);
  const kw = code || String(v.vod_name || '').slice(0, 14);
  if (!kw) return;

  const own = v._src || CFG.apis[S.line];
  for (let i = 0; i < CFG.apis.length; i++) {
    if (CFG.apis[i] === own || S.dead.has(i)) continue;
    if (String(S.detail?.vod_id) !== String(v.vod_id)) return;    // người dùng đã đi chỗ khác
    try {
      const u = new URL(CFG.apis[i], location.origin);
      u.searchParams.set('ac', 'detail');
      u.searchParams.set('wd', kw);
      u.searchParams.set('pagesize', '8');
      const r = await fetch(u, { headers: { Accept: 'application/json' } });
      if (!r.ok) continue;
      const d = await r.json();
      const rows = d.list || [];
      const cand = code
        ? rows.find(x => codeOf(x.vod_name) === code)
        : rows.find(x => normName(x.vod_name) === normName(v.vod_name));
      if (!cand) continue;

      const before = JSON.stringify([v.vod_actor, v.vod_director, v.vod_content, v.vod_area, v.vod_lang]);
      if (!v.vod_actor && cand.vod_actor) v.vod_actor = cand.vod_actor;
      if (!v.vod_director && cand.vod_director) v.vod_director = cand.vod_director;
      if (!v.vod_area && cand.vod_area) v.vod_area = cand.vod_area;
      if (!v.vod_lang && cand.vod_lang) v.vod_lang = cand.vod_lang;
      if (cleanText(cand.vod_content).length > cleanText(v.vod_content).length + 30) v.vod_content = cand.vod_content;
      if (JSON.stringify([v.vod_actor, v.vod_director, v.vod_content, v.vod_area, v.vod_lang]) !== before) applyEnrich(v);
      if (people(v.vod_actor).length && !needDesc) break;
    } catch (_) { /* đường này lỗi thì thử đường khác */ }
  }

  const box = $('#dActors');
  if (box && $('#dActorsLoad')) box.innerHTML = '<i class="d-none">Nguồn phim không cung cấp tên diễn viên</i>';
}

function applyEnrich(v) {
  const actors = people(v.vod_actor);
  const abox = $('#dActors');
  if (abox && actors.length) abox.innerHTML = actorChips(actors);

  const dirs = people(v.vod_director);
  if (dirs.length) {
    const row = $('#dDirectorsRow');
    const dbox = $('#dDirectors');
    if (dbox) dbox.innerHTML = actorChips(dirs);
    if (row) row.hidden = false;
  }

  const txt = cleanText(v.vod_content);
  const dec = $('#dDesc');
  if (dec && txt.length > (dec.textContent || '').trim().length + 30) {
    dec.textContent = txt;
    const long = txt.length > 260;
    dec.classList.toggle('open', !long);
    let btn = $('#dMore');
    if (long && !btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'dMore';
      btn.className = 'd-more';
      btn.textContent = 'Xem thêm ▾';
      dec.after(btn);
    } else if (!long && btn) {
      btn.remove();
    }
  }
}

/* ── 播放 ───────────────────────────── */
let hls = null;
// trạng thái trình phát hiện tại (dùng cho đổi线路 / 自动下一集 / lưu tiến độ)
const P = { vod: null, lines: [], names: [], lineIdx: 0, epIdx: 0, startAt: 0, dur: 0 };

async function play(id, preloaded = null, epIndex = 0, startAt = 0) {
  const mask = $('#pmask');
  mask.hidden = false;
  document.body.style.overflow = 'hidden';
  $('#pTitle').textContent = 'Đang tải…';
  $('#eps').innerHTML = '';
  $('#plines').innerHTML = '';
  hideFallback();

  try {
    // 列表用 videolist 已带 vod_play_url，命中就不用再请求详情（快一倍）
    let v = preloaded
      || (S.detail && String(S.detail.vod_id) === String(id) ? S.detail : null)
      || S.list.find(x => String(x.vod_id) === String(id));
    if (!v?.vod_play_url) {
      const route = v?._src || S.srcOf[String(id)] || histGet(id)?.src || CFG.apis[S.line];
      const d = await apiRoute(route, { ac: 'detail', ids: id });
      v = d.list?.[0];
      if (v) v._src = route;
    }
    if (!v) throw new Error('no data');
    $('#pTitle').textContent = v.vod_name || 'Phát';

    const lines = parseLines(v.vod_play_url);
    if (!lines.length) throw new Error('no source');

    P.vod = v;
    P.lines = lines;
    P.names = lineNames(v.vod_play_from);
    P.lineIdx = Math.min(Math.max(0, S.resumeLine || 0), lines.length - 1);
    P.startAt = startAt || 0;
    P.dur = 0;
    S.resumeLine = 0;

    renderLines();
    playEp(epIndex);
    updatePlayBtn();
  } catch (e) {
    $('#pTitle').textContent = 'Đang phát';
    showFallback('', 'Video này hiện chưa có nguồn phát', 'Chọn video khác thử nhé, các phim khác vẫn xem bình thường');
  }
}

// tên nguồn: vod_play_from toàn mã kỹ thuật (ytm3u8, lzm3u8…) → hiện "Nguồn N" cho dễ hiểu
function lineLabel(i) {
  return 'Nguồn ' + (i + 1);
}
function lineTitle(i) {
  return (P.names[i] || '').trim();
}

// thanh chọn线路 (chỉ hiện khi phim có >1 đường) + tốc độ phát
function renderLines() {
  const box = $('#plines');
  if (!box) return;
  const multi = P.lines.length > 1;
  box.innerHTML = P.lines.map((_, i) => {
    const nm = lineLabel(i), full = lineTitle(i);
    return `<button type="button" class="pline${i === P.lineIdx ? ' on' : ''}" data-i="${i}"${full ? ` title="${esc(full)}"` : ''}>${esc(nm)}</button>`;
  }).join('');
  box.hidden = !multi;
  $('#pbar').hidden = false;
}

function renderEps() {
  const eps = P.lines[P.lineIdx] || [];
  $('#eps').innerHTML = eps.length > 1
    ? eps.map((e, i) => `<button class="ep${i === P.epIdx ? ' on' : ''}" data-i="${i}">${esc(e.name)}</button>`).join('')
    : '';
}

function playEp(i) {
  const eps = P.lines[P.lineIdx] || [];
  if (!eps.length) return;
  const idx = Math.min(Math.max(0, i), eps.length - 1);
  P.epIdx = idx;
  renderEps();
  const seek = P.startAt > 5 ? P.startAt : 0;
  P.startAt = 0;
  src(eps[idx].url, seek);
}

function switchEpisode(i) {
  if (i === P.epIdx) return;
  P.startAt = 0;
  playEp(i);
  saveHist(0, true);
}

let lastSave = 0;
function saveHist(t, force = false) {
  const v = P.vod;
  if (!v) return;
  const now = Date.now();
  if (!force && now - lastSave < 4000) return;
  lastSave = now;
  const d = P.dur || 0;
  if (!force && t < 5) return;
  if (d > 0 && t / d > 0.97) { histDel(v.vod_id); return; }   // xem gần hết thì bỏ khỏi "Xem tiếp"
  const epName = (P.lines[P.lineIdx] || [])[P.epIdx]?.name || '';
  histPut({
    id: v.vod_id, name: v.vod_name || 'Phim', pic: v.vod_pic || '',
    t: Math.floor(t), d: Math.floor(d), ep: P.epIdx, line: P.lineIdx, epName,
    type_id: v.type_id || '', src: v._src || S.srcOf[String(v.vod_id)] || '', ts: now,
  });
}

function updatePlayBtn() {
  const b = $('#dPlay');
  if (!b || !S.detail) return;
  const h = histGet(S.detail.vod_id);
  b.innerHTML = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>
    ${h && h.t > 5 ? 'Xem tiếp ' + fmtTime(h.t) : 'Xem phim'}`;
}

// 播放失败兜底：绝不能留一个黑掉的空播放器
function showFallback(url, why, tip) {
  const box = $('#pfall');
  $('#pfWhy').textContent = why || 'Đường dẫn này đang không mở được';
  $('#pfTip').textContent = tip || 'Máy chủ nguồn đang lỗi, thử tập khác hoặc video khác';
  const a = $('#pfLink');
  if (url) { a.href = url; a.hidden = false; } else { a.hidden = true; }
  // 还有没试过的线路时，给用户一个"换条线路"的出路（今天这类源站故障只能靠它救）
  $('#pfSwitch').hidden = !hasOtherLine() && P.lines.length < 2;
  box.hidden = false;
  // 播不了还留着进度条会误导用户以为能拖动，一并收掉
  $('#video').removeAttribute('controls');
}
// 除当前线路外，还有没有没被判死的线路
const hasOtherLine = () =>
  CFG.apis.some((_, i) => i !== S.line && !S.dead.has(i));

// 换整站线路：整站数据换一套源重新来（不同源的片子不同，没法接着播同一部）
async function switchLine() {
  if (S.region) {
    closePlayer();
    await load(true);
    toast('Đã tải lại danh sách');
    return;
  }
  const cur = S.line;
  for (let k = 1; k <= CFG.apis.length; k++) {
    const i = (cur + k) % CFG.apis.length;
    if (i === cur || S.dead.has(i)) continue;
    S.line = i;
    try {
      const d = await api({ ac: 'list' }, false);   // 探一下这条线路活不活
      if (!d || !(d.class || d.list)) throw new Error('empty');
      closePlayer();
      S.cat = ''; S.kw = ''; S.cats = []; S.listLine = i; S.year = ''; S.area = '';
      renderFilters();
      if ($('#q')) { $('#q').value = ''; $('#clr').hidden = true; }
      location.hash = '#/';
      loadCats(); load(true);
      window.scrollTo({ top: 0 });
      return;
    } catch (_) {
      S.dead.add(i);
    }
  }
  S.line = cur;
  $('#pfWhy').textContent = 'Các đường khác cũng không kết nối được';
  $('#pfTip').textContent = 'Nguồn có thể đang bảo trì, thử lại sau ít phút';
  $('#pfSwitch').hidden = true;
}

const hideFallback = () => {
  clearTimeout(playTimer);
  $('#pfall').hidden = true;
  $('#video').setAttribute('controls', '');
};

let playTimer = null;

function src(url, seek = 0) {
  const video = $('#video');
  hideFallback();
  if (hls) { hls.destroy(); hls = null; }

  // 总超时兜底：不管因为什么原因（hls 不报错、切片挂了、证书过期…），
  // 到点还没播起来就给用户一个交代，绝不留黑屏。
  clearTimeout(playTimer);
  playTimer = setTimeout(() => {
    if (video.readyState < 2) {
      showFallback(url, 'Đường dẫn này đang không mở được',
        'Không kết nối được nguồn, thử đổi đường dẫn hoặc đổi video');
    }
  }, 12000);
  // Tiếp tục xem: chỉ nhảy tới phút đã xem ĐÚNG MỘT LẦN. oncanplay bắn lại
  // sau mỗi lần tua/đệm xong — nếu cứ áp seek ở đó, người dùng tua đi đâu
  // cũng bị kéo ngược về phút resume. Quy tắc huỷ: lần tua nào có đích lệch
  // khỏi phút resume đều là người dùng tự tua → huỷ resume ngay (cú nhảy của
  // ta luôn đặt currentTime đúng bằng seek nên không bị huỷ nhầm).
  let seekPending = seek > 5;
  let seekToasted = false;
  const trySeek = () => {
    if (!seekPending) return;
    if (Math.abs(video.currentTime - seek) <= 3) { seekPending = false; return; }
    try {
      video.currentTime = seek;
      if (!seekToasted) { seekToasted = true; toast('Tiếp tục từ ' + fmtTime(seek)); }
    } catch (_) {}
  };
  video.oncanplay = () => {
    clearTimeout(playTimer);
    trySeek();
  };
  video.onseeking = () => {
    if (seekPending && Math.abs(video.currentTime - seek) > 3) seekPending = false;
  };
  video.onseeked = () => {
    if (seekPending && Math.abs(video.currentTime - seek) <= 3) seekPending = false;
  };

  // lưu tiến độ + tự sang tập sau
  video.ontimeupdate = () => {
    if (video.duration && isFinite(video.duration)) P.dur = video.duration;
    if (video.currentTime > 0) saveHist(video.currentTime);
  };
  video.onloadedmetadata = () => {
    if (video.duration && isFinite(video.duration)) P.dur = video.duration;
    trySeek();
  };
  video.onended = () => {
    const eps = P.lines[P.lineIdx] || [];
    if (P.epIdx < eps.length - 1) {
      playEp(P.epIdx + 1);
      toast('Tập tiếp theo: ' + (eps[P.epIdx]?.name || ''));
    } else if (P.lines.length > 1 && P.lineIdx < P.lines.length - 1) {
      P.lineIdx += 1; renderLines(); playEp(0);
      toast('Chuyển sang ' + lineLabel(P.lineIdx));
    } else {
      histDel(P.vod?.vod_id);
      toast('Đã xem hết phim');
    }
  };

  // ⚠️ 顺序不能反：Chrome 对 m3u8 的 canPlayType 会返回 "maybe"（其实播不好），
  // 先判 canPlayType 会导致 hls.js 永远用不上、重试与多码率全失效。
  // 只有 Safari/iOS（不支持 MSE，Hls.isSupported() 为 false）才走原生。
  if (window.Hls?.isSupported()) {
    hls = new Hls({ maxBufferLength: 30 });
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
    hls.on(Hls.Events.ERROR, (_, d) => {
      if (!d.fatal) return;
      // 网络类错误先自愈重试一次，仍失败才提示（切片偶发超时很常见）
      // 注意：manifest 加载失败时 hls 只报这一次 fatal，startLoad() 也救不回来，
      // 所以重试归重试，最终能不能播一律交给上面的总超时判定。
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR && !hls._retried) {
        hls._retried = true; hls.startLoad(); return;
      }
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !hls._recovered) {
        hls._recovered = true; hls.recoverMediaError(); return;
      }
      showFallback(url, 'Đường dẫn này đang không mở được',
        'Không kết nối được nguồn, thử tập khác; hoặc copy link mở bằng trình phát ngoài');
    });
  } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = url;                          // Safari / iOS 原生 HLS
    video.onerror = () => showFallback(url, 'Đường dẫn này đang không mở được');
  } else {
    video.src = url;
    video.onerror = () => showFallback(url, 'Đường dẫn này đang không mở được');
  }
  video.play().catch(() => {});
}

function closePlayer() {
  const v = $('#video');
  try { if (P.vod && v.currentTime > 5) saveHist(v.currentTime, true); } catch (_) {}
  $('#pmask').hidden = true;
  hideFallback();
  document.body.style.overflow = '';
  v.pause(); v.removeAttribute('src'); v.load();
  if (hls) { hls.destroy(); hls = null; }
  P.vod = null; P.lines = []; P.epIdx = 0; P.dur = 0;
  // đang ở trang chi tiết thì cập nhật lại nhãn nút "Xem tiếp …"
  setTimeout(updatePlayBtn, 60);
}

/* ── 路由 ───────────────────────────── */
function route() {
  const m = location.hash.match(/^#\/v\/(\d+)/);
  if (m) {
    if (String(S.detail?.vod_id) === m[1] && S.view === 'detail') return;
    renderDetail(m[1]);
    return;
  }
  if (S.view === 'detail') {
    // Bấm back/logo từ trang phim → S.detail vẫn còn: dựng lại danh sách đã tải từ bộ nhớ
    // và trả đúng vị trí cuộn (không tải lại trang 1). Ngược lại (đổi thể loại / bộ lọc /
    // từ khoá ngay từ trang phim) — các chỗ đó đã xoá S.detail trước khi đổi hash → nạp lại.
    const back = S.detail !== null && S.list.length > 0;
    S.detail = null;
    if (back) {
      render();
      window.scrollTo({ top: S.homeScroll || 0 });
    } else {
      load(true);
    }
  }
}

/* ── 事件 ───────────────────────────── */
document.addEventListener('click', e => {
  /* ── Logo: về trang chủ; đang ở trang chủ thì refresh hẳn trang ── */
  const brand = e.target.closest('.brand');
  if (brand) {
    e.preventDefault();
    if (!location.hash || location.hash === '#' || location.hash === '#/') { location.reload(); return; }
    S.homeScroll = 0;          // bấm logo = về đầu trang
    location.hash = '#/';
    window.scrollTo({ top: 0 });
    return;
  }

  /* ── Chọn vùng miền (Nhật / Âu Mỹ / Việt…) ── */
  const rg = e.target.closest('.rg');
  if (rg) {
    const id = rg.dataset.rg;
    if (id === S.region) return;
    S.region = id;
    S.cat = ''; S.catSrc = null; S.kw = ''; S.searchTerms = [];
    S.cats = []; S.regionCats = {};
    if ($('#q')) { $('#q').value = ''; $('#clr').hidden = true; }
    renderRegions();
    closeSide();
    if (S.view === 'detail') { S.detail = null; location.hash = '#/'; }
    if (S.region) {
      loadCats().then(() => load(true));
    } else {
      renderCats();
      loadCats();
      load(true);
    }
    window.scrollTo({ top: 0 });
    return;
  }

  const cat = e.target.closest('.cat');
  if (cat) {
    const id = cat.dataset.id;
    // 题材站的分类条是关键词（kw:xxx），点它等于在题材内再筛一层
    if (id.startsWith('kw:')) { S.cat = id; S.kw = id.slice(3); S.catSrc = null; }
    else { S.cat = id; S.kw = ''; S.catSrc = S.region ? (S.regionCats[id] || null) : null; }
    $('#q').value = ''; $('#clr').hidden = true;
    renderCats();
    closeSide();
    if (S.view === 'detail') { S.detail = null; location.hash = '#/'; }
    else { load(true); }
    window.scrollTo({ top: 0 }); return;
  }

  const card = e.target.closest('.card');
  if (card) { location.hash = '#/v/' + card.dataset.id; return; }

  if (e.target.closest('#moreBtn')) { S.page++; load(); return; }

  /* ── Lịch sử xem ── */
  const del = e.target.closest('.hist-del');
  if (del) {
    e.stopPropagation();
    histDel(del.dataset.del);
    if (S.view === 'home' && !S.kw && !S.cat && S.page === 1) render();
    return;
  }
  const hi = e.target.closest('.hist-item');
  if (hi) {
    const h = histGet(hi.dataset.id);
    if (h) {
      S.pendingAuto = h;
      if (String(S.detail?.vod_id) === String(h.id)) { const p = h; S.pendingAuto = null; S.resumeLine = p.line || 0; play(p.id, S.detail, p.ep || 0, p.t || 0); }
      else location.hash = '#/v/' + h.id;
    }
    return;
  }

  /* ── Gợi ý từ khoá ── */
  const sk = e.target.closest('.chip-kw');
  if (sk) {
    setKw(sk.dataset.kw);
    return;
  }

  const ep = e.target.closest('.ep');
  if (ep) { switchEpisode(+ep.dataset.i); return; }

  const pl = e.target.closest('.pline');
  if (pl) {
    const i = +pl.dataset.i;
    if (i !== P.lineIdx) {
      P.lineIdx = i; P.startAt = 0;
      renderLines(); playEp(P.epIdx);
      toast('Đã đổi sang ' + lineLabel(i));
    }
    return;
  }

  if (e.target.closest('#pfSwitch')) { switchLine(); return; }

  if (e.target.closest('#pclose') || e.target === $('#pmask')) { closePlayer(); return; }

  if (e.target.closest('#clr')) { $('#q').value = ''; $('#clr').hidden = true; S.kw = ''; S.searchTerms = []; load(true); return; }

  if (e.target.closest('#fReset')) {
    S.year = ''; S.area = ''; S.cat = ''; S.kw = ''; S.catSrc = null; S.searchTerms = [];
    if ($('#q')) { $('#q').value = ''; $('#clr').hidden = true; }
    renderCats();
    if (S.view === 'detail') { S.detail = null; location.hash = '#/'; }
    else load(true);
    window.scrollTo({ top: 0 });
    return;
  }

  if (e.target.closest('#menuBtn')) { toggleSide(); return; }
  if (e.target.closest('#sideMask')) { closeSide(); return; }

  /* ── 做 mới phim ── */
  if (e.target.closest('#refreshBtn')) { openConfirm(); return; }
  if (e.target.closest('#cfNo') || e.target === $('#cfmask')) { closeConfirm(); return; }
  if (e.target.closest('#cfYes')) { closeConfirm(); doRefresh(true); return; }

  /* ── 详情页 ── */
  if (e.target.closest('#backBtn')) {
    if (history.length > 1) history.back(); else goHome();
    return;
  }
  if (e.target.closest('#dPlay')) {
    const h = histGet(S.detail?.vod_id);
    S.resumeLine = h?.line || 0;
    play(S.detail?.vod_id, S.detail, h?.ep || 0, h?.t || 0);
    return;
  }
  if (e.target.closest('#dFromStart')) {
    const id = S.detail?.vod_id;
    if (id) histDel(id);
    S.resumeLine = 0;
    play(id, S.detail, 0, 0);
    return;
  }

  const dep = e.target.closest('.d-ep');
  if (dep) { S.resumeLine = 0; play(S.detail?.vod_id, S.detail, +dep.dataset.i); return; }

  const actor = e.target.closest('.actor');
  if (actor) {
    S.kw = actor.dataset.name; S.cat = '';
    $('#q').value = S.kw; $('#clr').hidden = false;
    S.detail = null;
    location.hash = '#/';
    if (!location.hash || location.hash === '#/') load(true);
    window.scrollTo({ top: 0 });
    return;
  }

  if (e.target.closest('#dMore')) {
    const d = $('#dDesc');
    const btn = e.target.closest('#dMore');
    const open = d.classList.toggle('open');
    btn.textContent = open ? 'Thu gọn ▴' : 'Xem thêm ▾';
    return;
  }
});

document.addEventListener('keydown', e => {
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = tag === 'input' || tag === 'textarea' || tag === 'select';

  if (e.key === 'Escape') {
    if (typing) { e.target.blur(); return; }
    if (!$('#cfmask').hidden) { closeConfirm(); return; }
    if (!$('#pmask').hidden) { closePlayer(); return; }
    closeSide();
    return;
  }
  if (typing || $('#pmask').hidden) return;

  /* ── Phím tắt trình phát ── */
  const v = $('#video');
  if (!v) return;
  const k = e.key.toLowerCase();
  if (k === ' ' || k === 'k') {
    e.preventDefault();
    v.paused ? v.play().catch(() => {}) : v.pause();
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault(); v.currentTime = Math.max(0, v.currentTime - 5);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault(); v.currentTime = Math.min(v.duration || 1e9, v.currentTime + 5);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault(); v.volume = Math.min(1, v.volume + 0.1); toast('Âm lượng ' + Math.round(v.volume * 100) + '%');
  } else if (e.key === 'ArrowDown') {
    e.preventDefault(); v.volume = Math.max(0, v.volume - 0.1); toast('Âm lượng ' + Math.round(v.volume * 100) + '%');
  } else if (k === 'm') {
    v.muted = !v.muted; toast(v.muted ? 'Đã tắt tiếng' : 'Đã bật tiếng');
  } else if (k === 'f') {
    const box = $('.player-box');
    if (document.fullscreenElement) document.exitFullscreen?.();
    else box?.requestFullscreen?.().catch(() => {});
  }
});

function setKw(kw) {
  S.kw = String(kw || '').trim();
  S.cat = '';
  renderFilters();
  const q = $('#q');
  if (q) q.value = S.kw;
  const clr = $('#clr');
  if (clr) clr.hidden = !S.kw;
  S.detail = null;
  if (location.hash && location.hash !== '#/' && location.hash !== '#') location.hash = '#/';
  load(true);
  window.scrollTo({ top: 0 });
}

let timer;
$('#q').addEventListener('input', e => {
  $('#clr').hidden = !e.target.value;
  clearTimeout(timer);
  timer = setTimeout(() => { S.kw = e.target.value.trim(); S.cat = ''; renderCats(); S.detail = null; location.hash = '#/'; load(true); }, 420);
});
// Enter phải tìm ngay — mobile không nên chờ debounce 420ms
$('#searchForm').addEventListener('submit', e => {
  e.preventDefault();
  clearTimeout(timer);
  setKw($('#q').value);
});

// tốc độ phát
$('#pspeed').addEventListener('change', e => {
  const v = $('#video');
  if (v) v.playbackRate = parseFloat(e.target.value) || 1;
});

// ── Bộ lọc: năm · quốc gia · thể loại · sắp xếp ──
document.addEventListener('change', e => {
  const id = e.target?.id;
  if (id === 'fYear') S.year = e.target.value;
  else if (id === 'fArea') S.area = e.target.value;
  else if (id === 'fSort') S.sort = e.target.value;
  else if (id === 'fGenre') {
    S.cat = e.target.value;
    S.kw = ''; S.searchTerms = [];
    S.catSrc = S.region ? (S.regionCats[e.target.value] || null) : null;
    if ($('#q')) { $('#q').value = ''; $('#clr').hidden = true; }
    renderCats();
  } else return;
  renderFilters();
  if (S.view === 'detail') { S.detail = null; location.hash = '#/'; }
  else load(true);
  window.scrollTo({ top: 0 });
});

window.addEventListener('hashchange', route);

/* ── Khóa 18+: chặn nội dung đến khi đăng nhập đúng ── */
async function sha256hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');
}
function authed() {
  try {
    const a = JSON.parse(localStorage.getItem(CFG.auth.key) || 'null');
    return !!a && a.u === CFG.auth.user && a.t === CFG.auth.hash;
  } catch (_) { return false; }
}
function gateShow() {
  document.body.classList.add('locked');
  const m = document.createElement('div');
  m.className = 'gate';
  m.innerHTML = `
  <form class="gate-box" id="gateForm" autocomplete="off">
    <span class="gate-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <rect x="4" y="11" width="16" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>
      </svg>
    </span>
    <h2>Nội dung 18+</h2>
    <p>Đăng nhập để vào kho phim. Dành riêng cho người trên 18 tuổi.</p>
    <input id="gateUser" type="text" placeholder="Tài khoản" aria-label="Tài khoản" required>
    <input id="gatePass" type="password" placeholder="Mật khẩu" aria-label="Mật khẩu" required>
    <button class="gate-btn" type="submit">Vào xem</button>
    <small class="gate-err" id="gateErr" role="alert"></small>
  </form>`;
  document.body.appendChild(m);
  $('#gateUser').focus();
  m.addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('#gateErr');
    err.textContent = '';
    try {
      const u = $('#gateUser').value.trim();
      const h = await sha256hex(CFG.auth.salt + ':' + $('#gatePass').value);
      if (u === CFG.auth.user && h === CFG.auth.hash) {
        localStorage.setItem(CFG.auth.key, JSON.stringify({ u, t: h }));
        m.remove();
        document.body.classList.remove('locked');
        $('#logoutBtn').hidden = false;
        startApp();
      } else {
        err.textContent = 'Sai tài khoản hoặc mật khẩu';
        m.classList.remove('shake'); void m.offsetWidth; m.classList.add('shake');
      }
    } catch (_) {
      err.textContent = 'Trình duyệt không hỗ trợ mã hoá — hãy mở trang qua https';
    }
  });
}
$('#logoutBtn').addEventListener('click', () => {
  localStorage.removeItem(CFG.auth.key);
  location.reload();
});

/* ── 启动 ───────────────────────────── */
function startApp() {
  // Tự quản lý vị trí cuộn (SPA): tránh trình duyệt tự khôi phục sai khi back từ trang phim.
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  $('#app').innerHTML = skeleton();
  renderRegions();
  renderFilters();
  (async () => {
    await loadCats();
    if (/^#\/v\/\d+/.test(location.hash)) { route(); }
    else { await load(true); }
    paintSync();
    autoSync();
    setInterval(autoSync, 5 * 60 * 1000);   // 页面开着不动也每 5 phút kiểm tra 1 lần
  })();
}
if (authed()) { $('#logoutBtn').hidden = false; startApp(); }
else gateShow();
