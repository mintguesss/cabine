// 把多張圖拼成一張索引圖（每格左上角標號），方便人工檢視與標註
import sharp from 'sharp';
const [out, ...files] = process.argv.slice(2);
const cell = 360, cols = 5, rows = Math.ceil(files.length / cols);
const comps = [];
for (let i = 0; i < files.length; i++) {
  const img = await sharp(files[i]).rotate().resize(cell - 8, cell - 8, { fit: 'contain', background: '#fff' }).toBuffer();
  const tag = Buffer.from(`<svg width="60" height="34"><rect width="60" height="34" fill="#000"/><text x="8" y="25" font-size="22" fill="#fff" font-family="Arial">${i}</text></svg>`);
  comps.push({ input: img, left: (i % cols) * cell + 4, top: Math.floor(i / cols) * cell + 4 });
  comps.push({ input: tag, left: (i % cols) * cell + 4, top: Math.floor(i / cols) * cell + 4 });
}
await sharp({ create: { width: cols * cell, height: rows * cell, channels: 3, background: '#ddd' } }).composite(comps).jpeg({ quality: 80 }).toFile(out);
files.forEach((f, i) => console.log(i, f.split(/[\/]/).pop()));
