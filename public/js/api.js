// 和伺服器溝通。衣櫃資料另存一份在 localStorage，離線時也能瀏覽。
import { lang, t } from './i18n.js';
export class ApiError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}

/** 家人共用：這支手機目前看誰的衣櫃（空字串＝第一個人） */
const PROFILE_KEY = 'cabine-profile';
export const profile = () => localStorage.getItem(PROFILE_KEY) || '';
export function switchProfile(id) {
  if (id) localStorage.setItem(PROFILE_KEY, id); else localStorage.removeItem(PROFILE_KEY);
  location.hash = '#/closet';
  location.reload();
}

/** 線上試用版（GitHub Pages）：沒有伺服器，資料存在瀏覽器裡。 */
export const DEMO = !!window.CABINE_DEMO;

async function req(method, url, body) {
  if (DEMO) {
    const { demoReq } = await import('./demo.js');
    try { return await demoReq(method, url, body); } catch (e) { throw new ApiError(e.message, e.status || 400); }
  }
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { 'x-lang': lang, 'x-profile': profile(), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(t('連不上伺服器，請確認網路或電腦是否開著'), 0, 'offline');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new CustomEvent('need-login'));
    throw new ApiError(data.error || t('錯誤 {n}', { n: res.status }), res.status, data.code);
  }
  return data;
}

export const api = {
  status: () => req('GET', '/api/status'),
  login: (password) => req('POST', '/api/login', { password }),
  logout: () => req('POST', '/api/logout'),
  settings: (patch) => req('PATCH', '/api/settings', patch),
  items: () => req('GET', '/api/items'),
  saveItem: (tempId, attrs, product) => req('POST', '/api/items', { tempId, attrs, product }),
  updateItem: (id, patch) => req('PATCH', `/api/items/${id}`, patch),
  matches: (id) => req('GET', `/api/items/${id}/matches`),
  deleteItem: (id) => req('DELETE', `/api/items/${id}`),
  suggest: (opts) => req('POST', '/api/outfits/suggest', opts),
  outfits: () => req('GET', '/api/outfits'),
  saveOutfit: (o) => req('POST', '/api/outfits', o),
  deleteOutfit: (id) => req('DELETE', `/api/outfits/${id}`),
  saveCover: (itemIds, tryon, name) => req('POST', '/api/outfits/cover', { itemIds, tryon, name }),
  wears: () => req('GET', '/api/wears'),
  logWear: (w) => req('POST', '/api/wears', w),
  deleteWear: (date) => req('DELETE', `/api/wears/${date}`),
  region: (b) => req('POST', '/api/analyze-region', b),
  flatten: (id) => req('POST', `/api/items/${id}/flatten`),
  removeFlat: (id) => req('DELETE', `/api/items/${id}/flat`),
  redoItem: (id, hint = null) => req('POST', `/api/items/${id}/redo`, hint ? { hint } : {}),
  flattenAll: () => req('POST', '/api/flatten/all'),
  addBodyPhoto: (image, crop, name = '') => req('POST', '/api/me/photo', { image, crop, name }),
  cropBodyPhoto: (crop, id = null) => req('POST', '/api/me/photo/crop', { crop, id }),
  frameBodyPhoto: (image, id = null) => req('POST', '/api/me/photo/frame', image ? { image } : { id }).then((r) => r.crop || null),
  updateBodyPhoto: (id, patch) => req('PATCH', `/api/me/photos/${id}`, patch),
  deleteBodyPhoto: (id) => req('DELETE', `/api/me/photos/${id}`),
  clearBodyPhoto: () => req('DELETE', '/api/me/photo'),
  parseFeedback: (text, itemIds) => req('POST', '/api/feedback/parse', { text, itemIds }),
  fixItem: (id, changes, wait = false) => req('POST', `/api/items/${id}/fix`, { changes, wait }),
  flatOption: (id) => req('POST', `/api/items/${id}/flat-option`),
  pickFlatOption: (id, key) => req('POST', `/api/items/${id}/flat-option/${key}`),
  tryOn: (itemIds, seed = 0, fit = null, photoId = null) => req('POST', '/api/tryon', { itemIds, seed, fit, photoId }),
  prepareTryOn: (outfits) => req('POST', '/api/tryon/prepare', { outfits }),
  feedback: (itemIds, v) => req('POST', '/api/outfits/feedback', { itemIds, v }),
  trip: (body) => req('POST', '/api/trip', body),
  inbox: () => req('GET', '/api/inbox'),
  week: (days) => req('POST', '/api/week', { days, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }),
  today: () => req('GET', `/api/today?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`),
  pushKey: () => req('GET', '/api/push/key'),
  pushSubscribe: (b) => req('POST', '/api/push/subscribe', b),
  pushUnsubscribe: (endpoint) => req('POST', '/api/push/unsubscribe', { endpoint }),
  pushTest: (endpoint) => req('POST', '/api/push/test', { endpoint }),
  addProfile: (name) => req('POST', '/api/profiles', { name }),
  renameProfile: (id, name) => req('PATCH', `/api/profiles/${id || 'me'}`, { name }),
  deleteProfile: (id) => req('DELETE', `/api/profiles/${id}`),
};

