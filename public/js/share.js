// 穿搭分享圖：把拼貼畫成一張寬 1080 的圖（象牙白底、衣物、細黑體標題、理由；高度跟著文字），手機用系統分享，電腦就下載。
import { t, tr } from './i18n.js';
import { toast } from './ui.js';

const W = 1080, PAD = 64;
// 字型跟著目前的風格（精品／經典）走，所以每次畫的時候才讀
const cssVar = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
const spacing = (ctx, px) => { if ('letterSpacing' in ctx) ctx.letterSpacing = px + 'px'; };
// 分享圖固定用淺色，和 App 的深淺模式無關
const BOUTIQUE = { paper: '#f4eee4', ink: '#1d1813', ink2: '#4f4538', muted: '#8f8270', gold: '#b8955a', goldInk: '#8a6a3a' };
const CLASSIC = { paper: '#ffffff', ink: '#111114', ink2: '#55555c', muted: '#9a9aa2', box: '#f4f4f6' };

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
  const classic = document.documentElement.dataset.skin === 'classic';
  const C = classic ? CLASSIC : BOUTIQUE;
  const SANS = cssVar('--sans', 'system-ui, sans-serif'), SERIF = cssVar('--serif', SANS), LOGO = cssVar('--logo', 'Didot, serif');
  const TITLE = classic ? `700 46px ${SANS}` : `300 46px ${SERIF}`, BODY = classic ? `400 32px ${SANS}` : `300 29px ${SANS}`;
  const track = (px) => spacing(ctx, classic ? 0 : px);
  // 中文字型照字元分塊下載：先把會畫到的字載好，畫的時候才不會退回系統字
  await Promise.all([document.fonts?.load(TITLE, title), document.fonts?.load(BODY, reasons.join('')), document.fonts?.load(`400 30px ${LOGO}`, 'CABINE')]).catch(() => {});
  ctx.font = TITLE;
  track(6);
  const titleLines = wrap(ctx, title, W - PAD * 2).slice(0, 2);
  ctx.font = BODY;
  track(2);
  const reasonLines = [...new Set(reasons)].slice(0, 3).flatMap((r) => wrap(ctx, (classic ? '· ' : '— ') + r, W - PAD * 2).slice(0, 2));
  const boxW = W - PAD * 2, boxH = 900, boxX = PAD, boxY = PAD;
  const H = boxY + boxH + 56 + titleLines.length * 58 + (reasonLines.length ? 16 + reasonLines.length * 44 : 0) + (classic ? 96 : 150);
  c.width = W; c.height = H;
  ctx.fillStyle = C.paper;
  ctx.fillRect(0, 0, W, H);

  // 拼貼區：照穿搭卡 4:5 的排版，置中放進上方的框
  if (classic) {
    ctx.fillStyle = C.box;
    ctx.beginPath(); ctx.roundRect(boxX, boxY, boxW, boxH, 36); ctx.fill();
  } else {
    // 展示櫃打光：中間亮、四周暗，外加一圈金色細框
    const lit = ctx.createRadialGradient(boxX + boxW / 2, boxY + boxH * 0.3, 40, boxX + boxW / 2, boxY + boxH * 0.45, boxH * 0.75);
    lit.addColorStop(0, '#fffdf8'); lit.addColorStop(0.55, '#f2eadd'); lit.addColorStop(1, '#e3d6c2');
    ctx.fillStyle = lit;
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeStyle = C.gold; ctx.globalAlpha = 0.6; ctx.lineWidth = 2;
    ctx.strokeRect(boxX + 18, boxY + 18, boxW - 36, boxH - 36);
    ctx.globalAlpha = 1;
  }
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
  ctx.fillStyle = C.ink;
  ctx.font = TITLE;
  track(6);
  for (const line of titleLines) { ctx.fillText(line, PAD, y); y += 58; }
  y += 16 - 58 + 44;
  ctx.fillStyle = C.ink2;
  ctx.font = BODY;
  track(2);
  for (const line of reasonLines) { ctx.fillText(line, PAD, y); y += 44; }
  if (classic) {
    // 經典版：右下角淡灰浮水印、左下日期
    ctx.fillStyle = C.muted;
    ctx.font = `700 28px ${SANS}`;
    ctx.textAlign = 'right';
    ctx.fillText('Cabine', W - PAD, H - 52);
    ctx.textAlign = 'left';
    ctx.font = `400 26px ${SANS}`;
    ctx.fillText(new Date().toLocaleDateString(document.documentElement.lang || undefined), PAD, H - 52);
    return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.92));
  }
  // 底部：金色漸層細線＋字距拉開的大寫字樣
  const rule = ctx.createLinearGradient(PAD, 0, W - PAD, 0);
  rule.addColorStop(0, 'rgba(184,149,90,0)'); rule.addColorStop(0.5, C.gold); rule.addColorStop(1, 'rgba(184,149,90,0)');
  ctx.fillStyle = rule;
  ctx.fillRect(PAD, H - 104, W - PAD * 2, 2);
  ctx.fillStyle = C.goldInk;
  ctx.font = `400 32px ${LOGO}`;
  ctx.textAlign = 'right';
  spacing(ctx, 12);
  ctx.fillText('CABINE', W - PAD + 12, H - 50);
  spacing(ctx, 3);
  ctx.textAlign = 'left';
  ctx.fillStyle = C.muted;
  ctx.font = `300 24px ${SANS}`;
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

// 先抓好的圖：iPhone 的分享選單只能在點下去的當下叫出來，點了才去抓圖就來不及了
const ready = new Map();
export function preloadImage(url, name) {
  if (!ready.has(url)) ready.set(url, fetch(url).then((r) => r.blob()).then((b) => new File([b], name, { type: b.type || 'image/jpeg' })).catch(() => null));
}
const standalone = () => navigator.standalone || matchMedia('(display-mode: standalone)').matches;

/** 存一張圖：手機用系統分享選單（iPhone 可選「儲存影像」），電腦才直接下載。
 *  iPhone 加到主畫面時，直接點下載連結會把整個 App 換成那張圖、沒有返回鍵，所以絕不走那條路 */
export async function saveImage(url, name) {
  try {
    preloadImage(url, name);
    const file = await ready.get(url);
    if (file && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    // 主畫面 App 裡分享不了：開新視窗看圖（有「完成」可以關），長按就能存
    if (standalone()) { window.open(url, '_blank'); return; }
    const a = document.createElement('a');
    a.href = file ? URL.createObjectURL(file) : url;
    a.download = name;
    document.body.append(a); a.click(); a.remove();
    if (file) setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  } catch (e) { toast(e.message, { error: true }); }
}
