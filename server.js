// 衣櫃 AI 伺服器：辨識（本機模型或 Claude Haiku）、衣櫃存檔、穿搭推薦、商品連結匯入、登入保護。
import express from 'express';
import sharp from 'sharp';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { normalizeImage } from './lib/image.js';
import { analyzePhoto, analyzeRegion, getTemp, dropTemp, localStatus, reprocessItem, hemOf, nameOf } from './lib/pipeline.js';
import { fetchProduct, LinkError, isPrivateIp } from './lib/product.js';
import { suggestOutfits, wardrobeGaps, seasonOf, buildPrefs, planTrip, planWeek, laundryDue, wishMatches, washRules, cleanWashRules } from './lib/outfits.js';
import { fetchEvents, occasionForDay } from './lib/calendar.js';
import * as store from './lib/store.js';
import * as backup from './lib/backup.js';
import * as learned from './lib/learned.js';
import * as feedback from './lib/feedback.js';
import { claudeAvailable, usageSummary, AIError } from './lib/claude.js';
import * as flatten from './lib/flatten.js';
import { suggestFrame } from './lib/tryon-compose.js';
import { unthrottle } from './lib/unthrottle.js';
import { cleanChart, cleanBody } from './public/js/sizes.js';
import { PALETTE } from './lib/colors.js';
import * as notify from './lib/notify.js';
import { langMiddleware, t } from './lib/i18n.js';
import {
  CATEGORIES, SUBCATEGORIES, PATTERN_NAMES, MATERIAL_NAMES, STYLE_NAMES, OCCASIONS, SEASONS,
} from './lib/local/taxonomy.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3187);
const PASSWORD = process.env.APP_PASSWORD || '';
const LOCAL_ENABLED = process.env.LOCAL_ENGINE !== 'off';
const app = express();
app.set('trust proxy', 'loopback');
app.use(express.json({ limit: '30mb' }));
app.use(langMiddleware);

// ---------- 登入 ----------
const secretFile = path.join(store.DATA_DIR, '.secret');
const SECRET = process.env.SESSION_SECRET || (fs.existsSync(secretFile) ? fs.readFileSync(secretFile, 'utf8')
  : (() => { const s = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(secretFile, s); return s; })());
const TOKEN = crypto.createHmac('sha256', SECRET).update('closet:' + PASSWORD).digest('hex');
const cookieOf = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]));
// 沒設密碼時只放行從本機、區網、Tailscale 連進來的；Cloudflare Tunnel、Tailscale Funnel 或公網位址都擋掉。
// 本機的代理（例如 `tailscale serve` 提供 HTTPS）會帶 X-Forwarded-For：只信任本機代理的轉送標頭，
// req.ip 取的是代理自己加上、最右邊的那個位址（使用者偽造不了），它也是區網／Tailscale 位址才放行。
const isLoopback = (ip) => /^(127\.|::1$|::ffff:127\.)/.test(ip);
const fromOutside = (req) => {
  if (req.headers['cf-connecting-ip'] || req.headers['tailscale-funnel-request']) return true;
  const peer = req.socket.remoteAddress || '';
  if (!isPrivateIp(peer)) return true;
  if (!req.headers['x-forwarded-for']) return false;
  return !isLoopback(peer) || !isPrivateIp(req.ip || '');
};

function authState(req) {
  if (!PASSWORD) return fromOutside(req) ? 'blocked' : 'ok';
  // iPhone 捷徑沒有 cookie：用 Authorization: Bearer <APP_PASSWORD>（猜錯 5 次鎖 5 分鐘，和登入一樣）
  const bearer = /^Bearer (.+)$/.exec(req.get('authorization') || '')?.[1];
  if (bearer) return passwordOk(req, bearer) ? 'ok' : 'login';
  const t = cookieOf(req).closet_auth;
  return t && t.length === TOKEN.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(TOKEN)) ? 'ok' : 'login';
}

const fails = new Map();
const locked = (req) => (fails.get(req.ip)?.until || 0) > Date.now();
/** 比對密碼；錯的話記一次，5 次鎖 5 分鐘 */
function passwordOk(req, pw) {
  if (locked(req)) return false;
  const ok = !!PASSWORD && typeof pw === 'string' &&
    crypto.timingSafeEqual(crypto.createHash('sha256').update(pw).digest(), crypto.createHash('sha256').update(PASSWORD).digest());
  if (ok) { fails.delete(req.ip); return true; }
  const f = fails.get(req.ip) || { n: 0, until: 0 };
  f.n++; if (f.n >= 5) { f.until = Date.now() + 5 * 60 * 1000; f.n = 0; }
  fails.set(req.ip, f);
  return false;
}
app.post('/api/login', (req, res) => {
  if (locked(req)) return res.status(429).json({ error: '嘗試太多次，請稍後再試' });
  if (!passwordOk(req, req.body?.password)) return res.status(401).json({ error: '密碼不正確' });
  const secure = req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `closet_auth=${TOKEN}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${60 * 60 * 24 * 180}${secure}`);
  res.json({ ok: true });
});

app.post('/api/logout', (_req, res) => { res.setHeader('Set-Cookie', 'closet_auth=; Path=/; Max-Age=0'); res.json({ ok: true }); });

app.use(express.static(path.join(here, 'public'), { index: 'index.html' }));
// 分享到 Cabine 時 service worker 會先接走；還沒裝好 service worker 的話至少打開新增頁
app.post('/share', (_req, res) => res.redirect(303, '/#/add'));
// 字型（自己架，離線也能用）
for (const font of ['jost', 'bodoni-moda', 'noto-sans-tc']) {
  app.use('/vendor/' + font, express.static(path.join(here, 'node_modules/@fontsource', font), { maxAge: '30d' }));
}

// 之後的 API 與圖片都要登入
const blockedLog = new Map();
app.use((req, res, next) => {
  if (req.path === '/api/status') return next();
  const s = authState(req);
  if (s === 'ok') return next();
  if (s === 'blocked') {
    // 記下被擋的來源（同一個來源一分鐘記一次），連不上時才查得到原因
    const who = `${req.socket.remoteAddress} xff=${req.headers['x-forwarded-for'] || '-'}${req.headers['tailscale-funnel-request'] ? ' funnel' : ''}${req.headers['cf-connecting-ip'] ? ' cloudflare' : ''}`;
    if ((blockedLog.get(who) || 0) < Date.now() - 60000) { blockedLog.set(who, Date.now()); console.warn(`擋下外部連線：${who} ${req.method} ${req.path}`); }
    return res.status(403).json({ error: '從外部連線必須先在 .env 設定 APP_PASSWORD', code: 'need-password' });
  }
  res.status(401).json({ error: '請先登入', code: 'login' });
});

app.use('/images', express.static(store.IMAGE_DIR, { maxAge: '365d', immutable: true }));

// 家人共用：x-profile 指定是誰的衣櫃（沒有或不存在＝第一個人）
app.use((req, _res, next) => {
  const p = String(req.get('x-profile') || '');
  store.withProfile(store.profileExists(p) ? p : '', next);
});

