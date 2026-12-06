// 在圖上畫框檢視偵測結果：node draw-boxes.mjs in.jpg out.jpg "label,x1,y1,x2,y2" ...
import sharp from 'sharp';
const [inp, out, ...boxes] = process.argv.slice(2);
const m = await sharp(inp).metadata();
const colors = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#42d4f4', '#f032e6', '#bfef45'];
const svg = `<svg width="${m.width}" height="${m.height}" xmlns="http://www.w3.org/2000/svg">${boxes.map((b, i) => {
  const [l, x1, y1, x2, y2] = b.split(',');
  const c = colors[i % colors.length];
  return `<rect x="${x1}" y="${y1}" width="${x2 - x1}" height="${y2 - y1}" fill="none" stroke="${c}" stroke-width="5"/><rect x="${x1}" y="${y1}" width="${l.length * 14 + 12}" height="30" fill="${c}"/><text x="${+x1 + 6}" y="${+y1 + 22}" font-size="20" fill="#fff" font-family="Arial">${l}</text>`;
}).join('')}</svg>`;
await sharp(inp).composite([{ input: Buffer.from(svg) }]).jpeg().toFile(out);
