// 線上試用版（GitHub Pages）的「伺服器」：示範衣櫃存在這個瀏覽器的 localStorage，推薦在瀏覽器裡算。
// 只有 scripts/build-demo.mjs 打包出來的網站會載入（index.html 設了 window.CABINE_DEMO）。
import { suggestOutfits, wardrobeGaps, seasonOf, buildPrefs, planTrip, planWeek, laundryDue, wishMatches, washRules, cleanWashRules } from './demo-lib/outfits.js';
import { t } from './i18n.js';

const KEY = 'cabine-demo-v1';
let db = null, taxonomy = null, base = null;

class DemoError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const NEEDS_INSTALL = () => new DemoError(t('線上試用版不能用這個功能：在自己的電腦安裝 Cabine，就能拍照辨識、AI 整理和試穿。'), 400);

async function load() {
  if (db) return;
  const [closet, tx] = await Promise.all([
    fetch('demo/closet.json').then((r) => r.json()),
    fetch('demo/taxonomy.json').then((r) => r.json()),
  ]);
  taxonomy = tx; base = closet;
  try { db = JSON.parse(localStorage.getItem(KEY)); } catch { db = null; }
  // 示範衣櫃換過（version 不同）就丟掉這個瀏覽器存的舊版本，不然會一直看到以前的衣服
  if (!db?.items || db.version !== closet.version) db = { ...structuredClone(closet), settings: {} };
}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* 空間不夠就算了 */ } };
const prefs = () => buildPrefs(db.feedback, db.wears);
const id = () => Math.random().toString(16).slice(2, 10) + Date.now().toString(16).slice(-8);

/** 回到示範衣櫃的初始狀態。 */
export function resetDemo() {
  localStorage.removeItem(KEY);
  db = null;
}

const EDITABLE = ['name', 'category', 'subcategory', 'colors', 'pattern', 'material', 'styles', 'sleeve', 'tiedSleeves', 'neckline', 'hem', 'fitType', 'length', 'warmth', 'formality',
  'seasons', 'occasions', 'visible', 'notes', 'favorite', 'brand', 'price', 'store', 'link', 'archived', 'laundry', 'wish', 'size', 'sizeChart'];

function recountWears() {
  const count = new Map(), last = new Map();
  for (const w of db.wears) for (const i of w.itemIds) {
    count.set(i, (count.get(i) || 0) + 1);
    if (!last.has(i) || w.date > last.get(i)) last.set(i, w.date);
  }
  for (const it of db.items) { it.wearCount = count.get(it.id) || 0; it.lastWorn = last.get(it.id) || null; }
}

