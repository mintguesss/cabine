// 瀏覽器端到端測試：用無頭 Chrome（DevTools Protocol，不用額外套件）實際操作介面。
//   npm run test:e2e          （找不到 Chrome 時用 CHROME_PATH 指定）
// 用 demo/ 的示範衣櫃開一台不載入模型的伺服器（LOCAL_ENGINE=off、FLATTEN=off），
// 再打包一份線上試用版，兩邊都檢查。不會碰到你自己的 data/。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cabine-e2e-'));
const PORT = 3400 + Math.floor(Math.random() * 400);
const DEMO_PORT = PORT + 1;
const CDP_PORT = PORT + 2;
const BASE = `http://localhost:${PORT}`;
const procs = [];
let failed = 0;

function findChrome() {
  const list = [process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  return list.find((p) => p && fs.existsSync(p));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 15000, what = '') {
  const end = Date.now() + ms;
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch { /* 再試 */ }
    if (Date.now() > end) throw new Error('等太久：' + what);
    await sleep(200);
  }
}

// ---------- 準備：伺服器、試用版、Chrome ----------
const data = path.join(tmp, 'data');
fs.cpSync(path.join(root, 'demo'), data, { recursive: true });
const server = spawn(process.execPath, ['server.js'], {
  cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, DATA_DIR: data, PORT: String(PORT), LOCAL_ENGINE: 'off', FLATTEN: 'off', APP_PASSWORD: '', ANTHROPIC_API_KEY: '' },
});
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d));
server.stderr.on('data', (d) => (serverLog += d));
procs.push(server);

const dist = path.join(tmp, 'dist-demo');
await new Promise((ok, bad) => spawn(process.execPath, ['scripts/build-demo.mjs', dist], { cwd: root, stdio: 'ignore' }).on('exit', (c) => (c ? bad(new Error('build-demo 失敗')) : ok())));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
const demoServer = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(dist, p.endsWith('/') ? p + 'index.html' : p);
  if (!file.startsWith(dist) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(DEMO_PORT);

const chromePath = findChrome();
if (!chromePath) { console.error('找不到 Chrome，用 CHROME_PATH 指定'); process.exit(2); }
const chrome = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${path.join(tmp, 'chrome')}`,
  '--no-first-run', '--no-default-browser-check', '--no-sandbox', '--window-size=420,900', '--lang=en-US', 'about:blank'], { stdio: 'ignore' });
procs.push(chrome);

await waitFor(() => fetch(BASE + '/api/status').then((r) => r.ok), 30000, '伺服器啟動');
const tabs = await waitFor(() => fetch(`http://127.0.0.1:${CDP_PORT}/json`).then((r) => r.json()), 20000, 'Chrome 啟動');
const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
const pending = new Map();
const errors = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
  if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push(d.params.args.map((a) => a.value ?? a.description).join(' '));
};
const cdp = (method, params = {}) => new Promise((r) => { pending.set(++seq, r); ws.send(JSON.stringify({ id: seq, method, params })); });
await cdp('Runtime.enable');
await cdp('Page.enable');

