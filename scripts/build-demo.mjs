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
  // demo/scans（辨識展示）是另外錄的，不在這裡清掉
  fs.rmSync(path.join(DEMO, 'images'), { recursive: true, force: true });
  fs.mkdirSync(path.join(DEMO, 'images'), { recursive: true });
  const copy = (f) => fs.copyFileSync(path.join(src, 'images', f), path.join(DEMO, 'images', f));
  const ids = new Set(db.items.map((i) => i.id));
  for (const it of db.items) for (const f of Object.values(it.images || {})) copy(f);
  const keep = (list) => (list || []).filter((x) => x.itemIds.every((id) => ids.has(id)));
  const outfits = keep(db.outfits);
  // 示範用的全身照（虛構模特兒）和收藏穿搭的試穿封面：試用版的試穿就是顯示這些
  // 改名成 demo-model.jpg：me-*.jpg 是使用者自己的全身照
  const st = db.settings || {};
  const model = st.bodyPhoto || (st.bodyPhotos || []).find((p) => p.id === st.bodyPhotoId)?.file || st.bodyPhotos?.[0]?.file;
  const body = model ? 'demo-model.jpg' : null;
  if (body) fs.copyFileSync(path.join(src, 'images', model), path.join(DEMO, 'images', body));
  for (const o of outfits) if (o.cover) copy(o.cover);
  const tryons = body ? outfits.filter((o) => o.cover).map((o) => ({ itemIds: o.itemIds, files: [o.cover] })) : [];
  const out = { version: Date.now().toString(36), items: db.items, outfits, wears: keep(db.wears), feedback: keep(db.feedback), body, tryons };
  fs.writeFileSync(path.join(DEMO, 'closet.json'), JSON.stringify(out, null, 1) + '\n');
  console.log(`demo/：${db.items.length} 件衣物、${fs.readdirSync(path.join(DEMO, 'images')).length} 張圖`);
  process.exit(0);
}

const out = path.resolve(process.argv[2] || path.join(root, 'dist-demo'));
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'public'), out, { recursive: true });
fs.cpSync(path.join(DEMO, 'images'), path.join(out, 'images'), { recursive: true });
// 字型：伺服器是從 node_modules/@fontsource 提供，靜態版要把 index.html 用到的 CSS 和 woff2 抄過去
for (const [, font, css] of fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8').matchAll(/href="vendor\/([\w-]+)\/([\w-]+\.css)"/g)) {
  const src = path.join(root, 'node_modules', '@fontsource', font), dst = path.join(out, 'vendor', font);
  fs.mkdirSync(path.join(dst, 'files'), { recursive: true });
  const text = fs.readFileSync(path.join(src, css), 'utf8');
  fs.writeFileSync(path.join(dst, css), text);
  for (const [, f] of text.matchAll(/url\(\.\/files\/([\w-]+\.woff2)\)/g)) fs.copyFileSync(path.join(src, 'files', f), path.join(dst, 'files', f));
  if (fs.existsSync(path.join(src, 'LICENSE'))) fs.copyFileSync(path.join(src, 'LICENSE'), path.join(dst, 'LICENSE'));
}
fs.mkdirSync(path.join(out, 'demo'), { recursive: true });
fs.copyFileSync(path.join(DEMO, 'closet.json'), path.join(out, 'demo', 'closet.json'));
// 辨識展示：示範照片、切出來的圖（放進 images/）和錄下的進度
if (fs.existsSync(path.join(DEMO, 'scans.json'))) {
  fs.cpSync(path.join(DEMO, 'scans'), path.join(out, 'images'), { recursive: true });
  fs.copyFileSync(path.join(DEMO, 'scans.json'), path.join(out, 'demo', 'scans.json'));
}

// 推薦邏輯直接用伺服器那份；colors.js 會載入 sharp，瀏覽器只需要色票和 Lab 換算
const lib = path.join(out, 'js', 'demo-lib');
fs.mkdirSync(lib, { recursive: true });
fs.copyFileSync(path.join(root, 'lib', 'outfits.js'), path.join(lib, 'outfits.js'));
const colors = await import('../lib/colors.js');
const srgb = fs.readFileSync(path.join(root, 'lib', 'colors.js'), 'utf8').match(/function srgbToLinear[\s\S]*?\r?\n}\r?\n/)[0];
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
