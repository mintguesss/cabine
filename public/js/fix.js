// 「哪裡不對？」：用講的或按鈕說明 AI 哪裡弄錯，先看它聽懂什麼，確定了才重跑。
// 衣物頁（整理完的商品圖）和試穿結果共用。
import { h, icon, sheet, toast } from './ui.js';
import { api } from './api.js';
import { t, tr } from './i18n.js';

const FIELD = { category: '類別', subcategory: '品項', color: '顏色', sleeve: '袖長', neckline: '領型', hem: '下襬', fitType: '版型', length: '長度' };
const VALUE = { 外放: '放在外面', 紮進: '紮進去', 平口: '平口（有肩帶）', 一字領: '一字領（平肩）', V領: 'V 領', '': '一般' };
const describe = (c) => {
  if (c.field === 'split') return t('拆成兩件');
  if (c.field === 'redraw') return t('多畫 3 張讓我挑');
  if (c.field === 'tiedSleeves') return t(c.value ? '袖子是綁在前面的' : '袖子不是綁在前面的');
  return `${t(FIELD[c.field])} → ${t(c.field === 'neckline' || VALUE[c.value] ? VALUE[c.value] || c.value : c.value)}`;
};
const same = (a, b) => a.itemId === b.itemId && a.field === b.field;

/** 這件衣服能按哪些按鈕：[[標題, [[文字, 欄位, 值]…]]…] */
function presets(it, mode) {
  const rows = [];
  if (it.category === '上衣') rows.push(['下襬', [['放在外面', 'hem', '外放'], ['紮進去', 'hem', '紮進']]]);
  if (['上衣', '洋裝連身'].includes(it.category)) rows.push(['領口', [['平口＋肩帶', 'neckline', '平口'], ['一字領', 'neckline', '一字領'], ['V 領', 'neckline', 'V領'], ['方領', 'neckline', '方領'], ['圓領', 'neckline', '']]]);
  if (['上衣', '洋裝連身', '外套'].includes(it.category)) rows.push(['袖子', [['長袖', 'sleeve', '長袖'], ['短袖', 'sleeve', '短袖'], ['無袖', 'sleeve', '無袖'], ...(it.category === '上衣' ? [['綁在前面', 'tiedSleeves', true]] : [])]]);
  if (it.category === '下身') rows.push(['版型', [['寬一點', 'fitType', '寬鬆'], ['合身一點', 'fitType', '合身']]]);
  if (mode === 'item' && ['上衣', '下身', '洋裝連身', '外套'].includes(it.category)) {
    rows.push(['種類', [
      ...(it.category === '洋裝連身' ? [['這是兩件', 'split', true]] : [['這是一件洋裝', 'category', '洋裝連身']]),
      ...['上衣', '下身', '外套'].filter((c) => c !== it.category).map((c) => [{ 上衣: '這是上衣', 下身: '這是裙子或褲子', 外套: '這是外套' }[c], 'category', c]),
    ]]);
  }
  return rows;
}

/**
 * 打開面板。items：這次看的衣服；mode：'item' 衣物頁、'tryon' 試穿。
 * 回傳 { changes, redraw }，取消回傳 null。
 */
