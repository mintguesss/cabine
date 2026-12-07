// 線上試用版（GitHub Pages）：把前端和示範衣櫃打包成純靜態網站，推薦、旅行打包都在瀏覽器裡算。
//
//   node scripts/build-demo.mjs [輸出資料夾]      → 預設 dist-demo/
//   node scripts/build-demo.mjs --snapshot <DATA_DIR>
//       從某個 Cabine 資料夾（例如用 testdata/real 建的示範衣櫃）匯出 demo/ 快照。
//       只帶衣物圖片：全身照、試穿結果、推播訂閱、設定都不會帶走。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEMO = path.join(root, 'demo');

if (process.argv[2] === '--snapshot') {
  const src = path.resolve(process.argv[3] || 'demo-data');
  const db = JSON.parse(fs.readFileSync(path.join(src, 'closet.json'), 'utf8'));
  fs.rmSync(DEMO, { recursive: true, force: true });
  fs.mkdirSync(path.join(DEMO, 'images'), { recursive: true });
  const ids = new Set(db.items.map((i) => i.id));
  for (const it of db.items) {
    for (const f of Object.values(it.images || {})) fs.copyFileSync(path.join(src, 'images', f), path.join(DEMO, 'images', f));
  }
  const keep = (list) => (list || []).filter((x) => x.itemIds.every((id) => ids.has(id)));
  const out = { items: db.items, outfits: keep(db.outfits), wears: keep(db.wears), feedback: keep(db.feedback) };
  fs.writeFileSync(path.join(DEMO, 'closet.json'), JSON.stringify(out, null, 1) + '\n');
  console.log(`demo/：${db.items.length} 件衣物、${fs.readdirSync(path.join(DEMO, 'images')).length} 張圖`);
  process.exit(0);
}

const out = path.resolve(process.argv[2] || path.join(root, 'dist-demo'));
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'public'), out, { recursive: true });
fs.cpSync(path.join(DEMO, 'images'), path.join(out, 'images'), { recursive: true });
fs.mkdirSync(path.join(out, 'demo'), { recursive: true });
fs.copyFileSync(path.join(DEMO, 'closet.json'), path.join(out, 'demo', 'closet.json'));

// 推薦邏輯直接用伺服器那份；colors.js 會載入 sharp，瀏覽器只需要色票和 Lab 換算
const lib = path.join(out, 'js', 'demo-lib');
fs.mkdirSync(lib, { recursive: true });
fs.copyFileSync(path.join(root, 'lib', 'outfits.js'), path.join(lib, 'outfits.js'));
const colors = await import('../lib/colors.js');
const srgb = fs.readFileSync(path.join(root, 'lib', 'colors.js'), 'utf8').match(/function srgbToLinear[\s\S]*?\n}\n/)[0];
fs.writeFileSync(path.join(lib, 'colors.js'), [
  '// 由 scripts/build-demo.mjs 從 lib/colors.js 產生',
  `export const PALETTE = ${JSON.stringify(colors.PALETTE)};`,
  srgb,
  'export ' + colors.rgbToLab.toString(),
  '',
].join('\n'));

const tx = await import('../lib/local/taxonomy.js');
const subs = Object.fromEntries(tx.CATEGORIES.map((c) => [c, [...new Set(tx.SUBCATEGORIES.filter((s) => s.category === c).map((s) => s.zh))]]));
fs.writeFileSync(path.join(out, 'demo', 'taxonomy.json'), JSON.stringify({
  categories: tx.CATEGORIES, subcategories: subs, colors: colors.PALETTE, patterns: tx.PATTERN_NAMES,
  materials: tx.MATERIAL_NAMES, styles: tx.STYLE_NAMES, occasions: tx.OCCASIONS, seasons: tx.SEASONS,
}));

const indexFile = path.join(out, 'index.html');
fs.writeFileSync(indexFile, fs.readFileSync(indexFile, 'utf8').replace('<script>', '<script>window.CABINE_DEMO = true;\n'));
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log('線上試用版 →', path.relative(root, out) || out);
