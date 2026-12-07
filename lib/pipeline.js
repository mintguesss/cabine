// 辨識流程：照片 → 找出衣物 → 逐件去背、校正光線色偏、辨識屬性。
// 兩種引擎：
//   local  全部用本機免費模型（需要約 3GB 模型檔；有顯示卡會快很多）
//   claude Claude Haiku 5.5 負責找衣物和寫屬性，本機只做去背和量色（雲端主機也跑得動）
import sharp from 'sharp';
import { estimateColorCast, applyColorCast, autoUpright, normalizeImage } from './image.js';
import { measureColors, PALETTE } from './colors.js';
import { newId } from './store.js';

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

async function finishItem({ photo, item, attrs, role, flags = [] }) {
  const { createSegmenter } = await local.segment();
  photo.segmenter ||= createSegmenter(photo.norm, photo.parse, photo.hasPerson);
  const c = await photo.segmenter.cutout(item);
  const cutoutPng = await autoUpright(await applyColorCast(c.cutoutPng, photo.cast), attrs?.category || item.category);

  let finalAttrs = attrs;
  if (!finalAttrs) {
    const { describeItem } = await local.describe();
    const { vec, ...d } = await describeItem({ cutoutPng, category: item.category, detVec: item.vec });
    finalAttrs = d;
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
  temps.set(tempId, { files: { cutout, thumb, context: c.contextJpeg }, attrs: finalAttrs, box: item.box, expires: Date.now() + TTL });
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
export async function analyzePhoto(norm, { engine, emit }) {
  const imageId = newId();
  const cast = await estimateColorCast(norm.buf);
  const photo = { norm, parse: [], hasPerson: false, cast, expires: Date.now() + TTL };
  photos.set(imageId, photo);
  emit({ type: 'stage', stage: 'detect', text: engine === 'claude' ? 'Claude 正在看照片…' : '正在找出照片裡的衣物…' });

  let found; // [{ item: {box, category, vec?}, attrs?, role }]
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
  } else {
    const { detectLocal } = await local.detect();
    const det = await detectLocal(norm);
    photo.parse = det.parse;
    photo.hasPerson = det.hasPerson;
    const roles = guessRoles(det.items, det.hasPerson);
    found = det.items.map((it, k) => ({ item: it, role: roles[k] }));
  }

  emit({
    type: 'detected', imageId, width: norm.width, height: norm.height,
    boxes: found.map((f) => ({ box: f.item.box, category: f.item.category, role: f.role })),
  });
  if (!found.length) { emit({ type: 'done', imageId, count: 0 }); return; }

  emit({ type: 'stage', stage: 'cutout', text: `找到 ${found.length} 件，逐件去背與辨識中…` });
  for (const [index, f] of found.entries()) {
    try {
      const out = await finishItem({ photo, item: f.item, attrs: f.attrs, role: f.role });
      emit({ type: 'item', index, imageId, ...out });
    } catch (err) {
      console.error(err);
      emit({ type: 'item-error', index, message: '這件處理失敗：' + err.message });
    }
  }
  emit({ type: 'done', imageId, count: found.length });
}

/** 手動框選一塊重新辨識（AI 漏掉或框錯時）。 */
export async function analyzeRegion({ imageId, box, category = null, engine }) {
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
  return finishItem({ photo, item, attrs: null, role: '主要' });
}

/**
 * 重新處理已經存進衣櫃的衣物：用當初的原始照片（context）重新找、去背、校正光線、辨識。
 * 去背或辨識的程式改進後，舊衣物也能套用（例如 logo 被挖掉的洞、品項判錯）。只用本機引擎。
 * @returns {{ files: { cutout, thumb, context }, attrs }}
 */
export async function reprocessItem(contextBuf, category) {
  const norm = await normalizeImage(contextBuf);
  const photo = { norm, parse: [], hasPerson: false, cast: await estimateColorCast(norm.buf), expires: Date.now() + TTL };
  const { detectLocal } = await local.detect();
  const det = await detectLocal(norm);
  photo.parse = det.parse;
  photo.hasPerson = det.hasPerson;
  // 原始照片就是以這件為中心裁的：同類別、大、靠近中間的那個
  const W = norm.width, H = norm.height;
  const score = (it) => {
    const cx = (it.box.x1 + it.box.x2) / 2 / W - 0.5, cy = (it.box.y1 + it.box.y2) / 2 / H - 0.5;
    return area(it.box) / (W * H) + (it.category === category ? 1 : 0) - Math.hypot(cx, cy);
  };
  const best = det.items.filter((i) => i.category !== '配件' || category === '配件').sort((a, b) => score(b) - score(a))[0]
    || { box: { x1: 0, y1: 0, x2: W, y2: H }, category };
  const out = await finishItem({ photo, item: best, attrs: null, role: '主要' });
  const t = temps.get(out.tempId);
  temps.delete(out.tempId);
  photos.delete(photo);
  return { files: t.files, attrs: t.attrs };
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