async function js(expr) {
  const r = await cdp('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'JS 錯誤');
  return r.result?.result?.value;
}
async function go(url) { await cdp('Page.navigate', { url }); await sleep(600); }
// 用 API 改了資料之後要整頁重新載入，畫面才會拿到新的資料
const fresh = (hash) => go(BASE + '/?t=' + Date.now() + hash);
const $count = (sel) => js(`return document.querySelectorAll(${JSON.stringify(sel)}).length`);

async function step(name, fn) {
  const before = errors.length;
  try {
    await fn();
    if (errors.length > before) throw new Error('瀏覽器錯誤：' + errors.slice(before).join(' | '));
    console.log('  ✓ ' + name);
  } catch (e) {
    failed++;
    console.log('  ✗ ' + name + '\n      ' + e.message);
  }
}
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const api = (p, method = 'GET', body, profile = '') => fetch(BASE + p, { method, headers: { 'content-type': 'application/json', 'x-profile': profile }, body: body && JSON.stringify(body) }).then((r) => r.json());

// ---------- 伺服器版 ----------
console.log('伺服器版');
const items = await api('/api/items');
// 介面語言跟著瀏覽器（CI 的 Chrome 是英文），這裡的檢查用中文字，所以固定成中文
await go(BASE + '/');
await js(`localStorage.setItem('cabine-lang', 'zh')`);

await step('衣櫃顯示示範衣物', async () => {
  await go(BASE + '/#/closet');
  const n = await waitFor(() => $count('article.card'), 15000, '衣物卡片');
  assert(n === items.length, `看到 ${n} 件，應該是 ${items.length} 件`);
});

await step('待洗：卡片有標記，推薦不會用到', async () => {
  await api(`/api/items/${items[0].id}`, 'PATCH', { laundry: true });
  await go(BASE + '/#/closet');
  await cdp('Page.reload');
  await waitFor(() => $count('.card-wash'), 10000, '待洗標記');
  const r = await api('/api/outfits/suggest', 'POST', { temp: 22, count: 8 });
  assert(!r.outfits.some((o) => o.itemIds.includes(items[0].id)), '待洗的衣服出現在推薦裡');
  await api(`/api/items/${items[0].id}`, 'PATCH', { laundry: false });
});

await step('穿搭建議與分享圖', async () => {
  await go(BASE + '/#/outfits');
  await waitFor(() => $count('.look .look-canvas .piece img'), 15000, '穿搭卡');
  const size = await js(`
    const { lookImage } = await import('/js/share.js');
    const el = document.querySelector('.look .look-canvas');
    await Promise.all([...el.querySelectorAll('img')].map((i) => i.complete ? 0 : new Promise((r) => (i.onload = i.onerror = r))));
    const blob = await lookImage(el, 'T恤 × 牛仔褲', ['全身中性色，好搭不出錯']);
    return blob.size;`);
  assert(size > 30000, `分享圖太小（${size} bytes），可能是空白的`);
});

await step('一週穿搭排出 7 天', async () => {
  // 用台北的座標抓真的天氣預報（Open-Meteo，不用金鑰）
  await js(`localStorage.setItem('closet-weather', JSON.stringify({ lat: 25.03, lon: 121.56, place: '台北', temp: 22, hi: 25, lo: 18, code: 1, at: Date.now() }))`);
  await go(BASE + '/#/outfits');
  await cdp('Page.reload');
  await waitFor(() => $count('.tabs-inline button'), 10000, '分頁');
  await js(`[...document.querySelectorAll('.tabs-inline button')].find((b) => b.textContent.includes('一週')).click(); return 1`);
  const n = await waitFor(() => $count('.trip-day'), 20000, '一週的卡片');
  assert(n === 7, `排了 ${n} 天`);
});

await step('設定頁收合：點開才看到備份與家人共用', async () => {
  await go(BASE + '/#/settings');
  await waitFor(() => js("return document.querySelectorAll('details.fold').length > 5"), 10000, '設定頁的收合區塊');
  const before = await js('return document.body.innerText');
  assert(!before.includes('下載備份'), '備份應該先收起來');
  assert(before.includes('資料與備份') && before.includes('家人共用'), '收合的標題要看得到');
  await js("document.querySelectorAll('details.fold').forEach((d) => { d.open = true; })");
  const text = await js('return document.body.innerText');
  for (const s of ['下載備份', '從備份還原', '新增家人']) assert(text.includes(s), `找不到「${s}」`);
  await js("document.querySelectorAll('details.fold').forEach((d) => { d.open = false; })");
  const res = await fetch(BASE + '/api/backup');
  assert(res.ok && res.headers.get('content-type') === 'application/gzip', '下載備份失敗');
});

await step('衣物頁：屬性收起來，可以填在哪裡買', async () => {
  await go(BASE + '/#/closet');
  await waitFor(() => js("return document.querySelector('.card') != null"), 10000, '衣物卡片');
  await js("document.querySelector('.card').click()");
  await waitFor(() => js("return document.querySelector('.sheet details.fold') != null"), 5000, '衣物頁的收合區塊');
  assert(await js("return document.querySelector('.sheet .save-bar').hidden"), '還沒修改時不該有儲存鈕');
  const buy = await js("return [...document.querySelectorAll('.sheet details.fold')].findIndex((d) => d.innerText.includes('購買資訊'))");
  assert(buy >= 0, '找不到購買資訊');
  await js(`const d = document.querySelectorAll('.sheet details.fold')[${buy}]; d.open = true;
    const inp = d.querySelector('input[placeholder*="UNIQLO"]'); inp.value = 'UNIQLO 信義店'; inp.dispatchEvent(new Event('input'));`);
  assert(await js(`return document.querySelectorAll('.sheet details.fold')[${buy}].querySelector('.fold-sum').textContent.includes('UNIQLO 信義店')`), '摘要沒有更新');
  assert(!(await js("return document.querySelector('.sheet .save-bar').hidden")), '修改後要出現儲存鈕');
  await js("document.querySelector('.sheet .save-bar button').click()");
  const items = await waitFor(async () => { const r = await (await fetch(BASE + '/api/items')).json(); return r.find((i) => i.store === 'UNIQLO 信義店'); }, 5000, '存進伺服器');
  assert(items, '購買地點沒有存');
  await js("document.querySelector('.sheet-close').click()");
  await sleep(400);
});

await step('全身照：調整範圍後再存，之後可以用原圖重裁', async () => {
  // 測試圖：1200×900 的橫圖，3:4 的框一定要裁
  const pic = await js(`const c = document.createElement('canvas'); c.width = 1200; c.height = 900;
    const g = c.getContext('2d'); g.fillStyle = '#8ab'; g.fillRect(0, 0, 1200, 900); g.fillStyle = '#222'; g.fillRect(550, 200, 100, 600);
    return c.toDataURL('image/jpeg', 0.9);`);
  await js(`window.__crop = import('/js/tryon.js').then((m) => m.cropBodyPhoto(${JSON.stringify(pic)}, null));`);
  await waitFor(() => js("const i = document.querySelector('.crop-img'); return i && i.complete && parseFloat(i.style.width) > 0"), 5000, '裁切畫面');
  // 一開始是填滿框的最小縮放：高度剛好、左右被裁
  const v = await js(`const v = document.querySelector('.crop-view').getBoundingClientRect(); return [v.width, v.height, parseFloat(document.querySelector('.crop-img').style.width)]`);
  assert(Math.abs(v[2] / 1200 * 900 - v[1]) < 2, '一開始應該剛好填滿框的高度');
  // 滾輪放大、往左拖
  await js(`const v = document.querySelector('.crop-view'); const r = v.getBoundingClientRect();
    v.dispatchEvent(new WheelEvent('wheel', { deltaY: -400, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }));
    const ev = (t, x) => v.dispatchEvent(new PointerEvent(t, { pointerId: 7, clientX: r.left + x, clientY: r.top + 50, bubbles: true }));
    ev('pointerdown', 200);
    ev('pointermove', 150); ev('pointerup', 150);`);
  await js("[...document.querySelectorAll('.crop-actions button')].find((b) => b.textContent.includes('使用這個範圍')).click()");
  const crop = await js('return window.__crop');
  assert(crop && crop.w > 0.2 && crop.w < 0.6 && crop.x >= 0 && crop.x + crop.w <= 1.0001 && crop.y >= 0 && crop.y + crop.h <= 1.0001, '範圍不對：' + JSON.stringify(crop));
  assert(Math.abs((crop.w * 1200) / (crop.h * 900) - 0.75) < 0.02, '範圍要是 3:4：' + JSON.stringify(crop));
  await sleep(400);

  const r1 = await api('/api/me/photo', 'POST', { image: pic, crop });
  assert(r1.photo && r1.src && r1.src !== r1.photo && r1.crop, '上傳後要同時留原圖和範圍');
  const size = async (u) => { const b = Buffer.from(await (await fetch(BASE + u)).arrayBuffer()); return [b.readUInt16BE(b.indexOf(Buffer.from([0xff, 0xc0])) + 7), b.readUInt16BE(b.indexOf(Buffer.from([0xff, 0xc0])) + 5)]; };
  const [w1, h1] = await size(r1.photo);
  assert(Math.abs(w1 / h1 - 0.75) < 0.02 && h1 < 900, `裁好的照片尺寸不對：${w1}×${h1}`);
  // 用原圖重裁成整張（不裁）→ 原圖不用另外留
  const r2 = await api('/api/me/photo/crop', 'POST', { crop: { x: 0, y: 0, w: 1, h: 1 } });
  assert(r2.photo && r2.src === r2.photo && !r2.crop, '整張時不用另外留原圖');
  assert((await size(r2.photo))[0] === 1200, '整張應該是原尺寸');
  const files = (await fs.promises.readdir(path.join(data, 'images'))).filter((f) => f.startsWith('me-'));
  assert(files.length === 1, '舊的全身照沒有清掉：' + files.join(', '));

  // 多張全身照：新增第二張（取名）會變成預設；可以改名、切換預設、刪掉其中一張
  const r3 = await api('/api/me/photo', 'POST', { image: pic, crop: null, name: '側面' });
  assert(r3.photos.length === 2 && r3.active === r3.added, '新增的那張應該變成預設');
  assert(r3.photos.find((p) => p.id === r3.added).name === '側面', '名稱沒存到');
  const first = r3.photos.find((p) => p.id !== r3.added).id;
  const r4 = await api(`/api/me/photos/${first}`, 'PATCH', { name: '正面', active: true });
  assert(r4.active === first && r4.photo === r4.photos.find((p) => p.id === first).photo, '切換預設沒生效');
  assert(r4.photos.find((p) => p.id === first).name === '正面', '改名沒生效');
  const st = await api('/api/status');
  assert(st.tryon.photos.length === 2 && st.tryon.active === first, '狀態裡要列出全部全身照');
  const r5 = await api(`/api/me/photos/${first}`, 'DELETE');
  assert(r5.photos.length === 1 && r5.active === r3.added, '刪掉預設那張後，預設要換成剩下的');
  await api('/api/me/photo', 'DELETE');
  assert(!(await fs.promises.readdir(path.join(data, 'images'))).some((f) => f.startsWith('me-')), '全部刪除後全身照檔案要清掉');
});

await step('想買清單：不算在衣櫃裡，能看搭配，買了移進衣櫃', async () => {
  const all = await api('/api/items');
  const shoe = all.find((i) => i.category === '鞋子');
  await api('/api/items/' + shoe.id, 'PATCH', { wish: true, price: 2980, store: '測試店' });
  const m = await api(`/api/items/${shoe.id}/matches`);
  assert(m.count > 0 && m.outfits.every((o) => o.itemIds.includes(shoe.id)), '想買的這件要排得出穿搭');
  const sug = await api('/api/outfits/suggest', 'POST', { count: 8 });
  assert(!sug.outfits.some((o) => o.itemIds.includes(shoe.id)), '一般推薦不能用到想買的衣服');
  await fresh('#/closet');
  await waitFor(() => js("return document.querySelector('.wish-switch') != null"), 8000, '想買按鈕');
  assert(!(await js(`return [...document.querySelectorAll('.card-name')].some((e) => e.textContent === ${JSON.stringify(shoe.name)})`)), '衣櫃裡不該有想買的');
  await js("document.querySelector('.wish-switch').click()");
  await waitFor(() => js("return document.querySelectorAll('.card').length === 1"), 3000, '想買清單只有一件');
  await js("document.querySelector('.card').click()");
  await waitFor(() => js("return document.querySelectorAll('.sheet .wish-look').length > 0"), 5000, '搭配建議');
  await js("document.querySelector('.sheet .tool-accent').click()");
  await waitFor(async () => !(await api('/api/items')).find((i) => i.id === shoe.id).wish, 5000, '買了之後移進衣櫃');
  await sleep(400);
  await js("if (document.querySelector('.wish-switch[aria-pressed=\"true\"]')) document.querySelector('.wish-switch').click()");
});

await step('試穿結果存成穿搭封面，收藏裡看得到', async () => {
  const all = await api('/api/items');
  const ids = [all.find((i) => i.category === '上衣').id, all.find((i) => i.category === '下身').id];
  const src = fs.readdirSync(path.join(data, 'images')).find((f) => f.endsWith('.webp'));
  fs.copyFileSync(path.join(data, 'images', src), path.join(data, 'images', 'tryon-0123456789abcdef0123.jpg'));
  const o = await api('/api/outfits/cover', 'POST', { itemIds: ids, tryon: '/images/tryon-0123456789abcdef0123.jpg', name: '封面測試' });
  assert(o.cover && o.id, '要回傳有封面的穿搭');
  const bad = await api('/api/outfits/cover', 'POST', { itemIds: ids, tryon: '/images/../closet.json' });
  assert(bad.error, '不是試穿圖的路徑要拒絕');
  await fresh('#/outfits');
  await js(`await new Promise((r) => setTimeout(r, 600)); [...document.querySelectorAll('[role=tab]')].find((b) => b.textContent.includes('收藏')).click();`);
  await waitFor(() => js("return document.querySelector('.look-cover img') != null"), 5000, '收藏裡的封面');
  await api('/api/outfits/' + o.id, 'DELETE');
  assert(!fs.existsSync(path.join(data, 'images', o.cover)), '刪除穿搭要一起刪封面');
});

await step('自己搭一套：挑衣服存進收藏，再編輯', async () => {
  const before = (await api('/api/outfits')).length;
  await fresh('#/outfits');
  await js(`await new Promise((r) => setTimeout(r, 600)); [...document.querySelectorAll('[role=tab]')].find((b) => b.textContent.includes('收藏')).click();`);
  await waitFor(() => js("return [...document.querySelectorAll('.build-cta button')].length > 0"), 5000, '自己搭一套按鈕');
  await js("document.querySelector('.build-cta button').click()");
  await waitFor(() => js("return document.querySelectorAll('.build-item').length > 2"), 5000, '挑衣服的清單');
  // 上衣挑三件、沒有外套：不讓存、說清楚哪裡有問題；加一件外套就可以；再拿掉外套和一件上衣，剩兩件也可以
  await js(`const cat = (c) => [...document.querySelectorAll('.build-cat')].find((s) => s.querySelector('.build-cat-head span').textContent === c);
    for (let k = 0; k < 3; k++) cat('上衣').querySelectorAll('.build-item')[k].click();
    cat('下身').querySelector('.build-item').click();`);
  const builder = () => js(`return { on: document.querySelectorAll('.build-item.on').length, why: document.querySelector('.build-problem').textContent, off: [...document.querySelectorAll('.build-actions button')].at(-1).disabled }`);
  const tap = (c, k) => js(`[...document.querySelectorAll('.build-cat')].find((s) => s.querySelector('.build-cat-head span').textContent === '${c}').querySelectorAll('.build-item')[${k}].click()`);
  let b = await builder();
  assert(b.on === 4 && b.off && b.why.includes('上衣選了 3 件') && b.why.includes('最多 2 件'), '三件上衣沒有外套應該不能存：' + JSON.stringify(b));
  await tap('外套', 0);
  b = await builder();
  assert(b.on === 5 && !b.off && !b.why, '三件上衣加外套應該可以存：' + JSON.stringify(b));
  assert(await js("return document.querySelectorAll('.build-preview .piece').length") === 5, '拼貼要看得到全部五件');
  await tap('外套', 0); await tap('上衣', 0);
  b = await builder();
  assert(b.on === 3 && !b.off && !b.why, '兩件上衣＋下身應該可以存：' + JSON.stringify(b));
  assert(await js("return document.querySelector('.build-preview .look-canvas .piece') != null"), '上面要即時顯示拼貼');
  await js(`const i = document.querySelector('.build-bar .input'); i.value = '自己搭測試'; i.dispatchEvent(new Event('input'));
    [...document.querySelectorAll('.build-actions button')].find((b) => b.textContent.includes('存進收藏')).click();`);
  await waitFor(async () => (await api('/api/outfits')).some((o) => o.name === '自己搭測試'), 5000, '存進收藏');
  const o = (await api('/api/outfits')).find((x) => x.name === '自己搭測試');
  assert(o.itemIds.length === 3, '存了 ' + o.itemIds.length + ' 件');
  // 編輯：拿掉下身，存檔後取代原本那套
  // 等畫面換成新清單（伺服器存好時畫面可能還是舊的），按的是這套自己的編輯
  await waitFor(() => js("return [...document.querySelectorAll('.look')].find((l) => l.querySelector('.look-title')?.textContent === '自己搭測試')?.querySelector('.look-actions') != null"), 5000, '收藏裡出現新的那套');
  await js("[...[...document.querySelectorAll('.look')].find((l) => l.querySelector('.look-title')?.textContent === '自己搭測試').querySelectorAll('.look-actions button')].find((b) => b.textContent.includes('編輯')).click()");
  await waitFor(() => js("return document.querySelectorAll('.build-item.on').length === 3"), 5000, '編輯時帶入原本的衣服');
  await js(`[...document.querySelectorAll('.build-cat')].find((s) => s.querySelector('.build-cat-head span').textContent === '下身').querySelector('.build-item.on').click();
    [...document.querySelectorAll('.build-actions button')].find((b) => b.textContent.includes('儲存變更')).click();`);
  await waitFor(async () => { const l = await api('/api/outfits'); return l.length === before + 1 && l.some((x) => x.name === '自己搭測試' && x.itemIds.length === 2); }, 5000, '編輯後取代原本那套');
  const edited = (await api('/api/outfits')).find((x) => x.name === '自己搭測試');
  await api('/api/outfits/' + edited.id, 'DELETE');
});

await step('尺寸：填身材數據和尺寸表，衣物頁建議尺寸', async () => {
  const r = await api('/api/settings', 'PATCH', { body: { height: 172, chest: 94, waist: 80, fit: 'regular', junk: 5 } });
  assert(r.body?.chest === 94 && !('junk' in r.body), '身材數據要存、不認得的欄位丟掉');
  const top = (await api('/api/items')).find((i) => i.category === '上衣');
  const saved = await api('/api/items/' + top.id, 'PATCH', { sizeChart: { kind: 'garment', cols: ['chest'], rows: [{ size: 'S', v: { chest: [52, 52] } }, { size: 'M', v: { chest: [55, 55] } }, { size: 'XL', v: { chest: [999, 999] } }] } });
  assert(saved.sizeChart.rows.length === 2, '不合理的數字要丟掉');
  await fresh('#/closet');
  await waitFor(() => js("return document.querySelector('.card') != null"), 8000, '衣物卡片');
  await js(`[...document.querySelectorAll('.card')].find((c) => c.querySelector('.card-name').textContent === ${JSON.stringify(top.name)}).click()`);
  await waitFor(() => js("return document.querySelector('.sheet .size-advice') != null"), 5000, '建議尺寸');
  const advice = await js("return document.querySelector('.sheet .size-advice').textContent");
  assert(advice.includes('M'), '建議的尺寸不對：' + advice);
  await js("document.querySelector('.sheet-close').click()");
  await sleep(400);
});

await step('日誌：錢花在哪裡（依店家／品牌）', async () => {
  const all = await api('/api/items');
  const top = 3 * Math.max(1000, ...all.map((i) => i.price || 0)); // 比示範衣櫃裡最貴的還貴
  await api('/api/items/' + all[0].id, 'PATCH', { store: 'A 店', price: top });
  await api('/api/items/' + all[1].id, 'PATCH', { store: 'B 店', price: Math.round(top / 3) });
  await fresh('#/journal');
  await waitFor(() => js("return document.querySelector('.spend .spend-row') != null"), 8000, '花費面板');
  const first = await js("return document.querySelector('.spend .spend-row b').textContent");
  assert(first === 'A 店', '花最多的要排第一：' + first);
});

await step('從其他 App 分享照片進來', async () => {
  await go(BASE + '/#/closet');
  const ok = await js(`
    await navigator.serviceWorker.register('sw.js');
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg'));
    const fd = new FormData(); fd.append('photos', blob, 'a.jpg'); fd.append('text', '看看這件');
    const res = await fetch('share', { method: 'POST', body: fd });
    const cache = await caches.open('cabine-share');
    // 會轉址到 #/add?shared=1（fetch 看不到 # 後面，這裡只檢查照片有收進快取）
    return { status: res.status, photo: !!(await cache.match('share/0')), meta: !!(await cache.match('share/meta')) };`);
  assert(ok.status === 200 && ok.photo && ok.meta, 'service worker 沒有收下分享的照片 ' + JSON.stringify(ok));
  await go(BASE + '/#/add?shared=1');
  await waitFor(() => js(`return (await (await caches.open('cabine-share')).keys()).length === 0`), 8000, '新增頁取出分享的照片');
  assert(!(await js('return location.hash')).includes('shared'), '網址沒有清掉 shared=1');
  errors.length = 0; // 沒有辨識引擎時新增頁會報錯，這裡只測分享流程
});

await step('iPhone 捷徑：收件匣的照片在新增頁取出', async () => {
  const sharp = (await import('sharp')).default;
  const jpg = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#888' } }).jpeg().toBuffer();
  const r = await fetch(BASE + '/api/inbox', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: jpg }).then((x) => x.json());
  assert(r.ok && r.waiting === 1, '上傳到收件匣失敗 ' + JSON.stringify(r));
  await go(BASE + '/#/add');
  await cdp('Page.reload'); // 清掉上一步留下的新增流程
  await waitFor(() => js(`return document.body.innerText.includes('從捷徑收到 1 張照片')`), 8000, '收件匣按鈕');
  await js(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('從捷徑收到')).click(); return 1`);
  await waitFor(async () => (await api('/api/inbox')).length === 0, 8000, '收件匣清空');
  errors.length = 0; // 沒有辨識引擎時新增頁會報錯，這裡只測收件匣
});

await step('衣櫃長按多選：批次封存、刪除要先確認', async () => {
  await fresh('#/closet');
  await waitFor(() => $count('article.card'), 10000, '衣物卡片');
  // 長按第一件（按住 0.6 秒）：進入多選；放開後的點擊不算
  await js(`const c = document.querySelectorAll('article.card')[0];
    c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    await new Promise((r) => setTimeout(r, 600));
    c.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    c.click();`);
  await waitFor(() => $count('.sel-bar'), 3000, '多選操作列');
  assert(!(await js(`return !!document.querySelector('.sheet')`)), '長按後打開了衣物頁');
  await js(`document.querySelectorAll('article.card')[1].click()`);
  const label = await js(`return document.querySelector('.sel-count').textContent`);
  assert(label.includes('2'), `選取數量是「${label}」`);
  assert(await js(`return getComputedStyle(document.querySelector('.tabbar')).visibility === 'hidden'`), '多選時底部分頁列沒有收起來');
  const picked = await js(`return [...document.querySelectorAll('article.card.selected')].length`);
  assert(picked === 2, `勾起來的卡片 ${picked} 張`);
  // 存成一套：打開自己搭的面板、選的兩件已經放好；存完回到衣櫃、離開多選
  const before = (await api('/api/outfits')).length;
  await js(`[...document.querySelectorAll('.sel-bar button')].find((b) => b.textContent.includes('存成一套')).click()`);
  await waitFor(() => $count('.build-sheet'), 3000, '自己搭的面板');
  const kept = await js(`return document.querySelectorAll('.build-item.on').length`);
  const note = await js(`return document.querySelector('.build-problem').textContent`);
  assert(kept === 2 && !note, `面板裡選了 ${kept} 件，說明「${note}」`);
  await js(`const i = document.querySelector('.build-bar .input'); i.value = '多選測試'; i.dispatchEvent(new Event('input'));
    [...document.querySelectorAll('.build-actions button')].find((b) => b.textContent.includes('存進收藏')).click()`);
  await waitFor(async () => (await api('/api/outfits')).length === before + 1, 5000, '多選存成一套');
  const made = (await api('/api/outfits')).find((o) => o.name === '多選測試');
  assert(made?.itemIds.length === kept, '存進去的件數不對');
  await waitFor(() => js(`return !document.querySelector('.sel-bar') && !document.querySelector('.build-sheet')`), 3000, '存完離開多選');
  await api('/api/outfits/' + made.id, 'DELETE');
  // 重新選兩件
  await js(`const c = document.querySelectorAll('article.card')[0];
    c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    await new Promise((r) => setTimeout(r, 600));
    c.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); c.click();
    document.querySelectorAll('article.card')[1].click();`);
  await waitFor(() => $count('.sel-bar'), 3000, '重新多選');
  // 刪除：先跳確認，按取消什麼都不刪
  await js(`[...document.querySelectorAll('.sel-bar button')].find((b) => b.textContent.includes('刪除')).click()`);
  await waitFor(() => js(`return document.body.innerText.includes('刪除這 2 件衣物？')`), 3000, '刪除確認');
  await js(`[...document.querySelectorAll('.sheet button')].find((b) => b.textContent.trim() === '取消').click()`);
  await sleep(400);
  assert((await api('/api/items')).length === items.length, '按取消還是刪掉了');
  // 封存兩件
  await js(`[...document.querySelectorAll('.sel-bar button')].find((b) => b.textContent.includes('封存')).click()`);
  await waitFor(async () => (await api('/api/items')).filter((i) => i.archived).length === 2, 5000, '兩件都封存');
  await waitFor(() => js(`return !document.querySelector('.sel-bar')`), 3000, '封存後離開多選');
  for (const it of (await api('/api/items')).filter((i) => i.archived)) await api(`/api/items/${it.id}`, 'PATCH', { archived: false });
});

await step('家人共用：切換後是另一個人的衣櫃', async () => {
  const p = await api('/api/profiles', 'POST', { name: '測試' });
  await js(`localStorage.setItem('cabine-profile', ${JSON.stringify(p.id)})`);
  await go(BASE + '/#/closet');
  await cdp('Page.reload');
  await waitFor(() => js(`return document.body.innerText.includes('衣櫃還是空的')`), 10000, '空衣櫃');
  assert((await $count('article.card')) === 0, '新的人看到別人的衣服');
  await js(`localStorage.removeItem('cabine-profile')`);
  await cdp('Page.reload');
  await waitFor(() => $count('article.card'), 10000, '切回第一個人');
  assert(await js(`return !!document.querySelector('.closet-head .chip')`), '有兩個人時標題沒有切換鈕');
  await api('/api/profiles/' + p.id, 'DELETE');
});

await step('備份還原', async () => {
  const gz = Buffer.from(await (await fetch(BASE + '/api/backup')).arrayBuffer());
  await fetch(BASE + `/api/items/${items[1].id}`, { method: 'DELETE' });
  const r = await fetch(BASE + '/api/backup/restore?apply=1', { method: 'POST', headers: { 'content-type': 'application/gzip' }, body: gz }).then((x) => x.json());
  assert(r.items === items.length, `還原後 ${r.items} 件`);
  assert((await api('/api/items')).some((i) => i.id === items[1].id), '刪掉的衣物沒有回來');
});

// ---------- 線上試用版 ----------
console.log('線上試用版');
await step('試用版顯示示範衣櫃、推薦可以用', async () => {
  await go(`http://localhost:${DEMO_PORT}/#/closet`);
  await waitFor(() => $count('article.card'), 15000, '試用版衣物卡片');
  await go(`http://localhost:${DEMO_PORT}/#/outfits`);
  await waitFor(() => $count('.look .look-canvas .piece'), 15000, '試用版穿搭卡');
});

