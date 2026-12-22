// 記住使用者修正過的屬性：同一件衣服刪掉重傳、重新辨識時自動套回去，不用再改一次。
// 只記在這台電腦（data/learned.json），用去背圖的 SigLIP 向量認是不是同一件；不會拿來訓練模型。
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './store.js';

const FILE = path.join(DATA_DIR, 'learned.json');
// 衣櫃實測：不同的衣服最高 0.87，同一張照片重跑、裁切略不同多在 0.93 以上。寧可漏套，不要套錯
export const SAME = 0.92;
const KEEP = 300; // 已經刪掉的衣物最多留這麼多筆
export const LEARN = ['category', 'subcategory', 'colors', 'pattern', 'material', 'sleeve', 'tiedSleeves', 'neckline', 'hem', 'fitType', 'length', 'said'];

let db = null;
function load() {
  if (db) return db;
  try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { db = {}; }
  return db;
}
let saving = Promise.resolve();
function save() {
  saving = saving.catch(() => {}).then(async () => {
    await fs.promises.writeFile(FILE + '.tmp', JSON.stringify(db));
    await fs.promises.rename(FILE + '.tmp', FILE);
  });
  return saving;
}
const pack = (v) => Buffer.from(Float32Array.from(v).buffer).toString('base64');
const unpack = (s) => { const b = Buffer.from(s, 'base64'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** 使用者改了哪些（值真的不同的才算） */
export function changed(before, after) {
  return Object.fromEntries(LEARN.filter((k) => k in after && !same(before[k], after[k])).map((k) => [k, after[k] ?? null]));
}

export const hasVec = (id) => !!load()[id];

/** 存進衣櫃（或重新辨識）時記下這件的向量；fixes 是確認畫面上改過的欄位 */
export async function remember(id, { vec = null, owner = '', category = '', fixes = {} } = {}) {
  const d = load();
  const old = d[id];
  if (!vec && !old) return;
  d[id] = { vec: vec ? pack(vec) : old.vec, owner, category: old?.category || category, fixes: { ...old?.fixes, ...fixes }, at: Date.now() };
  await save();
}

/** 衣物刪掉了：沒改過的不用留；改過的留著，重傳時才認得出來 */
export async function forget(id) {
  const d = load();
  if (!d[id]) return;
  if (!Object.keys(d[id].fixes).length) delete d[id];
  else d[id].gone = true;
  const gone = Object.entries(d).filter(([, e]) => e.gone).sort((a, b) => b[1].at - a[1].at);
  for (const [k] of gone.slice(KEEP)) delete d[k];
  await save();
}

/** 家人被移除：他的紀錄一起刪掉 */
export async function forgetOwner(owner) {
  const d = load();
  for (const [k, e] of Object.entries(d)) if (e.owner === owner) delete d[k];
  await save();
}

/** 這件以前改過嗎？回傳要套回去的欄位（沒有就是 {}）。category 是這次辨識出來的類別 */
export function recall(vec, { owner = '', category = '' } = {}) {
  let best = null;
  for (const e of Object.values(load())) {
    if (e.owner !== owner || !Object.keys(e.fixes).length) continue;
    if (category && category !== e.category && category !== e.fixes.category) continue;
    const s = dot(unpack(e.vec), vec);
    if (s >= SAME && (!best || s > best.s || (s === best.s && e.at > best.e.at))) best = { s, e };
  }
  return best ? { ...best.e.fixes } : {};
}
