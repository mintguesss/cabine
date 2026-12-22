// AI 整理：把去背後皺皺歪歪的衣物重畫成正面、攤平的商品圖（FLUX.2 [klein] 4B，Apache-2.0）。
// 模型在 Python 工作程式（flatten/server.py）裡跑，這裡負責啟動它、排隊、把結果去背後存回衣櫃。
// 需要：flatten/.venv（Python 環境）和 models/flux2-klein-4b（約 16GB）。沒有就自動停用，其他功能照常。
import { preparePerson, composeTryOn, scoreTryOn } from './tryon-compose.js';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as store from './store.js';
import { SUBCATEGORIES } from './local/taxonomy.js';
import { TERMS } from '../public/js/i18n/en.js';
import { withVram } from './gpu-lease.js';
import { unthrottle } from './unthrottle.js';
import { rgbToLab, labToRgb } from './colors.js';
import { removeNeckLabel } from './neck-label.js';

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
// 自己取的品項名（「fila老爹鞋」「日系針織毛衣」）：找名字裡包含的、最長的已知品項
const NOUN_KEYS = [...NOUN.keys()].sort((a, b) => b.length - a.length);
export const nounOf = (sub) => NOUN.get(sub) || (sub && NOUN.get(NOUN_KEYS.find((k) => k.length >= 2 && sub.includes(k)))) || '';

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

// 要向 LocalDeck 登記的顯示記憶體（MB，見 gpu-lease.js）。12GB 的卡開著模擬器、瀏覽器時剩 7.6GB 左右，試穿仍然跑得動
const VRAM = { mb: 8100, minMb: 7000, onWait: () => opts.freeGpu?.() };

