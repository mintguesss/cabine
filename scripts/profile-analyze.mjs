// 拆解一張照片的辨識時間：每個模型（ONNX session）各花多少，剩下的是 JS 端處理。
// 用法：node --env-file-if-exists=.env scripts/profile-analyze.mjs <照片...>
import fs from 'node:fs';
import * as M from '../lib/local/models.js';
import { normalizeImage } from '../lib/image.js';
import { analyzePhoto } from '../lib/pipeline.js';

await M.warmup(console.log);
const spent = {};
const wrap = (label, model) => {
  for (const [k, s] of Object.entries(model?.sessions || {})) {
    const run = s.run.bind(s);
    s.run = async (...a) => { const t = performance.now(); try { return await run(...a); } finally { const key = `${label}.${k}`; spent[key] = (spent[key] || 0) + performance.now() - t; } };
  }
};
const flo = await M.getFlorence(); wrap('florence', flo.model);
const sig = await M.getSiglip(); wrap('siglip', sig.visionModel); wrap('siglip', sig.textModel);
wrap('birefnet', (await M.getBgRemover()).model);
wrap('parser', (await M.getParser()).model);
if (M.SAM2_ENABLED) wrap('sam2', (await M.getSam2()).model);

for (const f of process.argv.slice(2)) {
  for (const k of Object.keys(spent)) delete spent[k];
  const norm = await normalizeImage(fs.readFileSync(f));
  let items = 0;
  const t = performance.now();
  await analyzePhoto(norm, { engine: 'local', emit: (o) => { if (o.type === 'item') items++; } });
  const total = performance.now() - t;
  const models = Object.values(spent).reduce((a, b) => a + b, 0);
  const parts = Object.entries(spent).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(v / 1000).toFixed(2)}`).join('  ');
  console.log(`${f.split(/[\\/]/).pop()}  ${items} 件  總共 ${(total / 1000).toFixed(2)}s  模型 ${(models / 1000).toFixed(2)}s  其他 ${((total - models) / 1000).toFixed(2)}s\n   ${parts}`);
}