/** iPhone 捷徑傳到收件匣的照片：取出來（取完就刪掉） */
export async function takeInbox() {
  if (DEMO) return [];
  const names = await req('GET', '/api/inbox').catch(() => []);
  const files = [];
  for (const n of names) {
    const r = await fetch('/api/inbox/' + encodeURIComponent(n), { headers: { 'x-profile': profile() }, credentials: 'same-origin' });
    if (r.ok) files.push(new File([await r.blob()], n, { type: 'image/jpeg' }));
    await req('DELETE', '/api/inbox/' + encodeURIComponent(n)).catch(() => {});
  }
  return files;
}

/** 從備份檔還原：apply=false 只回報裡面有什麼，apply=true 才取代目前的衣櫃 */
export async function restoreBackup(file, apply) {
  let res;
  try {
    res = await fetch('/api/backup/restore' + (apply ? '?apply=1' : ''), {
      method: 'POST', headers: { 'content-type': 'application/gzip', 'x-lang': lang, 'x-profile': profile() }, body: file, credentials: 'same-origin',
    });
  } catch { throw new ApiError(t('連不上伺服器'), 0, 'offline'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || t('錯誤 {n}', { n: res.status }), res.status);
  return data;
}

/**
 * 送出照片或連結，逐行讀取伺服器回報的進度（NDJSON）。
 * @param {{image?: string, url?: string, engine?: string}} body
 * @param {(event: object) => void} onEvent
 */
export async function analyze(body, onEvent, signal) {
  if (DEMO) {
    const { NEEDS_INSTALL, demoAnalyze } = await import('./demo.js');
    if (body.scan) return demoAnalyze(body, onEvent, signal);
    throw new ApiError(NEEDS_INSTALL().message, 400, 'demo');
  }
  let res;
  try {
    res = await fetch('/api/analyze', { method: 'POST', headers: { 'content-type': 'application/json', 'x-lang': lang, 'x-profile': profile() }, body: JSON.stringify(body), signal });
  } catch (e) {
    if (e.name === 'AbortError') return;
    throw new ApiError(t('連不上伺服器'), 0, 'offline');
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) window.dispatchEvent(new CustomEvent('need-login'));
    throw new ApiError(data.error || t('錯誤 {n}', { n: res.status }), res.status, data.code);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) onEvent(JSON.parse(line));
    }
  }
}

/** 照片先在手機上縮小、轉正再上傳（省流量、上傳快）。 */
export async function fileToDataUrl(file, max = 2000) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (!bmp) {
    return new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsDataURL(file); });
  }
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.9);
}

// ---------- 離線副本 ----------
// 每個人的離線副本分開放
const cacheKey = () => 'closet-cache-v1' + (profile() ? ':' + profile() : '');
export function cacheLoad() {
  try { return JSON.parse(localStorage.getItem(cacheKey())) || null; } catch { return null; }
}
export function cacheSave(data) {
  try { localStorage.setItem(cacheKey(), JSON.stringify(data)); } catch { /* 空間不夠就算了 */ }
}
