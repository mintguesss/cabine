// 衣櫃資料存在伺服器的 data/ 資料夾：closet.json（衣物、穿搭、穿著紀錄）＋ images/（去背圖、縮圖、原始裁切）。
// 用一個 JSON 檔就夠了（幾百件衣服也只有幾百 KB）；寫入時先寫暫存檔再改名，斷電也不會寫壞。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { fileURLToPath } from 'node:url';

export const DATA_DIR = process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
export const IMAGE_DIR = path.join(DATA_DIR, 'images');
const DB_FILE = path.join(DATA_DIR, 'closet.json');

fs.mkdirSync(IMAGE_DIR, { recursive: true });

let db = null;
function load() {
  if (db) return db;
  try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch { db = {}; }
  db.items ||= [];
  db.outfits ||= [];
  db.wears ||= [];
  db.feedback ||= [];
  db.push ||= [];
  db.settings ||= {};
  db.profiles ||= [];
  return db;
}

// ---------- 家人共用：每個人有自己的衣櫃 ----------
// 每筆衣物、穿搭、穿著紀錄、喜好帶 owner（沒有＝第一個人）。請求進來時依 x-profile 設定目前是誰，
// 下面的 list／add 都只看目前這個人的。全身照、行事曆這類個人設定也分開存。
const profileCtx = new AsyncLocalStorage();
export const withProfile = (pid, fn) => profileCtx.run(pid || '', fn);
export const currentProfile = () => profileCtx.getStore() || '';
const mine = (x) => (x.owner || '') === currentProfile();
const stamp = (rec) => (currentProfile() ? { ...rec, owner: currentProfile() } : rec);
const PERSONAL = ['bodyPhoto', 'bodyPhotoSrc', 'bodyPhotoCrop', 'calendarUrl', 'city', 'body', 'washAfter'];

export function listProfiles() {
  const d = load();
  return [{ id: '', name: d.settings.profileName || '' }, ...d.profiles.map(({ id, name }) => ({ id, name }))];
}
/** 家裡有沒有任何人上傳了試穿用的全身照 */
export const anyBodyPhoto = () => !!load().settings.bodyPhoto || db.profiles.some((p) => p.settings?.bodyPhoto);
export const profileExists = (id) => !id || load().profiles.some((p) => p.id === id);
export async function addProfile(name) {
  load();
  const p = { id: newId(), name, settings: {} };
  db.profiles.push(p);
  await save();
  return { id: p.id, name };
}
export async function renameProfile(id, name) {
  load();
  if (!id) db.settings.profileName = name;
  else { const p = db.profiles.find((x) => x.id === id); if (!p) return null; p.name = name; }
  await save();
  return { id, name };
}
/** 刪除一個人和他所有的衣物、穿搭、紀錄（第一個人不能刪） */
export async function deleteProfile(id) {
  load();
  const p = db.profiles.find((x) => x.id === id);
  if (!id || !p) return false;
  const gone = db.items.filter((i) => i.owner === id);
  db.items = db.items.filter((i) => i.owner !== id);
  unlinkCovers(db.outfits.filter((o) => o.owner === id));
  db.outfits = db.outfits.filter((o) => o.owner !== id);
  db.wears = db.wears.filter((w) => w.owner !== id);
  db.feedback = db.feedback.filter((f) => f.owner !== id);
  db.push = db.push.filter((x) => x.owner !== id);
  db.profiles = db.profiles.filter((x) => x !== p);
  await save();
  for (const it of gone) for (const f of Object.values(it.images || {})) fs.promises.unlink(path.join(IMAGE_DIR, f)).catch(() => {});
  for (const f of [p.settings?.bodyPhoto, p.settings?.bodyPhotoSrc]) if (f) fs.promises.unlink(path.join(IMAGE_DIR, f)).catch(() => {});
  return true;
}
/** 目前這個人的個人設定放在哪裡（第一個人放在 settings 本身） */
function personal() {
  const id = currentProfile();
  if (!id) return load().settings;
  const p = load().profiles.find((x) => x.id === id);
  if (!p) return load().settings;
  p.settings ||= {};
  return p.settings;
}

let writing = Promise.resolve();
function save() {
  const snapshot = JSON.stringify(db, null, 1);
  writing = writing.then(async () => {
    const tmp = DB_FILE + '.tmp';
    await fs.promises.writeFile(tmp, snapshot);
    await fs.promises.rename(tmp, DB_FILE);
  });
  return writing;
}

export const newId = () => crypto.randomBytes(8).toString('hex');

// ---------- 備份／還原（lib/backup.js） ----------
/** 整份資料的副本，不含通知訂閱（綁在各支手機上） */
export function exportDb() {
  const { push, ...rest } = load();
  return structuredClone(rest);
}
/** 用備份取代整份資料；這台伺服器上的通知訂閱留著 */
export async function replaceDb(next) {
  const push = load().push;
  db = { ...structuredClone(next), push };
  db.items ||= []; db.outfits ||= []; db.wears ||= []; db.feedback ||= []; db.settings ||= {}; db.profiles ||= [];
  await save();
}

