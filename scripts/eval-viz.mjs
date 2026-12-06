// 把評測結果的框畫在照片上並拼成索引圖：node eval-viz.mjs out.jpg name1 name2 ...
import fs from 'node:fs';
import sharp from 'sharp';
const EN = { 上衣: 'TOP', 下身: 'BOTTOM', 洋裝連身: 'DRESS', 外套: 'OUTER', 鞋子: 'SHOES', 包包: 'BAG', 配件: 'ACC' };
const colors = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#42d4f4', '#f032e6', '#9a6324'];
const [out, ...names] = process.argv.slice(2);
const cell = 520, cols = 3;
const comps = [];
for (let n = 0; n < names.length; n++) {
  const r = JSON.parse(fs.readFileSync(`testdata/eval-out/${names[n]}.json`, 'utf8'));
  const img = sharp(`testdata/web/${names[n]}.jpg`).rotate().resize(cell - 10, cell - 10, { fit: 'inside' });
  const { data, info } = await img.toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${r.items.map((it, i) => {
    const b = it.box, c = colors[i % colors.length];
    const t = `${EN[it.category]} ${(it.confidence * 100 | 0)} ${it.sources[0].split(':')[0]}`;
    return `<rect x="${b.x1 * W}" y="${b.y1 * H}" width="${(b.x2 - b.x1) * W}" height="${(b.y2 - b.y1) * H}" fill="none" stroke="${c}" stroke-width="3"/><rect x="${b.x1 * W}" y="${b.y1 * H}" width="${t.length * 8 + 6}" height="16" fill="${c}"/><text x="${b.x1 * W + 3}" y="${b.y1 * H + 12}" font-size="12" fill="#fff" font-family="Arial">${t}</text>`;
  }).join('')}<rect width="${names[n].length * 7 + 8}" height="16" y="${H - 16}" fill="#000"/><text x="4" y="${H - 4}" font-size="12" fill="#fff" font-family="Arial">${names[n]}</text></svg>`;
  const tile = await sharp(data).composite([{ input: Buffer.from(svg) }]).toBuffer();
  comps.push({ input: tile, left: (n % cols) * cell + 5, top: Math.floor(n / cols) * cell + 5 });
}
await sharp({ create: { width: cols * cell, height: Math.ceil(names.length / cols) * cell, channels: 3, background: '#ccc' } }).composite(comps).jpeg({ quality: 82 }).toFile(out);