// ---------- 狀態與分類 ----------
const SUB_BY_CAT = Object.fromEntries(CATEGORIES.map((c) => [c, [...new Set(SUBCATEGORIES.filter((s) => s.category === c).map((s) => s.zh))]]));

// 前端檔案的版本：手機上開著的舊頁面回到前景時，看到版本變了就重新整理（才不會用舊版的程式上傳）
function buildId() {
  const h = crypto.createHash('sha1');
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p); else if (/\.(js|css|html|svg|webmanifest)$/.test(e.name)) { const st = fs.statSync(p); h.update(p + st.size + st.mtimeMs); }
  } };
  try { walk(path.join(here, 'public')); } catch { /* 讀不到就算了 */ }
  return h.digest('hex').slice(0, 12);
}
let BUILD = buildId();
if (process.env.NODE_ENV !== 'production') setInterval(() => { BUILD = buildId(); }, 30e3).unref();

// 手機要用 HTTPS 網址開才能安裝成 App：找出 tailscale serve 轉到這個 port 的網址（或用 PUBLIC_URL 指定），
// 用 http 直連時前端會給這個連結。只讀 serve 設定，不改它。
let httpsUrl = process.env.PUBLIC_URL || '', httpsCheckedAt = 0;
function refreshHttpsUrl() {
  if (process.env.PUBLIC_URL || Date.now() - httpsCheckedAt < 10 * 60e3) return;
  httpsCheckedAt = Date.now();
  execFile('tailscale', ['serve', 'status', '--json'], { timeout: 4000, windowsHide: true }, (err, out) => {
    if (err) return;
    try {
      const web = JSON.parse(out).Web || {};
      const re = new RegExp(`^https?://(127\\.0\\.0\\.1|localhost):${PORT}/?$`);
      const host = Object.keys(web).find((k) => Object.values(web[k].Handlers || {}).some((h) => re.test(h.Proxy || '')));
      httpsUrl = host ? 'https://' + host.replace(/:443$/, '') + '/' : '';
    } catch {}
  });
}
refreshHttpsUrl();

app.get('/api/status', async (req, res) => {
  refreshHttpsUrl();
  const loc = LOCAL_ENABLED ? await localStatus() : { available: false, error: '已停用（LOCAL_ENGINE=off）' };
  const settings = store.getSettings();
  const claude = claudeAvailable();
  res.json({
    auth: authState(req),
    build: BUILD,
    passwordSet: !!PASSWORD,
    httpsUrl,
    engines: {
      local: { available: loc.available, devices: loc.devices || null, note: loc.error || null },
      claude: { available: claude, usage: claude ? usageSummary() : null },
    },
    engine: settings.engine && (settings.engine === 'claude' ? claude : loc.available) ? settings.engine : (loc.available ? 'local' : claude ? 'claude' : null),
    flatten: { ...flatten.queueInfo(), auto: settings.autoFlatten !== false },
    tryon: { available: flatten.flattenAvailable(), ...bodyPhotoInfo(), candidates: settings.tryonCandidates || 1 },
    season: seasonOf(),
    calendar: settings.calendarUrl || '',
    laundryRemind: settings.laundryRemind !== false,
    washAfter: washRules(settings.washAfter),
    body: settings.body || null,
    profiles: store.listProfiles(),
    profile: store.currentProfile(),
    taxonomy: {
      categories: CATEGORIES, subcategories: SUB_BY_CAT, colors: PALETTE, patterns: PATTERN_NAMES,
      materials: MATERIAL_NAMES, styles: STYLE_NAMES, occasions: OCCASIONS, seasons: SEASONS,
    },
  });
});

app.patch('/api/settings', async (req, res) => {
  const patch = {};
  if (['local', 'claude'].includes(req.body?.engine)) patch.engine = req.body.engine;
  if (req.body?.city !== undefined) patch.city = req.body.city;
  if (typeof req.body?.autoFlatten === 'boolean') patch.autoFlatten = req.body.autoFlatten;
  if ([1, 3].includes(req.body?.tryonCandidates)) patch.tryonCandidates = req.body.tryonCandidates;
  if (typeof req.body?.laundryRemind === 'boolean') patch.laundryRemind = req.body.laundryRemind;
  if (req.body?.washAfter && typeof req.body.washAfter === 'object') patch.washAfter = cleanWashRules(req.body.washAfter);
  if (req.body?.body !== undefined) patch.body = cleanBody(req.body.body);
  if (req.body?.calendarUrl !== undefined) {
    const u = String(req.body.calendarUrl || '').trim();
    if (u && !/^(https?|webcal):\/\//i.test(u)) return res.status(400).json({ error: t('行事曆網址要是 https:// 或 webcal:// 開頭的 iCal 網址') });
    patch.calendarUrl = u || null;
  }
  res.json(await store.updateSettings(patch));
});

// ---------- 家人共用 ----------
const profileName = (req) => String(req.body?.name || '').trim().slice(0, 20);
app.post('/api/profiles', async (req, res) => {
  const name = profileName(req);
  if (!name) return res.status(400).json({ error: '請輸入名字' });
  if (store.listProfiles().length >= 8) return res.status(400).json({ error: '最多 8 個人' });
  res.json(await store.addProfile(name));
});
app.patch('/api/profiles/:id', async (req, res) => {
  const id = req.params.id === 'me' ? '' : req.params.id;
  const name = profileName(req);
  if (!name) return res.status(400).json({ error: '請輸入名字' });
  const r = await store.renameProfile(id, name);
  r ? res.json(r) : res.status(404).json({ error: '找不到這個人' });
});
app.delete('/api/profiles/:id', async (req, res) => {
  if (!(await store.deleteProfile(req.params.id))) return res.status(400).json({ error: '第一個人不能刪除' });
  await learned.forgetOwner(req.params.id);
  res.json({ ok: true });
});

// ---------- 行事曆與每日通知 ----------
// 今天的行程 → 推薦場合（穿搭頁會自動選好）
app.get('/api/today', async (req, res) => {
  const tz = String(req.query.tz || '') || undefined;
  try { res.json(await notify.todayPlan(tz)); } catch (e) { res.json({ events: [], occasion: null, error: e.message }); }
});
app.get('/api/push/key', (_req, res) => res.json({ publicKey: notify.publicKey() }));
app.post('/api/push/subscribe', async (req, res) => {
  const { subscription: s, time = '07:30', tz, lat = null, lon = null, lang = 'zh' } = req.body || {};
  if (!s?.endpoint || !/^https:\/\//.test(s.endpoint) || !s.keys?.p256dh || !s.keys?.auth) return res.status(400).json({ error: t('訂閱資料不正確') });
  if (!/^\d{2}:\d{2}$/.test(time)) return res.status(400).json({ error: t('時間格式不正確') });
  const round = (x) => (x == null ? null : Math.round(Number(x) * 100) / 100);
  await store.upsertPush({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth }, time, tz: String(tz || 'UTC'), lat: round(lat), lon: round(lon), lang: lang === 'en' ? 'en' : 'zh', lastSent: null });
  res.json({ ok: true });
});
app.post('/api/push/unsubscribe', async (req, res) => { await store.removePush(String(req.body?.endpoint || '')); res.json({ ok: true }); });
app.post('/api/push/test', async (req, res) => {
  const sub = store.listPush().find((p) => p.endpoint === req.body?.endpoint);
  if (!sub) return res.status(404).json({ error: t('這支裝置還沒開啟通知') });
  const ok = await notify.send(sub, await notify.compose(sub));
  ok ? res.json({ ok: true }) : res.status(502).json({ error: t('推播服務拒絕了這則通知，請重新開啟通知') });
});

// ---------- 辨識 ----------
function pickEngine(req) {
  const want = req.body?.engine || store.getSettings().engine;
  if (want === 'claude' && claudeAvailable()) return 'claude';
  if (want === 'local' && LOCAL_ENABLED) return 'local';
  return LOCAL_ENABLED ? 'local' : 'claude';
}

// 模型一次只跑一張（顯示卡記憶體有限），其他請求排隊
let queue = Promise.resolve();
const serial = (fn) => {
  const p = queue.then(fn, fn);
  queue = p.catch(() => {});
  if (LOCAL_ENABLED) { clearTimeout(idleTimer); idleTimer = setTimeout(() => { queue = queue.then(() => freeGpu()); }, GPU_IDLE_MS); idleTimer.unref(); }
  return p;
};
// 辨識模型用過就一直佔著約 3.4GB 顯示記憶體：試穿前、和閒置 5 分鐘後放掉。下次辨識會自動重新載入（多不到 1 秒）
const GPU_IDLE_MS = 5 * 60e3;
let idleTimer = null;
/** 排隊做辨識、去背：會用到約 10GB 記憶體，先確定夠 */
const recognize = (fn) => serial(async () => { await flatten.makeRoom(16); return fn(); });
async function freeGpu(all = false) {
  if (!LOCAL_ENABLED) return;
  try {
    const done = await (await import('./lib/local/models.js')).releaseGpuModels({ all });
    if (done.length) console.log(`先放掉辨識模型，讓出顯示記憶體（${done.join('、')}）`);
  } catch (e) { console.warn('釋放辨識模型失敗：', e.message); }
}

// AI 整理（重畫成商品圖）和辨識共用顯示卡與排隊；結果用本機 BiRefNet 去背
flatten.configure({
  serial,
  freeGpu,
  removeBg: LOCAL_ENABLED ? async (buf) => {
    const { getBgRemover, toRawImage } = await import('./lib/local/models.js');
    const out = await (await getBgRemover())(await toRawImage(buf));
    const img = Array.isArray(out) ? out[0] : out;
    return sharp(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length), { raw: { width: img.width, height: img.height, channels: img.channels } }).png().toBuffer();
  } : null,
});

