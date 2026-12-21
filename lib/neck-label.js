// 商品圖的領標：生成模型常在後領內側畫一塊領標（紅色、白色小方塊），原本的衣服沒有、也不需要。
// 找領口正中間、和周圍布料顏色差很多的一小塊，用周圍的布料顏色補掉。
import sharp from 'sharp';
import { rgbToLab } from './colors.js';


/**
 * 找領標。回傳 { mask: Uint8Array（和圖一樣大，1＝領標）, box } 或 null。
 * rgba：raw RGBA，w×h。
 */
export function findNeckLabel(rgba, w, h) {
  // 衣服範圍（不透明的部分）
  let x1 = w, y1 = h, x2 = -1, y2 = -1, n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (rgba[(y * w + x) * 4 + 3] < 128) continue;
    n++; if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y;
  }
  if (x2 < 0) return null;
  const gw = x2 - x1 + 1, gh = y2 - y1 + 1, cx = (x1 + x2) / 2;
  // 領口：上緣往下 14%、中間左右各 13%
  const rx1 = Math.round(cx - gw * 0.13), rx2 = Math.round(cx + gw * 0.13);
  const ry1 = y1, ry2 = Math.round(y1 + gh * 0.14);
  const lab = new Float32Array(w * h * 3);
  const opaque = (i) => rgba[i * 4 + 3] >= 200;
  for (let y = ry1; y <= ry2; y++) for (let x = rx1; x <= rx2; x++) {
    const i = y * w + x;
    const [L, A, B] = rgbToLab([rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]]);
    lab[i * 3] = L; lab[i * 3 + 1] = A; lab[i * 3 + 2] = B;
  }
  // 領口的布料顏色：這一區不透明像素的中位數
  const vals = [[], [], []];
  for (let y = ry1; y <= ry2; y++) for (let x = rx1; x <= rx2; x++) {
    const i = y * w + x;
    if (!opaque(i)) continue;
    for (let c = 0; c < 3; c++) vals[c].push(lab[i * 3 + c]);
  }
  if (vals[0].length < 50) return null;
  const med = vals.map((v) => v.sort((a, b) => a - b)[v.length >> 1]);
  // 和布料差很多的像素連成一塊一塊，找像領標的那塊。
  // 分開找「比布料亮」「比布料暗」「顏色不同」：領標常和後領內側的陰影連在一起（一個亮一個暗），分開才切得開。
  // 門檻由嚴到鬆試，第一個找到的就用
  const tests = [];
  for (const t of [40, 28, 20, 14]) { tests.push((p) => p[0] - med[0] > t); tests.push((p) => med[0] - p[0] > t); }
  for (const t of [30, 20, 12]) tests.push((p) => Math.hypot(p[1] - med[1], p[2] - med[2]) > t);
  for (const test of tests) {
    const diff = new Uint8Array(w * h);
    for (let y = ry1; y <= ry2; y++) for (let x = rx1; x <= rx2; x++) {
      const i = y * w + x;
      if (opaque(i) && test([lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2]])) diff[i] = 1;
    }
    const found = pickLabel(diff, w, n, { rx1, rx2, ry1, ry2, cx, gw }, opaque);
    if (found) {
      // 領標上的字（顏色和領標不同）不在這一塊裡：整個框都補掉
      const mask = new Uint8Array(w * h);
      const { x1: bx1, y1: by1, x2: bx2, y2: by2 } = found;
      for (let y = by1; y <= by2; y++) for (let x = bx1; x <= bx2; x++) mask[y * w + x] = 1;
      return { mask, box: found };
    }
  }
  return null;
}

