// 量各個本機模型單獨跑一張要多久（找速度瓶頸用）。
// 用法：node --env-file-if-exists=.env scripts/bench-models.mjs <照片> [次數]
import fs from 'node:fs';
import { getBgRemover, getFlorence, getSiglip, toRawImage, RawImage } from '../lib/local/models.js';

const [file, nArg] = process.argv.slice(2);
const n = Number(nArg || 4);
const buf = fs.readFileSync(file);
const time = async (label, fn) => {
  const ms = [];
  for (let i = 0; i < n; i++) { const t = performance.now(); await fn(); ms.push(performance.now() - t); }
  console.log(label.padEnd(22), ms.map((x) => (x / 1000).toFixed(2) + 's').join('  '));
};

const t0 = performance.now();
const [bg, flo, sig] = await Promise.all([getBgRemover(), getFlorence(), getSiglip()]);
console.log('載入', ((performance.now() - t0) / 1000).toFixed(1) + 's');
const img = await toRawImage(buf);

await time('BiRefNet pipeline', () => bg(img));
await time('BiRefNet pipeline(url)', async () => bg(await RawImage.fromBlob(new Blob([buf]))));
if (!process.env.ONLY_BG) await time('Florence <OD>', async () => {
  const inputs = await flo.processor(img, flo.processor.construct_prompts('<OD>'));
  await flo.model.generate({ ...inputs, max_new_tokens: 256, num_beams: 3, do_sample: false });
});
if (!process.env.ONLY_BG) await time('SigLIP image embed', async () => {
  const inputs = await sig.processor(img);
  await sig.visionModel(inputs);
});
