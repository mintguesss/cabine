// 遮罩的放大／縮小（形態學）。sharp 0.35 起 dilate／erode 把「暗色」當前景：
// 對白色遮罩呼叫 dilate 反而會變小。這裡第一次用時測一次實際方向，之後一律用 grow／shrink 的固定語意。
import sharp from 'sharp';

let ops = null;
async function detect() {
  const w = 12;
  const m = Buffer.alloc(w * w);
  for (let y = 4; y < 8; y++) for (let x = 4; x < 8; x++) m[y * w + x] = 255;
  const d = await sharp(m, { raw: { width: w, height: w, channels: 1 } }).dilate(1).extractChannel(0).raw().toBuffer();
  let before = 0, after = 0;
  for (let i = 0; i < m.length; i++) { if (m[i] > 127) before++; if (d[i] > 127) after++; }
  return after > before ? { grow: 'dilate', shrink: 'erode' } : { grow: 'erode', shrink: 'dilate' };
}

/** 回傳 { grow, shrink }：sharp 方法名稱，用法 img[ops.grow](r)。 */
export async function maskOps() {
  return (ops ||= await detect());
}
