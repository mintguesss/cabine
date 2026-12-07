// 產生 App 圖示（icon.svg、PWA 用的 PNG、maskable）：墨黑底＋金箔漸層的字母 C，
// 字形直接從頂欄字樣用的 Bodoni Moda 字型檔讀出來轉成路徑，和 App 裡的 CABINE 是同一套字。
// 用法：node scripts/make-icons.mjs
import fs from 'node:fs';
import zlib from 'node:zlib';
import sharp from 'sharp';

const NOIR = '#16120e';
// 和 styles.css 的 --foil 同一組金色
const FOIL = [['0', '#8c6b3c'], ['0.22', '#c9a66b'], ['0.38', '#f4e4b8'], ['0.54', '#b8935a'], ['0.7', '#ead49f'], ['1', '#9b7843']];

/** 讀 WOFF（zlib 壓縮的 TrueType），回傳各表格的內容 */
function readWoff(file) {
  const b = fs.readFileSync(file);
  if (b.toString('latin1', 0, 4) !== 'wOFF') throw new Error('不是 WOFF 檔');
  const n = b.readUInt16BE(12), tables = {};
  for (let i = 0; i < n; i++) {
    const o = 44 + i * 20;
    const tag = b.toString('latin1', o, o + 4), off = b.readUInt32BE(o + 4), comp = b.readUInt32BE(o + 8), orig = b.readUInt32BE(o + 12);
    const raw = b.subarray(off, off + comp);
    tables[tag] = comp < orig ? zlib.inflateSync(raw) : raw;
  }
  return tables;
}

/** 字元 → 字形編號（cmap format 4） */
function glyphIndex(t, ch) {
  const cmap = t.cmap, code = ch.codePointAt(0);
  const nt = cmap.readUInt16BE(2);
  for (let i = 0; i < nt; i++) {
    const pid = cmap.readUInt16BE(4 + i * 8), eid = cmap.readUInt16BE(6 + i * 8), off = cmap.readUInt32BE(8 + i * 8);
    if (!(pid === 3 && eid === 1) && pid !== 0) continue;
    if (cmap.readUInt16BE(off) !== 4) continue;
    const segX2 = cmap.readUInt16BE(off + 6), ends = off + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ranges = deltas + segX2;
    for (let s = 0; s < segX2 / 2; s++) {
      const end = cmap.readUInt16BE(ends + s * 2), start = cmap.readUInt16BE(starts + s * 2);
      if (code < start || code > end) continue;
      const delta = cmap.readInt16BE(deltas + s * 2), ro = cmap.readUInt16BE(ranges + s * 2);
      if (!ro) return (code + delta) & 0xffff;
      const g = cmap.readUInt16BE(ranges + s * 2 + ro + (code - start) * 2);
      return g ? (g + delta) & 0xffff : 0;
    }
  }
  return 0;
}

