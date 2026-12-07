// 備份與還原：整個衣櫃打包成一個 .tar.gz（closet.json ＋ images/），不需要額外套件。
// 不含每日通知的訂閱（那是綁在各支手機上的）和試穿暫存圖（隨時能重新產生）。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DATA_DIR, IMAGE_DIR, exportDb, replaceDb } from './store.js';

const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const SAFE_NAME = /^[\w.-]{1,99}$/;

function header(name, size) {
  const h = Buffer.alloc(512);
  h.write(name, 0, 100, 'utf8');
  h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
  h.write(size.toString(8).padStart(11, '0') + '\0', 124);
  h.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0', 136);
  h.write('        ', 148); h.write('0', 156); h.write('ustar\0', 257); h.write('00', 263);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return h;
}

function tar(entries) {
  const parts = [];
  for (const [name, buf] of entries) {
    parts.push(header(name, buf.length), buf);
    if (buf.length % 512) parts.push(Buffer.alloc(512 - (buf.length % 512)));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

function untar(buf) {
  const out = new Map();
  for (let off = 0; off + 512 <= buf.length;) {
    const h = buf.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const name = h.toString('utf8', 0, 100).replace(/\0.*$/s, '');
    const size = parseInt(h.toString('utf8', 124, 136).replace(/\0.*$/s, '').trim() || '0', 8);
    const type = String.fromCharCode(h[156] || 48);
    off += 512;
    if (type === '0' || type === '\0') out.set(name, buf.subarray(off, off + size));
    off += Math.ceil(size / 512) * 512;
  }
  return out;
}

/** 目前的衣櫃打包成 .tar.gz（Buffer） */
export async function createBackup() {
  const db = exportDb();
  const entries = [['closet.json', Buffer.from(JSON.stringify(db, null, 1))]];
  for (const f of await fs.promises.readdir(IMAGE_DIR)) {
    if (f.startsWith('tryon-') || !SAFE_NAME.test(f)) continue;
    entries.push(['images/' + f, await fs.promises.readFile(path.join(IMAGE_DIR, f))]);
  }
  return zlib.gzipSync(tar(entries));
}

/** 讀一個備份檔，回傳裡面有多少東西（還原前給使用者確認用） */
export function inspectBackup(gz) {
  let files;
  try { files = untar(zlib.gunzipSync(gz)); } catch { throw Object.assign(new Error('這不是 Cabine 的備份檔'), { status: 400 }); }
  const json = files.get('closet.json');
  if (!json) throw Object.assign(new Error('這不是 Cabine 的備份檔'), { status: 400 });
  let db;
  try { db = JSON.parse(json.toString('utf8')); } catch { throw Object.assign(new Error('備份檔損毀'), { status: 400 }); }
  if (!Array.isArray(db.items)) throw Object.assign(new Error('這不是 Cabine 的備份檔'), { status: 400 });
  return { db, files };
}

/** 用備份取代目前的衣櫃。取代前會先把目前的衣櫃存到 data/backups/。 */
export async function restoreBackup(gz) {
  const { db, files } = inspectBackup(gz);
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const before = path.join(BACKUP_DIR, `before-restore-${stamp}.tar.gz`);
  await fs.promises.writeFile(before, await createBackup());

  const wanted = new Set();
  for (const [name, buf] of files) {
    const m = /^images\/(.+)$/.exec(name);
    if (!m || !SAFE_NAME.test(m[1])) continue;
    wanted.add(m[1]);
    await fs.promises.writeFile(path.join(IMAGE_DIR, m[1]), buf);
  }
  await replaceDb(db);
  // 備份裡沒有的舊圖刪掉（剛剛已經整份存進 before-restore 了）
  for (const f of await fs.promises.readdir(IMAGE_DIR)) {
    if (!wanted.has(f)) fs.promises.unlink(path.join(IMAGE_DIR, f)).catch(() => {});
  }
  return { items: db.items.length, outfits: (db.outfits || []).length, savedAs: path.relative(DATA_DIR, before) };
}

// ---------- 自動備份：每週一份，留最近 4 份（AUTO_BACKUP=off 關閉） ----------
const AUTO_KEEP = 4, AUTO_EVERY = 7 * 864e5;
export async function autoBackup(now = Date.now()) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const autos = fs.readdirSync(BACKUP_DIR).filter((f) => /^auto-.*\.tar\.gz$/.test(f)).sort();
  const last = autos.at(-1);
  if (last && now - fs.statSync(path.join(BACKUP_DIR, last)).mtimeMs < AUTO_EVERY) return null;
  if (!exportDb().items?.length) return null; // 空衣櫃不用備份
  const name = `auto-${new Date(now).toISOString().slice(0, 10)}.tar.gz`;
  await fs.promises.writeFile(path.join(BACKUP_DIR, name), await createBackup());
  const stale = [...autos, name].filter((f, i, a) => a.indexOf(f) === i).slice(0, -AUTO_KEEP);
  await Promise.all(stale.map((old) => fs.promises.unlink(path.join(BACKUP_DIR, old)).catch(() => {})));
  return name;
}
export function startAutoBackup() {
  if (process.env.AUTO_BACKUP === 'off') return;
  const run = () => autoBackup().then((n) => n && console.log(`已自動備份：data/backups/${n}`)).catch((e) => console.warn('自動備份失敗：', e.message));
  setTimeout(run, 60e3).unref();
  setInterval(run, 6 * 3600e3).unref();
}
