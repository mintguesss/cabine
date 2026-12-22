// 辨識流程：照片 → 找出衣物 → 逐件去背、校正光線色偏、辨識屬性。
// 兩種引擎：
//   local  全部用本機免費模型（需要約 3GB 模型檔；有顯示卡會快很多）
//   claude Claude Haiku 5.5 負責找衣物和寫屬性，本機只做去背和量色（雲端主機也跑得動）
import sharp from 'sharp';
import { estimateColorCast, applyColorCast, autoUpright, normalizeImage } from './image.js';
import { measureColors, PALETTE } from './colors.js';
import { newId } from './store.js';

/** 名稱＝顏色＋花紋＋品項（和本機辨識取名的方式一樣） */
export const nameOf = (a) => `${a.colors?.[0]?.name || ''}${a.pattern && a.pattern !== '素色' && !(a.subcategory || '').includes(a.pattern) ? a.pattern : ''}${a.subcategory || ''}`;

const TTL = 30 * 60 * 1000;
const photos = new Map(); // imageId → { norm, parse, hasPerson, cast, expires }
const temps = new Map();  // tempId → { files: { cutout, thumb, context }, attrs, box, expires }

function sweep() {
  const now = Date.now();
  for (const m of [photos, temps]) for (const [k, v] of m) if (v.expires < now) m.delete(k);
}
setInterval(sweep, 60 * 1000).unref();

export const getTemp = (id) => temps.get(id);
export const dropTemp = (id) => temps.delete(id);

const area = (b) => Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1);
function inter(a, b) {
  return area({ x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), x2: Math.min(a.x2, b.x2), y2: Math.min(a.y2, b.y2) });
}

// 延遲載入：雲端只用 Claude 時不必載入本機偵測模型
const local = {
  detect: () => import('./local/detect.js'),
  segment: () => import('./local/segment.js'),
  describe: () => import('./local/describe.js'),
  models: () => import('./local/models.js'),
};

/** 本機引擎沒有「背景／主要」的概念：用大小和位置推測哪些是順便入鏡的。 */
function guessRoles(items, hasPerson) {
  const main = items.filter((i) => i.category !== '配件').reduce((a, b) => (area(b.box) > area(a?.box || { x1: 0, y1: 0, x2: 0, y2: 0 }) ? b : a), null);
  return items.map((i) => {
    if (hasPerson || !main || i === main || i.category === '配件') return '主要';
    const small = area(i.box) < area(main.box) * 0.2;
    const apart = inter(i.box, main.box) / (area(i.box) || 1) < 0.1;
    return small && apart ? '背景' : '主要';
  });
}

/**
 * 上衣是不是放在下身外面：同一個人身上，上衣的框壓進下身的框夠多就是（實測外放 0.37 以上，紮進去的最多 0.21）。
 * 只在確定時回 '外放'；看不出來回 null，不亂猜。
 */
const HEM_OVER = 0.35;
export function hemOf(item, items) {
  if (item.category !== '上衣') return null;
  if (item.tiedSleeves) return '外放';
  const cx = (b) => (b.x1 + b.x2) / 2;
  const low = items.find((i) => i.category === '下身' && (i.figure ?? null) === (item.figure ?? null) && cx(i.box) > item.box.x1 && cx(i.box) < item.box.x2);
  if (!low || low.box.y1 <= item.box.y1 || low.box.y2 <= item.box.y2) return null;
  return (item.box.y2 - low.box.y1) / (low.box.y2 - low.box.y1) >= HEM_OVER ? '外放' : null;
}

