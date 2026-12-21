// 去背：BiRefNet 整張圖算一次前景遮罩，每件衣物裁自己的框來用。
//   - 穿在身上的衣物：再和衣物解析的遮罩取交集，避免把手臂、臉、別件衣服一起切下來
//   - 很小的東西（太陽眼鏡、皮帶）：整張圖的遮罩解析度不夠，改對裁切圖單獨跑一次
//   - SAM2 依框找出「這一件」的範圍：BiRefNet 邊緣細但會把黏在旁邊的床單、袋子一起當前景；
//     SAM2 物件分得清楚但邊緣粗、印花處會破洞。所以用 SAM2（補洞、稍微放寬）當柵欄，裡面用 BiRefNet 的細邊
//   - 連通區塊分析：只留主要落在框內的區塊，把混進框裡的隔壁物品濾掉
import { maskOps } from '../morph.js';
import sharp from 'sharp';
import { getBgRemover, getSam2, toRawImage, SAM2_ENABLED } from './models.js';

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const area = (b) => Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1);

function padBox(box, pad) {
  const p = Math.max(box.x2 - box.x1, box.y2 - box.y1) * pad;
  return { x1: clamp01(box.x1 - p), y1: clamp01(box.y1 - p), x2: clamp01(box.x2 + p), y2: clamp01(box.y2 + p) };
}

// 每個類別在衣物解析裡對應哪些標籤
const PARSE_FOR = {
  上衣: ['Upper-clothes'], 外套: ['Upper-clothes'], 下身: ['Pants', 'Skirt'],
  洋裝連身: ['Dress', 'Upper-clothes', 'Skirt', 'Pants'], 鞋子: ['Left-shoe', 'Right-shoe'], 包包: ['Bag'],
  配件: ['Hat', 'Sunglasses', 'Belt', 'Scarf'],
};
const BODY = ['Face', 'Hair', 'Left-arm', 'Right-arm', 'Left-leg', 'Right-leg'];

/** RGBA 或單通道 RawImage → 指定尺寸的單通道 Uint8Array。 */
async function toAlpha(raw, w, h) {
  const ch = raw.channels;
  let src = raw.data;
  if (ch === 4) { src = new Uint8Array(raw.width * raw.height); for (let i = 0; i < src.length; i++) src[i] = raw.data[i * 4 + 3]; }
  if (raw.width === w && raw.height === h) return Uint8Array.from(src);
  const out = await sharp(Buffer.from(src.buffer, src.byteOffset, src.length), { raw: { width: raw.width, height: raw.height, channels: 1 } })
    .resize(w, h, { fit: 'fill' }).extractChannel(0).raw().toBuffer();
  return new Uint8Array(out.buffer, out.byteOffset, out.length);
}

function unionMasks(masks, n) {
  const out = new Uint8Array(n);
  for (const m of masks) for (let i = 0; i < n; i++) if (m[i] > out[i]) out[i] = m[i];
  return out;
}

/** 單通道遮罩膨脹 + 模糊（衣物解析的邊緣比較粗，稍微放寬再和精細的去背遮罩取交集）。 */
async function soften(mask, w, h, grow) {
  const { grow: G } = await maskOps();
  const out = await sharp(Buffer.from(mask.buffer, mask.byteOffset, mask.length), { raw: { width: w, height: h, channels: 1 } })
    [G](Math.max(1, grow)).blur(Math.max(0.5, grow / 2)).extractChannel(0).raw().toBuffer();
  return new Uint8Array(out.buffer, out.byteOffset, out.length);
}

