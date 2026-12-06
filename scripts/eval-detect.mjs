// 偵測準確度評測：對 testdata/labels.json 的每張照片跑偵測，和人工標註比對。
// 用法：node scripts/eval-detect.mjs [只跑檔名包含此字串的照片]
import fs from 'node:fs';
import path from 'node:path';
import { normalizeImage } from '../lib/image.js';
import { detectLocal } from '../lib/local/detect.js';

// EVAL_SET=user 改測使用者自己的照片（testdata/user，只測試不訓練）；EVAL_SET=real 改測接近實際使用情境的照片（testdata/real）
const SETS = {
  user: { labels: 'testdata/user-labels.json', dir: 'testdata/user' },
  real: { labels: 'testdata/real-labels.json', dir: 'testdata/real' },
  web: { labels: 'testdata/labels.json', dir: 'testdata/web' },
};
const SET = SETS[process.env.EVAL_SET] || SETS.web;
const labels = JSON.parse(fs.readFileSync(SET.labels, 'utf8'));
const filter = process.argv[2] || '';
const outDir = process.env.EVAL_OUT || 'testdata/eval-out';
fs.mkdirSync(outDir, { recursive: true });

let mustTotal = 0, mustHit = 0, predTotal = 0, fp = 0, ms = 0;
const rows = [];
for (const [name, exp] of Object.entries(labels)) {
  if (name.startsWith('_') || !name.includes(filter)) continue;
  const norm = await normalizeImage(fs.readFileSync(path.join(SET.dir, name + '.jpg')));
  const t = Date.now();
  const res = await detectLocal(norm);
  ms += Date.now() - t;
  const preds = res.items.map((i) => i.category);

  // 先配 must，再配 optional；剩下沒配到的預測就是誤判
  const pool = [...preds];
  const take = (spec) => {
    const k = pool.findIndex((p) => spec.split('|').includes(p));
    if (k >= 0) { pool.splice(k, 1); return true; }
    return false;
  };
  const missed = exp.must.filter((m) => !take(m));
  exp.optional.forEach((o) => take(o));
  mustTotal += exp.must.length; mustHit += exp.must.length - missed.length;
  predTotal += preds.length; fp += pool.length;
  rows.push({ name, preds, missed, extra: [...pool] });
  console.log(`${missed.length || pool.length ? '✗' : '✓'} ${name.padEnd(46)} 預測 ${res.items.map((i) => i.category + '/' + (i.sub?.zh || '')).join(',') || '—'}${missed.length ? '  漏 ' + missed.join(',') : ''}${pool.length ? '  多 ' + pool.join(',') : ''}`);
  fs.writeFileSync(path.join(outDir, name + '.json'), JSON.stringify({ items: res.items.map(({ vec, fence, ...i }) => ({ ...i, sub: i.sub?.zh })), debug: res.debug }, null, 1));
}
console.log(`\n必要物品召回率 ${(mustHit / mustTotal * 100).toFixed(1)}%（${mustHit}/${mustTotal}）  誤判 ${fp}/${predTotal}（精確率 ${((1 - fp / predTotal) * 100).toFixed(1)}%）  平均 ${(ms / rows.length / 1000).toFixed(1)} 秒/張`);