async function finishItem({ photo, item, attrs, role, flags = [], recall = null, keepCategory = false }) {
  const { createSegmenter } = await local.segment();
  photo.segmenter ||= createSegmenter(photo.norm, photo.parse, photo.hasPerson);
  const c = await photo.segmenter.cutout(item);
  // 橫躺平拍的褲子才轉正：穿在身上的本來就是正的；裙子本來就比較寬，轉了反而變橫的
  const colored = await applyColorCast(c.cutoutPng, photo.cast);
  const skirt = /裙/.test(attrs?.subcategory || item.sub?.zh || '');
  const cutoutPng = photo.hasPerson || skirt ? colored : await autoUpright(colored, attrs?.category || item.category);

  let finalAttrs = attrs;
  let itemVec = null;
  if (!finalAttrs) {
    const { describeItem } = await local.describe();
    const { vec, ...d } = await describeItem({ cutoutPng, category: item.category, detVec: item.vec, tiedSleeves: !!item.tiedSleeves });
    finalAttrs = d;
    itemVec = vec;
    // 袖子綁在前面（偵測時從形狀看出來的）：SigLIP 會判成無袖，其實是長袖
    if (item.tiedSleeves) {
      if (d.sleeve === '無袖') finalAttrs.warmth = Math.min(5, (d.warmth || 1) + 1);
      finalAttrs.sleeve = '長袖';
      finalAttrs.tiedSleeves = true;
    }
    if (photo.hasPerson && ['上衣', '洋裝連身'].includes(d.category)) {
      const { necklineFromContext } = await local.describe();
      const neck = await necklineFromContext(c.contextJpeg).catch(() => null);
      if (neck) finalAttrs.neckline = neck;
    }
    // 領型看不出來時從款式推：袖子能解下來綁在前面的，領口是平口加肩帶；品項叫露肩的就是一字領。
    // 沒填的話試穿會畫成圓領
    if (d.category === '上衣' && !/高領/.test(d.subcategory || '')) {
      if (item.tiedSleeves) finalAttrs.neckline = '平口';
      else if (!finalAttrs.neckline && /露肩/.test(d.subcategory || '')) finalAttrs.neckline = '一字領';
    }
    if (d.category === '上衣' && item.hem) finalAttrs.hem = item.hem;
    // 這件以前改過：把使用者的修正套回來（重傳、重新辨識都一樣）
    const fixes = recall ? recall(vec, d.category) : {};
    if (keepCategory && fixes.category && fixes.category !== d.category) for (const k of Object.keys(fixes)) delete fixes[k];
    if (Object.keys(fixes).length) {
      if ((fixes.subcategory || fixes.colors) && finalAttrs.name) finalAttrs.name = nameOf({ ...finalAttrs, ...fixes });
      finalAttrs = { ...finalAttrs, ...fixes };
      flags = [...flags, '認得這件：已套用你之前的修改'];
    }
  } else {
    // Claude 給色名；色碼用實際量到的（同名的色塊），量不到就用色票
    const measured = await measureColors(cutoutPng);
    finalAttrs = {
      ...finalAttrs,
      colors: finalAttrs.colors.map((col) => ({ ...col, hex: measured.find((m) => m.name === col.name)?.hex || PALETTE[col.name] })),
    };
  }

  const [cutout, thumb] = await Promise.all([
    sharp(cutoutPng).webp({ quality: 88, alphaQuality: 90 }).toBuffer(),
    sharp(cutoutPng).resize(480, 480, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82, alphaQuality: 85 }).toBuffer(),
  ]);
  const tempId = newId();
  const allFlags = [...flags, ...c.flags];
  if (role === '背景') allFlags.unshift('看起來是順便入鏡的，預設不加入');
  if (role === '被遮住') allFlags.unshift('大半被遮住，建議單獨重拍');
  // source：完整的原始照片（工作解析度），之後「重新辨識」用它全解析度重跑，再用 box 找回是哪一件
  temps.set(tempId, { files: { cutout, thumb, context: c.contextJpeg, source: photo.norm.buf }, attrs: finalAttrs, vec: itemVec, box: item.box, expires: Date.now() + TTL });
  return {
    tempId,
    box: item.box,
    role,
    selected: role === '主要' && !c.flags.some((f) => f.includes('幾乎沒有東西')),
    flags: allFlags,
    attrs: finalAttrs,
  };
}

/**
 * 分析一張照片，過程中透過 emit 回報進度。
 * @param norm normalizeImage 的結果
 * @param {{ engine: 'local'|'claude', emit: Function, source?: object }} opt
 */
export async function analyzePhoto(norm, { engine, emit, recall = null }) {
  const imageId = newId();
  const cast = await estimateColorCast(norm.buf);
  const photo = { norm, parse: [], hasPerson: false, cast, expires: Date.now() + TTL };
  photos.set(imageId, photo);
  emit({ type: 'stage', stage: 'detect', text: engine === 'claude' ? 'Claude 正在看照片…' : '正在找出照片裡的衣物…' });

  let found; // [{ item: {box, category, vec?}, attrs?, role }]
  let worn = false; // 衣服是穿在一起的（人或人台身上）
  if (engine === 'claude') {
    const { analyzeWithClaude } = await import('./claude.js');
    const r = await analyzeWithClaude(norm);
    emit({ type: 'cost', ...r.cost });
    if (r.items.some((i) => i.wornByPerson)) {
      // 穿在身上：需要衣物解析遮罩，去背才不會連手臂一起切
      const { getParser, toRawImage } = await local.models();
      photo.parse = await (await getParser())(await toRawImage(norm.buf));
      photo.hasPerson = true;
    }
    found = r.items.map((i) => ({ item: { box: i.box, category: i.attrs.category }, attrs: i.attrs, role: i.role }));
    worn = r.items.some((i) => i.wornByPerson);
    if (worn) for (const f of found) { const hem = hemOf(f.item, found.map((x) => x.item)); if (hem) f.attrs.hem = hem; }
  } else {
    const { detectLocal } = await local.detect();
    const det = await detectLocal(norm);
    photo.parse = det.parse;
    photo.hasPerson = det.hasPerson;
    worn = det.worn ?? det.hasPerson;
    const roles = guessRoles(det.items, det.hasPerson);
    found = det.items.map((it, k) => ({ item: { ...it, hem: worn ? hemOf(it, det.items) : null }, role: roles[k] }));
  }

  emit({
    type: 'detected', imageId, width: norm.width, height: norm.height, worn,
    boxes: found.map((f) => ({ box: f.item.box, category: f.item.category, role: f.role, ...(f.item.figure != null && { figure: f.item.figure }) })),
  });
  if (!found.length) { emit({ type: 'done', imageId, count: 0 }); return; }

  emit({ type: 'stage', stage: 'cutout', text: `找到 ${found.length} 件，逐件去背與辨識中…` });
  for (const [index, f] of found.entries()) {
    try {
      const out = await finishItem({ photo, item: f.item, attrs: f.attrs, role: f.role, recall });
      emit({ type: 'item', index, imageId, ...out });
    } catch (err) {
      console.error(err);
      emit({ type: 'item-error', index, message: '這件處理失敗：' + err.message });
    }
  }
  emit({ type: 'done', imageId, count: found.length });
}