// ---------- 工作程式 ----------
let proc = null;
let ready = null;
let worker = { device: null, dtype: null }; // 工作程式回報的運算裝置（cuda / mps / cpu）
function startWorker() {
  if (ready) return ready;
  ready = (async () => {
    proc = spawn(PY, [SCRIPT], { cwd: ROOT, env: { ...process.env, FLATTEN_MODEL_DIR: MODEL_DIR, FLATTEN_PORT: String(PORT), PYTHONIOENCODING: 'utf-8' }, windowsHide: true });
    unthrottle(proc.pid);
    proc.stdout.on('data', (d) => process.stdout.write(String(d)));
    proc.stderr.on('data', (d) => { const s = String(d); if (!/it\/s|Loading|Fetching|%\|/.test(s)) process.stderr.write(s); });
    proc.on('exit', (code) => { console.warn(`AI 整理工作程式結束（${code}）`); proc = null; ready = null; });
    for (let i = 0; i < 120; i++) {
      try {
        const r = await fetch(URL_BASE + '/health');
        if (r.ok) { const j = await r.json(); worker = { device: j.device || null, dtype: j.dtype || null }; return; }
      } catch {}
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error('AI 整理工作程式啟動失敗');
  })();
  ready.catch(() => { ready = null; });
  return ready;
}
export function stopWorker() { proc?.kill(); }
process.on('exit', stopWorker);

// 領標只在套頭的上衣、洋裝找：外套、襯衫、開襟的領口正中間是拉鍊頭、釦子；帽T的帽子裡面也常有別的東西
export const labelCheck = (category, sub = '') => ['上衣', '洋裝連身'].includes(category) && !/襯衫|開襟|帽|外套|拉鍊/.test(sub || '');

// 無袖、或袖子綁在前面的上衣：不要照一般上衣的擺法把袖子往兩邊攤開，模型會在兩邊多畫兩隻袖子（原本的袖子還在前面）
export const flatKind = (category, sub, sleeve, tiedSleeves = false) => { const k = kindOf(category, sub); return k === 'top' && (sleeve === '無袖' || tiedSleeves) ? 'top_sleeveless' : k; };

/** 把一張去背 PNG 重畫成商品圖，回傳透明背景 PNG。 */
export async function flattenImage(png, category, { subcategory, sleeve, tiedSleeves, noun, texture = '', plain = false, seed = 0, removeBg, timing = {}, waitSec } = {}) {
  await startWorker();
  let t = Date.now();
  const out = await withVram({ client: 'cabine-flat', ...VRAM, waitSec }, async () => {
    const res = await fetch(URL_BASE + '/flatten', {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream', 'x-category': flatKind(category, subcategory, sleeve, tiedSleeves), 'x-seed': String(seed),
        'x-noun': noun || nounOf(subcategory), 'x-plain': plain ? '1' : '0', 'x-texture': texture,
      },
      body: png,
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `AI 整理失敗（${res.status}）`);
    return Buffer.from(await res.arrayBuffer());
  });
  timing.gen = Date.now() - t; t = Date.now();
  // 生成圖是淺灰底：去背後才能放在任何底色的卡片上
  const cut = removeBg ? await removeBg(out) : out;
  timing.bg = Date.now() - t;
  const trimmed = await sharp(cut).trim({ threshold: 1 }).png().toBuffer();
  if (!labelCheck(category, subcategory)) return trimmed;
  // 模型自己畫的領標補掉（原本的衣服沒有，提示叫它不要畫反而畫更多）
  const fixed = await removeNeckLabel(trimmed).catch((e) => { console.warn('領標檢查失敗：', e.message); return null; });
  if (fixed) console.log('商品圖：補掉領標', JSON.stringify(fixed.box));
  return fixed ? fixed.png : trimmed;
}

// ---------- 虛擬試穿 ----------
// 內衣不試穿：避免被拿來把別人的照片換成內衣照
const TRYON_SKIP = ['內衣'];
// 由內而外排：模型照順序理解「哪件穿在外面」
const LAYER = ['洋裝連身', '上衣', '下身', '外套', '鞋子', '包包', '配件'];
const isShirt = (it) => (it.category === '上衣' && /襯衫/.test(it.subcategory || '') ? 1 : 0);
export const tryOnItems = (items) => items
  .filter((it) => !TRYON_SKIP.includes(it.category) && (it.images?.flat || it.images?.cutout))
  // 同是上衣時襯衫排後面（敞開穿在 T 恤外面）
  .sort((a, b) => LAYER.indexOf(a.category) - LAYER.indexOf(b.category) || isShirt(a) - isShirt(b))
  .slice(0, 5);

/** 試穿時每件的種類。兩件上衣時，外面那件襯衫是「敞開穿在 T 恤外面」。 */
export function tryOnKinds(items) {
  const use = tryOnItems(items);
  const tops = use.filter((it) => it.category === '上衣');
  return use.map((it) => (tops.length > 1 && it === tops[tops.length - 1] && /襯衫/.test(it.subcategory || '') ? 'open_shirt' : kindOf(it.category, it.subcategory)));
}

// 試穿提示裡每件的英文描述：「dark gray t-shirt」。沒寫顏色時模型常把內搭畫成白色
const COLOR_WORD = { 灰綠: 'sage green', 炭灰: 'charcoal gray', 米白: 'off-white', 深咖啡: 'dark brown', 卡其: 'beige khaki' };
const PATTERN_WORD = { 素色: '', 印花: 'printed' };
// 比較不同尺寸：穿起來的鬆緊（regular 不另外說）
// 使用者親口說過的版型、長度（it.said）：畫商品圖和試穿都明講
const SAID_WORD = { 寬鬆: 'loose wide-fit', 合身: 'slim fitted', 短版: 'cropped', 長版: 'long', 短: 'short', 及膝: 'knee-length', 中長: 'midi', 長: 'full-length' };
const FIT_WORD = { tight: 'tight-fitting snug', regular: '', loose: 'loose relaxed-fit', oversized: 'oversized baggy extra-long' };
const colorWord = (c) => COLOR_WORD[c] || TERMS[c] || '';
// 拼色：第二個顏色佔兩成五以上（例如藍＋灰的防風外套）。只講第一個顏色、又說是素色，模型會整件塗成同一色
export function twoToneOf(it) {
  const [a, b] = it.colors || [];
  if (!a || !b || (b.share ?? 0) < 0.25) return '';
  // 黑配灰多半是同一塊布的陰影，不算拼色
  const dark = /^(黑|黑色|炭灰|深灰|灰|灰色)$/;
  if (dark.test(a.name) && dark.test(b.name)) return '';
  const wa = colorWord(a.name), wb = colorWord(b.name);
  return wa && wb && wa !== wb ? `${wa} and ${wb}` : '';
}
/**
 * 商品圖的色調拉回原本的樣子：模型常把淺色衣服畫得更白、更「乾淨」（奶油黃變成白）。
 * 比較兩張圖不透明部分的平均 a*、b*（色相），把商品圖整體平移過去；明暗不動，最多移 12。
 * 只給素色衣物用：有花紋的平均色會被圖案帶偏。
 */
export async function matchTint(flatPng, refPng) {
  const meanAB = async (png) => {
    const { data, info } = await sharp(png).ensureAlpha().resize(256, 256, { fit: 'inside' }).raw().toBuffer({ resolveWithObject: true });
    let a = 0, b = 0, n = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 200) continue;
      const lab = rgbToLab([data[i], data[i + 1], data[i + 2]]);
      a += lab[1]; b += lab[2]; n++;
    }
    return n ? [a / n, b / n] : null;
  };
  const [ref, cur] = await Promise.all([meanAB(refPng), meanAB(flatPng)]);
  if (!ref || !cur) return flatPng;
  const clamp = (v) => Math.max(-12, Math.min(12, v));
  const da = clamp(ref[0] - cur[0]), db = clamp(ref[1] - cur[1]);
  if (Math.hypot(da, db) < 3) return flatPng; // 差不多就不動
  const { data, info } = await sharp(flatPng).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const cache = new Map();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    let rgb = cache.get(key);
    if (!rgb) {
      const lab = rgbToLab([data[i], data[i + 1], data[i + 2]]);
      // 很暗、很亮的地方（陰影、高光）少移一點，免得高光變色
      const w = Math.min(1, lab[0] / 30, (100 - lab[0]) / 4 + 0.2);
      rgb = labToRgb([lab[0], lab[1] + da * w, lab[2] + db * w]);
      cache.set(key, rgb);
    }
    data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2];
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}