// ---------- 衣物 ----------
export function listItems() { return load().items.filter(mine); }
/** 已經擁有的衣物（不含想買清單）：推薦、打包、通知都只用這些 */
export function listOwned() { return listItems().filter((i) => !i.wish); }
export function getItem(id) { return load().items.find((i) => i.id === id); }

export async function addItem(item, images) {
  load();
  const id = newId();
  const files = {};
  for (const [kind, buf] of Object.entries(images)) {
    if (!buf) continue;
    const ext = kind === 'context' ? 'jpg' : 'webp';
    files[kind] = `${id}-${kind}.${ext}`;
    await fs.promises.writeFile(path.join(IMAGE_DIR, files[kind]), buf);
  }
  const rec = stamp({ ...item, id, images: files, createdAt: new Date().toISOString(), wearCount: 0, lastWorn: null });
  db.items.unshift(rec);
  await save();
  return rec;
}

const EDITABLE = ['name', 'category', 'subcategory', 'colors', 'pattern', 'material', 'styles', 'sleeve', 'warmth', 'formality',
  'seasons', 'occasions', 'visible', 'notes', 'favorite', 'brand', 'price', 'store', 'link', 'archived', 'laundry', 'wish', 'size', 'sizeChart'];

export async function updateItem(id, patch) {
  const it = getItem(id);
  if (!it) return null;
  // 從待洗改回來＝洗好了：之後穿的次數重新算
  if ('laundry' in patch && it.laundry && !patch.laundry) it.washedAt = new Date().toISOString().slice(0, 10);
  for (const k of EDITABLE) if (k in patch) it[k] = patch[k];
  it.updatedAt = new Date().toISOString();
  await save();
  return it;
}

/** 系統寫入的欄位（不開放給使用者改）：例如 AI 整理圖的狀態 */
export async function setItemSystem(id, fields) {
  const it = getItem(id);
  if (!it) return null;
  Object.assign(it, fields);
  await save();
  return it;
}

/** 新增或取代衣物的一張圖（例如 AI 整理後的商品圖）。舊檔會刪除。 */
export async function setItemImage(id, kind, buf, ext = 'webp') {
  const it = getItem(id);
  if (!it) return null;
  const old = it.images?.[kind];
  // 檔名帶時間：圖片快取是 immutable，換圖一定要換網址
  const name = `${id}-${kind}-${Date.now().toString(36)}.${ext}`;
  await fs.promises.writeFile(path.join(IMAGE_DIR, name), buf);
  it.images = { ...(it.images || {}), [kind]: name };
  await save();
  if (old && old !== name) fs.promises.unlink(path.join(IMAGE_DIR, old)).catch(() => {});
  return it;
}

export async function deleteItem(id) {
  load();
  const it = getItem(id);
  if (!it) return false;
  db.items = db.items.filter((i) => i.id !== id);
  const goneOutfits = db.outfits.filter((o) => o.itemIds.includes(id));
  db.outfits = db.outfits.filter((o) => !goneOutfits.includes(o));
  db.feedback = db.feedback.filter((f) => !f.itemIds.includes(id));
  await save();
  unlinkCovers(goneOutfits);
  for (const f of Object.values(it.images || {})) fs.promises.unlink(path.join(IMAGE_DIR, f)).catch(() => {});
  return true;
}

// ---------- 穿搭（收藏的組合）與穿著紀錄 ----------
export function listOutfits() { return load().outfits.filter(mine); }

export async function addOutfit({ itemIds, name = '', note = '', occasion = null }) {
  load();
  const rec = stamp({ id: newId(), itemIds, name, note, occasion, createdAt: new Date().toISOString() });
  db.outfits.unshift(rec);
  await save();
  return rec;
}

export async function deleteOutfit(id) {
  load();
  const gone = db.outfits.filter((o) => o.id === id && mine(o));
  db.outfits = db.outfits.filter((o) => !gone.includes(o));
  await save();
  unlinkCovers(gone);
}
const unlinkCovers = (outfits) => { for (const o of outfits) if (o.cover) fs.promises.unlink(path.join(IMAGE_DIR, o.cover)).catch(() => {}); };
const sameSet = (a, b) => a.length === b.length && a.every((id) => b.includes(id));
/**
 * 把一張試穿結果存成穿搭的封面（試穿圖換全身照時會清掉，所以複製一份）。
 * 這套還沒收藏就順便收藏。回傳那套穿搭。
 */
export async function setOutfitCover(itemIds, buf, name = '') {
  load();
  let o = db.outfits.find((x) => mine(x) && sameSet(x.itemIds, itemIds));
  if (!o) { o = stamp({ id: newId(), itemIds, name, note: '', occasion: null, createdAt: new Date().toISOString() }); db.outfits.unshift(o); }
  const old = o.cover;
  o.cover = `cover-${o.id}-${Date.now().toString(36)}.jpg`;
  await fs.promises.writeFile(path.join(IMAGE_DIR, o.cover), buf);
  await save();
  if (old) fs.promises.unlink(path.join(IMAGE_DIR, old)).catch(() => {});
  return o;
}

export function listWears() { return load().wears.filter(mine); }

