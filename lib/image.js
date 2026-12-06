// 照片前處理：依 EXIF 轉正、縮到工作尺寸。
import sharp from 'sharp';

const WORK_MAX = 1600;

export async function normalizeImage(buf) {
  const { data, info } = await sharp(buf)
    .rotate()
    .resize(WORK_MAX, WORK_MAX, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 92 })
    .toBuffer({ resolveWithObject: true });
  return { buf: data, width: info.width, height: info.height };
}

/**
 * 估計照片的光源色偏（室內黃光）：取最亮的 5% 像素當「應該是白色」的參考，
 * 色偏明顯時回傳每個色版的增益，用來把衣物顏色拉回接近正常光線下的樣子。
 * 校正多少看色偏有多重：輕微偏黃時最亮的東西可能本來就是米白（例如床單），只校正六成；
 * 偏得很重（黃色燈泡下藍色版只剩紅色的七成以下）沒有哪種米白布會這麼黃，就幾乎全部拉回。
 * 整張的平均色（gray world）方向不一致時表示最亮的東西可能真的有顏色，校正減半。
 * 增益以最亮的色版為準往上補（不把紅色壓暗），白衣服校正後才不會變灰。
 */
export async function estimateColorCast(buf) {
  const { data } = await sharp(buf).resize(128, 128, { fit: 'inside' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const px = [];
  const avg = [0, 0, 0];
  for (let i = 0; i < data.length; i += 3) {
    px.push([data[i], data[i + 1], data[i + 2]]);
    for (let c = 0; c < 3; c++) avg[c] += data[i + c];
  }
  px.sort((a, b) => (b[0] + b[1] + b[2]) - (a[0] + a[1] + a[2]));
  const top = px.slice(0, Math.max(1, Math.ceil(px.length * 0.05)));
  const w = [0, 1, 2].map((c) => top.reduce((s, p) => s + p[c], 0) / top.length);
  const mean = (w[0] + w[1] + w[2]) / 3;
  const spread = (Math.max(...w) - Math.min(...w)) / (mean || 1);
  if (spread < 0.08 || mean < 60) return null; // 色偏不明顯，或整張太暗估不準
  let strength = 0.6 + 0.4 * Math.min(1, Math.max(0, (spread - 0.15) / 0.15));
  // 平均色也往同一邊偏（藍色版相對紅色版偏低／偏高）才算光源色偏
  const warmPatch = w[2] < w[0];
  const warmAll = avg[2] < avg[0];
  if (warmPatch !== warmAll) strength *= 0.5;
  const peak = Math.max(...w);
  const gains = w.map((v) => Math.pow(peak / Math.max(1, v), strength));
  return { gains, white: w.map(Math.round), strength: +strength.toFixed(2) };
}

/** 把色偏增益套到（可能帶透明通道的）圖片上。 */
export async function applyColorCast(buf, cast) {
  if (!cast) return buf;
  const [r, g, b] = cast.gains;
  return sharp(buf).ensureAlpha().linear([r, g, b, 1], [0, 0, 0, 0]).png().toBuffer();
}

/**
 * 橫躺拍的褲子、洋裝轉成直的（寬度明顯大於高度時）。判斷哪一端朝上：
 *   褲子：褲頭是實心一整塊，褲管張開中間有空隙 → 「填滿比例」高的一端朝上
 *   洋裝：裙襬比肩膀寬 → 垂直範圍小的一端朝上
 */
export async function autoUpright(png, category) {
  if (!['下身', '洋裝連身'].includes(category)) return png;
  const { data, info } = await sharp(png).ensureAlpha().extractChannel(3).raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  if (w < h * 1.25) return png;
  const measure = (x0, x1) => {
    let top = h, bottom = -1, filled = 0;
    for (let x = x0; x < x1; x++) for (let y = 0; y < h; y++) {
      if (data[y * w + x] > 128) { filled++; if (y < top) top = y; if (y > bottom) bottom = y; }
    }
    const span = bottom < 0 ? 0 : bottom - top + 1;
    return { span, fill: span ? filled / (span * (x1 - x0)) : 0 };
  };
  const band = Math.max(1, Math.round(w * 0.12));
  const L = measure(0, band), R = measure(w - band, w);
  const rightUp = category === '下身' ? R.fill >= L.fill : R.span <= L.span;
  // rotate(270) = 逆時針 90 度：右端朝上
  return sharp(png).rotate(rightUp ? 270 : 90).png().toBuffer();
}