// 偏黃的米白（奶油色）：說 off-white 會被畫成白的。看量到的色碼黃度（Lab b*），一般米白約 6～9
function warmOffWhite(c) {
  if (c?.name !== '米白') return false;
  const hex = c.measuredHex || c.hex;
  return !!hex && rgbToLab([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)))[2] >= 11;
}

// 領型：模型預設畫圓領，平肩、V 領要講出來
const NECK_WORD = { 一字領: 'off-shoulder', V領: 'v-neck', 方領: 'square-neck', 平口: 'off-shoulder' };
export function describeForTryOn(it) {
  // 有花紋、主色又是說不準的深灰（深酒紅、深咖啡格紋常被量成炭灰）：不講顏色，讓模型照參考圖的顏色畫，
  // 講了「charcoal gray」整件會被畫成灰的
  const vagueDark = it.pattern && it.pattern !== '素色' && ['炭灰', '灰', '深灰'].includes(it.colors?.[0]?.name);
  const color = twoToneOf(it) || (vagueDark ? '' : warmOffWhite(it.colors?.[0]) ? 'cream' : colorWord(it.colors?.[0]?.name));
  let noun = nounOf(it.subcategory) || '';
  // 袖子綁在前面的針織上衣：說成 sweater 會被畫成一般的針織背心（前面的綁帶、垂片都不見），改說 top
  if (it.tiedSleeves && it.category === '上衣') noun = ['針織', '羅紋', '毛呢'].includes(it.material) ? 'knit top' : 'top';
  // 蛋糕裙：長度、有沒有蕾絲照紀錄講
  if (it.subcategory === '蛋糕裙') {
    if (it.length && it.length !== '短') noun = noun.replace(' mini ', it.length === '長' ? ' maxi ' : ' midi ');
    if (it.pattern !== '蕾絲' && it.material !== '蕾絲' && !it.styles?.includes('羅莉塔')) noun = noun.replace(' with lace trim', '');
  }
  // 品項說法裡寫死的材質（「nylon track pants」）和實際材質不同時拿掉，不然褲子都會被畫成尼龍
  if (/運動長褲/.test(it.subcategory || '') && /機能布料|彈性布料/.test(it.material || '')) noun = noun.replace(/\bnylon\s+/, 'woven stretch ');
  else if (it.material && it.material !== '機能布料') noun = noun.replace(/\bnylon\s+/, '');
  let pattern = it.pattern in PATTERN_WORD ? PATTERN_WORD[it.pattern] : (TERMS[it.pattern] || '');
  if (pattern && noun.includes(pattern.replace(/ed$/, ''))) pattern = ''; // 「embroidered ... jacket with embroidered patches」不用再說一次
  // 鞋子、包包：品牌（品牌欄，或品項名裡的英文字，例如「fila老爹鞋」）講出來，標誌比較會畫對
  const brand = ['鞋子', '包包'].includes(it.category) ? (/^[a-z0-9][a-z0-9 &.-]{1,20}$/i.test(it.brand || '') ? it.brand : (it.subcategory || '').match(/[a-z][a-z0-9&.-]{1,20}/i)?.[0]) || '' : '';
  const saidWords = (it.said || []).map((k) => SAID_WORD[it[k]] || '').filter((w) => w && !noun.includes(w));
  return [FIT_WORD[it.fit] || '', ...saidWords, color, pattern, NECK_WORD[it.neckline] || '', brand.toUpperCase(), noun].filter(Boolean).join(' ').replace(/[^a-z0-9 -]/gi, '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

// 商品圖要保留的布料紋理：模型常把羅紋、針織、刷毛畫成平滑的布
export function textureOf(it) {
  const s = `${it.subcategory || ''} ${it.material || ''}`;
  if (/羅紋|發熱衣|高領/.test(s)) return 'ribbed knit';
  if (/毛衣|針織|開襟|背心毛/.test(s)) return 'knit';
  if (/刷毛|搖粒絨|鋪棉/.test(s)) return 'fleece';
  if (/燈芯絨/.test(s)) return 'corduroy';
  if (/丹寧|牛仔/.test(s)) return 'denim';
  // 麂皮沒講會被畫成亮面皮革
  if (/麂皮/.test(s)) return 'napped matte suede';
  // 沒講的話，毛呢會被畫成光滑化纖、軟殼防風布會被畫成有紋路的帆布
  if (/毛呢|羊毛/.test(s)) return 'matte felted wool';
  if (/防風|軟殼|衝鋒|機能布料.*外套|外套.*機能布料/.test(s)) return 'smooth matte softshell';
  // 運動長褲多是薄的平織彈性布：說尼龍會畫成反光風褲、說彈性又會畫成厚棉褲
  if (/運動長褲/.test(it.subcategory || '') && /機能布料|彈性布料/.test(it.material || '')) return 'subtle sheen woven polyester';
  if (/彈性布料/.test(s)) return 'soft matte stretch';
  return '';
}

// 袖子綁在前面的上衣：商品圖上看不到袖子，試穿時明講袖子是穿在手臂上的（不然會被畫成無袖、前面垂兩條）
// 袖子綁在前面的上衣：穿上時袖子要穿在手臂上；平口＋肩帶的要講清楚（不然會畫成圓領長袖）；
// 照片裡垂在前面的緞帶、綁繩其實是袖子上的，穿上後跟著袖子走
const tiedWorn = (it) => (it.neckline === '平口' ? ' with thin shoulder straps and' : ' with')
  + ` long ${['針織', '羅紋', '毛呢'].includes(it.material) ? 'knit ' : ''}sleeves worn on both arms, the ribbon lace-up details running down each sleeve`;
// 上衣下襬：放在外面蓋住裙頭／褲頭，或紮進去。沒講的話模型一律紮進去、把裙頭整個露出來
// （整段描述超過 220 字會被切掉，要短；真正有用的是 tryOnRefs 疊給模型看的那張圖）
const LOWER_WORD = { skirt: 'skirt', pants: 'pants', shorts: 'shorts' };
const hemWorn = (hem, lower) => (hem === '外放' ? `, worn untucked over the ${LOWER_WORD[lower] || 'bottoms'} as shown` : hem === '紮進' ? ', tucked into the waistband' : '');
/** 送給模型的衣物清單（不含圖片）：[{ kind, desc }]，順序由內而外。 */
export function tryOnGarments(items) {
  const kinds = tryOnKinds(items);
  const list = tryOnItems(items);
  const low = list.findIndex((it) => it.category === '下身');
  return list.map((it, k) => ({ kind: kinds[k], desc: describeForTryOn(it) + (it.tiedSleeves && it.category === '上衣' ? tiedWorn(it) : '') + (low >= 0 && it.category === '上衣' ? hemWorn(it.hem, kinds[low]) : '') }));
}

/**
 * 襯衫（或第二件上衣）和外套一起穿時，模型常把兩件畫成一件。
 * 這時分兩次：先穿外套以外的，再把外套穿上去。回傳 [第一次, 第二次] 的索引，不用分就回傳 null。
 */
/** 第二次（加外套）要點名留著的上衣，外面那件在前：["sage green ... shirt, worn open", "gray t-shirt"] */
export function keptUppers(garments, first) {
  return first.map((i) => garments[i]).filter((g) => ['top', 'thermal', 'open_shirt'].includes(g.kind))
    .reverse().map((g) => g.desc + (g.kind === 'open_shirt' ? ', worn open' : ''));
}
/** 第二次送出的衣物：外套，加上要留著的上衣（kind=keep，附圖，模型才不會用外套取代它們） */
export function addPass(garments, passes) {
  const kept = passes[0].map((i) => garments[i]).filter((g) => ['top', 'thermal', 'open_shirt'].includes(g.kind)).reverse()
    .map((g) => ({ ...g, kind: 'keep', desc: g.desc + (g.kind === 'open_shirt' ? ', worn open' : '') }));
  return [...passes[1].map((i) => garments[i]), ...kept].slice(0, 5);
}
export function tryOnPasses(garments) {
  const uppers = garments.filter((g) => ['top', 'thermal', 'open_shirt'].includes(g.kind)).length;
  const outer = garments.findIndex((g) => g.kind === 'outer');
  if (outer < 0 || uppers < 2 || process.env.TRYON_TWO_PASS === 'off') return null;
  const first = garments.map((_, i) => i).filter((i) => i !== outer);
  return [first, [outer]];
}

/** 全身照（JPEG）＋幾件衣物 → 換穿後的照片（JPEG）。 */
/**
 * 虛擬試穿。candidates > 1 時用不同種子生成幾張，挑和衣服商品圖最像的一張（慢幾倍，但比較不會畫錯）。
 */
export async function tryOn(personJpg, items, { seed = 0, candidates = 1 } = {}) {
  const n = Math.max(1, Math.min(3, Number(candidates) || 1));
  return withVram({ client: 'cabine-tryon', ...VRAM }, () => tryOnBest(personJpg, items, seed, n));
}

async function tryOnBest(personJpg, items, seed, n) {
  if (n === 1) return tryOnOnce(personJpg, items, seed);
  let best = null;
  for (let k = 0; k < n; k++) {
    const jpg = await tryOnOnce(personJpg, items, seed + k * 7919);
    const garments = tryOnGarments(items);
    for (const [j, it] of tryOnItems(items).entries()) garments[j].image = (await sharp(path.join(store.IMAGE_DIR, it.images.flat || it.images.cutout)).png().toBuffer()).toString('base64');
    const score = await scoreTryOn(jpg, garments).catch((e) => { console.warn('試穿評分失敗：', e.message); return null; });
    if (score == null) return jpg; // 沒辦法評分就用第一張
    console.log(`試穿候選 ${k + 1}/${n}：相似度 ${score.toFixed(3)}`);
    if (!best || score > best.score) best = { jpg, score };
  }
  return best.jpg;
}

/**
 * 試穿用的衣服參考圖，順序和 tryOnItems 一樣。兩種上衣要另外處理（光用文字講，模型不理）：
 *   袖子綁在前面的：只留上面一段。下半部是綁起來的袖子，整張給的話，袖子穿到手臂上了，肚子前面還會再多一份綁帶
 *   下襬放在外面的：把上衣疊在裙子／褲子上給模型看，不然一律紮進去、把裙頭整個露出來
 */
const TIED_KEEP = 0.56;
const TIED_LENGTH = 0.75; // 裁掉後衣身往下補回這麼長，不補會被畫成短版
// 下身被上衣蓋住多少（佔下身高度）：裙子短，要多蓋一點才看得出是蓋在外面；褲子蓋住褲頭就好
const coverOf = (kind) => (kind === 'skirt' ? 0.3 : kind === 'shorts' ? 0.25 : 0.12);
const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 };
const trimmed = (buf) => sharp(buf).ensureAlpha().trim({ background: CLEAR }).png().toBuffer({ resolveWithObject: true });
/** 某個高度（0～1）那一列，從中間往兩邊連續有布料的範圍：量衣襬、褲頭多寬，兩邊的袖子不算 */
async function spanAt(png, at) {
  const { data, info } = await sharp(png).ensureAlpha().extractChannel(3).raw().toBuffer({ resolveWithObject: true });
  const y = Math.min(info.height - 1, Math.round(info.height * at)) * info.width;
  const mid = info.width >> 1;
  let l = mid, r = mid;
  while (l > 0 && data[y + l - 1] > 100) l--;
  while (r < info.width - 1 && data[y + r + 1] > 100) r++;
  return { w: r - l + 1, mid: (l + r) / 2, full: info.width };
}
export async function layerOver(topPng, lowPng, kind) {
  const top = await trimmed(topPng), low = await trimmed(lowPng);
  const hem = await spanAt(top.data, 0.9), waist = await spanAt(low.data, 0.06);
  // 袖子和衣身連在一起分不開時，衣身大約佔六成寬
  const hemW = hem.w > hem.full * 0.95 ? hem.full * 0.75 : Math.max(hem.w, hem.full * 0.35);
  const k = (hemW * 0.88) / Math.max(waist.w, low.info.width * 0.3);
  const lw = Math.max(1, Math.round(low.info.width * k)), lh = Math.max(1, Math.round(low.info.height * k));
  const skirt = await sharp(low.data).resize(lw, lh, { fit: 'fill' }).png().toBuffer();
  const over = Math.round(lh * coverOf(kind));
  const cx = Math.max(hem.mid, lw / 2);
  const W = Math.ceil(Math.max(cx - hem.mid + top.info.width, cx + lw / 2)) + 1;
  const y = Math.max(0, top.info.height - over);
  return sharp({ create: { width: W, height: Math.max(top.info.height, y + lh), channels: 4, background: CLEAR } })
    .composite([{ input: skirt, left: Math.round(cx - lw / 2), top: y }, { input: top.data, left: Math.round(cx - hem.mid), top: 0 }])
    .png().toBuffer();
}
/** 袖子綁在前面的上衣：拿掉下半部的袖子，衣身用上面乾淨的布料往下延伸 */
async function untie(png) {
  const { data, info: { width: w, height: h } } = await trimmed(png);
  const band = Math.max(1, Math.round(h * 0.16)), y = Math.max(1, Math.round(h * TIED_KEEP) - band), rest = Math.max(1, Math.round(h * TIED_LENGTH) - y);
  const top = await sharp(data).extract({ left: 0, top: 0, width: w, height: y }).png().toBuffer();
  const body = await sharp(data).extract({ left: 0, top: y, width: w, height: Math.min(band, h - y) }).resize(w, rest, { fit: 'fill' }).png().toBuffer();
  return sharp({ create: { width: w, height: y + rest, channels: 4, background: CLEAR } })
    .composite([{ input: top, left: 0, top: 0 }, { input: body, left: 0, top: y }]).png().toBuffer();
}
export async function tryOnRefs(items) {
  const list = tryOnItems(items), kinds = tryOnKinds(items);
  const refs = await Promise.all(list.map((it) => sharp(path.join(store.IMAGE_DIR, it.images.flat || it.images.cutout)).png().toBuffer()));
  const low = list.findIndex((it) => it.category === '下身');
  const out = [...refs];
  for (const [k, it] of list.entries()) {
    if (it.category !== '上衣') continue;
    if (it.tiedSleeves) out[k] = await untie(refs[k]);
    if (it.hem === '外放' && low >= 0) {
      out[k] = await layerOver(out[k], refs[low], kinds[low]);
      // 下身自己的參考圖也不給裙頭，不然模型又會把它畫出來
      const { data, info } = await trimmed(refs[low]);
      const cut = Math.round(info.height * coverOf(kinds[low]));
      out[low] = await sharp(data).extract({ left: 0, top: cut, width: info.width, height: info.height - cut }).png().toBuffer();
    }
  }
  return out;
}

async function tryOnOnce(personJpg, items, seed) {
  const garments = tryOnGarments(items);
  for (const [k, png] of (await tryOnRefs(items)).entries()) garments[k].image = png.toString('base64');
  if (!garments.length) throw Object.assign(new Error('這套沒有可以試穿的衣物'), { status: 400 });
  // 人在照片裡很小時先裁出來放大，結果再貼回原圖、臉換回原本的（見 tryon-compose.js）
  // 沒有要換下身（只試上衣、外套）：原本的褲子、裙子保留
  const keepLower = !garments.some((g) => ['bottom', 'pants', 'shorts', 'skirt', 'dress', 'pajamas'].includes(g.kind));
  const keepFeet = !garments.some((g) => ['shoes', 'socks'].includes(g.kind));
  const prep = await preparePerson(personJpg, { keepLower, keepFeet }).catch((e) => { console.warn('試穿裁切略過：', e.message); return null; });
  await startWorker();
  const call = async (person, list, mode, keep) => {
    const res = await fetch(URL_BASE + '/tryon', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ person: person.toString('base64'), garments: list, seed, mode, keep }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `試穿失敗（${res.status}）`);
    return Buffer.from(await res.arrayBuffer());
  };
  const passes = tryOnPasses(garments);
  let out = await call(prep ? prep.crop : personJpg, passes ? passes[0].map((i) => garments[i]) : garments, 'replace');
  if (passes) out = await call(out, addPass(garments, passes), 'add');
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
 * 載入只讀硬碟、不排隊；計算要用顯示卡（顯示記憶體不夠時用 CPU，一套約 10 秒），和辨識一起排隊。
 * 一次只排一套：有人按了試穿（tryOnWaiting）或畫面換了一批建議（新的 prepare），剩下的就不算了，
 * 不然按下試穿要先等前面好幾套的提示算完（以前會因此多等 30～80 秒）。
 */
let warming = null;
let prepGen = 0;
let tryOnWaiting = 0;
/** 使用者按下的試穿：等待期間背景的提示預先計算全部讓開 */
export async function withTryOnPriority(fn) {
  tryOnWaiting++;
  try { return await fn(); } finally { tryOnWaiting--; }
}
export async function prepareTryOn(itemLists) {
  if (!flattenAvailable()) return;
  const gen = ++prepGen;
  // 每一次要算的提示：[{ mode, garments: [{ kind, desc }] }]（分兩次穿的那套算兩個）
  const jobs = [];
  for (const items of itemLists) {
    const g = tryOnGarments(items);
    if (!g.length) continue;
    const passes = tryOnPasses(g);
    if (passes) jobs.push({ mode: 'replace', garments: passes[0].map((i) => g[i]) }, { mode: 'add', garments: addPass(g, passes) });
    else jobs.push({ mode: 'replace', garments: g });
  }
  const kinds = [...new Map(jobs.map((j) => [JSON.stringify(j), j])).values()].slice(0, 8);
  await startWorker();
  warming ||= fetch(URL_BASE + '/warm', { method: 'POST' }).catch(() => {});
  await warming;
  const stale = () => gen !== prepGen || tryOnWaiting > 0;
  for (const job of kinds) {
    if (stale()) return;
    await opts.serial(() => (stale() ? null : withVram({ client: 'cabine-encode', mb: 1200, waitSec: 0 }, () => fetch(URL_BASE + '/encode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tryon: [job] }) }))
      // 顯示卡忙就不先算，真的按試穿時再說
      .catch((e) => { if (e.code !== 'gpu-busy') throw e; })));
  }
}
process.on('exit', () => { warming = null; });

// ---------- 排隊 ----------
const pending = [];
let running = false;
let opts = { serial: (fn) => fn(), removeBg: null };
export function configure(o) { opts = { ...opts, ...o }; }
export function queueInfo() { return { available: flattenAvailable(), queued: pending.length + (running ? 1 : 0), ...worker }; }

/** 排進 AI 整理佇列（同一件不重複排）。 */
export async function enqueue(id) {
  if (!flattenAvailable() || pending.includes(id)) return false;
  pending.push(id);
  await store.setItemSystem(id, { flatStatus: 'pending' });
  pump();
  return true;
}

/** 畫一張商品圖（webp），不存檔。要在 serial 裡或由呼叫的人排隊 */
export async function renderFlat(it, { seed = 0, timing = {}, waitSec } = {}) {
  const png = await sharp(await fs.promises.readFile(path.join(store.IMAGE_DIR, it.images.cutout))).png().toBuffer();
  let waited = Date.now();
  // 和辨識共用顯示卡：一次只跑一件
  const out = await opts.serial(() => { timing.waited = Date.now() - waited; return flattenImage(png, it.category, { subcategory: it.subcategory, sleeve: it.sleeve, tiedSleeves: it.tiedSleeves, noun: describeForTryOn(it), texture: textureOf(it), plain: it.pattern === '素色' && !twoToneOf(it) && !it.tiedSleeves, seed, removeBg: opts.removeBg, timing, waitSec }); });
  // 鞋子、包包的照片常是暗處拍的舊東西，色調不可信；叫「白」的就該是白的
  const tintOk = it.pattern === '素色' && !twoToneOf(it) && !['鞋子', '包包', '配件'].includes(it.category) && it.colors?.[0]?.name !== '白';
  const tinted = tintOk ? await matchTint(out, png).catch(() => out) : out;
  return sharp(tinted).resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 90, alphaQuality: 90 }).toBuffer();
}

/** 要用大量記憶體之前：電腦剩不多的話，請試穿程式先放掉手上約 8GB 的文字模型（下次要用再載入，幾秒） */
export async function makeRoom(need) {
  if (proc) await fetch(URL_BASE + '/free', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(need ? { need } : {}), signal: AbortSignal.timeout(10e3) }).catch(() => {});
}