function decodeDataUrl(s) {
  const m = /^data:image\/[\w.+-]+;base64,(.+)$/s.exec(s || '');
  if (!m) throw Object.assign(new Error('圖片格式不正確'), { status: 400 });
  return Buffer.from(m[1], 'base64');
}

/** 以前修正過的同一件：照目前這個人的紀錄找（處理排隊時已經不在請求裡，先把是誰記下來） */
function recallFixes(owner = store.currentProfile()) {
  return (vec, category) => learned.recall(vec, { owner, category });
}

app.post('/api/analyze', async (req, res) => {
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  const emit = (o) => res.write(JSON.stringify(o) + '\n');
  try {
    let buf, product = null;
    if (req.body?.url) {
      emit({ type: 'stage', stage: 'fetch', text: '讀取商品網頁…' });
      const r = await fetchProduct(String(req.body.url));
      buf = r.image; product = r.product;
      emit({ type: 'product', product });
    } else {
      buf = decodeDataUrl(req.body?.image);
    }
    const norm = await normalizeImage(buf);
    emit({ type: 'photo', width: norm.width, height: norm.height, preview: 'data:image/jpeg;base64,' + norm.buf.toString('base64') });
    const engine = pickEngine(req);
    await recognize(() => analyzePhoto(norm, { engine, recall: recallFixes(), emit: (o) => emit(o.type === 'item' && product ? { ...o, product } : o) }));
  } catch (err) {
    if (!(err instanceof LinkError || err instanceof AIError || err.status)) console.error(err);
    emit({ type: 'error', message: err.message || '辨識失敗' });
  }
  res.end();
});

