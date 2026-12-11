/* ============================================================
   站点配置 —— 换站只需改这一段
   ============================================================ */
const CFG = {
  // 线路表：/api/ 是主源，/api2/ /api3/ 是备源（.api-proxy 写第2、3行才有）。
  // 主源拿不到数据时自动往后切；只配了一个源的站，后两条会 404，跳过即可。
  apis: ['/api/', '/api2/', '/api3/'],
  pageSize: 24,              // so video moi trang
  hotCats: 14,               // so muc toi da tren thanh danh muc
  autoSyncHours: 8,          // tu dong cap nhat phim moi moi 8 tieng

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

/* ── 状态 ───────────────────────────── */
const S = {
  view: 'home',              // home | detail
  cat: '', kw: '', page: 1, pages: 1, total: 0, list: [], cats: [], loading: false,
  detail: null,
  line: 0, dead: new Set(),   // line=当前线路下标，dead=已确认不可用的线路
  refreshing: false,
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
  const yr = (v.vod_time || '').slice(0, 4);
  const code = (v.vod_name || '').match(/^[A-Z]{2,5}[-\s]?\d{2,5}/i);
  return `<article class="card" data-id="${v.vod_id}" tabindex="0">
    <div class="thumb">
      ${code ? `<span class="badge badge-tag">${esc(code[0])}</span>` : ''}
      ${tag ? `<span class="badge badge-hd">${esc(tag)}</span>` : ''}
      <img data-src="${esc(v.vod_pic || '')}" alt="${esc(v.vod_name)}" loading="lazy">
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
    img.src = src;
    img.onload = () => img.classList.add('in');
    img.onerror = () => { img.style.display = 'none'; };
  });
}, { rootMargin: '260px' });

const bindLazy = root => $$('img[data-src]', root).forEach(i => io.observe(i));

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
  const items = [{ type_id: '', type_name: 'Tất cả' }, ...S.cats.slice(0, CFG.hotCats)];
  box.innerHTML = items.map(c =>
    `<button class="cat${String(c.type_id) === String(S.cat) ? ' on' : ''}" data-id="${c.type_id}">${esc(c.type_name)}</button>`
  ).join('');
}

/* ── 列表 ───────────────────────────── */
async function load(reset = false) {
  if (S.loading) return;
  S.loading = true;
  S.view = 'home';
  const app = $('#app');
  if (reset) { S.page = 1; S.list = []; app.innerHTML = skeleton(); }

  try {
    // videolist 返回完整字段（含 vod_pic 封面 + vod_play_url 播放地址）；
    // ac=list 只有 8 个字段没有图，用它列表页会全是空白
    // pagesize 是苹果CMS 控制每页条数的参数（不是 limit）；不支持的源会自动忽略，无害
    // 题材站：topic 始终参与筛选，用户搜索时叠加在题材之内
    const wd = [CFG.topic, S.kw].filter(Boolean).join(' ') || null;
    const d = await api({ ac: 'videolist', pg: S.page, pagesize: CFG.pageSize,
                          t: (CFG.topic ? null : (S.cat || null)), wd });
    S.pages = d.pagecount || 1;
    S.total = d.total || 0;
    S.list.push(...(d.list || []));
    render();
  } catch (e) {
    app.innerHTML = state('load-fail', 'Không tải được nội dung', 'Kiểm tra kết nối rồi thử lại');
  } finally {
    S.loading = false;
  }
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
    app.innerHTML = state('empty', S.kw ? `Không tìm thấy “${S.kw}”` : 'Mục này hiện chưa có video', 'Thử từ khoá hoặc mục khác nhé');
    return;
  }
  const title = S.kw ? `Tìm: ${S.kw}` : (S.cats.find(c => String(c.type_id) === String(S.cat))?.type_name || 'Mới cập nhật');
  app.innerHTML = `
    <div class="sec-hd">
      <h2>${esc(title)}</h2>
      <span class="meta">${S.total.toLocaleString()} video · Trang ${S.page}/${S.pages} · <span id="syncInfo">${syncLabel()}</span></span>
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
  S.refreshing = true;
  const btn = $('#refreshBtn');
  btn?.classList.add('spin');
  btn?.setAttribute('disabled', '');

  const had = S.list.length > 0;
  const before = new Set(S.list.map(v => String(v.vod_id)));

  try {
    // _=缓存穿透参数：不带它可能拿到反代里 5 分钟前的旧缓存
    const d = await api({ ac: 'videolist', pg: 1, pagesize: CFG.pageSize, _: Date.now() });
    const list = d.list || [];
    if (!list.length) throw new Error('empty');
    // 「新片」只在首页第一页、没筛分类、没搜索时才算得准（其它视图拿到的是另一批片）
    const atHome = S.view === 'home' && !S.detail && !S.cat && !S.kw && S.page === 1;
    const fresh = (atHome && had) ? list.filter(v => !before.has(String(v.vod_id))) : [];

    if (atHome) {
      S.list = list;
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

// 解析播放地址：多线路用 $$$ 分隔，集用 # 分隔，集名/地址用 lastIndexOf('$') 切
function parseEps(playUrl) {
  const line0 = String(playUrl || '').split('$$$')[0];
  return line0.split('#').map(s => {
    const i = s.lastIndexOf('$');
    if (i < 0) return null;
    const url = s.slice(i + 1).trim();
    return url ? { name: s.slice(0, i).replace(/\$/g, '').trim() || 'Phát', url } : null;
  }).filter(Boolean);
}

function detailHTML(v) {
  const name = v.vod_name || 'Phim';
  const desc = cleanText(v.vod_content);
  const actors = people(v.vod_actor);
  const dirs = people(v.vod_director);
  const eps = parseEps(v.vod_play_url);
  const score = String(v.vod_score || '');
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
      <img data-src="${esc(v.vod_pic || '')}" alt="${esc(name)}" loading="eager">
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
          Xem phim
        </button>
        <span class="d-count">${eps.length} tập${v.vod_total ? " · " + esc(v.vod_total) + " lượt xem" : ""}</span>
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
  S.view = 'detail';
  S.detail = { vod_id: String(id) };
  const app = $('#app');
  S.view = 'detail';
  app.innerHTML = detailSkeleton();
  window.scrollTo({ top: 0 });

  let v = S.list.find(x => String(x.vod_id) === String(id)) || null;
  if (!v || !v.vod_content) {
    try {
      const d = await api({ ac: 'detail', ids: id });
      v = d.list?.[0] || v;
    } catch (_) { /* giữ dữ liệu cũ nếu có */ }
  }
  if (String(S.detail?.vod_id) !== String(id)) return;   // 用户已经跳走了
  if (!v) {
    app.innerHTML = state('load-fail', 'Không tải được thông tin phim', 'Đường dẫn nguồn đang lỗi, thử lại sau ít phút');
    return;
  }
  S.detail = v;
  app.innerHTML = detailHTML(v);
  bindLazy(app);
  const img = $('.d-poster img', app);
  if (img) { img.onload = () => img.classList.add('in'); img.onerror = () => { img.style.display = 'none'; }; }
  loadRelated(v);
  enrichDetail(v);
}

async function loadRelated(v) {
  const box = $('#relatedBox');
  if (!box) return;
  try {
    const d = await api({ ac: 'videolist', t: v.type_id || null, pagesize: 18 });
    const list = (d.list || []).filter(x => String(x.vod_id) !== String(v.vod_id)).slice(0, 12);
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

  for (let i = 0; i < CFG.apis.length; i++) {
    if (i === S.line || S.dead.has(i)) continue;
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
async function play(id, preloaded = null, epIndex = 0) {
  const mask = $('#pmask');
  mask.hidden = false;
  document.body.style.overflow = 'hidden';
  $('#pTitle').textContent = 'Đang tải…';
  $('#eps').innerHTML = '';
  hideFallback();

  try {
    // 列表用 videolist 已带 vod_play_url，命中就不用再请求详情（快一倍）
    let v = preloaded
      || (S.detail && String(S.detail.vod_id) === String(id) ? S.detail : null)
      || S.list.find(x => String(x.vod_id) === String(id));
    if (!v?.vod_play_url) {
      const d = await api({ ac: 'detail', ids: id });
      v = d.list?.[0];
    }
    if (!v) throw new Error('no data');
    $('#pTitle').textContent = v.vod_name || 'Phát';

    const eps = parseEps(v.vod_play_url);
    if (!eps.length) throw new Error('no source');

    const start = Math.min(Math.max(0, epIndex), eps.length - 1);
    if (eps.length > 1) {
      $('#eps').innerHTML = eps.map((e, i) =>
        `<button class="ep${i === start ? ' on' : ''}" data-u="${esc(e.url)}">${esc(e.name)}</button>`).join('');
    }
    src(eps[start].url);
  } catch (e) {
    $('#pTitle').textContent = 'Đang phát';
    showFallback('', 'Video này hiện chưa có nguồn phát', 'Chọn video khác thử nhé, các phim khác vẫn xem bình thường');
  }
}

// 播放失败兜底：绝不能留一个黑掉的空播放器
function showFallback(url, why, tip) {
  const box = $('#pfall');
  $('#pfWhy').textContent = why || 'Đường dẫn này đang không mở được';
  $('#pfTip').textContent = tip || 'Máy chủ nguồn đang lỗi, thử tập khác hoặc video khác';
  const a = $('#pfLink');
  if (url) { a.href = url; a.hidden = false; } else { a.hidden = true; }
  // 还有没试过的线路时，给用户一个"换条线路"的出路（今天这类源站故障只能靠它救）
  $('#pfSwitch').hidden = !hasOtherLine();
  box.hidden = false;
  // 播不了还留着进度条会误导用户以为能拖动，一并收掉
  $('#video').removeAttribute('controls');
}
// 除当前线路外，还有没有没被判死的线路
const hasOtherLine = () =>
  CFG.apis.some((_, i) => i !== S.line && !S.dead.has(i));

// 换线路：整站数据换一套源重新来（不同源的片子不同，没法接着播同一部）
async function switchLine() {
  const cur = S.line;
  for (let k = 1; k <= CFG.apis.length; k++) {
    const i = (cur + k) % CFG.apis.length;
    if (i === cur || S.dead.has(i)) continue;
    S.line = i;
    try {
      const d = await api({ ac: 'list' }, false);   // 探一下这条线路活不活
      if (!d || !(d.class || d.list)) throw new Error('empty');
      closePlayer();
      S.cat = ''; S.kw = ''; S.cats = [];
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

function src(url) {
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
  video.oncanplay = () => clearTimeout(playTimer);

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
  $('#pmask').hidden = true;
  hideFallback();
  document.body.style.overflow = '';
  const v = $('#video');
  v.pause(); v.removeAttribute('src'); v.load();
  if (hls) { hls.destroy(); hls = null; }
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
    S.detail = null;
    load(true);
  }
}

/* ── 事件 ───────────────────────────── */
document.addEventListener('click', e => {
  const cat = e.target.closest('.cat');
  if (cat) {
    const id = cat.dataset.id;
    // 题材站的分类条是关键词（kw:xxx），点它等于在题材内再筛一层
    if (id.startsWith('kw:')) { S.cat = id; S.kw = id.slice(3); }
    else { S.cat = id; S.kw = ''; }
    $('#q').value = ''; $('#clr').hidden = true;
    renderCats();
    if (S.view === 'detail') { S.detail = null; location.hash = '#/'; }
    else { load(true); }
    window.scrollTo({ top: 0 }); return;
  }

  const card = e.target.closest('.card');
  if (card) { location.hash = '#/v/' + card.dataset.id; return; }

  if (e.target.closest('#moreBtn')) { S.page++; load(); return; }

  const ep = e.target.closest('.ep');
  if (ep) { $$('.ep').forEach(x => x.classList.remove('on')); ep.classList.add('on'); src(ep.dataset.u); return; }

  if (e.target.closest('#pfSwitch')) { switchLine(); return; }

  if (e.target.closest('#pclose') || e.target === $('#pmask')) { closePlayer(); return; }

  if (e.target.closest('#clr')) { $('#q').value = ''; $('#clr').hidden = true; S.kw = ''; load(true); return; }

  if (e.target.closest('#menuBtn')) {
    const c = $('#cats');
    c.style.display = c.style.display === 'none' ? '' : 'none';
  }

  /* ── 做 mới phim ── */
  if (e.target.closest('#refreshBtn')) { openConfirm(); return; }
  if (e.target.closest('#cfNo') || e.target === $('#cfmask')) { closeConfirm(); return; }
  if (e.target.closest('#cfYes')) { closeConfirm(); doRefresh(true); return; }

  /* ── 详情页 ── */
  if (e.target.closest('#backBtn')) {
    if (history.length > 1) history.back(); else goHome();
    return;
  }
  if (e.target.closest('#dPlay')) { play(S.detail?.vod_id, S.detail); return; }

  const dep = e.target.closest('.d-ep');
  if (dep) { play(S.detail?.vod_id, S.detail, +dep.dataset.i); return; }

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
  if (e.key !== 'Escape') return;
  if (!$('#cfmask').hidden) { closeConfirm(); return; }
  if (!$('#pmask').hidden) closePlayer();
});

let timer;
$('#q').addEventListener('input', e => {
  $('#clr').hidden = !e.target.value;
  clearTimeout(timer);
  timer = setTimeout(() => { S.kw = e.target.value.trim(); S.cat = ''; renderCats(); S.detail = null; location.hash = '#/'; load(true); }, 420);
});
$('#searchForm').addEventListener('submit', e => e.preventDefault());

window.addEventListener('hashchange', route);

/* ── 启动 ───────────────────────────── */
$('#app').innerHTML = skeleton();
(async () => {
  await loadCats();
  if (/^#\/v\/\d+/.test(location.hash)) { route(); }
  else { await load(true); }
  paintSync();
  autoSync();
  setInterval(autoSync, 5 * 60 * 1000);   // 页面开着不动也每 5 phút kiểm tra 1 lần
})();
