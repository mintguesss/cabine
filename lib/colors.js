// 從去背後的衣物像素量測主色，並對應到固定的中文色名。
// 量測結果再和 FashionSigLIP 的顏色判斷互相校正（室內黃光會讓照片偏色）。
import sharp from 'sharp';

export const PALETTE = {
  黑: '#1a1a1a',
  炭灰: '#3d3d3d',
  灰: '#8a8a8a',
  淺灰: '#c8c8c8',
  白: '#f7f7f5',
  米白: '#efe6d6',
  奶茶: '#c8ad8d',
  卡其: '#b39b6b',
  駝色: '#a87b4f',
  咖啡: '#6b4a2f',
  深咖啡: '#3e2a1e',
  酒紅: '#6d1f2c',
  紅: '#c62828',
  磚紅: '#a8452f',
  粉紅: '#f2a7b8',
  淺粉: '#f6d3d9',
  橘: '#e8772e',
  黃: '#f2cd3c',
  芥末黃: '#c9a227',
  橄欖綠: '#6b6b2e',
  墨綠: '#1f4030',
  綠: '#3f8f4f',
  薄荷綠: '#a8dcc4',
  灰綠: '#9aa58a',
  淺藍: '#a9c8e8',
  牛仔藍: '#4a6d94',
  藍: '#2a5db0',
  海軍藍: '#1f2a44',
  紫: '#6a4c93',
  薰衣草紫: '#c3b1e1',
  灰紫: '#a39aa6',
  金: '#c9a64b',
  銀: '#b8bcc2',
};
export const COLOR_NAMES = Object.keys(PALETTE);

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}

function srgbToLinear(c) {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
export function rgbToLab([r, g, b]) {
  const R = srgbToLinear(r), G = srgbToLinear(g), B = srgbToLinear(b);
  let x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  let y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  let z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  x = f(x); y = f(y); z = f(z);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
/** rgbToLab 的反函數（D65），回傳 0–255 的 [r, g, b] */
export function labToRgb([L, a, b]) {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const inv = (t) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
  const x = inv(fx) * 0.95047, y = inv(fy), z = inv(fz) * 1.08883;
  const lin = [x * 3.2406 - y * 1.5372 - z * 0.4986, -x * 0.9689 + y * 1.8758 + z * 0.0415, x * 0.0557 - y * 0.2040 + z * 1.0570];
  return lin.map((c) => {
    const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.max(0, c) ** (1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(v * 255)));
  });
}
const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

const PALETTE_LAB = COLOR_NAMES.map((name) => ({ name, lab: rgbToLab(hexToRgb(PALETTE[name])) }));
export function nearestColorName(rgb) {
  const lab = rgbToLab(rgb);
  let best = PALETTE_LAB[0], bestD = Infinity;
  for (const p of PALETTE_LAB) {
    const d = dist2(lab, p.lab);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best.name;
}

/**
 * 量測去背圖（RGBA PNG）的主色。
 * 只看不透明度高的像素，在 Lab 色彩空間做 k-means，再合併相近的群。
 * @returns {Promise<Array<{hex:string,name:string,share:number}>>}
 */
export async function measureColors(cutoutPng, k = 5) {
  const { data, info } = await sharp(cutoutPng)
    .ensureAlpha()
    .resize(128, 128, { fit: 'inside' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const px = [];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue;
    const rgb = [data[i], data[i + 1], data[i + 2]];
    px.push({ rgb, lab: rgbToLab(rgb) });
  }
  if (px.length < 20) return [];

  // k-means++ 初始化（固定亂數種子，讓同一張圖每次結果一樣）
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const centers = [px[Math.floor(rand() * px.length)].lab];
  while (centers.length < k) {
    const d = px.map((p) => Math.min(...centers.map((c) => dist2(p.lab, c))));
    const sum = d.reduce((a, b) => a + b, 0);
    if (sum === 0) break;
    let r = rand() * sum, idx = 0;
    while (r > d[idx]) r -= d[idx++];
    centers.push(px[Math.min(idx, px.length - 1)].lab);
  }

  const assign = new Array(px.length).fill(0);
  for (let iter = 0; iter < 12; iter++) {
    for (let i = 0; i < px.length; i++) {
      let best = 0, bestD = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d = dist2(px[i].lab, centers[c]);
        if (d < bestD) { bestD = d; best = c; }
      }
      assign[i] = best;
    }
    for (let c = 0; c < centers.length; c++) {
      const acc = [0, 0, 0]; let n = 0;
      for (let i = 0; i < px.length; i++) if (assign[i] === c) {
        acc[0] += px[i].lab[0]; acc[1] += px[i].lab[1]; acc[2] += px[i].lab[2]; n++;
      }
      if (n) centers[c] = acc.map((v) => v / n);
    }
  }

  let clusters = centers.map((lab, c) => {
    const members = px.filter((_, i) => assign[i] === c);
    const rgb = [0, 0, 0];
    for (const m of members) { rgb[0] += m.rgb[0]; rgb[1] += m.rgb[1]; rgb[2] += m.rgb[2]; }
    return { lab, n: members.length, rgb: members.length ? rgb.map((v) => v / members.length) : [0, 0, 0] };
  }).filter((c) => c.n > 0);

  // 合併 ΔE < 12 的相近色（皺褶陰影常被拆成兩群）
  clusters.sort((a, b) => b.n - a.n);
  const merged = [];
  for (const c of clusters) {
    const m = merged.find((x) => Math.sqrt(dist2(x.lab, c.lab)) < 12);
    if (m) {
      const n = m.n + c.n;
      m.rgb = m.rgb.map((v, i) => (v * m.n + c.rgb[i] * c.n) / n);
      m.lab = m.lab.map((v, i) => (v * m.n + c.lab[i] * c.n) / n);
      m.n = n;
    } else merged.push({ ...c });
  }

  return merged
    .map((c) => ({ hex: rgbToHex(c.rgb), name: nearestColorName(c.rgb), share: c.n / px.length }))
    .filter((c) => c.share >= 0.06)
    .sort((a, b) => b.share - a.share)
    .map((c) => ({ ...c, share: Math.round(c.share * 100) / 100 }));
}