app.post('/api/analyze-region', async (req, res) => {
  try {
    const { imageId, box, category } = req.body || {};
    const owner = store.currentProfile();
    const out = await recognize(() => analyzeRegion({ imageId, box, category, engine: pickEngine(req), recall: recallFixes(owner) }));
    res.json(out);
  } catch (err) {
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.get('/api/tmp/:id/:kind', (req, res) => {
  const t = getTemp(req.params.id);
  const buf = t?.files[req.params.kind];
  if (!buf) return res.status(404).end();
  res.type(req.params.kind === 'context' ? 'image/jpeg' : 'image/webp').send(buf);
});

// ---------- 衣物 ----------
app.get('/api/items', (_req, res) => res.json(store.listItems()));

app.post('/api/items', async (req, res) => {
  const { tempId, attrs = {}, product = null } = req.body || {};
  const t = getTemp(tempId);
  if (!t) return res.status(410).json({ error: '暫存已過期，請重新辨識' });
  const item = { ...t.attrs, ...cleanSizeFields(attrs) };
  delete item.vec; delete item.confidence; delete item.subcategoryOptions;
  // 商品連結的品牌、價格、店家當預設值；使用者在確認畫面改過的優先
  if (product) for (const k of ['brand', 'price', 'link', 'store']) item[k] = item[k] || product[k] || null;
  if (!item.sizeChart && product?.sizeChart) item.sizeChart = cleanChart(product.sizeChart);
  if (!item.wish) delete item.wish;
  // 完整原圖裡這件在哪（0～1）：重新辨識時用來找回同一件
  if (t.files.source && t.box) item.srcBox = t.box;
  item.shapeV = 1; // 下襬、蛋糕裙已經判斷過，啟動時不用再補
  const rec = await store.addItem(item, t.files);
  dropTemp(tempId);
  // 記下這件的特徵和確認畫面上改過的欄位：之後重傳、重新辨識會自動套用
  await learned.remember(rec.id, { vec: t.vec, owner: rec.owner || '', category: t.attrs.category, fixes: learned.changed(t.attrs, cleanSizeFields(attrs)) });
  if (store.getSettings().autoFlatten !== false && flatten.flattenAvailable()) await flatten.enqueue(rec.id);
  res.json(store.getItem(rec.id));
});

/** 尺寸相關欄位：尺寸表只留合理的數字，尺寸是短字串 */
function cleanSizeFields(patch) {
  const p = { ...patch };
  if ('sizeChart' in p) p.sizeChart = cleanChart(p.sizeChart);
  if ('size' in p) p.size = p.size ? String(p.size).slice(0, 12).trim() || null : null;
  if ('wish' in p) p.wish = !!p.wish;
  return p;
}
/** 使用者改了屬性：記下來。舊衣物還沒有特徵的，這時才補算 */
async function learnFix(it, prev, patch) {
  const fixes = learned.changed(prev, patch);
  if (!Object.keys(fixes).length) return;
  let vec = null;
  if (!learned.hasVec(it.id)) {
    if (!LOCAL_ENABLED || !it.images?.cutout) return;
    const { itemVector } = await import('./lib/local/describe.js');
    const png = await sharp(path.join(store.IMAGE_DIR, it.images.cutout)).png().toBuffer();
    vec = await serial(() => itemVector(png));
  }
  await learned.remember(it.id, { vec, owner: it.owner || '', category: prev.category, fixes });
}
const NECKLINES = ['一字領', '平口', 'V領', '方領'];
app.patch('/api/items/:id', async (req, res) => {
  // 商品圖的畫法跟著領型、袖長（無袖、袖子綁在前面）走：這幾個改了要重畫
  const look = (i) => JSON.stringify([i?.neckline || null, i?.sleeve === '無袖', !!i?.tiedSleeves, i?.subcategory === '蛋糕裙']);
  const prev = structuredClone(store.getItem(req.params.id) || {});
  const before = look(prev);
  const patch = cleanSizeFields(req.body || {});
  if ('neckline' in patch && !NECKLINES.includes(patch.neckline)) patch.neckline = null; // 只收認得的領型
  if ('hem' in patch && !['外放', '紮進'].includes(patch.hem)) patch.hem = null;
  if ('tiedSleeves' in patch) patch.tiedSleeves = !!patch.tiedSleeves;
  const it = await store.updateItem(req.params.id, patch);
  if (!it) return res.status(404).json({ error: '找不到這件衣物' });
  if (!it.shapeV) await store.setItemSystem(it.id, { shapeV: 1 }); // 使用者自己改過的，啟動時不要再動
  learnFix(it, prev, patch).catch((e) => console.warn('記住修正失敗：', e.message));
  if (look(it) !== before && it.images?.flat && flatten.flattenAvailable()) await flatten.enqueue(it.id);
  res.json(store.getItem(it.id));
});

// AI 整理：單件（重新整理也用這個）、或全部還沒整理的
app.post('/api/items/:id/flatten', async (req, res) => {
  if (!flatten.flattenAvailable()) return res.status(503).json({ error: '這台伺服器沒有安裝 AI 整理模型' });
  if (!store.getItem(req.params.id)) return res.status(404).json({ error: '找不到這件衣物' });
  await flatten.enqueue(req.params.id);
  res.json(store.getItem(req.params.id));
});
// 商品圖畫壞了：拿掉，試穿和拼貼改用去背圖；「整理全部」也不會再自動重畫這件（單件按 AI 整理還是可以）
app.delete('/api/items/:id/flat', async (req, res) => {
  if (!store.getItem(req.params.id)) return res.status(404).json({ error: '找不到這件衣物' });
  await store.removeItemImage(req.params.id, 'flat');
  res.json(await store.setItemSystem(req.params.id, { flatStatus: 'off' }));
});
app.post('/api/flatten/all', async (_req, res) => {
  if (!flatten.flattenAvailable()) return res.status(503).json({ error: '這台伺服器沒有安裝 AI 整理模型' });
  let n = 0;
  for (const it of store.listItems()) if (!it.images?.flat && !['pending', 'off'].includes(it.flatStatus) && (await flatten.enqueue(it.id))) n++;
  res.json({ queued: n });
});

// 重新處理：用原始照片重新去背、辨識，再重新整理成商品圖（程式改進後，舊衣物也能套用）
const REDO_ATTRS = ['category', 'subcategory', 'colors', 'pattern', 'material', 'styles', 'sleeve', 'tiedSleeves', 'neckline', 'hem', 'fitType', 'length', 'warmth', 'formality', 'seasons', 'occasions', 'visible', 'baseLayer'];
app.post('/api/items/:id/redo', async (req, res) => {
  const it = store.getItem(req.params.id);
  if (!it) return res.status(404).json({ error: t('找不到這件衣物') });
  if (!LOCAL_ENABLED) return res.status(503).json({ error: t('重新處理需要本機辨識模型') });
  if (!it.images?.context && !it.images?.source) return res.status(400).json({ error: t('這件沒有原始照片，請重新拍一張') });
  // 使用者提示這件其實是哪一類（辨識錯時）：上衣、下身、洋裝連身、外套…；沒給就交給 AI
  const hint = CATEGORIES.includes(req.body?.hint) ? req.body.hint : null;
  if (it.redoStatus === 'running') return res.json(it);
  // 馬上回應，在背景跑：卡片上會顯示「重新辨識中」，前端輪詢到結果就換上
  res.json(await store.setItemSystem(it.id, { redoStatus: 'running' }));
  await redoItem(it, hint);
});

/** 這件用原始照片重新去背、辨識。then：辨識完、重畫商品圖之前要做的事（套用使用者說的修改） */
async function redoItem(it, hint, then = null) {
  const t0 = Date.now();
  try {
    const src = it.images.source && it.srcBox;
    const buf = fs.readFileSync(path.join(store.IMAGE_DIR, src ? it.images.source : it.images.context));
    const { files, attrs, box, vec } = await recognize(() => reprocessItem(buf, { category: it.category, srcBox: src ? it.srcBox : null, hint, recall: recallFixes(it.owner || '') }));
    if (vec) await learned.remember(it.id, { vec, owner: it.owner || '', category: attrs.category });
    await store.setItemImage(it.id, 'cutout', files.cutout);
    await store.setItemImage(it.id, 'thumb', files.thumb);
    const fields = Object.fromEntries(REDO_ATTRS.filter((k) => k in attrs).map((k) => [k, attrs[k]]));
    if (!('neckline' in attrs) && it.neckline) fields.neckline = it.neckline;
    if (!('hem' in attrs) && it.hem) fields.hem = it.hem; // 自己設的領型，重新辨識沒認出來時保留
    // 名稱：使用者沒改過才換成新的
    if (!it.updatedAt && attrs.name) fields.name = attrs.name;
    if (src && box) fields.srcBox = box; // 提示後拆成上衣＋裙子時，之後重新辨識跟著新的這件
    if (hint) fields.category = attrs.category || hint;
    await store.setItemSystem(it.id, { ...fields, shapeV: 1, redoStatus: undefined });
    await then?.();
    console.log(`重新辨識完成：${store.getItem(it.id).name}（${((Date.now() - t0) / 1000).toFixed(1)} 秒）`);
    if (flatten.flattenAvailable()) await flatten.enqueue(it.id);
  } catch (err) {
    console.error('重新辨識失敗：', err);
    await store.setItemSystem(it.id, { redoStatus: 'failed' });
  }
}

// ---------- 哪裡不對？ ----------
/** 把使用者的一句話轉成要改的欄位（只解讀，不套用） */
app.post('/api/feedback/parse', async (req, res) => {
  const items = (Array.isArray(req.body?.itemIds) ? req.body.itemIds : []).slice(0, 6).map(String).map(store.getItem).filter(Boolean);
  if (!items.length || !String(req.body?.text || '').trim()) return res.status(400).json({ error: '請說說哪裡不對' });
  const ask = flatten.flattenAvailable()
    ? (sys, text) => flatten.withTryOnPriority(() => serial(async () => { await freeGpu(true); return flatten.ask(sys, text); }))
    : null;
  res.json(await feedback.interpret(req.body.text, items, ask));
});

/** 套用修改並重跑需要的部分。body：{ changes, wait }；wait＝等商品圖畫完才回應（試穿要用新的圖） */
app.post('/api/items/:id/fix', async (req, res) => {
  const it = store.getItem(req.params.id);
  if (!it) return res.status(404).json({ error: '找不到這件衣物' });
  if (it.redoStatus === 'running') return res.status(409).json({ error: '這件正在重新辨識，等一下再試' });
  const changes = (Array.isArray(req.body?.changes) ? req.body.changes : []).slice(0, 12).filter((c) => c?.itemId === it.id && feedback.validChange(c, [it]));
  if (!changes.length) return res.status(400).json({ error: '沒有要改的地方' });
  const split = changes.some((c) => c.field === 'split');
  const wasDress = it.category === '洋裝連身';
  const cat = changes.find((c) => c.field === 'category')?.value;
  const hint = split ? (wasDress ? '上衣' : it.category) : cat && cat !== it.category ? cat : null;
  const apply = async () => {
    const now = store.getItem(it.id);
    const prev = structuredClone(now);
    const patch = feedback.toFields(now, changes);
    if (hint && !split) patch.category = hint;
    // 名稱：自動取的就重新取；自己取的只換掉裡面的顏色、品項
    const next = { ...prev, ...patch };
    if (prev.name === nameOf(prev)) patch.name = nameOf(next);
    else if (prev.name) {
      patch.name = prev.name;
      if (patch.subcategory && prev.subcategory) patch.name = patch.name.replace(prev.subcategory, patch.subcategory);
      if (patch.colors && prev.colors?.[0]?.name) patch.name = patch.name.replace(prev.colors[0].name, patch.colors[0].name);
    }
    await store.updateItem(it.id, patch);
    await store.setItemSystem(it.id, { shapeV: 1 });
    await learnFix(store.getItem(it.id), prev, patch).catch((e) => console.warn('記住修正失敗：', e.message));
  };
  console.log(`哪裡不對：${it.name} → ${changes.map((c) => `${c.field}=${c.value}`).join('、')}`);
  const canRedo = LOCAL_ENABLED && (it.images?.context || it.images?.source);
  const orig = structuredClone(it);
  if (hint && canRedo) {
    await store.setItemSystem(it.id, { redoStatus: 'running' });
    const job = redoItem(it, hint, apply).then(async () => {
      // 一件洋裝其實是兩件：另一半也從原圖切出來，新增成一件
      if (split && wasDress && store.getItem(it.id)?.redoStatus !== 'failed') await addOtherHalf(orig);
    }).catch((e) => console.error('拆成兩件失敗：', e));
    if (!req.body.wait) return res.json(store.getItem(it.id));
    await job;
  } else {
    await apply();
    // 只改下襬不影響商品圖（試穿才看得出來）
    if (changes.some((c) => c.field !== 'hem') && flatten.flattenAvailable()) await flatten.enqueue(it.id);
  }
  if (req.body.wait) await flatten.settled(it.id);
  res.json(store.getItem(it.id));
});
async function addOtherHalf(orig) {
  const src = orig.images.source && orig.srcBox;
  // 重新辨識後原圖還在（只換了去背圖）
  const buf = fs.readFileSync(path.join(store.IMAGE_DIR, src ? orig.images.source : orig.images.context));
  const { files, attrs, box, vec } = await recognize(() => reprocessItem(buf, { category: '下身', srcBox: src ? orig.srcBox : null, hint: '下身', recall: recallFixes(orig.owner || '') }));
  const { confidence: _c, subcategoryOptions: _s, vec: _v, ...item } = attrs;
  const rec = await store.withProfile(orig.owner || '', () => store.addItem({ ...item, ...(src && box ? { srcBox: box } : {}), shapeV: 1 }, files));
  if (vec) await learned.remember(rec.id, { vec, owner: rec.owner || '', category: rec.category });
  console.log(`拆成兩件，新增：${rec.name}`);
  if (flatten.flattenAvailable()) await flatten.enqueue(rec.id);
}

// 商品圖多了圖案、畫壞了：多畫幾張讓使用者挑（一次請求畫一張），挑中的才換上
const flatOptions = new Map(); // key → { id, webp, at }
app.post('/api/items/:id/flat-option', async (req, res) => {
  const it = store.getItem(req.params.id);
  if (!it?.images?.cutout) return res.status(404).json({ error: '找不到這件衣物' });
  if (!flatten.flattenAvailable()) return res.status(503).json({ error: '這台伺服器沒有安裝 AI 整理模型' });
  try {
    const webp = await flatten.renderFlat(it, { seed: crypto.randomInt(1, 1e6) });
    for (const [k, v] of flatOptions) if (Date.now() - v.at > 30 * 60e3) flatOptions.delete(k);
    while (flatOptions.size >= 24) flatOptions.delete(flatOptions.keys().next().value);
    const key = crypto.randomBytes(12).toString('hex');
    flatOptions.set(key, { id: it.id, webp, at: Date.now() });
    res.json({ key, url: '/api/flat-option/' + key });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/flat-option/:key', (req, res) => {
  const o = flatOptions.get(req.params.key);
  return o ? res.type('image/webp').send(o.webp) : res.status(404).end();
});
app.post('/api/items/:id/flat-option/:key', async (req, res) => {
  const o = flatOptions.get(req.params.key);
  if (!o || o.id !== req.params.id || !store.getItem(o.id)) return res.status(410).json({ error: '這張已經過期，請再畫一次' });
  await store.setItemImage(o.id, 'flat', o.webp);
  res.json(await store.setItemSystem(o.id, { flatStatus: 'done' }));
});

// 想買清單：這件能跟衣櫃裡哪些衣服搭、能排出幾套、會不會補上衣櫃缺的
app.get('/api/items/:id/matches', (req, res) => {
  const it = store.listItems().find((i) => i.id === req.params.id);
  if (!it) return res.status(404).json({ error: '找不到這件衣物' });
  const owned = store.listOwned().filter((i) => i.id !== it.id);
  res.json(wishMatches(owned, it, { prefs: buildPrefs(store.listFeedback(), store.listWears()) }));
});

app.delete('/api/items/:id', async (req, res) => {
  if (await store.deleteItem(req.params.id)) { await learned.forget(req.params.id); return res.json({ ok: true }); }
  res.status(404).json({ error: '找不到這件衣物' });
});

// ---------- 穿搭 ----------
/** 「換一批」帶來的已給過組合：最多 24 組、每組最多 12 件 */
const cleanAvoid = (a) => (Array.isArray(a) ? a.slice(-24).filter(Array.isArray).map((ids) => ids.slice(0, 12).map(String)) : []);
app.post('/api/outfits/suggest', (req, res) => {
  const { temp = null, occasion = '日常', styles = [], anchorId = null, count = 4, seed = 0, rain = false, snow = false, range = null, avoid = [], skip = [] } = req.body || {};
  // 想買清單的衣服只有在「用這件搭配」時加進來
  const owned = store.listOwned();
  const anchor = anchorId && store.listItems().find((i) => i.id === anchorId && i.wish);
  const items = anchor ? [...owned, anchor] : owned;
  const prefs = buildPrefs(store.listFeedback(), store.listWears());
  const outfits = suggestOutfits(items, { temp: temp == null ? null : Number(temp), occasion, styles, anchorId, seed: Number(seed) || 0, count: Math.min(8, count), rain: !!rain, snow: !!snow, range, avoid: cleanAvoid(avoid), skip: Array.isArray(skip) ? skip.map(String) : [], prefs });
  res.json({ outfits, gaps: wardrobeGaps(owned) });
});

// 喜歡／跳過一套推薦：之後的推薦會參考
app.post('/api/outfits/feedback', async (req, res) => {
  const { itemIds, v } = req.body || {};
  if (!Array.isArray(itemIds) || !itemIds.length || ![1, -1].includes(v)) return res.status(400).json({ error: '格式不正確' });
  res.json(await store.addFeedback({ itemIds: itemIds.filter((id) => store.getItem(id)), v }));
});

// 旅行打包：每天的天氣 → 每天穿什麼＋要帶哪些衣服
app.post('/api/trip', (req, res) => {
  const days = (Array.isArray(req.body?.days) ? req.body.days : []).slice(0, 21).map((d) => ({
    date: String(d.date || '').slice(0, 10), temp: d.temp == null ? null : Number(d.temp), rain: !!d.rain, snow: !!d.snow,
  }));
  if (!days.length) return res.status(400).json({ error: '至少要一天' });
  const prefs = buildPrefs(store.listFeedback(), store.listWears());
  res.json(planTrip(store.listOwned(), { days, occasion: req.body?.occasion || '旅行', prefs }));
});

// 一週穿搭：前端帶每天的天氣，伺服器補上行事曆的場合
app.post('/api/week', async (req, res) => {
  const tz = String(req.body?.tz || '') || undefined;
  const cal = store.getSettings().calendarUrl;
  const days = await Promise.all((Array.isArray(req.body?.days) ? req.body.days : []).slice(0, 14).map(async (d) => {
    const date = String(d.date || '').slice(0, 10);
    const events = cal && date ? await fetchEvents(cal, date, tz).catch(() => null) : null;
    return {
      date, temp: d.temp == null ? null : Number(d.temp), range: Array.isArray(d.range) ? d.range : null,
      rain: !!d.rain, snow: !!d.snow, code: d.code ?? null, hi: d.hi ?? null, lo: d.lo ?? null,
      occasion: (events && occasionForDay(events)) || '日常', events: (events || []).slice(0, 3).map((e) => e.title),
    };
  }));
  res.json(planWeek(store.listOwned(), { days, prefs: buildPrefs(store.listFeedback(), store.listWears()) }));
});

app.get('/api/outfits', (_req, res) => res.json(store.listOutfits()));
app.post('/api/outfits', async (req, res) => {
  const { itemIds, name, note, occasion } = req.body || {};
  if (!Array.isArray(itemIds) || !itemIds.length) return res.status(400).json({ error: '穿搭至少要有一件衣物' });
  res.json(await store.addOutfit({ itemIds, name, note, occasion }));
});
// 試穿結果存成穿搭封面（還沒收藏的順便收藏）
app.post('/api/outfits/cover', async (req, res) => {
  const { itemIds, tryon, name = '' } = req.body || {};
  const m = /^\/images\/(tryon-[0-9a-f]{20}\.jpg)$/.exec(String(tryon || ''));
  if (!m) return res.status(400).json({ error: '試穿圖不正確' });
  const ids = (Array.isArray(itemIds) ? itemIds : []).map(String).filter((id) => store.getItem(id));
  if (!ids.length) return res.status(400).json({ error: '穿搭至少要有一件衣物' });
  const buf = await fs.promises.readFile(path.join(store.IMAGE_DIR, m[1])).catch(() => null);
  if (!buf) return res.status(404).json({ error: '試穿圖已經不在了，請重新試穿' });
  res.json(await store.setOutfitCover(ids, buf, String(name).slice(0, 60)));
});
app.delete('/api/outfits/:id', async (req, res) => { await store.deleteOutfit(req.params.id); res.json({ ok: true }); });

// ---------- 虛擬試穿 ----------
// 全身照只存在這台伺服器的 data/images/，不會送到任何外部服務。每個人可以存好幾張、各自取名，試穿時挑一張。
// 原圖另外留一份（src），使用者之後可以重新調整範圍；試穿用的是裁好的 file
const photoView = (p) => p && ({
  id: p.id, name: p.name || '',
  photo: '/images/' + p.file,
  src: '/images/' + (p.src || p.file),
  crop: p.crop || null,
});
// 舊的欄位（photo／src／crop）是預設那張，photos 是全部
const bodyPhotoInfo = () => {
  const active = store.getBodyPhoto();
  return { ...(photoView(active) || { photo: null, src: null, crop: null }), active: active?.id || null, photos: store.listBodyPhotos().map(photoView) };
};
/** 範圍（0～1 的比例）換成像素；太小或幾乎整張就不裁 */
function cropBox(c, W, H) {
  if (!c || typeof c !== 'object') return null;
  const f = (v) => Math.min(1, Math.max(0, Number(v) || 0));
  const x = f(c.x), y = f(c.y), w = Math.min(f(c.w), 1 - x), hh = Math.min(f(c.h), 1 - y);
  const box = { left: Math.round(x * W), top: Math.round(y * H), width: Math.round(w * W), height: Math.round(hh * H) };
  box.width = Math.min(box.width, W - box.left); box.height = Math.min(box.height, H - box.top);
  if (box.width < 64 || box.height < 64) return null;
  if (box.width * box.height > W * H * 0.985) return null;
  return box;
}
async function cropPhoto(src, crop) {
  const { width: W, height: H } = await sharp(src).metadata();
  const box = cropBox(crop, W, H);
  const out = box ? await sharp(src).extract(box).jpeg({ quality: 92 }).toBuffer() : src;
  return { out, crop: box && { x: box.left / W, y: box.top / H, w: box.width / W, h: box.height / H } };
}
const photoName = (v) => String(v ?? '').trim().slice(0, 20);
// 新增一張（成為預設）
app.post('/api/me/photo', async (req, res) => {
  const src = await sharp(decodeDataUrl(req.body?.image)).rotate()
    .resize(3200, 3200, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer();
  const { out, crop } = await cropPhoto(src, req.body?.crop);
  const ph = await store.addBodyPhoto(out, { src, crop, name: photoName(req.body?.name) });
  res.json({ ...bodyPhotoInfo(), added: ph.id });
});
// 建議的範圍：找出照片裡的人，框成 3:4（上傳前帶縮小的照片；沒帶就用存著的原圖）
app.post('/api/me/photo/frame', async (req, res) => {
  let buf = req.body?.image ? decodeDataUrl(req.body.image) : null;
  if (!buf) {
    const ph = store.getBodyPhoto(req.body?.id);
    if (!ph) return res.json({ crop: null });
    buf = await fs.promises.readFile(path.join(store.IMAGE_DIR, ph.src || ph.file));
  }
  const crop = await suggestFrame(buf).catch((e) => { console.warn('找不到照片裡的人：', e.message); return null; });
  res.json({ crop });
});
// 用留著的原圖重新裁一次範圍（id 沒給就是預設那張）
app.post('/api/me/photo/crop', async (req, res) => {
  const ph = store.getBodyPhoto(req.body?.id);
  if (!ph) return res.status(400).json({ error: '還沒有全身照' });
  const file = ph.src || ph.file;
  const src = await fs.promises.readFile(path.join(store.IMAGE_DIR, file));
  const { out, crop } = await cropPhoto(src, req.body?.crop);
  await store.recropBodyPhoto(ph.id, out, { src: file, crop });
  res.json(bodyPhotoInfo());
});
// 改名、設成預設
app.patch('/api/me/photos/:id', async (req, res) => {
  const patch = {};
  if (req.body?.name !== undefined) patch.name = photoName(req.body.name);
  if (req.body?.active) patch.active = true;
  if (!(await store.updateBodyPhoto(req.params.id, patch))) return res.status(404).json({ error: '找不到這張全身照' });
  res.json(bodyPhotoInfo());
});
app.delete('/api/me/photos/:id', async (req, res) => {
  if (!(await store.deleteBodyPhoto(req.params.id))) return res.status(404).json({ error: '找不到這張全身照' });
  res.json(bodyPhotoInfo());
});
// 刪掉全部
app.delete('/api/me/photo', async (_req, res) => { await store.clearBodyPhoto(); res.json({ ok: true }); });

const tryOnRunning = new Map(); // 檔名 → 正在畫的試穿
app.post('/api/tryon', async (req, res) => {
  if (!flatten.flattenAvailable()) return res.status(503).json({ error: '試穿需要 AI 整理模型（FLUX.2 klein），安裝方式見 README' });
  const ph = store.getBodyPhoto(req.body?.photoId);
  if (!ph) return res.status(400).json({ error: '請先在設定上傳一張全身照', code: 'need-photo' });
  const photo = ph.file;
  // fit：{ 衣物 id: 'tight'|'regular'|'loose'|'oversized' }，比較不同尺寸穿起來的樣子
  const fit = req.body?.fit && typeof req.body.fit === 'object' ? req.body.fit : {};
  const FITS = ['tight', 'regular', 'loose', 'oversized'];
  const items = (req.body?.itemIds || []).map(store.getItem).filter(Boolean).map((i) => (FITS.includes(fit[i.id]) ? { ...i, fit: fit[i.id] } : i));
  const use = flatten.tryOnItems(items);
  if (!use.length) return res.status(400).json({ error: '這套沒有可以試穿的衣物（內衣不提供試穿）' });
  const seed = Number(req.body?.seed) || 0;
  const candidates = store.getSettings().tryonCandidates || 1;
  // 同一張照片＋同樣的衣服圖＋同一個種子 → 結果一樣，直接用存好的
  const key = crypto.createHash('sha1').update(JSON.stringify([photo, use.map((i) => [i.images.flat || i.images.cutout, i.fit || '']), seed, 6, candidates, flatten.tryOnGarments(use).map((g) => g.desc)])).digest('hex').slice(0, 20);
  const name = `tryon-${key}.jpg`;
  const file = path.join(store.IMAGE_DIR, name);
  // 同一張正在畫（關掉面板又按一次）：等同一個結果，不要再排一張
  if (!fs.existsSync(file) && !tryOnRunning.has(name)) {
    const t = Date.now();
    // 試穿是使用者正在等的：插隊到背景的提示預先計算前面
    const job = flatten.withTryOnPriority(() => serial(async () => {
      await freeGpu();
      return flatten.tryOn(fs.readFileSync(path.join(store.IMAGE_DIR, photo)), use, { seed, candidates });
    })).then(async (out) => {
      await fs.promises.writeFile(file, out);
      console.log(`試穿完成：${use.map((i) => i.name).join('＋')}（${((Date.now() - t) / 1000).toFixed(1)} 秒）`);
    });
    tryOnRunning.set(name, job);
    job.catch(() => {}).finally(() => tryOnRunning.delete(name));
  }
  if (tryOnRunning.has(name)) await tryOnRunning.get(name);
  res.json({ url: '/images/' + name, used: use.map((i) => i.id), photoId: ph.id, photo: '/images/' + photo });
});

// 穿搭頁顯示建議時呼叫：背景先載入試穿模型、算好這幾套的提示，按下試穿就能直接開始生成
app.post('/api/tryon/prepare', (req, res) => {
  if (!flatten.flattenAvailable() || !store.getBodyPhoto()) return res.json({ ok: false });
  const lists = (Array.isArray(req.body?.outfits) ? req.body.outfits : []).slice(0, 8)
    .map((ids) => (Array.isArray(ids) ? ids : []).map(store.getItem).filter(Boolean));
  flatten.prepareTryOn(lists).catch((e) => console.warn('試穿預先載入失敗：', e.message));
  res.json({ ok: true });
});

// ---------- 收件匣：iPhone 捷徑上傳的照片，打開新增頁時取出來辨識 ----------
// iOS 的 PWA 收不到「分享」，所以由捷徑把照片 POST 到這裡（見 docs/ios-shortcut.md）
const INBOX = path.join(store.DATA_DIR, 'inbox');
const inboxOwner = (req) => { const p = String(req.get('x-profile') || ''); return store.profileExists(p) && p ? p : 'me'; };
const inboxList = (owner) => (fs.existsSync(INBOX) ? fs.readdirSync(INBOX) : []).filter((f) => f.startsWith(owner + '-') && f.endsWith('.jpg')).sort();
app.post('/api/inbox', express.raw({ type: () => true, limit: '40mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: '沒有收到照片' });
  let jpg;
  try {
    jpg = await sharp(req.body).rotate().resize(2400, 2400, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
  } catch { return res.status(400).json({ error: '看不懂這個檔案：捷徑裡請先「轉換影像」成 JPEG' }); }
  fs.mkdirSync(INBOX, { recursive: true });
  const owner = inboxOwner(req);
  const list = inboxList(owner);
  if (list.length >= 30) return res.status(429).json({ error: '收件匣已經有 30 張還沒處理，先打開 Cabine 處理完再傳' });
  await fs.promises.writeFile(path.join(INBOX, `${owner}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}.jpg`), jpg);
  res.json({ ok: true, waiting: list.length + 1 });
});
app.get('/api/inbox', (req, res) => res.json(inboxList(inboxOwner(req))));
app.get('/api/inbox/:name', (req, res) => {
  const name = req.params.name;
  if (!inboxList(inboxOwner(req)).includes(name)) return res.status(404).json({ error: '找不到' });
  res.sendFile(path.join(INBOX, name));
});
app.delete('/api/inbox/:name', async (req, res) => {
  const name = req.params.name;
  if (inboxList(inboxOwner(req)).includes(name)) await fs.promises.unlink(path.join(INBOX, name)).catch(() => {});
  res.json({ ok: true });
});

// ---------- 備份／還原 ----------
app.get('/api/backup', async (_req, res) => {
  const gz = await backup.createBackup();
  res.setHeader('Content-Type', 'application/gzip');
  res.setHeader('Content-Disposition', `attachment; filename="cabine-backup-${new Date().toISOString().slice(0, 10)}.tar.gz"`);
  res.end(gz);
});
const rawBackup = express.raw({ type: () => true, limit: '2gb' });
// 先看備份裡有什麼（給使用者確認），?apply=1 才真的取代
app.post('/api/backup/restore', rawBackup, async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: '沒有收到備份檔' });
  if (req.query.apply !== '1') {
    const { db } = backup.inspectBackup(req.body);
    return res.json({ items: db.items.length, outfits: (db.outfits || []).length, wears: (db.wears || []).length });
  }
  const r = await serial(() => backup.restoreBackup(req.body));
  console.log(`已從備份還原：${r.items} 件衣物（原本的衣櫃存在 data/${r.savedAs}）`);
  res.json(r);
});

app.get('/api/wears', (_req, res) => res.json(store.listWears()));
app.post('/api/wears', async (req, res) => {
  const { itemIds, date, outfitId } = req.body || {};
  if (!Array.isArray(itemIds) || !itemIds.length) return res.status(400).json({ error: '沒有選衣物' });
  const wear = await store.logWear({ itemIds, date, outfitId });
  // 穿到該洗的次數了：回傳給前端問要不要標成待洗
  const due = store.getSettings().laundryRemind === false ? [] : laundryDue(itemIds.map(store.getItem).filter(Boolean), store.listWears(), store.getSettings().washAfter).map((i) => i.id);
  res.json({ ...wear, due });
});
app.delete('/api/wears/:date', async (req, res) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(req.params.date)) return res.status(400).json({ error: '日期格式不對' });
  (await store.deleteWear(req.params.date)) ? res.json({ ok: true }) : res.status(404).json({ error: '這天沒有紀錄' });
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || '伺服器錯誤' });
});