const owned = () => db.items.filter((i) => !i.wish);
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 試用版的試穿：只有事先用 FLUX 畫好的（示範收藏穿搭的封面），其他組合請使用者安裝
const tryonFor = (itemIds) => (base.tryons || []).find((x) => sameSet(x.itemIds, itemIds));
const routes = [
  ['GET', /^\/api\/status$/, () => ({
    auth: 'ok', passwordSet: false, demo: true,
    engines: { local: { available: false, devices: null, note: null }, claude: { available: false, usage: null } },
    engine: 'demo',
    flatten: { available: false, queued: 0, auto: false },
    tryon: { available: !!base.body, photo: base.body ? 'images/' + base.body : null, candidates: 1 },
    season: seasonOf(), calendar: '', taxonomy, body: db.settings.body || null,
    laundryRemind: db.settings.laundryRemind !== false, washAfter: washRules(db.settings.washAfter),
  })],
  ['PATCH', /^\/api\/settings$/, (b) => { Object.assign(db.settings, b.washAfter ? { ...b, washAfter: cleanWashRules(b.washAfter) } : b); return db.settings; }],
  ['GET', /^\/api\/today/, () => ({ events: [], occasion: null })],
  ['GET', /^\/api\/items$/, () => db.items],
  ['PATCH', /^\/api\/items\/(\w+)$/, (b, [itemId]) => {
    const it = db.items.find((i) => i.id === itemId);
    if (!it) throw new DemoError(t('找不到這件衣物'), 404);
    if ('laundry' in b && it.laundry && !b.laundry) it.washedAt = new Date().toISOString().slice(0, 10);
    for (const k of EDITABLE) if (k in b) it[k] = b[k];
    it.updatedAt = new Date().toISOString();
    return it;
  }],
  ['DELETE', /^\/api\/items\/(\w+)$/, (_b, [itemId]) => {
    db.items = db.items.filter((i) => i.id !== itemId);
    db.wears = db.wears.map((w) => ({ ...w, itemIds: w.itemIds.filter((x) => x !== itemId) })).filter((w) => w.itemIds.length);
    db.outfits = db.outfits.filter((o) => !o.itemIds.includes(itemId));
    db.feedback = db.feedback.filter((f) => !f.itemIds.includes(itemId));
    return { ok: true };
  }],
  ['POST', /^\/api\/outfits\/suggest$/, (b) => {
    const { temp = null, occasion = '日常', styles = [], anchorId = null, count = 4, seed = 0, rain = false, snow = false, range = null, avoid = [], skip = [] } = b;
    const wish = anchorId && db.items.find((i) => i.id === anchorId && i.wish);
    const outfits = suggestOutfits(wish ? [...owned(), wish] : owned(), { temp: temp == null ? null : Number(temp), occasion, styles, anchorId, seed: Number(seed) || 0, count: Math.min(8, count), rain: !!rain, snow: !!snow, range, avoid: Array.isArray(avoid) ? avoid.slice(-24) : [], skip, prefs: prefs() });
    return { outfits, gaps: wardrobeGaps(owned()) };
  }],
  ['GET', /^\/api\/items\/(\w+)\/matches$/, (_b, [itemId]) => {
    const it = db.items.find((i) => i.id === itemId);
    if (!it) throw new DemoError(t('找不到這件衣物'), 404);
    return wishMatches(owned().filter((i) => i.id !== it.id), it, { prefs: prefs() });
  }],
  ['POST', /^\/api\/outfits\/feedback$/, ({ itemIds, v }) => {
    const key = [...itemIds].sort().join(',');
    db.feedback = db.feedback.filter((f) => [...f.itemIds].sort().join(',') !== key);
    db.feedback.unshift({ itemIds, v: v > 0 ? 1 : -1, at: new Date().toISOString() });
    return db.feedback[0];
  }],
  ['POST', /^\/api\/trip$/, (b) => {
    const days = (b.days || []).slice(0, 21).map((d) => ({ date: String(d.date || '').slice(0, 10), temp: d.temp == null ? null : Number(d.temp), rain: !!d.rain, snow: !!d.snow }));
    if (!days.length) throw new DemoError(t('至少要一天'));
    return planTrip(owned(), { days, occasion: b.occasion || '旅行', prefs: prefs() });
  }],
  ['POST', /^\/api\/items$/, ({ tempId, attrs = {} }) => {
    // 辨識展示的結果存進衣櫃：圖片就是展示照片切出來的那幾張
    if (!/^scan-[\w-]+$/.test(tempId || '')) throw NEEDS_INSTALL();
    const keep = Object.fromEntries(EDITABLE.filter((k) => k in attrs).map((k) => [k, attrs[k]]));
    const now = new Date().toISOString();
    const it = {
      visible: true, seasons: [], occasions: [], styles: [], colors: [], ...keep, id: id(),
      images: { thumb: tempId + '-thumb.webp', cutout: tempId + '-cutout.webp' }, wearCount: 0, lastWorn: null, createdAt: now, updatedAt: now,
    };
    db.items.unshift(it);
    return it;
  }],
  ['POST', /^\/api\/tryon\/prepare$/, () => ({ ok: true })],
  ['POST', /^\/api\/tryon$/, async ({ itemIds = [], seed = 0 }) => {
    const hit = tryonFor(itemIds);
    if (!hit) throw new DemoError(t('試用版只準備了「穿搭 → 收藏」那幾套的試穿結果。安裝在自己的電腦，任何穿搭都能試穿。'));
    await sleep(1600);
    return { url: 'images/' + hit.files[seed % hit.files.length] };
  }],
  ['POST', /^\/api\/outfits\/cover$/, ({ itemIds = [], tryon = '', name = '' }) => {
    let o = db.outfits.find((x) => sameSet(x.itemIds, itemIds));
    if (!o) { o = { id: id(), itemIds, name, note: '', occasion: null, createdAt: new Date().toISOString() }; db.outfits.unshift(o); }
    o.cover = String(tryon).replace(/^images\//, '');
    return o;
  }],
  ['GET', /^\/api\/outfits$/, () => db.outfits],
  ['POST', /^\/api\/outfits$/, ({ itemIds, name = '', note = '', occasion = null }) => {
    if (!itemIds?.length) throw new DemoError(t('穿搭至少要有一件衣物'));
    const rec = { id: id(), itemIds, name, note, occasion, createdAt: new Date().toISOString() };
    db.outfits.unshift(rec);
    return rec;
  }],
  ['DELETE', /^\/api\/outfits\/(\w+)$/, (_b, [oid]) => { db.outfits = db.outfits.filter((o) => o.id !== oid); return { ok: true }; }],
  ['POST', /^\/api\/week$/, ({ days = [] }) => planWeek(owned(), { days: days.slice(0, 14).map((d) => ({ ...d, occasion: '日常', events: [] })), prefs: prefs() })],
  ['GET', /^\/api\/wears$/, () => db.wears],
  ['POST', /^\/api\/wears$/, ({ itemIds, date = new Date().toISOString().slice(0, 10), outfitId = null }) => {
    if (!itemIds?.length) throw new DemoError(t('沒有選衣物'));
    db.wears = db.wears.filter((w) => w.date !== date);
    db.wears.unshift({ date, itemIds, outfitId });
    recountWears();
    return { ...db.wears[0], due: laundryDue(itemIds.map((id) => db.items.find((i) => i.id === id)).filter(Boolean), db.wears, db.settings.washAfter).map((i) => i.id) };
  }],
  ['DELETE', /^\/api\/wears\/([\d-]+)$/, (_b, [date]) => {
    db.wears = db.wears.filter((w) => w.date !== date);
    recountWears();
    return { ok: true };
  }],
  ['POST', /^\/api\/(login|logout)$/, () => ({ ok: true })],
];

/** 和 fetch 版的 req 一樣：回傳資料或丟出 { message, status }。 */
export async function demoReq(method, url, body = {}) {
  await load();
  const pathname = url.split('?')[0];
  for (const [m, re, fn] of routes) {
    const hit = m === method && pathname.match(re);
    if (!hit) continue;
    const data = await fn(body || {}, hit.slice(1));
    if (method !== 'GET') save();
    return structuredClone(data);
  }
  throw NEEDS_INSTALL();
}
export { NEEDS_INSTALL };

/** 試用版的辨識展示：示範照片的清單（在真的 Cabine 上辨識時錄下的進度，見 scripts/build-demo.mjs）。 */
export const demoScans = () => fetch('demo/scans.json').then((r) => (r.ok ? r.json() : []));

/** 重播錄下的辨識進度，速度照實際的來，但整段最長 6.5 秒。 */
export async function demoAnalyze({ scan }, onEvent, signal) {
  const s = (await demoScans()).find((x) => x.id === scan);
  if (!s) throw NEEDS_INSTALL();
  const k = Math.min(1, 6500 / (s.events.at(-1)?.t || 1));
  const t0 = Date.now();
  for (const { t: at, ...ev } of s.events) {
    const wait = at * k - (Date.now() - t0);
    if (wait > 0) await sleep(wait);
    if (signal?.aborted) return;
    onEvent(ev.type === 'photo' ? { ...ev, preview: 'images/' + s.photo } : ev);
  }
}
