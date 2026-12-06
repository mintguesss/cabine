// AI 整理：把去背後皺皺歪歪的衣物重畫成正面、攤平的商品圖（FLUX.2 [klein] 4B，Apache-2.0）。
// 模型在 Python 工作程式（flatten/server.py）裡跑，這裡負責啟動它、排隊、把結果去背後存回衣櫃。
// 需要：flatten/.venv（Python 環境）和 models/flux2-klein-4b（約 16GB）。沒有就自動停用，其他功能照常。
import { preparePerson, composeTryOn } from './tryon-compose.js';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as store from './store.js';
import { SUBCATEGORIES } from './local/taxonomy.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PY = path.join(ROOT, 'flatten', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const SCRIPT = path.join(ROOT, 'flatten', 'server.py');
const MODEL_DIR = process.env.FLATTEN_MODEL_DIR || path.join(ROOT, 'models', 'flux2-klein-4b');
const PORT = Number(process.env.FLATTEN_PORT || 3190);
const URL_BASE = `http://127.0.0.1:${PORT}`;

const CAT_KEY = { 上衣: 'top', 下身: 'bottom', 洋裝連身: 'dress', 外套: 'outer', 鞋子: 'shoes', 包包: 'bag', 配件: 'accessory', 內衣: 'underwear' };
// 類別太廣的（內衣、下身、配件）再依品項細分，提示才不會把胸罩畫成別的東西
const SUB_KEY = {
  內衣: [[/胸罩|內衣|bralette/i, 'bra'], [/內褲|四角褲/, 'briefs'], [/發熱衣/, 'thermal'], [/睡衣/, 'pajamas']],
  下身: [[/裙/, 'skirt'], [/短褲/, 'shorts'], [/褲/, 'pants']],
  配件: [[/帽/, 'hat'], [/圍巾/, 'scarf'], [/襪/, 'socks'], [/皮帶/, 'belt'], [/眼鏡/, 'eyewear'], [/手套/, 'gloves'], [/領帶|領結/, 'tie'], [/項鍊|耳環|手環|手錶|髮飾/, 'jewelry']],
};
export function kindOf(category, sub = '') {
  return SUB_KEY[category]?.find(([re]) => re.test(sub))?.[1] || CAT_KEY[category] || '';
}

// 品項的英文名（給提示用）：「西裝外套」→ blazer。拿掉擺法字眼（folded、on a hanger），擺法由類別決定
const NOUN = new Map();
for (const s of SUBCATEGORIES) {
  if (NOUN.has(s.zh)) continue;
  NOUN.set(s.zh, s.text.replace(/^(an?|a pair of|pair of)\s+/i, '').replace(/\b(folded|hanging|on a hanger|laid flat)\b/gi, '').replace(/\s+/g, ' ').trim());
}
export const nounOf = (sub) => NOUN.get(sub) || '';

// 模型的每個部分都要有完整權重（單一檔，或分片索引裡列出的每一片），下載到一半不算
function weightsComplete(sub, single) {
  const dir = path.join(MODEL_DIR, sub);
  if (fs.existsSync(path.join(dir, single))) return true;
  const idx = path.join(dir, single.replace(/\.safetensors$/, '.safetensors.index.json'));
  try {
    const shards = new Set(Object.values(JSON.parse(fs.readFileSync(idx, 'utf8')).weight_map));
    return shards.size > 0 && [...shards].every((f) => fs.existsSync(path.join(dir, f)));
  } catch { return false; }
}
let complete = false;
export function flattenAvailable() {
  if (process.env.FLATTEN === 'off' || !fs.existsSync(PY)) return false;
  complete ||= fs.existsSync(path.join(MODEL_DIR, 'model_index.json'))
    && weightsComplete('transformer', 'diffusion_pytorch_model.safetensors')
    && weightsComplete('text_encoder', 'model.safetensors')
    && weightsComplete('vae', 'diffusion_pytorch_model.safetensors');
  return complete;
}

