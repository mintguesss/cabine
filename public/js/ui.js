// 共用小工具：建立元素、圖示、提示訊息、底部面板、確認對話框。
// h() 會把顯示的文字（子元素字串、placeholder、title、aria-label、alt）自動翻成目前的介面語言（見 i18n.js）。
import { tr, locale } from './i18n.js';
const TRANSLATED_ATTRS = new Set(['placeholder', 'title', 'aria-label', 'alt']);

/** h('div.card', { onclick }, child1, child2) */
export function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  // 第二個參數不是屬性物件（是文字、數字 0、元素、陣列）時當成子元素
  if (props === null || props === undefined) props = {};
  else if (typeof props !== 'object' || props instanceof Node || Array.isArray(props)) { children.unshift(props); props = {}; }
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += (el.className ? ' ' : '') + v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : TRANSLATED_ATTRS.has(k) ? tr(String(v)) : v);
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(typeof c === 'string' ? tr(c) : String(c)));
  }
}

export function icon(name, cls = '') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'i ' + cls);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', `sprite.svg#i-${name}`);
  svg.append(use);
  return svg;
}

/** action：{ label, onClick }，例如「復原」；有按鈕時停久一點，讓人來得及按 */
export function toast(msg, { error = false, ms, action = null } = {}) {
  let gone = false;
  const hide = () => { if (gone) return; gone = true; el.classList.add('out'); setTimeout(() => el.remove(), 300); };
  const el = h('div.toast' + (error ? '.err' : ''), icon(error ? 'circle-alert' : 'check', 'i-sm'), h('span', { style: { flex: 1 } }, msg),
    action && h('button.toast-action', { onclick: () => { hide(); action.onClick(); } }, action.label));
  document.getElementById('toast-root').append(el);
  setTimeout(hide, ms ?? (action ? 6000 : 3200));
}

/** 底部面板。回傳 { el, close }。 */
export function sheet(build, { onClose } = {}) {
  const root = document.getElementById('sheet-root');
  const backdrop = h('div.sheet-backdrop');
  const panel = h('div.sheet', { role: 'dialog', 'aria-modal': 'true' }, h('div.sheet-grip'));
  let closed = false;
  const close = () => {
    if (closed) return; closed = true;
    panel.classList.add('closing'); backdrop.classList.add('closing');
    document.removeEventListener('keydown', onKey);
    setTimeout(() => { panel.remove(); backdrop.remove(); onClose?.(); }, 280);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  backdrop.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  // 往下拖曳關閉（手機）
  let y0 = null;
  panel.addEventListener('touchstart', (e) => { if (panel.scrollTop <= 0) y0 = e.touches[0].clientY; }, { passive: true });
  panel.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    const dy = e.touches[0].clientY - y0;
    if (dy > 0) panel.style.transform = `translate(-50%, ${dy}px)`;
  }, { passive: true });
  panel.addEventListener('touchend', (e) => {
    if (y0 == null) return;
    const dy = e.changedTouches[0].clientY - y0;
    y0 = null; panel.style.transform = '';
    if (dy > 110) close();
  });
  append(panel, [build(close)]);
  root.append(backdrop, panel);
  return { el: panel, close };
}

export function confirmSheet({ title, body, ok = '確定', danger = false }) {
  return new Promise((resolve) => {
    let answered = false;
    sheet((close) => h('div',
      h('h3.display-zh', { style: { fontSize: '24px' } }, title),
      body && h('p.lede', body),
      h('div', { style: { display: 'grid', gap: '10px', marginTop: '24px' } },
        h('button.btn' + (danger ? '.btn-danger' : '.btn-accent') + '.btn-block', { onclick: () => { answered = true; resolve(true); close(); } }, ok),
        h('button.btn.btn-ghost.btn-block', { onclick: () => close() }, '取消'),
      ),
    ), { onClose: () => { if (!answered) resolve(false); } });
  });
}

// 沒指定哪一張時：有 AI 整理過的商品圖就用它（月曆、統計、清單的小圖也一致），沒有才用去背縮圖
export const imgUrl = (item, kind) => {
  const k = kind || (item.images?.flat ? 'flat' : 'thumb');
  return item.images?.[k] ? `images/${item.images[k]}` : '';
};
// 試用版的辨識展示：切出來的圖事先放在 images/（scan-…-thumb.webp）
export const tempUrl = (tempId, kind = 'thumb') => (window.CABINE_DEMO ? `images/${tempId}-${kind}.webp` : `/api/tmp/${tempId}/${kind}`);

export function colorDot(c, palette) {
  return h('span.swatch', { style: { background: c.hex || palette?.[c.name] || '#999' }, title: c.name });
}

export function fmtDate(d) {
  return new Date(d).toLocaleDateString(locale, { month: 'numeric', day: 'numeric' });
}

export function daysSince(d) {
  if (!d) return null;
  return Math.floor((Date.now() - new Date(d).getTime()) / 864e5);
}

// ---------- 可收合的區塊（衣物屬性、設定頁）：記得使用者上次打開哪些 ----------
const FOLD_KEY = 'cabine-folds';
const openFolds = (() => { try { return new Set(JSON.parse(localStorage.getItem(FOLD_KEY)) || []); } catch { return new Set(); } })();

/**
 * 可收合的區塊：標題列顯示目前的摘要，點開才看到全部欄位。
 * @param key 記住打開狀態用（同一個 key 的區塊一起記）
 * @param title 標題
 * @param summary 摘要文字（已翻譯），或回傳摘要的函式（回傳的 update() 會重算）
 * @returns 元素，el.update() 重新計算摘要
 */
export function fold(key, title, summary, ...body) {
  const sum = h('span.fold-sum');
  const update = () => { sum.textContent = typeof summary === 'function' ? summary() : (summary || ''); };
  update();
  const el = h('details.fold', {
    open: key != null && openFolds.has(key),
    ontoggle: () => {
      if (key == null) return; // 不記住開關（例如衣物頁：每次打開都收著）
      if (el.open) openFolds.add(key); else openFolds.delete(key);
      try { localStorage.setItem(FOLD_KEY, JSON.stringify([...openFolds])); } catch { /* 存不了就算了 */ }
    },
  }, h('summary', h('span.fold-title', title), sum, icon('chevron-right', 'i-sm fold-chev')), h('div.fold-body', body));
  el.update = update;
  return el;
}
