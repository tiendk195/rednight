const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required'] });
  const URL = 'https://rednight-k7q3.web.zaka.live/';
  const p = await b.newPage({ viewport: { width: 1440, height: 960 } });
  // Qua cửa 18+: mật khẩu lấy từ biến môi trường GATE_PASS (không lưu trong repo)
  if (process.env.GATE_PASS) {
    const tok = require('crypto').createHash('sha256').update(`rednight$v1:${process.env.GATE_PASS}`).digest('hex');
    await p.addInitScript(t => localStorage.setItem('rednight_auth', JSON.stringify({ u: 'admin', t })), tok);
  }
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  await p.goto(URL, { waitUntil: 'networkidle', timeout: 60000 });
  await p.waitForSelector('.card', { timeout: 30000 });
  await p.waitForTimeout(3500);
  const cards = await p.$$eval('.card', n => n.length);
  const imgs = await p.evaluate(() => {
    const a = [...document.querySelectorAll('.thumb img')];
    return { total: a.length, ok: a.filter(i => i.naturalWidth > 0).length };
  });
  const cats = await p.$$eval('.cat', n => n.map(x => x.textContent));
  const title = await p.title();
  await p.screenshot({ path: 'shot-pc.png' });

  // mở video đầu tiên
  await p.click('.card');
  const res = await p.waitForFunction(() => {
    const v = document.querySelector('#video');
    return v && v.readyState >= 2 && v.videoWidth > 0 ? { rs: v.readyState, w: v.videoWidth, h: v.videoHeight, t: v.currentTime } : false;
  }, null, { timeout: 45000 }).then(h => h.jsonValue()).catch(e => ({ fail: e.message }));
  await p.waitForTimeout(1500);
  const playing = await p.evaluate(() => { const v = document.querySelector('#video'); return { rs: v.readyState, w: v.videoWidth, t: v.currentTime.toFixed(2), paused: v.paused }; });
  const pTitle = await p.$eval('#pTitle', n => n.textContent);
  await p.screenshot({ path: 'shot-play.png' });

  const m = await b.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await m.goto(URL, { waitUntil: 'networkidle', timeout: 60000 });
  await m.waitForSelector('.card', { timeout: 30000 });
  await m.waitForTimeout(2500);
  const overflow = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await m.screenshot({ path: 'shot-mobile.png', fullPage: false });

  console.log(JSON.stringify({ title, cards, imgs, cats: cats.slice(0, 16), play: res, playing, pTitle, overflow, errs }, null, 1));
  await b.close();
})();