// ---------- 工作程式 ----------
let proc = null;
let ready = null;
function startWorker() {
  if (ready) return ready;
  ready = (async () => {
    proc = spawn(PY, [SCRIPT], { cwd: ROOT, env: { ...process.env, FLATTEN_MODEL_DIR: MODEL_DIR, FLATTEN_PORT: String(PORT), PYTHONIOENCODING: 'utf-8' }, windowsHide: true });
    proc.stdout.on('data', (d) => process.stdout.write(String(d)));
    proc.stderr.on('data', (d) => { const s = String(d); if (!/it\/s|Loading|Fetching|%\|/.test(s)) process.stderr.write(s); });
    proc.on('exit', (code) => { console.warn(`AI 整理工作程式結束（${code}）`); proc = null; ready = null; });
    for (let i = 0; i < 120; i++) {
      try { if ((await fetch(URL_BASE + '/health')).ok) return; } catch {}
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error('AI 整理工作程式啟動失敗');
  })();
  ready.catch(() => { ready = null; });
  return ready;
}
export function stopWorker() { proc?.kill(); }
process.on('exit', stopWorker);

/** 把一張去背 PNG 重畫成商品圖，回傳透明背景 PNG。 */
export async function flattenImage(png, category, { subcategory, plain = false, seed = 0, removeBg, timing = {} } = {}) {
  await startWorker();
  let t = Date.now();
  const res = await fetch(URL_BASE + '/flatten', {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream', 'x-category': kindOf(category, subcategory), 'x-seed': String(seed),
      'x-noun': nounOf(subcategory), 'x-plain': plain ? '1' : '0',
    },
    body: png,
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `AI 整理失敗（${res.status}）`);
  const out = Buffer.from(await res.arrayBuffer());
  timing.gen = Date.now() - t; t = Date.now();
  // 生成圖是淺灰底：去背後才能放在任何底色的卡片上
  const cut = removeBg ? await removeBg(out) : out;
  timing.bg = Date.now() - t;
  return sharp(cut).trim({ threshold: 1 }).png().toBuffer();
}

// ---------- 虛擬試穿 ----------
// 內衣不試穿：避免被拿來把別人的照片換成內衣照
const TRYON_SKIP = ['內衣'];
// 由內而外排：模型照順序理解「哪件穿在外面」
const LAYER = ['洋裝連身', '上衣', '下身', '外套', '鞋子', '包包', '配件'];
export const tryOnItems = (items) => items
  .filter((it) => !TRYON_SKIP.includes(it.category) && (it.images?.flat || it.images?.cutout))
  .sort((a, b) => LAYER.indexOf(a.category) - LAYER.indexOf(b.category))
  .slice(0, 5);

/** 試穿時每件的種類。兩件上衣時，外面那件襯衫是「敞開穿在 T 恤外面」。 */
export function tryOnKinds(items) {
  const use = tryOnItems(items);
  const tops = use.filter((it) => it.category === '上衣');
  return use.map((it) => (tops.length > 1 && it === tops[tops.length - 1] && /襯衫/.test(it.subcategory || '') ? 'open_shirt' : kindOf(it.category, it.subcategory)));
}

/** 全身照（JPEG）＋幾件衣物 → 換穿後的照片（JPEG）。 */
export async function tryOn(personJpg, items, { seed = 0 } = {}) {
  const garments = [];
  const kinds = tryOnKinds(items);
  for (const [k, it] of tryOnItems(items).entries()) {
    const file = path.join(store.IMAGE_DIR, it.images.flat || it.images.cutout);
    garments.push({ image: (await sharp(file).png().toBuffer()).toString('base64'), kind: kinds[k] });
  }
  if (!garments.length) throw Object.assign(new Error('這套沒有可以試穿的衣物'), { status: 400 });
  // 人在照片裡很小時先裁出來放大，結果再貼回原圖、臉換回原本的（見 tryon-compose.js）
  const prep = await preparePerson(personJpg).catch((e) => { console.warn('試穿裁切略過：', e.message); return null; });
  await startWorker();
  const res = await fetch(URL_BASE + '/tryon', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ person: (prep ? prep.crop : personJpg).toString('base64'), garments, seed }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `試穿失敗（${res.status}）`);
  const out = Buffer.from(await res.arrayBuffer());
  if (prep) {
    try {
      const keepHair = !garments.some((g) => g.kind === 'hat');
      const { jpeg, facePasted, faceIoU } = await composeTryOn(personJpg, prep, out, { keepHair });
      if (!facePasted) console.log(`試穿：臉的位置差太多（重疊 ${faceIoU}），沒有貼回原本的臉`);
      return jpeg;
    } catch (e) {
      console.warn('試穿貼回原圖失敗：', e.message);
    }
  }
  return sharp(out).jpeg({ quality: 90 }).toBuffer();
}

