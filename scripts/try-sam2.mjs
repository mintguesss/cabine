// 實驗：用 SAM2（框選提示）去背，和 BiRefNet 比較。輸出到 testdata/eval-out/sam2/
import fs from 'node:fs';
import sharp from 'sharp';
import { env, AutoProcessor, Sam2Model, RawImage } from '@huggingface/transformers';
import { normalizeImage } from '../lib/image.js';
import { detectLocal } from '../lib/local/detect.js';
import { createSegmenter } from '../lib/local/segment.js';

env.cacheDir = 'models';
const ID = process.env.SAM2 || 'onnx-community/sam2.1-hiera-small-ONNX';
const out = 'testdata/eval-out/sam2';
fs.mkdirSync(out, { recursive: true });
const t0 = Date.now();
const model = await Sam2Model.from_pretrained(ID, { dtype: 'fp32' });
const processor = await AutoProcessor.from_pretrained(ID);
console.log('load', Date.now() - t0, 'ms');

const files = process.argv.slice(2);
for (const f of files) {
  const norm = await normalizeImage(fs.readFileSync(f));
  const det = await detectLocal(norm);
  const seg = createSegmenter(norm, det.parse, det.hasPerson);
  const image = await RawImage.fromBlob(new Blob([norm.buf]));
  for (const [k, it] of det.items.entries()) {
    const b = it.box;
    const box = [b.x1 * norm.width, b.y1 * norm.height, b.x2 * norm.width, b.y2 * norm.height];
    const t = Date.now();
    const inputs = await processor(image, { input_boxes: [[box]] });
    const o = await model(inputs);
    const masks = await processor.post_process_masks(o.pred_masks, inputs.original_sizes, inputs.reshaped_input_sizes);
    const scores = o.iou_scores.data;
    const best = [...scores].indexOf(Math.max(...scores));
    const m = masks[0][0]; // [num_masks, H, W]
    const [nm, H, W] = m.dims;
    const alpha = Buffer.alloc(W * H);
    const data = m.data;
    for (let i = 0; i < W * H; i++) alpha[i] = data[best * W * H + i] ? 255 : 0;
    const ms = Date.now() - t;
    const rgb = await sharp(norm.buf).removeAlpha().raw().toBuffer();
    const rgba = Buffer.alloc(W * H * 4);
    for (let i = 0; i < W * H; i++) { rgba[i * 4] = rgb[i * 3]; rgba[i * 4 + 1] = rgb[i * 3 + 1]; rgba[i * 4 + 2] = rgb[i * 3 + 2]; rgba[i * 4 + 3] = alpha[i]; }
    const name = f.split(/[\/]/).pop().replace('.jpg', '') + '_' + k;
    const left = Math.floor(b.x1 * W), top = Math.floor(b.y1 * H);
    const region = { left, top, width: Math.max(8, Math.min(W - left, Math.ceil((b.x2 - b.x1) * W))), height: Math.max(8, Math.min(H - top, Math.ceil((b.y2 - b.y1) * H))) };
    const samPng = await sharp(rgba, { raw: { width: W, height: H, channels: 4 } }).extract(region).png().toBuffer();
    const bir = await seg.cutout(it);
    const tile = async (png) => sharp({ create: { width: 400, height: 400, channels: 3, background: '#d8d8d8' } })
      .composite([{ input: await sharp(png).resize(380, 380, { fit: 'inside' }).png().toBuffer(), gravity: 'center' }]).png().toBuffer();
    await sharp({ create: { width: 800, height: 400, channels: 3, background: '#fff' } })
      .composite([{ input: await tile(bir.cutoutPng), left: 0, top: 0 }, { input: await tile(samPng), left: 400, top: 0 }])
      .jpeg({ quality: 85 }).toFile(`${out}/${name}.jpg`);
    console.log(name, it.category, 'sam2', ms, 'ms', 'scores', [...scores].map((s) => s.toFixed(2)).join(','));
  }
}
