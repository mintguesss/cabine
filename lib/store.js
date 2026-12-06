// 衣櫃資料存在伺服器的 data/ 資料夾：closet.json（衣物、穿搭、穿著紀錄）＋ images/（去背圖、縮圖、原始裁切）。
// 用一個 JSON 檔就夠了（幾百件衣服也只有幾百 KB）；寫入時先寫暫存檔再改名，斷電也不會寫壞。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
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
  return db;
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

// ---------- 衣物 ----------
export function listItems() { return load().items; }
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
  const rec = { ...item, id, images: files, createdAt: new Date().toISOString(), wearCount: 0, lastWorn: null };
  db.items.unshift(rec);
  await save();
  return rec;
}

const EDITABLE = ['name', 'category', 'subcategory', 'colors', 'pattern', 'material', 'styles', 'sleeve', 'warmth', 'formality',
  'seasons', 'occasions', 'visible', 'notes', 'favorite', 'brand', 'price', 'link', 'archived'];

export async function updateItem(id, patch) {
  const it = getItem(id);
  if (!it) return null;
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
  db.outfits = db.outfits.filter((o) => !o.itemIds.includes(id));
  db.feedback = db.feedback.filter((f) => !f.itemIds.includes(id));
  await save();
  for (const f of Object.values(it.images || {})) fs.promises.unlink(path.join(IMAGE_DIR, f)).catch(() => {});
  return true;
}

// ---------- 穿搭（收藏的組合）與穿著紀錄 ----------
export function listOutfits() { return load().outfits; }

export async function addOutfit({ itemIds, name = '', note = '', occasion = null }) {
  load();
  const rec = { id: newId(), itemIds, name, note, occasion, createdAt: new Date().toISOString() };
  db.outfits.unshift(rec);
  await save();
  return rec;
}

export async function deleteOutfit(id) {
  load();
  db.outfits = db.outfits.filter((o) => o.id !== id);
  await save();
}

export function listWears() { return load().wears; }

// ---------- 每日穿搭通知的訂閱（每支手機一筆） ----------
export function listPush() { return load().push; }
export async function upsertPush(sub) {
  load();
  db.push = db.push.filter((p) => p.endpoint !== sub.endpoint);
  db.push.push(sub);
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
export function listFeedback() { return load().feedback; }
export async function addFeedback({ itemIds, v }) {
  load();
  const key = [...itemIds].sort().join(',');
  db.feedback = db.feedback.filter((f) => [...f.itemIds].sort().join(',') !== key);
  db.feedback.unshift({ itemIds, v: v > 0 ? 1 : -1, at: new Date().toISOString() });
  db.feedback = db.feedback.slice(0, 500);
  await save();
  return db.feedback[0];
}

/** 記錄某天穿了哪些衣物（同一天重複記錄會覆蓋）。 */
export async function logWear({ itemIds, date = new Date().toISOString().slice(0, 10), outfitId = null }) {
  load();
  db.wears = db.wears.filter((w) => w.date !== date);
  db.wears.unshift({ date, itemIds, outfitId });
  // 重算每件衣服的穿著次數與最後穿著日
  const count = new Map(), last = new Map();
  for (const w of db.wears) for (const id of w.itemIds) {
    count.set(id, (count.get(id) || 0) + 1);
    if (!last.has(id) || w.date > last.get(id)) last.set(id, w.date);
  }
  for (const it of db.items) { it.wearCount = count.get(it.id) || 0; it.lastWorn = last.get(it.id) || null; }
  await save();
  return db.wears[0];
}

// ---------- 試穿用的全身照與試穿結果（都放在 images/，結果用內容雜湊當檔名） ----------
export async function setBodyPhoto(buf) {
  const s = load().settings;
  const name = `me-${Date.now().toString(36)}.jpg`;
  await fs.promises.writeFile(path.join(IMAGE_DIR, name), buf);
  const old = s.bodyPhoto;
  s.bodyPhoto = name;
  await save();
  if (old) fs.promises.unlink(path.join(IMAGE_DIR, old)).catch(() => {});
  await clearTryOns();
  return name;
}
export async function clearBodyPhoto() {
  const s = load().settings;
  if (s.bodyPhoto) fs.promises.unlink(path.join(IMAGE_DIR, s.bodyPhoto)).catch(() => {});
  delete s.bodyPhoto;
  await save();
  await clearTryOns();
}
async function clearTryOns() {
  for (const f of await fs.promises.readdir(IMAGE_DIR)) if (f.startsWith('tryon-')) fs.promises.unlink(path.join(IMAGE_DIR, f)).catch(() => {});
}

export function getSettings() { return load().settings; }
export async function updateSettings(patch) {
  Object.assign(load().settings, patch);
  await save();
  return db.settings;
}
