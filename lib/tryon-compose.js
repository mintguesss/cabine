// 試穿的前後處理（需要本機辨識模型裡的衣物解析 SegFormer）：
//   1. 全身照裡的人常常只佔一小塊：先把人裁出來，讓模型用整張解析度畫這個人（臉和衣服細節清楚很多）。
//   2. 結果貼回原圖，只換人和周圍一圈，其他背景保持原本的像素。
//   3. 臉（和頭髮、墨鏡）貼回原照片的：模型重畫的臉常常會變成另一個人。
//      位置對不上（模型把頭移了）就不貼，避免疊出兩張臉。
import sharp from 'sharp';
import { maskOps } from './morph.js';

const LOCAL = process.env.LOCAL_ENGINE !== 'off';
const HEAD_ALL = ['Face', 'Sunglasses', 'Hair', 'Hat'];
const HEAD_FACE = ['Face', 'Sunglasses'];
const CLOTHES = ['Upper-clothes', 'Pants', 'Skirt', 'Dress', 'Scarf', 'Belt'];

async function smudge(jpg, mask, w, h) {
  const r = Math.max(2, Math.round(h * 0.01));
  const m = await grow(mask, w, h, r);
  const orig = await sharp(jpg).removeAlpha().raw().toBuffer();
  const blurred = await sharp(jpg).blur(Math.max(8, h * 0.03)).modulate({ saturation: 0.3 }).removeAlpha().raw().toBuffer();
  const out = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const a = m[i] / 255;
    for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round(orig[i * 3 + c] * (1 - a) + (blurred[i * 3 + c] * 0.4 + 128 * 0.6) * a);
  }
  return sharp(out, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
}

async function parseMasks(buf) {
  const { getParser, toRawImage } = await import('./local/models.js');
  const parts = await (await getParser())(await toRawImage(buf));
  const { width: w, height: h } = parts[0].mask;
  const pick = (test) => {
    const m = new Uint8Array(w * h);
    for (const p of parts) {
      if (!test(p.label)) continue;
      const d = p.mask.data;
      for (let i = 0; i < d.length; i++) if (d[i]) m[i] = 255;
    }
    return m;
  };
  return { w, h, pick };
}

const raw1 = (m, w, h) => sharp(Buffer.from(m.buffer, m.byteOffset, m.length), { raw: { width: w, height: h, channels: 1 } });
const toU8 = (b) => new Uint8Array(b.buffer, b.byteOffset, b.length);
async function grow(m, w, h, r) {
  const { grow: G } = await maskOps();
  const g = toU8(await raw1(m, w, h)[G](Math.max(1, r)).extractChannel(0).raw().toBuffer());
  return toU8(await raw1(g, w, h).blur(Math.max(0.5, r / 2)).extractChannel(0).raw().toBuffer());
}
async function feather(m, w, h, r) {
  const { shrink: S } = await maskOps();
  const g = toU8(await raw1(m, w, h)[S](Math.max(1, Math.round(r / 2))).extractChannel(0).raw().toBuffer());
  return toU8(await raw1(g, w, h).blur(Math.max(0.5, r / 2)).extractChannel(0).raw().toBuffer());
}

function bbox(m, w, h) {
  let x1 = w, y1 = h, x2 = -1, y2 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!m[y * w + x]) continue;
    if (x < x1) x1 = x; if (x > x2) x2 = x;
    if (y < y1) y1 = y; if (y > y2) y2 = y;
  }
  return x2 < 0 ? null : { x1, y1, x2, y2 };
}

function iou(a, b) {
  let inter = 0, uni = 0;
  for (let i = 0; i < a.length; i++) { const p = a[i] > 127, q = b[i] > 127; if (p && q) inter++; if (p || q) uni++; }
  return uni ? inter / uni : 0;
}

/**
 * 找出照片裡的人並決定裁切範圍。找不到人、或人本來就佔滿畫面時回傳 null（整張送去試穿）。
 * @returns {{ crop: Buffer, region: {left, top, width, height}, person: Uint8Array, head: Uint8Array, face: Uint8Array } | null}
 */
export async function preparePerson(personJpg) {
  if (!LOCAL) return null;
  const { width: W, height: H } = await sharp(personJpg).metadata();
  const { w, h, pick } = await parseMasks(personJpg);
  if (w !== W || h !== H) return null;
  const person = pick((l) => l !== 'Background');
  const b = bbox(person, w, h);
  if (!b) return null;
  const bw = b.x2 - b.x1 + 1, bh = b.y2 - b.y1 + 1;
  // 上下留一點空間，左右留給外套、包包；寬高比至少 2:3，不然模型會把人畫得太擠
  let top = b.y1 - bh * 0.07, bottom = b.y2 + bh * 0.05;
  let left = b.x1 - bw * 0.25, right = b.x2 + bw * 0.25;
  const minW = (bottom - top) * 0.66;
  if (right - left < minW) { const c = (left + right) / 2; left = c - minW / 2; right = c + minW / 2; }
  left = Math.max(0, Math.floor(left)); top = Math.max(0, Math.floor(top));
  right = Math.min(W, Math.ceil(right)); bottom = Math.min(H, Math.ceil(bottom));
  const region = { left, top, width: right - left, height: bottom - top };
  if (region.width * region.height > W * H * 0.8) return null; // 人已經佔滿畫面，裁了沒差
  const cropMask = (m) => {
    const out = new Uint8Array(region.width * region.height);
    for (let y = 0; y < region.height; y++) out.set(m.subarray((y + top) * w + left, (y + top) * w + left + region.width), y * region.width);
    return out;
  };
  // 原本的衣服先抹成模糊的一片：模型看不到原本的印花、條紋，就不會把它們留在新衣服上
  const clothes = cropMask(pick((l) => CLOTHES.includes(l)));
  let crop = await sharp(personJpg).extract(region).jpeg({ quality: 95 }).toBuffer();
  if (process.env.TRYON_MASK !== 'off') crop = await smudge(crop, clothes, region.width, region.height);
  return {
    crop, region,
    person: cropMask(person),
    head: cropMask(pick((l) => HEAD_ALL.includes(l))),
    face: cropMask(pick((l) => HEAD_FACE.includes(l))),
  };
}

