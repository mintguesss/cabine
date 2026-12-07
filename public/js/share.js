// 穿搭分享圖：把拼貼畫成一張寬 1080 的圖（白底、衣物、標題、理由；高度跟著文字），手機用系統分享，電腦就下載。
import { t, tr } from './i18n.js';
import { toast } from './ui.js';

const W = 1080, PAD = 64;
const SANS = getComputedStyle(document.documentElement).getPropertyValue('--sans') || 'system-ui, sans-serif';

function loadImg(src) {
  return new Promise((ok) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => ok(null);
    img.src = src;
  });
}

function wrap(ctx, text, maxW) {
  const lines = [];
  let line = '';
  // 中文逐字斷行，英文盡量在空白斷
  for (const ch of text) {
    const next = line + ch;
    if (ctx.measureText(next).width > maxW && line) {
      const sp = line.lastIndexOf(' ');
      if (/[a-z]/i.test(ch) && sp > 0) { lines.push(line.slice(0, sp)); line = line.slice(sp + 1) + ch; } else { lines.push(line); line = ch; }
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * @param {HTMLElement} collageEl 穿搭卡的拼貼（.look-canvas），照它的排版畫
 * @param {string} title
 * @param {string[]} reasons
 */
export async function lookImage(collageEl, title, reasons = []) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  // 先排好文字，才知道圖要多高
  const TITLE = `700 46px ${SANS}`, BODY = `400 32px ${SANS}`;
  ctx.font = TITLE;
  const titleLines = wrap(ctx, title, W - PAD * 2).slice(0, 2);
  ctx.font = BODY;
  const reasonLines = [...new Set(reasons)].slice(0, 3).flatMap((r) => wrap(ctx, '· ' + r, W - PAD * 2).slice(0, 2));
  const boxW = W - PAD * 2, boxH = 900, boxX = PAD, boxY = PAD;
  const H = boxY + boxH + 56 + titleLines.length * 58 + (reasonLines.length ? 16 + reasonLines.length * 44 : 0) + 96;
  c.width = W; c.height = H;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // 拼貼區：照穿搭卡 4:5 的排版，置中放進上方的框
  ctx.fillStyle = '#f4f4f6';
  ctx.beginPath(); ctx.roundRect(boxX, boxY, boxW, boxH, 36); ctx.fill();
  // 拼貼原本是 4:5，這裡框比較寬：位置照比例攤開，衣服本身維持原比例
  const innerH = boxH, innerW = boxW * 0.92, innerX = boxX + (boxW - innerW) / 2;
  const pieces = [...collageEl.querySelectorAll('.piece')];
  const imgs = await Promise.all(pieces.map((p) => loadImg(p.querySelector('img')?.src)));
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.12)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 8;
  pieces.forEach((p, k) => {
    const img = imgs[k];
    if (!img) return;
    const pct = (v) => parseFloat(v) / 100;
    const x = innerX + pct(p.style.left) * innerW, y = boxY + pct(p.style.top) * innerH;
    const w = pct(p.style.width) * innerW, h = pct(p.style.height) * innerH;
    const s = Math.min(w / img.naturalWidth, h / img.naturalHeight);
    const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  });
  ctx.restore();

  // 標題與理由
  let y = boxY + boxH + 56 + 46;
  ctx.fillStyle = '#111114';
  ctx.font = TITLE;
  for (const line of titleLines) { ctx.fillText(line, PAD, y); y += 58; }
  y += 16 - 58 + 44;
  ctx.fillStyle = '#55555c';
  ctx.font = BODY;
  for (const line of reasonLines) { ctx.fillText(line, PAD, y); y += 44; }
  // 浮水印
  ctx.fillStyle = '#9a9aa2';
  ctx.font = `700 28px ${SANS}`;
  ctx.textAlign = 'right';
  ctx.fillText('Cabine', W - PAD, H - 52);
  ctx.textAlign = 'left';
  ctx.font = `400 26px ${SANS}`;
  ctx.fillText(new Date().toLocaleDateString(document.documentElement.lang || undefined), PAD, H - 52);

  return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.92));
}

/** 產生分享圖：能用系統分享（手機）就分享，不能就下載 */
export async function shareLook(collageEl, title, reasons) {
  try {
    const blob = await lookImage(collageEl, tr(title), reasons.map(tr));
    const file = new File([blob], 'cabine-outfit.jpg', { type: 'image/jpeg' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: tr(title) }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = file.name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast(t('已下載穿搭圖'));
  } catch (e) { toast(e.message, { error: true }); }
}