function pickLabel(diff, w, n, { rx1, rx2, ry1, ry2, cx, gw }, opaque) {
  const seen = new Uint8Array(diff.length);
  let best = null;
  for (let y = ry1; y <= ry2; y++) for (let x = rx1; x <= rx2; x++) {
    const s = y * w + x;
    if (!diff[s] || seen[s]) continue;
    const stack = [s];
    let count = 0;
    seen[s] = 1;
    let bx1 = x, bx2 = x, by1 = y, by2 = y, edge = false;
    while (stack.length) {
      const i = stack.pop(); count++;
      const ix = i % w, iy = (i / w) | 0;
      if (ix < bx1) bx1 = ix; if (ix > bx2) bx2 = ix; if (iy < by1) by1 = iy; if (iy > by2) by2 = iy;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = ix + dx, ny = iy + dy;
        if (nx < rx1 || nx > rx2 || ny < ry1 || ny > ry2) { edge = true; continue; }
        const j = ny * w + nx;
        if (!opaque(j)) edge = true; // 碰到透明的地方：是衣服邊緣、不是領標
        if (diff[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    const bw = bx2 - bx1 + 1, bh = by2 - by1 + 1;
    const frac = count / n;
    // 領標：一小塊（佔整件 0.03%～1.5%）、在中間、不碰邊、形狀大致方正、填滿自己的框
    if (edge || frac < 0.0003 || frac > 0.015) continue;
    if (Math.abs((bx1 + bx2) / 2 - cx) > gw * 0.06) continue;
    if (bw / bh > 4 || bh / bw > 3) continue;
    if (count / (bw * bh) < 0.45) continue;
    if (!best || count > best.count) best = { count, x1: bx1, y1: by1, x2: bx2, y2: by2 };
  }
  return best;
}

/** 把遮罩（往外擴 r 像素）的地方用周圍像素慢慢擴散補起來 */
export function fillMask(rgba, w, h, mask, r = 2) {
  const m = new Uint8Array(mask);
  for (let k = 0; k < r; k++) {
    const g = new Uint8Array(m);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!m[i] && (m[i - 1] || m[i + 1] || m[i - w] || m[i + w])) g[i] = 1;
    }
    m.set(g);
  }
  // 先一列一列補：每一段用同一列左右兩端的顏色線性內插（領口的羅紋邊幾乎是水平的，這樣補不會切斷它）
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      if (!m[y * w + x]) { x++; continue; }
      let e = x;
      while (e < w && m[y * w + e]) e++;
      const L = x - 1, R = e;
      const ok = (xx) => xx >= 0 && xx < w && !m[y * w + xx] && rgba[(y * w + xx) * 4 + 3] >= 128;
      if (ok(L) && ok(R)) {
        for (let k = x; k < e; k++) {
          const t = (k - L) / (R - L), i = (y * w + k) * 4, a = (y * w + L) * 4, b = (y * w + R) * 4;
          for (let c = 0; c < 3; c++) rgba[i + c] = rgba[a + c] * (1 - t) + rgba[b + c] * t;
          m[y * w + k] = 0;
        }
      }
      x = e;
    }
  }
  // 剩下的（碰到透明邊緣的）再用周圍擴散補
  const idx = [];
  for (let i = 0; i < m.length; i++) if (m[i] && rgba[i * 4 + 3] >= 128) idx.push(i);
  // 由外往內：每一輪補「旁邊已經有顏色」的像素
  let left = idx.filter((i) => m[i]);
  for (let round = 0; round < 200 && left.length; round++) {
    const next = [], done = [];
    for (const i of left) {
      let s0 = 0, s1 = 0, s2 = 0, c = 0;
      for (const j of [i - 1, i + 1, i - w, i + w, i - w - 1, i - w + 1, i + w - 1, i + w + 1]) {
        if (j < 0 || j >= m.length || m[j] || rgba[j * 4 + 3] < 128) continue;
        s0 += rgba[j * 4]; s1 += rgba[j * 4 + 1]; s2 += rgba[j * 4 + 2]; c++;
      }
      if (c >= 2) done.push([i, s0 / c, s1 / c, s2 / c]); else next.push(i);
    }
    if (!done.length) break;
    for (const [i, a, b, d] of done) { rgba[i * 4] = a; rgba[i * 4 + 1] = b; rgba[i * 4 + 2] = d; m[i] = 0; }
    left = next;
  }
  return rgba;
}

/** 商品圖（PNG／WebP，有透明背景）→ 拿掉領標後的 PNG；沒找到就原封不動回傳 null */
export async function removeNeckLabel(buf) {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const found = findNeckLabel(data, info.width, info.height);
  if (!found) return null;
  fillMask(data, info.width, info.height, found.mask, Math.max(2, Math.round(info.width / 300)));
  return { png: await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer(), box: found.box };
}
