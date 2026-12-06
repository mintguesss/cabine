// 探索：一堆衣服疊在一起時，哪種方式能找出更多件？
// 比較 Florence <REGION_PROPOSAL>（不分類別的候選框）和「切成 4 塊放大再偵測」，每個框用 SigLIP 判斷是不是衣物。
// 用法：node --env-file=.env scripts/try-pile.mjs <輸出.png> <照片...>
import fs from 'node:fs';
import sharp from 'sharp';
import { normalizeImage } from '../lib/image.js';
import { getFlorence, toRawImage } from '../lib/local/models.js';
import { classifyBox } from '../lib/local/detect.js';

const [out, ...files] = process.argv.slice(2);
async function florence(image, task, text = '') {
  const { model, processor } = await getFlorence();
  const inputs = await processor(image, processor.construct_prompts(task + text));
  const ids = await model.generate({ ...inputs, max_new_tokens: 512, num_beams: 3, do_sample: false });
  const r = processor.post_process_generation(processor.batch_decode(ids, { skip_special_tokens: false })[0], task, image.size)[task];
  return (r.bboxes || []).map((b, i) => ({ label: String(r.labels?.[i] || '').trim(), box: { x1: b[0] / image.width, y1: b[1] / image.height, x2: b[2] / image.width, y2: b[3] / image.height } }));
}
const cell = 560, cols = 2, comps = [];
for (let n = 0; n < files.length; n++) {
  const norm = await normalizeImage(fs.readFileSync(files[n]));
  const image = await toRawImage(norm.buf);
  const t = Date.now();
  const rp = (await florence(image, '<REGION_PROPOSAL>')).map((d) => ({ ...d, src: 'rp' }));
  const tRp = Date.now() - t;
  // 2x2 重疊切塊
  const tiles = [];
  for (const [x, y] of [[0, 0], [0.4, 0], [0, 0.4], [0.4, 0.4]]) {
    const W = norm.width, H = norm.height;
    const buf = await sharp(norm.buf).extract({ left: Math.round(x * W), top: Math.round(y * H), width: Math.round(0.6 * W), height: Math.round(0.6 * H) }).jpeg().toBuffer();
    for (const d of await florence(await toRawImage(buf), '<OD>')) {
      const b = d.box;
      tiles.push({ label: d.label, src: 'tile', box: { x1: x + b.x1 * 0.6, y1: y + b.y1 * 0.6, x2: x + b.x2 * 0.6, y2: y + b.y2 * 0.6 } });
    }
  }
  const tTile = Date.now() - t - tRp;
  const all = [...rp, ...tiles].filter((d) => (d.box.x2 - d.box.x1) * (d.box.y2 - d.box.y1) > 0.004);
  const kept = [];
  for (const d of all) {
    const c = await classifyBox(norm, d.box);
    const clothingP = 1 - c.neg, cat = Object.entries(c.byCat).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (clothingP > 0.6) kept.push({ ...d, cat, p: clothingP });
  }
  console.log(files[n].split('/').pop(), `rp=${rp.length}(${tRp}ms) tiles=${tiles.length}(${tTile}ms) 衣物=${kept.length}`, kept.map((k) => `${k.src}:${k.cat}`).join(' '));
  const { data, info } = await sharp(norm.buf).resize(cell - 10, cell - 10, { fit: 'inside' }).toBuffer({ resolveWithObject: true });
  const svg = `<svg width="${info.width}" height="${info.height}" xmlns="http://www.w3.org/2000/svg">${kept.map((k) => {
    const b = k.box, W = info.width, H = info.height, c = k.src === 'rp' ? '#e6194b' : '#4363d8';
    return `<rect x="${b.x1 * W}" y="${b.y1 * H}" width="${(b.x2 - b.x1) * W}" height="${(b.y2 - b.y1) * H}" fill="none" stroke="${c}" stroke-width="2"/>`;
  }).join('')}</svg>`;
  comps.push({ input: await sharp(data).composite([{ input: Buffer.from(svg) }]).png().toBuffer(), left: (n % cols) * cell + 5, top: Math.floor(n / cols) * cell + 5 });
}
await sharp({ create: { width: cols * cell, height: Math.ceil(files.length / cols) * cell, channels: 3, background: '#fff' } }).composite(comps).png().toFile(out);
process.exit(0);