/** 字形的輪廓 → SVG 路徑（TrueType 二次曲線；y 軸翻轉、平移、縮放） */
function glyphPath(t, gid, { x = 0, y = 0, scale = 1 } = {}) {
  const long = t.head.readInt16BE(50) === 1;
  const at = (i) => (long ? t.loca.readUInt32BE(i * 4) : t.loca.readUInt16BE(i * 2) * 2);
  const start = at(gid), end = at(gid + 1);
  if (start === end) return '';
  const g = t.glyf.subarray(start, end);
  const nc = g.readInt16BE(0);
  if (nc < 0) throw new Error('組合字形不支援');
  const endPts = Array.from({ length: nc }, (_, i) => g.readUInt16BE(10 + i * 2));
  const np = endPts[nc - 1] + 1;
  let p = 10 + nc * 2;
  p += 2 + g.readUInt16BE(p);
  const flags = [];
  while (flags.length < np) {
    const f = g[p++];
    flags.push(f);
    if (f & 8) { let r = g[p++]; while (r--) flags.push(f); }
  }
  const coords = (short, same) => {
    let v = 0;
    return flags.map((f) => {
      if (f & short) { const d = g[p++]; v += f & same ? d : -d; } else if (!(f & same)) { v += g.readInt16BE(p); p += 2; }
      return v;
    });
  };
  const xs = coords(2, 16), ys = coords(4, 32);
  const P = (i) => [x + xs[i] * scale, y - ys[i] * scale];
  const f2 = (v) => +v.toFixed(2);
  let d = '', s = 0;
  for (const e of endPts) {
    const pts = [];
    for (let i = s; i <= e; i++) pts.push({ p: P(i), on: !!(flags[i] & 1) });
    s = e + 1;
    // 起點要是曲線上的點；兩個控制點中間補一個隱含的曲線點
    let k = pts.findIndex((q) => q.on);
    if (k < 0) { pts.unshift({ p: [(pts[0].p[0] + pts.at(-1).p[0]) / 2, (pts[0].p[1] + pts.at(-1).p[1]) / 2], on: true }); k = 0; }
    const ring = [...pts.slice(k), ...pts.slice(0, k)];
    d += `M${f2(ring[0].p[0])} ${f2(ring[0].p[1])}`;
    for (let i = 1; i <= ring.length; i++) {
      const cur = ring[i % ring.length];
      if (cur.on) { d += `L${f2(cur.p[0])} ${f2(cur.p[1])}`; continue; }
      const nxt = ring[(i + 1) % ring.length];
      const to = nxt.on ? nxt.p : [(cur.p[0] + nxt.p[0]) / 2, (cur.p[1] + nxt.p[1]) / 2];
      d += `Q${f2(cur.p[0])} ${f2(cur.p[1])} ${f2(to[0])} ${f2(to[1])}`;
      if (nxt.on) i++;
    }
    d += 'Z';
  }
  return d;
}

/** 字形外框（用來置中） */
function glyphBox(t, gid) {
  const long = t.head.readInt16BE(50) === 1;
  const off = long ? t.loca.readUInt32BE(gid * 4) : t.loca.readUInt16BE(gid * 2) * 2;
  const g = t.glyf.subarray(off);
  return { xMin: g.readInt16BE(2), yMin: g.readInt16BE(4), xMax: g.readInt16BE(6), yMax: g.readInt16BE(8) };
}

const font = readWoff('node_modules/@fontsource/bodoni-moda/files/bodoni-moda-latin-400-normal.woff');
const gid = glyphIndex(font, 'C');
const box = glyphBox(font, gid);

/** 圖示：size 是邊長，letter 是字母高度佔邊長的比例 */
function iconSvg({ size = 512, letter = 0.5, radius = 0 } = {}) {
  const scale = (size * letter) / (box.yMax - box.yMin);
  const w = (box.xMax - box.xMin) * scale, h = (box.yMax - box.yMin) * scale;
  // 光學置中：字母稍微往上一點
  const x = (size - w) / 2 - box.xMin * scale, y = (size + h) / 2 + box.yMin * scale - size * 0.012;
  const rule = size * 0.16, ry = (size + h) / 2 + size * 0.07;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">
  <defs><linearGradient id="foil" gradientUnits="userSpaceOnUse" x1="${size * 0.18}" y1="${size * 0.38}" x2="${size * 0.82}" y2="${size * 0.62}">${FOIL.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient></defs>
  <rect width="${size}" height="${size}"${radius ? ` rx="${radius}"` : ''} fill="${NOIR}"/>
  <path d="${glyphPath(font, gid, { x, y, scale })}" fill="url(#foil)"/>
  <rect x="${(size - rule) / 2}" y="${ry.toFixed(1)}" width="${rule}" height="${(size * 0.005).toFixed(2)}" fill="url(#foil)"/>
</svg>
`;
}

fs.writeFileSync('public/icons/icon.svg', iconSvg({ radius: 96 }));
const square = Buffer.from(iconSvg());
for (const s of [192, 512]) await sharp(square).resize(s, s).png().toFile(`public/icons/icon-${s}.png`);
// maskable：系統會裁成圓形或圓角，字母縮小留安全邊距
await sharp(Buffer.from(iconSvg({ letter: 0.38 }))).resize(512, 512).png().toFile('public/icons/maskable-512.png');
console.log('icons ok');