await step('試用版：示範照片的辨識重播、存進衣櫃、收藏穿搭的試穿', async () => {
  const before = await js("return JSON.parse(localStorage.getItem('cabine-demo-v1')).items.length");
  await go(`http://localhost:${DEMO_PORT}/#/add`);
  await waitFor(() => $count('.demo-scan'), 10000, '示範照片');
  await js("document.querySelector('.demo-scan').click()");
  await waitFor(() => js("return !document.querySelector('.scan') && document.querySelectorAll('.result img').length > 0"), 15000, '辨識結果');
  assert(await js("return [...document.querySelectorAll('.result img')].every((i) => i.complete && i.naturalWidth > 0)"), '辨識結果的圖片沒有載入');
  await js("document.querySelector('.add-save .btn-accent').click()");
  await waitFor(() => js(`return JSON.parse(localStorage.getItem('cabine-demo-v1')).items.length > ${before}`), 8000, '存進示範衣櫃');
  await go(`http://localhost:${DEMO_PORT}/#/outfits`);
  await waitFor(() => $count('.tabs-inline button'), 8000, '穿搭分頁');
  await js("document.querySelectorAll('.tabs-inline button')[1].click()");
  await waitFor(() => $count('.look-cover img'), 8000, '收藏穿搭的試穿封面');
  await js("[...document.querySelector('.look').querySelectorAll('button')].find((b) => /試穿|Try on/.test(b.textContent)).click()");
  await waitFor(() => js("const i = document.querySelector('.sheet img.tryon-result'); return !!(i && i.complete && i.naturalWidth)"), 10000, '試穿結果');
  // iPhone 主畫面 App 點下載連結會整個卡在圖片上回不去：存檔必須是按鈕，不能是 a[download]
  assert(await js("return !document.querySelector('.sheet a[download]') && [...document.querySelectorAll('.sheet button')].some((b) => /存檔|Save/.test(b.textContent))"), '試穿存檔要用按鈕（走分享選單）');
});