/** 填補遮罩內部的洞（從邊框往內灌水，灌不到的背景就是洞）。 */
function fillHoles(bin, w, h) {
  const seen = new Uint8Array(w * h);
  const q = new Int32Array(w * h);
  let qh = 0, qt = 0;
  const push = (i) => { if (!bin[i] && !seen[i]) { seen[i] = 1; q[qt++] = i; } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (qh < qt) {
    const p = q[qh++], x = p % w;
    if (x > 0) push(p - 1); if (x < w - 1) push(p + 1);
    if (p >= w) push(p - w); if (p < w * (h - 1)) push(p + w);
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = seen[i] ? 0 : 255;
  return out;
}

/** 把遮罩裡被前景整圈包住、面積小於前景 maxShare 的洞填滿（直接改 alpha）。 */
function fillSmallHoles(alpha, w, h, maxShare) {
  const n = w * h;
  let fg = 0;
  for (let i = 0; i < n; i++) if (alpha[i] > 128) fg++;
  if (!fg) return 0;
  const label = new Int32Array(n); // 0 = 還沒看過；-1 = 連到邊框的背景
  const stack = new Int32Array(n);
  let filled = 0;
  for (let s0 = 0; s0 < n; s0++) {
    if (alpha[s0] > 128 || label[s0]) continue;
    // 找出這一塊背景，順便看有沒有碰到邊框
    let sp = 0, touches = false;
    const pix = [];
    stack[sp++] = s0; label[s0] = 1;
    while (sp) {
      const p = stack[--sp];
      pix.push(p);
      const x = p % w, y = (p - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touches = true;
      const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
      for (const q of nb) if (q >= 0 && !label[q] && alpha[q] <= 128) { label[q] = 1; stack[sp++] = q; }
    }
    if (touches || pix.length > fg * maxShare) { for (const p of pix) label[p] = -1; continue; }
    for (const p of pix) alpha[p] = 255;
    filled += pix.length;
  }
  return filled;
}

/** SAM2 的遮罩 → 柵欄：閉運算補縫、填洞、再放寬一點並模糊，避免切到 BiRefNet 的細邊。 */
async function samFence(bin, w, h) {
  const r = Math.max(2, Math.round(Math.max(w, h) * 0.02));
  const img = (m) => sharp(Buffer.from(m.buffer, m.byteOffset, m.length), { raw: { width: w, height: h, channels: 1 } });
  const toU8 = (b) => new Uint8Array(b.buffer, b.byteOffset, b.length);
  const { grow: G, shrink: S } = await maskOps();
  // 先算成 0/255，sharp 的形態學運算以 255 為準
  const bin255 = bin.map((v) => (v ? 255 : 0));
  const grown = toU8(await img(bin255)[G](r).extractChannel(0).raw().toBuffer());
  const closed = toU8(await img(grown)[S](r).extractChannel(0).raw().toBuffer());
  const filled = fillHoles(closed.map((v) => (v > 127 ? 1 : 0)), w, h);
  const grow = Math.max(2, Math.round(Math.max(w, h) * 0.012));
  return toU8(await img(filled)[G](grow).blur(grow / 2).extractChannel(0).raw().toBuffer());
}

/**
 * 柵欄外、但只算「厚」的區塊：開運算把細長的部分（肩帶、繩子、流蘇）去掉，
 * 這些 SAM2 常常漏掉，但其實是衣物的一部分；床單、袋子這種大塊的才切。
 */
async function thickOutside(alpha, fence, w, h) {
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = alpha[i] > 128 && fence[i] <= 128 ? 255 : 0;
  const r = Math.max(2, Math.round(Math.max(w, h) * 0.015));
  const { grow: G, shrink: S } = await maskOps();
  const opened = await sharp(Buffer.from(out.buffer), { raw: { width: w, height: h, channels: 1 } })[S](r).extractChannel(0).raw().toBuffer();
  const b = await sharp(opened, { raw: { width: w, height: h, channels: 1 } })
    [G](r + Math.max(2, Math.round(r / 2))).extractChannel(0).raw().toBuffer();
  return new Uint8Array(b.buffer, b.byteOffset, b.length);
}

/**
 * 柵欄外的細長區塊：顏色和衣物本身接近的才保留（同色肩帶、抽繩），
 * 不同色的（黑褲旁的白床單邊、淺色 T 恤下的黑袋子提把）也標記為要切掉。
 */
function dropOffColorThin(drop, alpha, fence, inside, rgb, w, h) {
  // 衣物顏色樣本：SAM2 範圍內的前景，取樣約 4000 點
  const step = Math.max(1, Math.floor((w * h) / 4000));
  const sample = [];
  for (let i = 0; i < w * h; i += step) if (inside[i] && alpha[i] > 128) sample.push(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);
  const nS = sample.length / 3;
  if (!nS) return;
  const seen = new Uint8Array(w * h);
  const stack = [];
  for (let s0 = 0; s0 < w * h; s0++) {
    if (seen[s0] || drop[s0] || !(alpha[s0] > 128 && fence[s0] <= 128)) continue;
    const comp = [];
    stack.push(s0); seen[s0] = 1;
    let r = 0, g = 0, b = 0;
    while (stack.length) {
      const p = stack.pop(), x = p % w;
      comp.push(p); r += rgb[p * 3]; g += rgb[p * 3 + 1]; b += rgb[p * 3 + 2];
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
        if (q >= 0 && q < w * h && !seen[q] && !drop[q] && alpha[q] > 128 && fence[q] <= 128) { seen[q] = 1; stack.push(q); }
      }
    }
    const n = comp.length;
    r /= n; g /= n; b /= n;
    let near = 0;
    for (let k = 0; k < nS; k++) {
      const dr = sample[k * 3] - r, dg = sample[k * 3 + 1] - g, db = sample[k * 3 + 2] - b;
      if (dr * dr + dg * dg + db * db < 45 * 45) near++;
    }
    if (near / nS < 0.1) for (const p of comp) drop[p] = 255;
  }
}

function cropMask(mask, W, region) {
  const out = new Uint8Array(region.width * region.height);
  for (let y = 0; y < region.height; y++) {
    const row = (region.top + y) * W + region.left;
    out.set(mask.subarray(row, row + region.width), y * region.width);
  }
  return out;
}

/** 連通區塊：保留主要落在原始框內的區塊（一雙鞋是兩塊，所以不只留最大的）。 */
function keepMaskForBox(alpha, w, h, inner) {
  const scale = Math.min(1, 256 / Math.max(w, h));
  const sw = Math.max(1, Math.round(w * scale)), sh = Math.max(1, Math.round(h * scale));
  const bin = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    bin[y * sw + x] = alpha[Math.min(h - 1, Math.floor(y / scale)) * w + Math.min(w - 1, Math.floor(x / scale))] > 128 ? 1 : 0;
  }
  const label = new Int32Array(sw * sh).fill(-1);
  const comps = [];
  const ix1 = inner.x1 * sw, ix2 = inner.x2 * sw, iy1 = inner.y1 * sh, iy2 = inner.y2 * sh;
  for (let i = 0; i < bin.length; i++) {
    if (!bin[i] || label[i] !== -1) continue;
    const id = comps.length, stack = [i];
    let n = 0, inside = 0;
    label[i] = id;
    while (stack.length) {
      const p = stack.pop(), x = p % sw, y = (p - x) / sw;
      n++;
      if (x >= ix1 && x <= ix2 && y >= iy1 && y <= iy2) inside++;
      for (const q of [x > 0 ? p - 1 : -1, x < sw - 1 ? p + 1 : -1, y > 0 ? p - sw : -1, y < sh - 1 ? p + sw : -1]) {
        if (q >= 0 && bin[q] && label[q] === -1) { label[q] = id; stack.push(q); }
      }
    }
    comps.push({ id, n, insideFrac: inside / n });
  }
  const cands = comps.filter((c) => c.insideFrac >= 0.5);
  const main = cands.reduce((a, b) => (b.n > (a?.n ?? 0) ? b : a), null);
  const keepIds = new Set(main ? cands.filter((c) => c.n >= main.n * 0.12).map((c) => c.id) : []);
  let keep = new Uint8Array(sw * sh);
  for (let i = 0; i < bin.length; i++) if (keepIds.has(label[i])) keep[i] = 1;
  for (let pass = 0; pass < 2; pass++) {
    const src = keep; keep = new Uint8Array(src);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      const i = y * sw + x;
      if (!src[i] && ((x > 0 && src[i - 1]) || (x < sw - 1 && src[i + 1]) || (y > 0 && src[i - sw]) || (y < sh - 1 && src[i + sw]))) keep[i] = 1;
    }
  }
  const removed = comps.filter((c) => !keepIds.has(c.id) && c.n > (main?.n ?? 0) * 0.05).length;
  return { keep, sw, sh, scale, removed };
}