/**
 * 試穿前置：先載入模型，再把畫面上這幾套的提示向量算好。第一次按「試穿」就不用多等 10 秒左右。
 * 載入只讀硬碟、不排隊；計算要用顯示卡，和辨識一起排隊。
 */
let warming = null;
export async function prepareTryOn(itemLists) {
  if (!flattenAvailable()) return;
  const kinds = [...new Map(itemLists.map((items) => tryOnKinds(items))
    .filter((k) => k.length).map((k) => [k.join(','), k])).values()].slice(0, 6);
  await startWorker();
  warming ||= fetch(URL_BASE + '/warm', { method: 'POST' }).catch(() => {});
  await warming;
  if (kinds.length) await opts.serial(() => fetch(URL_BASE + '/encode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tryon: kinds }) }));
}
process.on('exit', () => { warming = null; });

// ---------- 排隊 ----------
const pending = [];
let running = false;
let opts = { serial: (fn) => fn(), removeBg: null };
export function configure(o) { opts = { ...opts, ...o }; }
export function queueInfo() { return { available: flattenAvailable(), queued: pending.length + (running ? 1 : 0) }; }

/** 排進 AI 整理佇列（同一件不重複排）。 */
export async function enqueue(id) {
  if (!flattenAvailable() || pending.includes(id)) return false;
  pending.push(id);
  await store.setItemSystem(id, { flatStatus: 'pending' });
  pump();
  return true;
}

async function pump() {
  if (running) return;
  running = true;
  while (pending.length) {
    const id = pending.shift();
    const it = store.getItem(id);
    if (!it?.images?.cutout) continue;
    const t = Date.now();
    try {
      const src = await fs.promises.readFile(path.join(store.IMAGE_DIR, it.images.cutout));
      const png = await sharp(src).png().toBuffer();
      // 和辨識共用顯示卡：一次只跑一件
      // 第一次用固定種子；重新整理時換一個，才會得到不同的結果
      const seed = it.images?.flat ? Date.now() % 100000 : 0;
      const timing = {};
      let waited = Date.now();
      const out = await opts.serial(() => { waited = Date.now() - waited; return flattenImage(png, it.category, { subcategory: it.subcategory, plain: it.pattern === '素色', seed, removeBg: opts.removeBg, timing }); });
      const webp = await sharp(out).resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 90, alphaQuality: 90 }).toBuffer();
      await store.setItemImage(id, 'flat', webp);
      await store.setItemSystem(id, { flatStatus: 'done' });
      const sec = (ms) => (ms / 1000).toFixed(1);
      console.log(`AI 整理完成：${it.name}（${sec(Date.now() - t)} 秒：排隊 ${sec(waited)}、生成 ${sec(timing.gen)}、去背 ${sec(timing.bg)}、其他 ${sec(Date.now() - t - waited - timing.gen - timing.bg)}）`);
    } catch (e) {
      console.warn(`AI 整理失敗：${it.name}：${e.message}`);
      await store.setItemSystem(id, { flatStatus: 'failed' });
    }
  }
  running = false;
}