await step('照片裡穿在一起的幾件：存完建議存成一套', async () => {
  // 示範照片是平拍的；這裡把重播的辨識結果改成「穿在一起」（人台上的上衣＋裙子）
  await go(`http://localhost:${DEMO_PORT}/#/closet`);
  await js(`const f = window.fetch; window.fetch = async (u, ...a) => {
    const r = await f(u, ...a);
    if (!String(u).includes('scans.json')) return r;
    const j = await r.json();
    for (const sc of j) for (const e of sc.events) if (e.type === 'detected') e.worn = true;
    return new Response(JSON.stringify(j), { headers: { 'content-type': 'application/json' } });
  }; location.hash = '#/add'; return 1`);
  await waitFor(() => $count('.demo-scan'), 10000, '示範照片');
  const before = await js("return (JSON.parse(localStorage.getItem('cabine-demo-v1')).outfits || []).length");
  await js("document.querySelector('.demo-scan').click()");
  await waitFor(() => js("return !document.querySelector('.scan') && document.querySelectorAll('.result img').length > 0"), 15000, '辨識結果');
  await js("document.querySelector('.add-save .btn-accent').click()");
  await waitFor(() => js("return document.querySelector('.sheet')?.textContent.match(/存成一套穿搭|Save as an outfit/)"), 8000, '存成一套的建議');
  await js("[...document.querySelectorAll('.sheet button')].find((b) => /^(存成一套|Save outfit)$/.test(b.textContent)).click()");
  await waitFor(() => js(`return (JSON.parse(localStorage.getItem('cabine-demo-v1')).outfits || []).length > ${before}`), 8000, '存成一套穿搭');
  const o = await js("const d = JSON.parse(localStorage.getItem('cabine-demo-v1')); return d.outfits.find((x) => /照片裡的這套|Look from the photo/.test(x.name))");
  assert(o && o.itemIds.length >= 2, '套裝內容不對 ' + JSON.stringify(o));
});

// ---------- 收尾 ----------
ws.close();
demoServer.close();
for (const p of procs) p.kill();
await sleep(500);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows 有時檔案還被占用 */ }
if (failed) { console.log(`\n${failed} 項失敗\n--- 伺服器輸出 ---\n${serverLog.slice(-3000)}`); process.exit(1); }
console.log('\n全部通過');
process.exit(0);