/**
 * 建立一張照片的去背工作環境（整張圖的前景遮罩只算一次）。
 * @param norm normalizeImage 的結果
 * @param parse detectLocal 回傳的衣物解析結果（沒有人時是空的也沒關係）
 * @param hasPerson 是不是穿在身上的照片
 */
export function createSegmenter(norm, parse = [], hasPerson = false) {
  const W = norm.width, H = norm.height, N = W * H;
  let fullMask = null;
  const parseCache = new Map();

  const getFull = () => (fullMask ||= (async () => {
    const out = await (await getBgRemover())(await toRawImage(norm.buf));
    return toAlpha(out, W, H);
  })());

  // SAM2：整張圖的特徵只算一次，每個框只跑輕量的解碼器
  let samEnc = null;
  const getSamEnc = () => (samEnc ||= (async () => {
    const { model, processor } = await getSam2();
    const image = await toRawImage(norm.buf);
    const inputs = await processor(image);
    return { model, processor, image, emb: await model.get_image_embeddings(inputs) };
  })());
  async function samCrop(box, region) {
    const { model, processor, image, emb } = await getSamEnc();
    const inputs = await processor(image, { input_boxes: [[[box.x1 * W, box.y1 * H, box.x2 * W, box.y2 * H]]] });
    const o = await model({ ...inputs, ...emb });
    const masks = await processor.post_process_masks(o.pred_masks, inputs.original_sizes, inputs.reshaped_input_sizes);
    const scores = [...o.iou_scores.data];
    const best = scores.indexOf(Math.max(...scores));
    const m = masks[0][0];
    const [, mh, mw] = m.dims;
    const off = best * mw * mh;
    const out = new Uint8Array(region.width * region.height);
    for (let y = 0; y < region.height; y++) {
      const row = off + (region.top + y) * mw + region.left;
      for (let x = 0; x < region.width; x++) out[y * region.width + x] = m.data[row + x] ? 255 : 0;
    }
    return { mask: out, score: scores[best] };
  }

  const parseMask = (labels) => {
    const key = labels.join('|');
    if (!parseCache.has(key)) {
      parseCache.set(key, (async () => {
        const ms = await Promise.all(parse.filter((p) => labels.includes(p.label)).map((p) => toAlpha(p.mask, W, H)));
        return ms.length ? unionMasks(ms, N) : null;
      })());
    }
    return parseCache.get(key);
  };

  /**
   * 切出一件衣物。
   * @returns {{ cutoutPng, cutoutWebp, thumbJpeg, contextJpeg, flags, fgRatio }}
   */
  async function cutout(item) {
    const box = item.box;
    const padded = padBox(box, 0.06);
    const left = Math.floor(padded.x1 * W), top = Math.floor(padded.y1 * H);
    const region = {
      left, top,
      width: Math.max(8, Math.min(W - left, Math.ceil((padded.x2 - padded.x1) * W))),
      height: Math.max(8, Math.min(H - top, Math.ceil((padded.y2 - padded.y1) * H))),
    };
    const w = region.width, h = region.height;
    const cropImg = sharp(norm.buf).extract(region);
    const rgb = await cropImg.clone().removeAlpha().raw().toBuffer();

    // 1. 前景遮罩：小東西對裁切圖單獨跑，大東西用整張圖的結果
    let alpha;
    const small = area(box) < 0.04 || Math.max(w, h) < 360;
    if (small) {
      const cropPng = await cropImg.clone().png().toBuffer();
      alpha = await toAlpha(await (await getBgRemover())(await toRawImage(cropPng)), w, h);
    } else {
      alpha = cropMask(await getFull(), W, region);
    }

    // 2. 穿在身上：和衣物解析的遮罩取交集；沒有對應的解析區塊時，至少扣掉皮膚、頭髮
    const flags = [];
    let parsed = false;
    if (hasPerson && parse.length) {
      // 套裝拆開的上衣／裙子：解析模型在人台上常標錯（把上衣中間標成裙子），只用拆好的遮罩（fence）
      const cls = item.split ? null : await parseMask(PARSE_FOR[item.category] || []);
      let clsCrop = cls && cropMask(cls, W, region);
      // 上衣和下身的分界：解析模型常把裙子中間的白蕾絲、荷葉邊當成上衣。
      // 只看「同一直行上下都夾著裙子／褲子」的上衣像素（蕾絲層上下都是格紋）：下身把它們算回來，上衣把它們扣掉。
      // 垂在腰下的外套下襬、上衣下襬上面接的是衣服本身，不會被夾住，維持原判
      if (clsCrop && (item.category === '下身' || item.category === '上衣')) {
        const lowerCrop = cropMask(await parseMask(['Pants', 'Skirt']) || new Uint8Array(N), W, region);
        const upperCrop = cropMask(await parseMask(['Upper-clothes']) || new Uint8Array(N), W, region);
        const sandwiched = new Uint8Array(w * h);
        let n = 0;
        for (let x = 0; x < w; x++) {
          let first = -1, last = -1;
          for (let y = 0; y < h; y++) if (lowerCrop[y * w + x] > 127) { if (first < 0) first = y; last = y; }
          for (let y = first + 1; first >= 0 && y < last; y++) {
            const i = y * w + x;
            if (upperCrop[i] > 127 && lowerCrop[i] <= 127) { sandwiched[i] = 1; n++; }
          }
        }
        if (n) {
          clsCrop = Uint8Array.from(clsCrop);
          for (let i = 0; i < w * h; i++) if (sandwiched[i]) clsCrop[i] = item.category === '下身' ? 255 : 0;
        }
      }
      let cover = 0, fgN = 0;
      if (clsCrop) for (let i = 0; i < w * h; i++) { if (alpha[i] > 128) { fgN++; if (clsCrop[i] > 127) cover++; } }
      if (clsCrop && fgN && cover / fgN > 0.15) {
        const grow = Math.round(Math.max(w, h) * 0.008);
        const soft = await soften(clsCrop, w, h, grow);
        for (let i = 0; i < w * h; i++) alpha[i] = Math.min(alpha[i], soft[i]);
        parsed = true;
      } else {
        const body = await parseMask(BODY);
        if (body) {
          const bodyCrop = cropMask(body, W, region);
          for (let i = 0; i < w * h; i++) if (bodyCrop[i] > 127) alpha[i] = Math.min(alpha[i], 255 - bodyCrop[i]);
        }
      }
    }

    // 2b. 偵測時已經用 SAM2 切出來的（搭在家具上的衣服）：直接用那個遮罩，把椅子去掉
    if (item.fence) {
      const f = cropMask(await toAlpha(item.fence, W, H), W, region);
      const soft = await soften(f, w, h, Math.round(Math.max(w, h) * 0.01));
      for (let i = 0; i < w * h; i++) alpha[i] = Math.min(alpha[i], soft[i]);
      parsed = true;
    }

    // 3. SAM2 柵欄：平拍時把黏在衣物旁邊的東西切掉（穿在身上且已用衣物解析時不需要）
    //    鞋子、襪子是左右兩個分開的東西放在一個框裡，SAM2 只會分出其中一部分，所以不用
    const pairItem = item.category === '鞋子' || /襪/.test(item.sub?.zh || '');
    if (SAM2_ENABLED && !parsed && !pairItem) {
      try {
        const sam = await samCrop(box, region);
        let birN = 0, both = 0, samN = 0;
        for (let i = 0; i < w * h; i++) {
          if (sam.mask[i]) samN++;
          if (alpha[i] > 128) { birN++; if (sam.mask[i]) both++; }
        }
        // SAM2 失準（分到別的東西、太小）時不採用；幾乎完全重疊也不必動
        const agree = birN ? both / birN : 0;
        if (sam.score > 0.5 && samN > w * h * 0.02 && agree > 0.35 && agree < 0.97) {
          const fence = await samFence(sam.mask, w, h);
          const drop = await thickOutside(alpha, fence, w, h);
          dropOffColorThin(drop, alpha, fence, sam.mask, rgb, w, h);
          let cut = 0;
          for (let i = 0; i < w * h; i++) {
            if (!drop[i]) continue;
            const a = Math.min(alpha[i], fence[i]);
            if (alpha[i] > 128 && a <= 128) cut++;
            alpha[i] = a;
          }
          if (cut > birN * 0.08) flags.push('已切掉和衣物黏在一起的背景雜物');
        }
      } catch (e) {
        console.warn('SAM2 略過：', e.message);
      }
    }

    // 3b. 平拍的衣物：補上衣物中間的小洞。胸前的 logo、印花顏色和衣服差很多時，去背模型常把它當背景挖掉，
    //     AI 整理時 logo 就跟著不見。只補被衣物整圈包住、面積小的洞；包包（提把圍出來的是真的洞）
    //     和穿在身上的（手臂和身體之間看得到背景）不補。
    if (!hasPerson && item.category !== '包包') fillSmallHoles(alpha, w, h, 0.05);

    // 4. 只留框內的主要區塊
    const inner = {
      x1: (box.x1 * W - left) / w, y1: (box.y1 * H - top) / h,
      x2: (box.x2 * W - left) / w, y2: (box.y2 * H - top) / h,
    };
    const { keep, sw, sh, scale, removed } = keepMaskForBox(alpha, w, h, inner);
    const rgba = Buffer.alloc(w * h * 4);
    let minX = w, minY = h, maxX = -1, maxY = -1, fg = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const k = keep[Math.min(sh - 1, Math.floor(y * scale)) * sw + Math.min(sw - 1, Math.floor(x * scale))];
      const a = k ? alpha[i] : 0;
      rgba[i * 4] = rgb[i * 3]; rgba[i * 4 + 1] = rgb[i * 3 + 1]; rgba[i * 4 + 2] = rgb[i * 3 + 2]; rgba[i * 4 + 3] = a;
      if (a > 16) {
        fg++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }

    const fgRatio = fg / (w * h);
    if (maxX < 0 || fgRatio < 0.03) flags.push('去背後幾乎沒有東西，框可能沒對準');
    if (fgRatio > 0.97) flags.push('整塊都被當成前景，衣物和背景可能顏色太接近');
    if (removed > 0) flags.push(`已移除 ${removed} 個混進框裡的其他物品`);
    const touchesEdge = maxX >= 0 && (minX <= 1 || minY <= 1 || maxX >= w - 2 || maxY >= h - 2);
    const atImageEdge = padded.x1 <= 0 || padded.y1 <= 0 || padded.x2 >= 1 || padded.y2 >= 1;
    if (touchesEdge && atImageEdge) flags.push('衣物碰到照片邊緣，可能沒拍完整');

    if (maxX < 0) { minX = 0; minY = 0; maxX = w - 1; maxY = h - 1; }
    const margin = Math.round(Math.max(maxX - minX, maxY - minY) * 0.04);
    const tx = Math.max(0, minX - margin), ty = Math.max(0, minY - margin);
    const trim = { left: tx, top: ty, width: Math.min(w, maxX + margin + 1) - tx, height: Math.min(h, maxY + margin + 1) - ty };

    const cutoutPng = await sharp(rgba, { raw: { width: w, height: h, channels: 4 } })
      .extract(trim).resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
    const cutoutWebp = await sharp(cutoutPng).webp({ quality: 88, alphaQuality: 90 }).toBuffer();
    const contextJpeg = await cropImg.clone().resize(640, 640, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
    return { cutoutPng, cutoutWebp, contextJpeg, flags, fgRatio };
  }

  return { cutout };
}
