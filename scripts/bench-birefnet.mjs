// BiRefNet fp32 與 fp16 比較：速度和遮罩差異（IoU、平均像素差）。
// 用法：node --env-file-if-exists=.env scripts/bench-birefnet.mjs <照片...>
import fs from 'node:fs';
import { AutoModel, AutoProcessor, RawImage } from '@huggingface/transformers';

const ID = 'onnx-community/BiRefNet_lite-ONNX';
const deviceId = Number(process.env.DML_DEVICE_ID ?? 1);
const processor = await AutoProcessor.from_pretrained(ID);
const load = (dtype) => AutoModel.from_pretrained(ID, { dtype, device: 'dml', session_options: { executionProviders: [{ name: 'dml', deviceId }] } });
const DT = (process.env.DTYPES || 'fp32,fp16').split(',');
if (process.env.WITH_OTHERS) { const m = await import('../lib/local/models.js'); await m.warmup(console.log); }
const models = Object.fromEntries(await Promise.all(DT.map(async (d) => [d, await load(d)])));

async function mask(model, img) {
  const inputs = await processor(img);
  const t = performance.now();
  const out = await model({ input_image: inputs.pixel_values });
  const ms = performance.now() - t;
  return { ms, data: Object.values(out)[0][0].sigmoid().data };
}

for (const f of process.argv.slice(2)) {
  const img = await RawImage.fromBlob(new Blob([fs.readFileSync(f)]));
  if (DT.length === 1) { const r = []; for (let i = 0; i < 3; i++) r.push((await mask(models[DT[0]], img)).ms.toFixed(0)); console.log(f.split(/[\/]/).pop().padEnd(32), DT[0], r.join(' / ') + 'ms'); continue; }
  const a = await mask(models.fp32, img), b = await mask(models.fp16, img);
  let inter = 0, uni = 0, diff = 0;
  for (let i = 0; i < a.data.length; i++) {
    const x = a.data[i] > 0.5, y = b.data[i] > 0.5;
    inter += x && y; uni += x || y; diff += Math.abs(a.data[i] - b.data[i]);
  }
  console.log(f.split(/[\\/]/).pop().padEnd(32), `IoU ${(inter / uni).toFixed(4)}  平均差 ${(diff / a.data.length * 255).toFixed(2)}/255  fp32 ${a.ms.toFixed(0)}ms  fp16 ${b.ms.toFixed(0)}ms`);
}