export function askWhatsWrong(items, mode) {
  return new Promise((resolve) => {
    let result = null;
    const picked = [];
    sheet((close) => {
      const rows = h('div.fix-rows');
      const list = h('div.fix-list');
      const go = h('button.btn.btn-accent.btn-block', { onclick: () => {
        result = { changes: picked.filter((c) => c.field !== 'redraw'), redraw: picked.some((c) => c.field === 'redraw') };
        close();
      } }, icon('refresh-cw', 'i-sm'), '就照這樣重跑');
      const has = (c) => picked.some((x) => same(x, c) && x.value === c.value);
      const add = (c) => {
        const k = picked.findIndex((x) => same(x, c));
        if (k >= 0) picked.splice(k, 1, c); else picked.push(c);
        // 種類只能有一種；綁在前面的一定是長袖
        if (c.field === 'split' || c.field === 'category') for (let i = picked.length - 1; i >= 0; i--) if (picked[i] !== c && picked[i].itemId === c.itemId && ['split', 'category'].includes(picked[i].field)) picked.splice(i, 1);
        if (c.field === 'tiedSleeves' && c.value) add({ itemId: c.itemId, field: 'sleeve', value: '長袖' });
        if (c.field === 'sleeve' && c.value !== '長袖') drop({ itemId: c.itemId, field: 'tiedSleeves' });
      };
      const drop = (c) => { const k = picked.findIndex((x) => same(x, c)); if (k >= 0) picked.splice(k, 1); };
      const chip = (label, c) => h('button.chip.chip-sm', { type: 'button', 'aria-pressed': String(has(c)), onclick: () => { has(c) ? drop(c) : add(c); draw(); } }, label);
      const draw = () => {
        rows.replaceChildren(
          ...items.flatMap((it) => {
            const r = presets(it, mode);
            if (!r.length) return [];
            return [
              items.length > 1 && h('div.fix-item', it.name),
              ...r.map(([title, opts]) => h('div.fix-row', h('span.fix-label', title), h('div.fix-chips', opts.map(([label, field, value]) => chip(label, { itemId: it.id, field, value }))))),
            ].filter(Boolean);
          }),
          h('div.fix-row', h('span.fix-label', '圖畫壞'), h('div.fix-chips', chip('多了圖案、透色、變形：畫 3 張讓我挑', { itemId: null, field: 'redraw', value: true }))),
        );
        list.replaceChildren(...(picked.length ? [
          h('div.fix-label', '會這樣改'),
          ...picked.map((c) => h('div.fix-change',
            h('span', items.length > 1 && c.itemId ? `${tr(items.find((i) => i.id === c.itemId)?.name || '')}：${describe(c)}` : describe(c)),
            h('button.btn.btn-ghost.btn-icon.btn-sm', { type: 'button', 'aria-label': '不要改這個', onclick: () => { drop(c); draw(); } }, icon('x', 'i-sm')))),
        ] : []));
        go.disabled = !picked.length;
      };
      const input = h('textarea.input.fix-text', { rows: 2, maxlength: 200, placeholder: mode === 'tryon' ? '例如：衣服應該蓋住裙子' : '例如：這是長袖，袖子只是綁在前面' });
      const note = h('p.note', { 'aria-live': 'polite' });
      const send = h('button.btn.btn-block', { type: 'button', onclick: async () => {
        const text = input.value.trim();
        if (!text) return input.focus();
        send.disabled = true;
        note.textContent = t('正在聽懂你說的…少見的說法要問本機的文字模型，約 5～30 秒');
        try {
          const r = await api.parseFeedback(text, items.map((i) => i.id));
          r.changes.forEach(add);
          note.textContent = r.changes.length ? t('聽到的列在下面，不對的可以按 ✕ 拿掉。') : t(r.failed ? '電腦現在記憶體不夠，問不了文字模型：請直接按下面的按鈕。' : '沒聽懂，換個說法，或直接按下面的按鈕。');
          draw();
        } catch (e) { note.textContent = e.message; }
        send.disabled = false;
      } }, '看看聽懂了什麼');
      draw();
      return h('div.fix',
        h('div.sheet-head', h('div', h('span.eyebrow', mode === 'tryon' ? '虛擬試穿' : items[0].name), h('div.look-title', { style: { marginTop: '2px' } }, '哪裡不對？')),
          h('button.btn.btn-icon.sheet-close', { onclick: close, 'aria-label': '關閉' }, icon('x'))),
        input, send, note, rows, list, go,
        h('p.note', '改過的會記住：同一件刪掉重傳、重新辨識時會自動套用。'));
    }, { onClose: () => resolve(result) });
  });
}

/** 一張一張畫、邊畫邊顯示，讓使用者挑。draw(k) → { url, … }；回傳挑中的那個，取消回傳 null */
export function pickOne(title, draw, count = 3) {
  return new Promise((resolve) => {
    let chosen = null, closed = false;
    sheet((close) => {
      const boxes = Array.from({ length: count }, () => h('button.fix-option', { type: 'button', disabled: true }, h('span.sc-wait', '排隊中')));
      (async () => {
        for (const [k, box] of boxes.entries()) {
          if (closed) return;
          box.replaceChildren(h('span.sc-wait', icon('loader-circle', 'i-sm spin'), t('正在畫…')));
          try {
            const r = await draw(k);
            box.replaceChildren(h('img', { src: r.url, alt: t('第 {n} 張', { n: k + 1 }) }));
            box.disabled = false;
            box.onclick = () => { chosen = r; close(); };
          } catch (e) { box.replaceChildren(h('span.sc-wait', e.message)); }
        }
      })();
      return h('div',
        h('div.sheet-head', h('div', h('span.eyebrow', '挑一張'), h('div.look-title', { style: { marginTop: '2px' } }, title)),
          h('button.btn.btn-icon.sheet-close', { onclick: close, 'aria-label': '關閉' }, icon('x'))),
        h('p.note', '畫好一張就能點，不用等全部畫完；都不滿意就關掉，維持原本的。'),
        h('div.fix-options', boxes));
    }, { onClose: () => { closed = true; resolve(chosen); } });
  });
}

/** 衣物頁：問、套用、需要的話多畫幾張挑。done(saved) 每次資料有變就呼叫 */
export async function fixItem(it, done) {
  const r = await askWhatsWrong([it], 'item');
  if (!r) return;
  if (r.changes.length) {
    // 還要挑圖的話，等改好的新商品圖畫完再挑
    if (r.redraw) toast('先照你說的改，改好就畫 3 張讓你挑');
    done(await api.fixItem(it.id, r.changes, r.redraw));
    if (!r.redraw) toast(r.changes.every((c) => c.field === 'hem') ? '記住了：之後試穿會照這樣穿' : '開始重跑：好了會自動換上');
  }
  if (r.redraw) {
    const one = await pickOne(it.name, () => api.flatOption(it.id));
    if (one) { done(await api.pickFlatOption(it.id, one.key)); toast('已換上這張'); }
  }
}