// ---------- 每日穿搭通知的訂閱（每支手機一筆） ----------
export function listPush() { return load().push; }
export async function upsertPush(sub) {
  load();
  db.push = db.push.filter((p) => p.endpoint !== sub.endpoint);
  db.push.push(stamp(sub));
  await save();
  return sub;
}
export async function updatePush(endpoint, fields) {
  const p = load().push.find((x) => x.endpoint === endpoint);
  if (p) { Object.assign(p, fields); await save(); }
  return p;
}
export async function removePush(endpoint) {
  load();
  db.push = db.push.filter((p) => p.endpoint !== endpoint);
  await save();
}

// ---------- 推薦的「喜歡／跳過」（學習偏好用；同一套只留最新一次） ----------
export function listFeedback() { return load().feedback.filter(mine); }
export async function addFeedback({ itemIds, v }) {
  load();
  const key = [...itemIds].sort().join(',');
  db.feedback = db.feedback.filter((f) => !mine(f) || [...f.itemIds].sort().join(',') !== key);
  const rec = stamp({ itemIds, v: v > 0 ? 1 : -1, at: new Date().toISOString() });
  // 每個人最多留 500 筆
  db.feedback = [rec, ...db.feedback.filter(mine).slice(0, 499), ...db.feedback.filter((f) => !mine(f))];
  await save();
  return rec;
}

/** 記錄某天穿了哪些衣物（同一天重複記錄會覆蓋）。 */
export async function logWear({ itemIds, date = new Date().toISOString().slice(0, 10), outfitId = null }) {
  load();
  db.wears = db.wears.filter((w) => w.date !== date || !mine(w));
  const rec = stamp({ date, itemIds, outfitId });
  db.wears.unshift(rec);
  recountWears();
  await save();
  return rec;
}

/** 刪掉某天的穿搭紀錄（按錯「今天穿這套」時用）。 */
export async function deleteWear(date) {
  load();
  const before = db.wears.length;
  db.wears = db.wears.filter((w) => w.date !== date || !mine(w));
  if (db.wears.length === before) return false;
  recountWears();
  await save();
  return true;
}

// 重算每件衣服的穿著次數與最後穿著日
function recountWears() {
  const count = new Map(), last = new Map();
  for (const w of db.wears) for (const id of w.itemIds) {
    count.set(id, (count.get(id) || 0) + 1);
    if (!last.has(id) || w.date > last.get(id)) last.set(id, w.date);
  }
  for (const it of db.items) { it.wearCount = count.get(it.id) || 0; it.lastWorn = last.get(it.id) || null; }
}

// ---------- 試穿用的全身照與試穿結果（都放在 images/，結果用內容雜湊當檔名） ----------
/**
 * 換試穿用的全身照。src：裁切前的原圖（Buffer＝新的一張、字串＝已經存著的檔名、null＝沒有裁切），
 * crop：裁切範圍（0～1 的比例）。用不到的舊檔會刪掉。
 */
export async function setBodyPhoto(buf, { src = null, crop = null } = {}) {
  const s = personal();
  const t = Date.now().toString(36);
  const name = `me-${t}.jpg`;
  await fs.promises.writeFile(path.join(IMAGE_DIR, name), buf);
  let srcName = typeof src === 'string' ? src : null;
  if (Buffer.isBuffer(src)) { srcName = `me-src-${t}.jpg`; await fs.promises.writeFile(path.join(IMAGE_DIR, srcName), src); }
  const old = [s.bodyPhoto, s.bodyPhotoSrc];
  s.bodyPhoto = name;
  if (srcName && crop) { s.bodyPhotoSrc = srcName; s.bodyPhotoCrop = crop; } else { delete s.bodyPhotoSrc; delete s.bodyPhotoCrop; }
  await save();
  for (const f of new Set(old)) if (f && f !== name && f !== s.bodyPhotoSrc) fs.promises.unlink(path.join(IMAGE_DIR, f)).catch(() => {});
  await clearTryOns();
  return name;
}
export async function clearBodyPhoto() {
  const s = personal();
  for (const f of [s.bodyPhoto, s.bodyPhotoSrc]) if (f) fs.promises.unlink(path.join(IMAGE_DIR, f)).catch(() => {});
  delete s.bodyPhoto; delete s.bodyPhotoSrc; delete s.bodyPhotoCrop;
  await save();
  await clearTryOns();
}
async function clearTryOns() {
  for (const f of await fs.promises.readdir(IMAGE_DIR)) if (f.startsWith('tryon-')) fs.promises.unlink(path.join(IMAGE_DIR, f)).catch(() => {});
}

/** 共用設定（辨識引擎…）加上目前這個人的個人設定（全身照、行事曆、城市） */
export function getSettings() {
  const base = { ...load().settings };
  if (currentProfile()) for (const k of PERSONAL) delete base[k];
  return { ...base, ...(currentProfile() ? personal() : {}) };
}
export async function updateSettings(patch) {
  load();
  for (const [k, v] of Object.entries(patch)) (PERSONAL.includes(k) ? personal() : db.settings)[k] = v;
  await save();
  return getSettings();
}