async function backfillFit() {
  const todo = store.missingFit();
  if (!todo.length) return;
  const { fitAndLength } = await import('./lib/local/describe.js');
  let n = 0;
  for (const it of todo) {
    try {
      const png = await sharp(path.join(store.IMAGE_DIR, it.images.cutout)).png().toBuffer();
      const shape = await serial(() => fitAndLength({ cutoutPng: png, category: it.category, subcategory: it.subcategory }));
      if (shape.fitType) { await store.setItemSystem(it.id, shape); n++; }
    } catch (e) { console.warn('補版型失敗：', it.name, e.message); }
  }
  console.log(`補上 ${n} 件衣物的版型、長度`);
}

/** 舊衣物補上「下襬放外面」和「蛋糕裙」（後來才加的判斷），每件只補一次；裙子改了品項就重畫商品圖 */
async function backfillShape() {
  const todo = store.missingShape();
  if (!todo.length) return;
  const { itemVector, isTiered } = await import('./lib/local/describe.js');
  const srcHash = new Map();
  const srcOf = (i) => {
    if (!i.images?.source || !i.srcBox) return null;
    if (!srcHash.has(i.id)) {
      let h = null;
      try { h = crypto.createHash('sha1').update(fs.readFileSync(path.join(store.IMAGE_DIR, i.images.source))).digest('hex'); } catch { /* 原圖不見了 */ }
      srcHash.set(i.id, h);
    }
    return srcHash.get(i.id);
  };
  for (const it of todo) {
    try {
      const fields = { shapeV: 1 };
      if (it.category === '上衣' && !it.hem) {
        // 同一張原圖裡一起穿的下身；一張照片有好幾套時分不出誰配誰，只看袖子綁在前面的
        const h = srcOf(it);
        const mates = h ? store.allItems().filter((o) => o !== it && (o.owner || '') === (it.owner || '') && srcOf(o) === h) : [];
        const lows = mates.filter((o) => o.category === '下身');
        const box = (o) => ({ category: o.category, box: o.srcBox, tiedSleeves: o.tiedSleeves });
        const hem = it.tiedSleeves || (lows.length === 1 && !mates.some((o) => o.category === '上衣')) ? hemOf(box(it), lows.map(box)) : null;
        if (hem) fields.hem = hem;
      } else if (it.category === '下身' && ['羅莉塔裙', '短裙', '紗裙', '百褶裙'].includes(it.subcategory)) {
        const png = await sharp(path.join(store.IMAGE_DIR, it.images.cutout)).png().toBuffer();
        if (await serial(async () => isTiered(await itemVector(png)))) {
          Object.assign(fields, { subcategory: '蛋糕裙', name: (it.name || '').replace(it.subcategory, '蛋糕裙') });
        }
      }
      await store.setItemSystem(it.id, fields);
      if (fields.hem || fields.subcategory) console.log(`補上：${it.name}${fields.hem ? '（下襬外放）' : ''}`);
      if (fields.subcategory && it.images.flat && flatten.flattenAvailable()) await flatten.enqueue(it.id);
    } catch (e) { console.warn('補下襬、品項失敗：', it.name, e.message); }
  }
}