/**
 * 試穿結果貼回原圖。keepHair=false（試戴帽子時）只貼臉、不貼頭髮。
 * 回傳 { jpeg, facePasted }。
 */
export async function composeTryOn(personJpg, prep, resultBuf, { keepHair = true } = {}) {
  const { region } = prep;
  const rw = region.width, rh = region.height;
  const result = await sharp(resultBuf).resize(rw, rh, { fit: 'fill' }).removeAlpha().jpeg({ quality: 95 }).toBuffer();
  const { pick } = await parseMasks(result);
  const newPerson = pick((l) => l !== 'Background');
  const newFace = pick((l) => HEAD_FACE.includes(l));

  // 換掉的範圍：原本的人和新的人（外套可能變長、變寬）再放寬一圈並柔化邊緣
  const both = new Uint8Array(rw * rh);
  for (let i = 0; i < both.length; i++) both[i] = prep.person[i] || newPerson[i] ? 255 : 0;
  const r = Math.max(3, Math.round(rh * 0.02));
  const swap = await grow(both, rw, rh, r);

  // 臉：新舊位置重疊夠多才貼回原本的
  const faceIoU = iou(prep.face, newFace);
  const facePasted = faceIoU >= 0.5;
  const headSrc = keepHair ? prep.head : prep.face;
  const head = facePasted ? await feather(headSrc, rw, rh, Math.max(2, Math.round(rh * 0.006))) : null;

  const orig = await sharp(personJpg).extract(region).removeAlpha().raw().toBuffer();
  const gen = await sharp(result).removeAlpha().raw().toBuffer();
  const out = Buffer.alloc(rw * rh * 3);
  for (let i = 0; i < rw * rh; i++) {
    const a = swap[i] / 255;
    const k = head ? head[i] / 255 : 0;
    for (let c = 0; c < 3; c++) {
      const v = orig[i * 3 + c] * (1 - a) + gen[i * 3 + c] * a;
      out[i * 3 + c] = Math.round(v * (1 - k) + orig[i * 3 + c] * k);
    }
  }
  const patch = await sharp(out, { raw: { width: rw, height: rh, channels: 3 } }).png().toBuffer();
  const jpeg = await sharp(personJpg).composite([{ input: patch, left: region.left, top: region.top }]).jpeg({ quality: 90 }).toBuffer();
  return { jpeg, facePasted, faceIoU: +faceIoU.toFixed(2) };
}

// 試穿結果和衣服像不像：用衣物解析找出結果裡上衣、褲子的位置，和衣服的商品圖比 SigLIP 向量（越大越像）
const PART_OF = { top: 'Upper-clothes', thermal: 'Upper-clothes', open_shirt: 'Upper-clothes', outer: 'Upper-clothes', pants: 'Pants', skirt: 'Skirt', dress: 'Dress' };
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
/**
 * @param resultJpg 試穿結果
 * @param garments [{ kind, image: base64 PNG }]
 * @returns 平均相似度；認不出任何部位時回傳 null
 */
export async function scoreTryOn(resultJpg, garments) {
  if (!LOCAL) return null;
  const { embedImageBuffer } = await import('./local/siglip.js');
  const { w, h, pick } = await parseMasks(resultJpg);
  const img = await sharp(resultJpg).resize(w, h, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  const crops = new Map();
  const scores = [];
  for (const g of garments) {
    const label = PART_OF[g.kind];
    if (!label || !g.image) continue;
    if (!crops.has(label)) {
      const m = pick((l) => l === label);
      const b = bbox(m, w, h);
      if (!b || (b.x2 - b.x1) * (b.y2 - b.y1) < w * h * 0.004) { crops.set(label, null); continue; }
      // 只留這個部位，其他塗白（和商品圖一樣是白底）
      const bw = b.x2 - b.x1 + 1, bh = b.y2 - b.y1 + 1;
      const out = Buffer.alloc(bw * bh * 3, 255);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
        const i = (b.y1 + y) * w + b.x1 + x;
        if (m[i]) for (let c = 0; c < 3; c++) out[(y * bw + x) * 3 + c] = img[i * 3 + c];
      }
      const png = await sharp(out, { raw: { width: bw, height: bh, channels: 3 } }).png().toBuffer();
      crops.set(label, await embedImageBuffer(png));
    }
    const v = crops.get(label);
    if (v) scores.push(dot(v, await embedImageBuffer(Buffer.from(g.image, 'base64'))));
  }
  return scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
}
