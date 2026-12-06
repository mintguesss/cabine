// 探索：SAM2「全部切」——在照片上撒格點，每點切出一塊，用 SigLIP 判斷哪些是衣物。看一堆衣服能不能逐件分開。
// 用法：node --env-file=.env scripts/try-pile-sam.mjs <輸出.png> <照片...>
import fs from 'node:fs';
import sharp from 'sharp';
import { normalizeImage } from '../lib/image.js';
import { getSam2, toRawImage } from '../lib/local/models.js';
import { classifyBox } from '../lib/local/detect.js';

const [out, ...files] = process.argv.slice(2);
const G = Number(process.env.GRID || 10);
const S = 64; // NMS 用的縮圖大小

function lowres(o, k, vw, vh) {
  // pred_masks [1,1,3,256,256]，SAM 把長邊縮到 1024 再補右下：有效範圍是左上 vw×vh
  const d = o.pred_masks.data, off = k * 256 * 256;
  const data = new Uint8Array(vw * vh);
  let n = 0, x1 = vw, y1 = vh, x2 = 0, y2 = 0;
  for (let y = 0; y < vh; y++) for (let x = 0; x < vw; x++) {
    if (d[off + y * 256 + x] > 0) { data[y * vw + x] = 255; n++; if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y; }
  }
  return { mask: { data, width: vw, height: vh }, frac: n / (vw * vh), box: { x1: x1 / vw, y1: y1 / vh, x2: (x2 + 1) / vw, y2: (y2 + 1) / vh } };
}
function small(mask) {
  const b = new Uint8Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) b[y * S + x] = mask.data[Math.floor(y * mask.height / S) * mask.width + Math.floor(x * mask.width / S)] ? 1 : 0;
  return b;
}
const overlap = (a, b) => { let i = 0, na = 0, nb = 0; for (let k = 0; k < a.length; k++) { i += a[k] & b[k]; na += a[k]; nb += b[k]; } return { iou: i / (na + nb - i || 1), aInB: i / (na || 1), bInA: i / (nb || 1) }; };

const palette = [[230, 25, 75], [60, 180, 75], [67, 99, 216], [245, 130, 49], [145, 30, 180], [66, 212, 244], [240, 50, 230], [154, 99, 36], [128, 128, 0], [0, 0, 117], [170, 255, 195], [255, 216, 177]];
const cell = 560, cols = 2, comps = [];
const { model, processor } = await getSam2();
for (let n = 0; n < files.length; n++) {
  const norm = await normalizeImage(fs.readFileSync(files[n]));
  const image = await toRawImage(norm.buf);
  const t = Date.now();
  const emb = await model.get_image_embeddings(await processor(image));
  const W = norm.width, H = norm.height, sc = 256 / Math.max(W, H);
  const vw = 256, vh = 256; // SAM2 直接把整張拉成正方形（不補邊），低解析遮罩對應整張照片
  let cands = [];
  for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++) {
    const px = (gx + 0.5) / G * W, py = (gy + 0.5) / G * H;
    const inputs = await processor(image, { input_points: [[[[px, py]]]], input_labels: [[[1]]] });
    const o = await model({ ...inputs, ...emb });
    const scores = [...o.iou_scores.data];
    for (let k = 0; k < scores.length; k++) {
      if (scores[k] < 0.85) continue;
      const m = lowres(o, k, vw, vh);
      if (m.frac < 0.01 || m.frac > 0.6) continue;
      cands.push({ ...m, score: scores[k], s: small(m.mask) });
    }
  }
  const tSam = Date.now() - t;
  // NMS：重複的留分數高的
  cands.sort((a, b) => b.score - a.score);
  const uniq = [];
  for (const c of cands) if (!uniq.some((u) => overlap(u.s, c.s).iou > 0.7)) uniq.push(c);
  // SigLIP 判斷
  const cloth = [];
  for (const u of uniq) {
    const r = await classifyBox(norm, u.box, u.mask);
    const p = 1 - r.neg, cat = Object.entries(r.byCat).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (p > 0.7) cloth.push({ ...u, p, cat });
  }
  // 包住兩件以上的（整堆）丟掉；同類別被大塊包住的小塊（袖子、口袋）丟掉
  const final = cloth.filter((c) => {
    const inside = cloth.filter((d) => d !== c && overlap(d.s, c.s).aInB > 0.8);
    if (inside.length >= 2) return false;
    return !cloth.some((d) => d !== c && d.cat === c.cat && overlap(c.s, d.s).aInB > 0.8 && d.frac > c.frac && cloth.filter((e) => e !== d && overlap(e.s, d.s).aInB > 0.8).length < 2);
  });
  console.log(files[n].split('/').pop(), `${G * G}點 ${tSam}ms 候選${cands.length} 去重${uniq.length} 衣物${cloth.length} 最後${final.length}（${Date.now() - t}ms）`, final.map((f) => `${f.cat}${f.p.toFixed(2)}`).join(' '));
  // 畫圖
  const { data, info } = await sharp(norm.buf).resize(cell - 10, cell - 10, { fit: 'inside' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const ow = info.width, oh = info.height;
  final.forEach((f, i) => {
    const [r, g, b] = palette[i % palette.length];
    for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
      if (!f.mask.data[Math.floor(y / oh * vh) * vw + Math.floor(x / ow * vw)]) continue;
      const q = (y * ow + x) * 3;
      data[q] = data[q] * 0.45 + r * 0.55; data[q + 1] = data[q + 1] * 0.45 + g * 0.55; data[q + 2] = data[q + 2] * 0.45 + b * 0.55;
    }
  });
  const svg = `<svg width="${ow}" height="${oh}" xmlns="http://www.w3.org/2000/svg">${final.map((f, i) => `<text x="${(f.box.x1 + f.box.x2) / 2 * ow}" y="${(f.box.y1 + f.box.y2) / 2 * oh}" font-size="16" font-family="Arial" font-weight="bold" fill="#fff" stroke="#000" stroke-width="0.6">${i + 1}</text>`).join('')}</svg>`;
  comps.push({ input: await sharp(data, { raw: { width: ow, height: oh, channels: 3 } }).composite([{ input: Buffer.from(svg) }]).png().toBuffer(), left: (n % cols) * cell + 5, top: Math.floor(n / cols) * cell + 5 });
}
await sharp({ create: { width: cols * cell, height: Math.ceil(files.length / cols) * cell, channels: 3, background: '#fff' } }).composite(comps).png().toFile(out);
process.exit(0);