/** 問文字模型一句話（約 15 秒：每次開一個獨立程式，答完就關）；放不下、逾時就丟出錯誤 */
export const ask = (system, text) => withVram({ client: 'cabine-ask', mb: 8300, minMb: 7600, waitSec: 25 }, () => askNow(system, text));
async function askNow(system, text) {
  // 試穿程式手上也有一份同樣的文字模型（約 8GB），先請它放掉，不然記憶體可能不夠
  await makeRoom();
  return new Promise((resolve, reject) => {
    const t = Date.now();
    const p = spawn(PY, [path.join(ROOT, 'flatten', 'ask.py')], { cwd: ROOT, env: { ...process.env, FLATTEN_MODEL_DIR: MODEL_DIR, PYTHONIOENCODING: 'utf-8' }, windowsHide: true });
    unthrottle(p.pid);
    let out = '';
    p.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    p.stderr.resume();
    const timer = setTimeout(() => p.kill(), 90e3);
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => {
      clearTimeout(timer);
      let j = null;
      try { j = JSON.parse(out.trim().split('\n').at(-1)); } catch { /* 當掉或逾時 */ }
      if (typeof j?.answer !== 'string') return reject(new Error(j?.error || `文字模型結束（${code}）`));
      console.log(`聽懂一句話（${((Date.now() - t) / 1000).toFixed(1)} 秒）：${j.answer.replace(/\s+/g, ' ')}`);
      resolve(j.answer);
    });
    p.stdin.on('error', () => {});
    p.stdin.end(JSON.stringify({ system, text }));
  });
}

