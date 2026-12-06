// 去背檢查：對測試照片跑偵測＋去背，把所有去背結果排成一張總覽圖（灰白棋盤底，看得出透明邊緣）。
// 用法：node scripts/eval-cutout.mjs [只跑檔名包含此字串的照片]
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { normalizeImage, estimateColorCast, applyColorCast } from '../lib/image.js';
import { detectLocal } from '../lib/local/detect.js';
import { createSegmenter } from '../lib/local/segment.js';
import { describeItem } from '../lib/local/describe.js';

const filter = process.argv[2] || '';
const outDir = 'testdata/eval-out/cutouts';
fs.mkdirSync(outDir, { recursive: true });
const SETS = {
  user: { labels: 'testdata/user-labels.json', dir: 'testdata/user', sheet: 'cutouts-user.jpg' },
  real: { labels: 'testdata/real-labels.json', dir: 'testdata/real', sheet: 'cutouts-real.jpg' },
  web: { labels: 'testdata/labels.json', dir: 'testdata/web', sheet: 'cutouts-sheet.jpg' },
};
const SET = SETS[process.env.EVAL_SET] || SETS.web;
const labels = JSON.parse(fs.readFileSync(SET.labels, 'utf8'));
const names = Object.keys(labels).filter((n) => !n.startsWith('_') && n.includes(filter));

const CELL = 200;
const checker = await sharp({
  create: { width: CELL, height: CELL, channels: 3, background: '#ffffff' },
}).composite(Array.from({ length: 100 }, (_, k) => ({
  input: { create: { width: 20, height: 20, channels: 3, background: '#e6e6e6' } },
  left: (k % 10) * 20, top: Math.floor(k / 10) * 20,
})).filter((_, k) => ((k % 10) + Math.floor(k / 10)) % 2 === 0)).png().toBuffer();

const tiles = [];
let t0 = Date.now(), nItems = 0;
for (const name of names) {
  const norm = await normalizeImage(fs.readFileSync(path.join(SET.dir, name + '.jpg')));
  const det = await detectLocal(norm);
  const cast = await estimateColorCast(norm.buf);
  const seg = createSegmenter(norm, det.parse, det.hasPerson);
  for (const [k, it] of det.items.entries()) {
    const t = Date.now();
    const c = await seg.cutout(it);
    c.cutoutPng = await applyColorCast(c.cutoutPng, cast);
    nItems++;
    const d = await describeItem({ cutoutPng: c.cutoutPng, category: it.category, detVec: it.vec });
    fs.writeFileSync(path.join(outDir, `${name}_${k}.png`), c.cutoutPng);
    const thumb = await sharp(c.cutoutPng).resize(CELL - 16, CELL - 34, { fit: 'inside' }).png().toBuffer();
    const meta = await sharp(thumb).metadata();
    const label = Buffer.from(`<svg width="${CELL}" height="20"><text x="4" y="14" font-size="12" font-family="sans-serif" fill="#222">${name.slice(0, 18)} ${['top', 'btm', 'dress', 'outer', 'shoe', 'bag', 'acc', 'under'][['上衣', '下身', '洋裝連身', '外套', '鞋子', '包包', '配件', '內衣'].indexOf(it.category)]}${c.flags.length ? ' !' : ''}</text></svg>`);
    tiles.push(await sharp(checker).composite([
      { input: thumb, left: Math.round((CELL - meta.width) / 2), top: 4 + Math.round((CELL - 34 - meta.height) / 2) },
      { input: label, left: 0, top: CELL - 22 },
    ]).png().toBuffer());
    console.log(`${name} #${k} ${((Date.now() - t) / 1000).toFixed(1)}s 【${d.name}】${d.category}/${d.subcategory} 色:${d.colors.map((x) => x.name + (x.measuredName ? '(量' + x.measuredName + ')' : '') + Math.round(x.share * 100) + '%').join(' ')} 花:${d.pattern} 材:${d.material} 風:${d.styles.join('/')} 袖:${d.sleeve || '-'} 暖${d.warmth} 正${d.formality} ${d.seasons.join('')} ${d.occasions.join('/')} ${c.flags.join('；')}`);
  }
}
const cols = 8, rows = Math.ceil(tiles.length / cols);
await sharp({ create: { width: cols * CELL, height: rows * CELL, channels: 3, background: '#999' } })
  .composite(tiles.map((input, i) => ({ input, left: (i % cols) * CELL, top: Math.floor(i / cols) * CELL })))
  .jpeg({ quality: 85 }).toFile('testdata/eval-out/' + SET.sheet);
console.log(`\n${nItems} 件，總計 ${((Date.now() - t0) / 1000).toFixed(0)} 秒 → testdata/eval-out/${SET.sheet}`);