const httpServer = app.listen(PORT, (err) => {
  // 埠被占用（舊的還沒關）：直接結束，讓外層（排程、pm2、Docker）重試，不要留一個沒在聽的程序
  if (err) { console.error(`沒辦法使用埠 ${PORT}：${err.message}`); process.exit(1); }
  console.log(`衣櫃 AI：http://localhost:${PORT}`);
  unthrottle(process.pid);
  if (!PASSWORD) console.log('（沒有設定 APP_PASSWORD：只允許本機、區網與 Tailscale 直接連線，經由 Cloudflare Tunnel 或公網的連線會被拒絕）');
  notify.startScheduler();
  backup.startAutoBackup();
  const warm = LOCAL_ENABLED
    ? import('./lib/local/models.js').then((m) => m.warmup(console.log)).catch((e) => console.error('本機模型載入失敗：', e.message))
    : Promise.resolve();
  // 有人上傳過全身照：辨識模型載好後接著把試穿模型也載進來，第一次按試穿就不用多等
  warm.then(() => {
    // 模型載完再設一次：Windows 有時在啟動後才把程序歸類成背景程式
    unthrottle(process.pid);
    if (flatten.flattenAvailable() && store.anyBodyPhoto()) flatten.prepareTryOn([]).catch((e) => console.warn('試穿模型預先載入失敗：', e.message));
    // 上次停下來時還沒整理完的，接著整理（不然會一直顯示「整理中」）
    // 重新辨識做到一半被關掉的：標成失敗，使用者可以再按一次
    for (const it of store.allItems()) if (it.redoStatus === 'running') store.setItemSystem(it.id, { redoStatus: 'failed' });
    // 版型、長度是後來才加的欄位：舊衣物在背景一件一件補（穿搭推薦看比例用）
    if (LOCAL_ENABLED) backfillFit().catch((e) => console.warn('補版型失敗：', e.message)).then(backfillShape).catch((e) => console.warn('補下襬失敗：', e.message));
    const left = store.pendingFlatten();
    if (left.length) { console.log(`接著整理上次沒完成的 ${left.length} 件`); for (const id of left) flatten.enqueue(id).catch(() => {}); }
  });
});
// 閒置連線預設 5 秒就關：手機、Tailscale 剛好沿用那條連線時請求會斷掉
httpServer.keepAliveTimeout = 65e3;