/** 手動框選一塊重新辨識（AI 漏掉或框錯時）。 */
export async function analyzeRegion({ imageId, box, category = null, engine, recall = null }) {
  const photo = photos.get(imageId);
  if (!photo) throw Object.assign(new Error('照片已過期，請重新上傳'), { status: 410 });
  photo.expires = Date.now() + TTL;
  let item = { box, category };
  if (!category || engine !== 'claude') {
    const { classifyBox } = await local.detect();
    const r = await classifyBox(photo.norm, box);
    const best = Object.entries(r.byCat).sort((a, b) => b[1] - a[1])[0];
    item = { box, category: category || best[0], vec: r.vec };
  }
  return finishItem({ photo, item, attrs: null, role: '主要', recall });
}

/**
 * 重新處理已經存進衣櫃的衣物：重新找、去背、校正光線、辨識。只用本機引擎。
 *   有完整原圖（source＋srcBox，之後上傳的衣物都有）：用原圖全解析度重跑，挑和當初那個框最重疊的
 *   只有裁切過的小圖（context，舊衣物）：挑大、靠近中間的
 * hint：使用者說這件「其實是」哪一類。上衣、下身＝和下身／上衣是分開的兩件（照顏色硬拆）；
 *   洋裝連身＝一整件（上下合回一件）；其他類別只影響挑哪一件。沒給就交給 AI 判斷
 * @returns {{ files: { cutout, thumb, context }, attrs }}
 */
export async function reprocessItem(buf, { category, srcBox = null, hint = null, recall = null } = {}) {
  const norm = await normalizeImage(buf);
  const photo = { norm, parse: [], hasPerson: false, cast: await estimateColorCast(norm.buf), expires: Date.now() + TTL };
  const { detectLocal, classifyBox } = await local.detect();
  const split = hint === '洋裝連身' ? 'never' : hint === '上衣' || hint === '下身' ? 'force' : undefined;
  const det = await detectLocal(norm, { split });
  photo.parse = det.parse;
  photo.hasPerson = det.hasPerson;
  const want = hint || category;
  const iou = (a, b) => { const i = inter(a, b); return i / (area(a) + area(b) - i || 1); };
  const score = (it) => {
    // 使用者指定的類別最優先；沒指定時舊類別只是參考（舊類別可能就是錯的）
    const cat = it.category === want ? (hint ? 3 : 0.5) : !hint && category === '洋裝連身' && it.category === '上衣' ? 0.25 : 0;
    if (srcBox) return cat + 2 * iou(it.box, srcBox) + inter(it.box, srcBox) / (area(it.box) || 1) * 0.3;
    const cx = (it.box.x1 + it.box.x2) / 2 - 0.5, cy = (it.box.y1 + it.box.y2) / 2 - 0.5;
    return cat + area(it.box) - Math.hypot(cx, cy);
  };
  const pool = det.items.filter((i) => i.category !== '配件' || want === '配件');
  let best = pool.sort((a, b) => score(b) - score(a))[0];
  // 指定了類別但偵測完全沒找到那一類：照那個框（或整張）直接當成那一類
  if (hint && best?.category !== hint) {
    const box = srcBox || best?.box || { x1: 0, y1: 0, x2: 1, y2: 1 };
    const r = await classifyBox(norm, box);
    const sub = [r.ranked, r.alt?.ranked || []].flat().filter((x) => !x.negative && x.category === hint).sort((x, y) => y.p - x.p)[0];
    best = { box, category: hint, sub, vec: r.vec, sources: ['hint'] };
  }
  best ||= { box: srcBox || { x1: 0, y1: 0, x2: 1, y2: 1 }, category };
  if (det.worn ?? det.hasPerson) best = { ...best, hem: hemOf(best, det.items) };
  const out = await finishItem({ photo, item: best, attrs: null, role: '主要', recall, keepCategory: !!hint });
  const t = temps.get(out.tempId);
  temps.delete(out.tempId);
  photos.delete(photo);
  return { files: t.files, attrs: t.attrs, vec: t.vec, box: best.box };
}

/** 檢查本機引擎能不能用（模型檔是否在、目前用哪個裝置）。 */
export async function localStatus() {
  try {
    const m = await local.models();
    return { available: true, devices: m.deviceInfo() };
  } catch (e) {
    return { available: false, error: e.message };
  }
}