/** 等這件的商品圖畫完（或失敗） */
export async function settled(id, ms = 180e3) {
  for (const end = Date.now() + ms; Date.now() < end && store.getItem(id)?.flatStatus === 'pending';) await new Promise((r) => setTimeout(r, 400));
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
      // 第一次用固定種子；重新整理時換一個，才會得到不同的結果
      const seed = it.images?.flat ? Date.now() % 100000 : 0;
      const timing = {};
      const webp = await renderFlat(it, { seed, timing, waitSec: 10 });
      const waited = timing.waited || 0;
      await store.setItemImage(id, 'flat', webp);
      await store.setItemSystem(id, { flatStatus: 'done' });
      const sec = (ms) => (ms / 1000).toFixed(1);
      console.log(`AI 整理完成：${it.name}（${sec(Date.now() - t)} 秒：排隊 ${sec(waited)}、生成 ${sec(timing.gen)}、去背 ${sec(timing.bg)}、其他 ${sec(Date.now() - t - waited - timing.gen - timing.bg)}）`);
    } catch (e) {
      if (e.code === 'gpu-busy') {
        // 背景工作不急：排回去，一分鐘後再試（不占著排隊）
        if (!pending.includes(id)) pending.push(id);
        await new Promise((ok) => setTimeout(ok, 60e3));
        continue;
      }
      console.warn(`AI 整理失敗：${it.name}：${e.message}`);
      await store.setItemSystem(id, { flatStatus: 'failed' });
    }
  }
  running = false;
}
