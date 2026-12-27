// 衣櫃：分類瀏覽、搜尋、篩選，點一件看詳細與修改。
import { h, icon, sheet, toast, confirmSheet, imgUrl, colorDot, fmtDate, daysSince, fold } from '../ui.js';
import { openTryOn, tryOnAvailable } from '../tryon.js';
import { fixItem } from '../fix.js';
import { state, tax, CAT_META, upsertItem, removeItem, itemById } from '../state.js';
import { api, switchProfile, DEMO } from '../api.js';
import { attrEditor } from '../editor.js';
import { costPerWear, fmtMoney, priceOf, similarItems } from '../insights.js';
import { t as tt } from '../i18n.js';
import { sizeFold, adviseSize } from '../sizeui.js';
import { openBuilder, showSaved } from './outfits.js';

// wish：看「想買清單」（還沒買的衣服，不算在衣櫃裡）
const view = { cat: '全部', q: '', sort: 'new', color: null, season: null, laundry: false, wish: false };
const ownedItems = () => state.items.filter((i) => !i.archived && !i.wish);
// 多選（長按一件進入）：選到的 id；null＝沒在多選
let sel = null;

export function renderCloset(root) {
  const t = tax();
  if (/[?&]wish=1/.test(location.hash)) { view.wish = true; view.cat = '全部'; history.replaceState(null, '', location.pathname + '#/closet'); }
  const wishes = state.items.filter((i) => i.wish && !i.archived);
  const items = view.wish ? wishes : ownedItems();
  const switchList = () => { view.wish = !view.wish; view.cat = '全部'; view.laundry = false; sel = null; draw(); };
  if (sel) for (const id of [...sel]) if (!items.some((i) => i.id === id)) sel.delete(id);
  if (sel && !sel.size) sel = null;

  const worn = items.filter((i) => i.wearCount > 0).length;
  const total = items.reduce((n, i) => n + (priceOf(i) || 0), 0);
  const twins = view.wish ? items.filter((i) => similarItems(i, state.items, i.id).length).length : 0;
  const head = h('section.page-head',
    h('div.closet-head',
      h('div', h('div.eyebrow', greeting(), whoChip()), h('h1.display', view.wish ? '想買清單' : '我的衣櫃')),
      h('div', { style: { display: 'flex', gap: '8px' } },
        h('button.btn.btn-ghost.btn-sm.wish-switch', { onclick: switchList, 'aria-pressed': String(view.wish) },
          icon(view.wish ? 'shirt' : 'shopping-bag', 'i-sm'), view.wish ? '衣櫃' : wishes.length ? t2('想買 {n}', wishes.length) : '想買'),
        h('a.btn.btn-sm', { href: view.wish ? '#/add?wish=1' : '#/add?wish=0' }, icon('plus', 'i-sm'), '新增')),
    ),
    view.wish
      ? h('div.stat-row',
        h('div.stat', h('b', items.length), h('span', '件想買')),
        h('div.stat', h('b', total ? fmtMoney(total) : '—'), h('span', '全部買要花')),
        h('div.stat', h('b', twins), h('span', '件已經有很像的')))
      : h('div.stat-row',
        h('div.stat', h('b', items.length), h('span', '件衣物')),
        h('div.stat', h('b', state.outfits.length), h('span', '套穿搭')),
        h('div.stat', h('b', items.length ? `${Math.round((worn / items.length) * 100)}%` : '—'), h('span', '有在穿'))),
  );

  if (!items.length) {
    root.replaceChildren(head, view.wish ? wishEmpty() : emptyState());
    return;
  }

  const counts = Object.fromEntries(t.categories.map((c) => [c, items.filter((i) => i.category === c).length]));
  // 類別鈕：用該類最新一件衣服當縮圖
  const thumbOf = (c) => {
    const it = items.filter((i) => c === '全部' || i.category === c).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))[0];
    return it ? h('img', { src: imgUrl(it, it.images?.flat ? 'flat' : 'thumb'), alt: '', loading: 'lazy' }) : icon('grid-2x2');
  };
  const catBtn = (c, label, n) => h('button.cat-btn', { 'aria-pressed': String(view.cat === c), onclick: () => { view.cat = c; draw(); } },
    h('span.cat-thumb', c === '全部' ? icon('grid-2x2') : thumbOf(c)), h('span', label, h('span.count', n)));
  const chips = h('div.cat-rail', { role: 'tablist' },
    catBtn('全部', '全部', items.length),
    t.categories.filter((c) => counts[c]).map((c) => catBtn(c, c === '洋裝連身' ? '洋裝' : c, counts[c])),
  );
  const search = h('label.search', icon('search', 'i-sm'), h('input.input', {
    type: 'search', placeholder: '搜尋名稱、顏色、品牌、店家…', value: view.q,
    oninput: (e) => { view.q = e.target.value.trim(); drawGrid(); },
  }));
  const filterBtn = h('button.btn.btn-ghost.btn-icon', { 'aria-label': '篩選與排序', onclick: () => openFilter(draw) }, icon('sliders-horizontal'));
  const toolbar = h('div.toolbar', chips, h('div.toolbar-row', search, filterBtn));
  const meta = h('div.list-meta');
  const grid = h('div.grid');

  function filtered() {
    let list = items;
    if (view.cat !== '全部') list = list.filter((i) => i.category === view.cat);
    if (view.color) list = list.filter((i) => i.colors?.some((c) => c.name === view.color));
    if (view.season) list = list.filter((i) => !i.seasons?.length || i.seasons.includes(view.season));
    if (view.laundry) list = list.filter((i) => i.laundry);
    if (view.q) {
      const q = view.q.toLowerCase();
      list = list.filter((i) => [i.name, i.subcategory, i.category, i.material, i.pattern, i.brand, i.store, ...(i.styles || []), ...(i.colors || []).map((c) => c.name)]
        .filter(Boolean).some((s) => String(s).toLowerCase().includes(q)));
    }
    const by = {
      new: (a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''),
      worn: (a, b) => (b.wearCount || 0) - (a.wearCount || 0),
      idle: (a, b) => (a.lastWorn || '').localeCompare(b.lastWorn || ''),
      color: (a, b) => (a.colors?.[0]?.name || '').localeCompare(b.colors?.[0]?.name || ''),
    }[view.sort];
    return [...list].sort(by);
  }

  function drawGrid() {
    const list = filtered();
    const SORT_NAME = { new: '最新加入', worn: '最常穿', idle: '最久沒穿', color: '依顏色' };
    meta.replaceChildren(h('span', `${list.length} 件`), h('span', SORT_NAME[view.sort]));
    if (!list.length) {
      grid.replaceChildren(h('div.empty', { style: { gridColumn: '1 / -1' } }, h('p', '沒有符合條件的衣物')));
      return;
    }
    grid.replaceChildren(...list.map((it, k) => itemCard(it, k, { toggle, start })));
    selBar(list);
  }
  function draw() { renderCloset(root); }

  // 多選：長按一件開始，之後點一下就是加選／取消；底下出現批次操作列
  document.querySelector('.sel-bar')?.remove();
  const bar = h('div.sel-bar', { role: 'toolbar', 'aria-label': '多選操作' });
  function start(id) { sel = new Set([id]); navigator.vibrate?.(15); drawGrid(); }
  function toggle(id) { sel.has(id) ? sel.delete(id) : sel.add(id); if (!sel.size) sel = null; drawGrid(); }
  function stop() { sel = null; drawGrid(); }
  function selBar(list) {
    document.querySelector('.tabbar')?.classList.toggle('sel-hidden', !!sel);
    if (!sel) { bar.remove(); return; }
    const all = list.length && list.every((i) => sel.has(i.id));
    const picked = () => [...sel].map(itemById).filter(Boolean);
    bar.replaceChildren(
      h('button.btn.btn-ghost.btn-icon', { onclick: stop, 'aria-label': '取消多選' }, icon('x')),
      h('span.sel-count', t2('已選 {n} 件', sel.size)),
      !view.wish && h('button.btn.btn-ghost.btn-sm', { disabled: sel.size < 2, onclick: () => openBuilder(root, null, { start: [...sel], onSaved: () => {
        sel = null; draw();
        toast('已存進收藏', { action: { label: '去看看', onClick: showSaved } });
      } }) }, icon('bookmark', 'i-sm'), '存成一套'),
      h('button.btn.btn-ghost.btn-sm', { onclick: () => { sel = all ? null : new Set(list.map((i) => i.id)); drawGrid(); } }, icon('list-checks', 'i-sm'), all ? '全不選' : '全選'),
      !view.wish && h('button.btn.btn-ghost.btn-sm', { onclick: async () => {
        const its = picked();
        try {
          for (const it of its) upsertItem(await api.updateItem(it.id, { archived: true }));
          toast(t2('已封存 {n} 件：可以在「日誌」放回衣櫃', its.length));
        } catch (e) { toast(e.message, { error: true }); }
        sel = null; draw();
      } }, icon('archive', 'i-sm'), '封存'),
      h('button.btn.btn-danger.btn-sm', { onclick: async () => {
        const its = picked();
        const ok = await confirmSheet({ title: t2('刪除這 {n} 件衣物？', its.length), body: its.map((i) => i.name).join('、') + tt('。包含它們的收藏穿搭也會刪除，無法復原。'), ok: '刪除', danger: true });
        if (!ok) return;
        let n = 0;
        try { for (const it of its) { await api.deleteItem(it.id); removeItem(it.id); n++; } toast(t2('已刪除 {n} 件', n)); }
        catch (e) { toast(e.message, { error: true }); }
        sel = null; draw();
      } }, icon('trash-2', 'i-sm'), '刪除'),
    );
    if (!bar.isConnected) document.body.append(bar);
  }

  root.replaceChildren(head, toolbar, meta, grid);
  drawGrid();
}

/** 離開衣櫃頁時收起多選（main.js 換頁時呼叫） */
export function leaveCloset() {
  sel = null;
  document.querySelector('.sel-bar')?.remove();
  document.querySelector('.tabbar')?.classList.remove('sel-hidden');
}

const LONG_PRESS = 450;
function itemCard(it, k, { toggle, start }) {
  const palette = tax().colors;
  const idle = daysSince(it.lastWorn);
  // 長按：按住不動 0.45 秒進入多選；放開後的那次點擊不算（不然會馬上又取消選取或打開這件）
  let timer = null, x0 = 0, y0 = 0, fired = false;
  const cancel = () => { clearTimeout(timer); timer = null; };
  const on = sel?.has(it.id);
  return h('article.card' + (sel ? '.selecting' : '') + (on ? '.selected' : ''), {
    style: { animationDelay: sel ? '0ms' : `${Math.min(k, 16) * 35}ms`, animation: sel ? 'none' : null }, tabindex: 0, 'aria-pressed': sel ? String(!!on) : null,
    onpointerdown: (e) => {
      if (e.button) return;
      fired = false; x0 = e.clientX; y0 = e.clientY; cancel();
      timer = setTimeout(() => { timer = null; fired = true; sel ? toggle(it.id) : start(it.id); }, LONG_PRESS);
    },
    onpointermove: (e) => { if (timer && Math.hypot(e.clientX - x0, e.clientY - y0) > 10) cancel(); },
    onpointerup: cancel, onpointercancel: cancel, onpointerleave: cancel,
    oncontextmenu: (e) => e.preventDefault(),
    onclick: () => { if (fired) { fired = false; return; } sel ? toggle(it.id) : openItem(it.id); },
    onkeydown: (e) => { if (e.key === 'Enter') sel ? toggle(it.id) : openItem(it.id); } },
  sel && h('span.card-check', on ? icon('check', 'i-sm') : null),
  h('div.card-img' + (it.images?.flat ? '.flat' : ''), h('img', { src: imgUrl(it, it.images?.flat ? 'flat' : 'thumb'), alt: it.name, loading: 'lazy', decoding: 'async' }),
    // 放在圖片裡（右下角），才不會蓋到下面的名稱
    it.redoStatus === 'running' ? h('span.card-busy', icon('loader-circle', 'i-sm spin'), '重新辨識中')
      : it.flatStatus === 'pending' ? h('span.card-busy', icon('loader-circle', 'i-sm spin'), '整理中') : null),
  it.favorite && h('span.card-fav', icon('heart')),
  it.wish ? priceOf(it) != null && h('span.card-tag', fmtMoney(priceOf(it)))
    : it.laundry ? h('span.card-tag.card-wash', icon('washing-machine', 'i-sm'), '待洗') : idle != null && idle > 60 && h('span.card-tag', `${idle} 天沒穿`),
  h('div.card-body',
    h('div.card-name', it.name),
    h('div.card-meta', (it.colors || []).slice(0, 3).map((c) => colorDot(c, palette)), h('span', it.subcategory || it.category)),
  ));
}

/** 有家人共用時，標題上方顯示現在是誰的衣櫃，點了可以切換 */
function whoChip() {
  const ps = state.status?.profiles;
  if (!ps || ps.length < 2) return null;
  const cur = ps.find((p) => p.id === (state.status.profile || '')) || ps[0];
  const label = (p) => p.name || '我';
  return h('button.chip.chip-sm', { style: { marginLeft: '8px', verticalAlign: 'middle' }, onclick: () => sheet((close) => h('div',
    h('div.sheet-head', h('h3.display-zh', { style: { fontSize: '24px', margin: 0 } }, '切換衣櫃'),
      h('button.btn.btn-icon.sheet-close', { onclick: close, 'aria-label': '關閉' }, icon('x'))),
    h('div', { style: { display: 'grid', gap: '8px' } }, ps.map((p) => h('button.btn.btn-block' + (p === cur ? '' : '.btn-ghost'), {
      onclick: () => { close(); if (p !== cur) switchProfile(p.id); },
    }, icon('user-round', 'i-sm'), label(p)))),
  )) }, icon('users', 'i-sm'), label(cur));
}

function greeting() {
  const hr = new Date().getHours();
  return hr < 5 ? '夜深了' : hr < 11 ? '早安' : hr < 14 ? '午安' : hr < 18 ? '午後好' : '晚安';
}

/** 想買的衣服：能跟衣櫃裡幾件搭、推薦的幾套（可以直接試穿）、是不是已經有很像的、會不會補上衣櫃缺的 */
function wishPanel(it) {
  const stat = (b, label) => h('div.stat', h('b', b), h('span', label));
  const stats = h('div.detail-stats', stat(priceOf(it) != null ? fmtMoney(priceOf(it)) : '—', it.store || '價格'), stat('…', '件搭得上'), stat('…', '套穿搭'));
  const body = h('div.wish-body');
  const rec = adviseSize(it);
  if (rec?.best) body.append(h('p.wish-note.good', icon('sparkles', 'i-sm'), h('span', h('b', tt('建議尺寸 {s}', { s: rec.best })), ' ', h('span', '（在下面的「尺寸」可以比較不同尺寸穿起來的樣子）'))));
  const twins = similarItems(it, state.items, it.id);
  if (twins.length) {
    body.append(h('p.wish-note.warn', icon('circle-alert', 'i-sm'),
      h('span', h('span', '你已經有很像的：'), twins.slice(0, 3).map((x) => x.item.name).join('、'))));
  }
  api.matches(it.id).then((m) => {
    stats.replaceChildren(stats.firstChild, stat(m.partners.length, '件搭得上'), stat(m.count + (m.more ? '+' : ''), '套穿搭'));
    for (const g of m.fills) body.append(h('p.wish-note.good', icon('check', 'i-sm'), h('span', h('b', '補上缺口'), ' ', g)));
    if (!m.count) { body.append(h('p.note', '衣櫃裡還找不到能一起搭的衣服。')); return; }
    body.append(
      h('div.wish-sub', m.season ? '換季後可以這樣搭' : '跟衣櫃這樣搭'),
      ...m.outfits.map((o) => h('div.wish-look',
        h('div.wish-look-imgs', o.itemIds.map(itemById).filter(Boolean).map((i) =>
          h(i.id === it.id ? 'img.me' : 'img', { src: imgUrl(i, i.images?.flat ? 'flat' : 'thumb'), alt: i.name, loading: 'lazy' }))),
        tryOnAvailable() && h('button.btn.btn-ghost.btn-sm', { onclick: () => openTryOn(o.itemIds, it.name) }, icon('person-standing', 'i-sm'), '試穿'),
      )),
    );
  }).catch((e) => body.append(h('p.note', e.message)));
  return h('div.wish-panel', stats, body);
}

/** 「想買 3」這種按鈕文字：數字放進翻譯範本 */
const t2 = (s, n) => tt(s, { n });

function wishEmpty() {
  return h('div.empty',
    h('div.empty-art', icon('shopping-bag', 'i-lg')),
    h('h3', '想買清單是空的'),
    h('p', '逛街看到喜歡的，先貼商品連結或拍照存進來：看看能跟衣櫃裡幾件搭、穿起來怎樣，再決定要不要買。'),
    h('a.btn.btn-accent', { href: '#/add?wish=1' }, icon('plus'), '加一件想買的'),
  );
}

function emptyState() {
  return h('div.empty',
    h('div.empty-art', { html: `<svg viewBox="0 0 200 200" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M100 46c-8 0-13-6-13-13a13 13 0 1 1 26 0c0 6-4 10-8 12l-5 4v12"/><path d="M100 61 34 112c-6 5-3 10 4 10h124c7 0 10-5 4-10Z"/><path d="M58 140h84M70 156h60" stroke-dasharray="3 5" opacity=".6"/></svg>` }),
    h('h3', '衣櫃還是空的'),
    h('p', '拍下你的衣服，系統會自動找出每一件、去背，並辨識顏色、材質和風格。'),
    h('a.btn.btn-accent', { href: '#/add' }, icon('camera'), '拍第一件衣服'),
  );
}

function openFilter(redraw) {
  const t = tax();
  sheet((close) => {
    const colors = [...new Set(state.items.map((i) => i.colors?.[0]?.name).filter(Boolean))];
    const sortOpts = [['new', '最新加入'], ['worn', '最常穿'], ['idle', '最久沒穿'], ['color', '依顏色']];
    return h('div',
      h('div.sheet-head', h('h3.display-zh', { style: { fontSize: '24px', margin: 0 } }, '篩選與排序'),
        h('button.btn.btn-icon.sheet-close', { onclick: close, 'aria-label': '關閉' }, icon('x'))),
      h('div.field', h('div.field-label', '排序'), h('div.chips.wrap', sortOpts.map(([k, l]) => h('button.chip', {
        'aria-pressed': String(view.sort === k), onclick: () => { view.sort = k; redraw(); close(); },
      }, l)))),
      h('div.field', h('div.field-label', '顏色'), h('div.chips.wrap',
        h('button.chip', { 'aria-pressed': String(!view.color), onclick: () => { view.color = null; redraw(); close(); } }, '全部'),
        colors.map((c) => h('button.chip', {
          'aria-pressed': String(view.color === c), onclick: () => { view.color = c; redraw(); close(); },
        }, h('span.swatch', { style: { background: t.colors[c] } }), c)))),
      h('div.field', h('div.field-label', '季節'), h('div.chips.wrap',
        h('button.chip', { 'aria-pressed': String(!view.season), onclick: () => { view.season = null; redraw(); close(); } }, '全部'),
        t.seasons.map((s) => h('button.chip', {
          'aria-pressed': String(view.season === s), onclick: () => { view.season = s; redraw(); close(); },
        }, s)))),
      state.items.some((i) => i.laundry && !i.archived) && h('div.field', h('div.field-label', '洗衣'), h('div.chips.wrap',
        h('button.chip', { 'aria-pressed': String(view.laundry), onclick: () => { view.laundry = !view.laundry; redraw(); close(); } },
          icon('washing-machine', 'i-sm'), `只看待洗（${state.items.filter((i) => i.laundry && !i.archived).length}）`))),
    );
  });
}

/** 衣物詳細：大圖、統計、編輯、刪除、用這件搭配。 */
/**
 * 重新辨識前先問：要 AI 自己重新判斷，還是告訴它這件其實是什麼（辨識錯的時候最有用）。
 * 回傳 null＝交給 AI、類別名稱＝提示、undefined＝取消
 */
function redoSheet(it) {
  const GARMENT = ['上衣', '下身', '洋裝連身', '外套'];
  const opts = [
    [null, '讓 AI 重新判斷', 'sparkles', ''],
    ...(GARMENT.includes(it.category) || !it.category ? [
      ['上衣', '這是上衣', 'shirt', '和下面的裙子、褲子是分開的兩件'],
      ['下身', '這是裙子或褲子', 'square-dashed', '和上面的上衣是分開的兩件'],
      ['洋裝連身', '這是一件洋裝／連身', 'person-standing', '上下是同一件，不要拆開'],
      ['外套', '這是外套', 'layers', ''],
    ] : []),
  ];
  return new Promise((resolve) => {
    let answer;
    sheet((close) => h('div',
      h('h3.display-zh', { style: { fontSize: '24px' } }, '重新去背與辨識'),
      h('p.lede', it.images?.source
        ? '用當初上傳的完整照片重新去背、辨識，再重新整理商品圖。上次哪裡判斷錯，選一下這件其實是什麼會更準。'
        : '這件只存了裁切過的小圖，重新辨識的效果比重新上傳差；判斷錯得很離譜時，刪掉重新上傳最準。'),
      h('p.note', '你改過的種類、顏色等屬性會被新的結果取代。'),
      h('div.redo-opts', opts.map(([hint, label, ic, sub]) => h('button.btn.btn-ghost.btn-block.redo-opt', {
        onclick: () => { answer = hint; close(); },
      }, icon(ic, 'i-sm'), h('span', h('b', label, it.category === hint ? h('em.redo-cur', '目前') : ''), sub && h('small', sub))))),
      h('button.btn.btn-ghost.btn-block', { style: { marginTop: '6px' }, onclick: () => close() }, '取消'),
    ), { onClose: () => resolve(answer) });
  });
}

export function openItem(id) {
  const it = state.items.find((i) => i.id === id);
  if (!it) return;
  const draft = structuredClone(it);
  let dirty = {};
  // 大圖：整理後（AI 重畫的商品圖）／去背／原始照片
  let mode = it.images?.flat ? 'flat' : 'cutout';

  sheet((close) => {
    const hero = h('div.detail-hero');
    const drawHero = () => {
      hero.classList.toggle('photo', mode === 'context');
      hero.classList.toggle('flat', mode === 'flat');
      const opt = (k, label, ic, ok) => h('button', { 'aria-pressed': String(mode === k), disabled: !ok, onclick: () => { mode = k; drawHero(); } }, icon(ic, 'i-sm'), label);
      hero.replaceChildren(
        h('img', { src: imgUrl(it, mode), alt: it.name }),
        h('div.hero-views',
          opt('flat', it.flatStatus === 'pending' ? '整理中…' : '整理後', 'wand-sparkles', !!it.images?.flat),
          opt('cutout', '去背', 'scan-line', true),
          it.images?.context && opt('context', '原照', 'image', true),
        ),
      );
    };
    drawHero();
    const fav = h('button.btn.btn-ghost.btn-icon', {
      'aria-label': '最愛', 'aria-pressed': String(!!it.favorite),
      style: it.favorite ? { color: 'var(--accent)' } : {},
      onclick: async () => {
        const v = !it.favorite;
        const saved = await api.updateItem(it.id, { favorite: v }).catch((e) => toast(e.message, { error: true }));
        if (saved) { upsertItem(saved); Object.assign(it, saved); fav.style.color = v ? 'var(--accent)' : ''; fav.querySelector('svg').style.fill = v ? 'currentColor' : 'none'; }
      },
    }, icon('heart'));
    if (it.favorite) fav.querySelector('svg').style.fill = 'currentColor';
    // 待洗：洗好之前推薦和旅行打包都不會用到這件
    const wash = h('button.btn.btn-ghost.btn-icon', {
      'aria-label': '待洗', title: '待洗', 'aria-pressed': String(!!it.laundry),
      style: it.laundry ? { color: 'var(--accent)' } : {},
      onclick: async () => {
        const v = !it.laundry;
        const saved = await api.updateItem(it.id, { laundry: v }).catch((e) => toast(e.message, { error: true }));
        if (!saved) return;
        upsertItem(saved); Object.assign(it, saved);
        wash.setAttribute('aria-pressed', String(v)); wash.style.color = v ? 'var(--accent)' : '';
        toast(v ? '已標成待洗：洗好前不會出現在推薦裡' : '洗好了，回到衣櫃');
      },
    }, icon('washing-machine'));

    // 儲存鈕：有改才出現，固定在面板底部
    const saveBar = h('div.save-bar', { hidden: true });
    const saveBtn = h('button.btn.btn-accent.btn-block', { onclick: async () => {
      saveBtn.disabled = true;
      try {
        const saved = await api.updateItem(it.id, dirty);
        upsertItem(saved); Object.assign(it, saved); dirty = {};
        saveBar.hidden = true;
        toast('已儲存');
      } catch (e) { toast(e.message, { error: true }); }
      saveBtn.disabled = false;
    } }, icon('check', 'i-sm'), '儲存修改');
    saveBar.append(saveBtn);

    const editor = attrEditor(draft, (patch) => { Object.assign(dirty, patch); saveBar.hidden = false; });
    const idle = daysSince(it.lastWorn);

    // 常用操作：一排小按鈕
    const tool = (ic, label, props) => h(props.href ? 'a.tool' : 'button.tool', props, icon(ic), h('span', label));
    const flattenTool = state.status?.flatten?.available && tool('wand-sparkles', it.flatStatus === 'pending' ? '整理中…' : it.images?.flat ? '重新整理' : 'AI 整理', {
      disabled: it.flatStatus === 'pending',
      onclick: async (e) => {
        e.currentTarget.disabled = true;
        try { const saved = await api.flatten(it.id); upsertItem(saved); Object.assign(it, saved); drawHero(); toast('已排入 AI 整理，完成後會自動換上'); }
        catch (err) { toast(err.message, { error: true }); e.currentTarget.disabled = false; }
      },
    });
    // 整理完看得出哪裡不對：說給它聽，只重跑需要的部分
    const fixTool = !DEMO && state.status?.flatten?.available && it.images?.flat && tool('pencil', '哪裡不對？', {
      disabled: it.flatStatus === 'pending' || it.redoStatus === 'running',
      onclick: () => fixItem(it, (saved) => { upsertItem(saved); Object.assign(it, saved); drawHero(); }).catch((err) => toast(err.message, { error: true })),
    });
    // 想買的：買了就移進衣櫃（購買地點、連結原本就填好了）
    const buyTool = it.wish && tool('check', '買了', { onclick: async (e) => {
      e.currentTarget.disabled = true;
      try { upsertItem(await api.updateItem(it.id, { wish: false })); close(); toast('已移進衣櫃'); }
      catch (err) { toast(err.message, { error: true }); e.currentTarget.disabled = false; }
    } });
    buyTool?.classList.add('tool-accent');
    const tools = h('div.tools',
      buyTool,
      tool('sparkles', '用這件搭配', { href: `#/outfits?anchor=${it.id}`, onclick: () => close() }),
      tryOnAvailable() && it.category !== '內衣' && tool('person-standing', '穿上試試', { onclick: () => openTryOn([it.id], it.name) }),
      fixTool,
      flattenTool,
      it.link && tool('link', '商品頁', { href: it.link, target: '_blank', rel: 'noopener' }),
    );

    // 更多操作（重新辨識、封存、刪除…）：放在右上角「⋯」，不用滑到最下面
    const moreList = () => (
      h('div.settings-list',
        state.status?.engines?.local?.available && (it.images?.context || it.images?.source) && h('button.btn.btn-ghost.btn-block.btn-sm', { onclick: async (e) => {
          const btn = e.currentTarget; // 要在 await 之前拿：事件處理完 currentTarget 就變成 null
          const hint = await redoSheet(it);
          if (hint === undefined) return;
          btn.disabled = true;
          try { upsertItem(await api.redoItem(it.id, hint)); close(); toast('開始重新辨識：卡片上會顯示進度，好了會自動換上（約 10～30 秒，接著再整理商品圖）'); }
          catch (err) { toast(err.message, { error: true }); btn.disabled = false; }
        }, disabled: it.redoStatus === 'running' }, icon('refresh-cw', 'i-sm'), it.redoStatus === 'running' ? '重新辨識中…' : it.redoStatus === 'failed' ? '重新去背與辨識（上次失敗，再試一次）' : '重新去背與辨識'),
        state.status?.flatten?.available && it.images?.flat && h('button.btn.btn-ghost.btn-block.btn-sm', { onclick: async (e) => {
          const btn = e.currentTarget; // 要在 await 之前拿：事件處理完 currentTarget 就變成 null
          const ok = await confirmSheet({ title: '不要這張商品圖？', body: 'AI 畫的商品圖會刪掉，衣櫃、穿搭拼貼和試穿改用去背的原圖。之後想再畫，按「AI 整理」就好。', ok: '刪掉商品圖' });
          if (!ok) return;
          btn.disabled = true;
          try { const saved = await api.removeFlat(it.id); upsertItem(saved); Object.assign(it, saved); mode = 'cutout'; drawHero(); btn.remove(); toast('已改用去背圖'); }
          catch (err) { toast(err.message, { error: true }); btn.disabled = false; }
        } }, icon('image', 'i-sm'), '不要商品圖，改用去背圖'),
        !it.wish && h('button.btn.btn-ghost.btn-block.btn-sm', { onclick: async () => {
          try { upsertItem(await api.updateItem(it.id, { archived: true })); close(); toast('已封存：可以在「日誌」放回衣櫃'); }
          catch (e) { toast(e.message, { error: true }); }
        } }, icon('archive', 'i-sm'), '封存（不穿了，要賣掉或捐出）'),
        h('button.btn.btn-danger.btn-block.btn-sm', { onclick: async () => {
          const ok = await confirmSheet({ title: '刪除這件衣物？', body: `「${it.name}」和包含它的收藏穿搭都會刪除，無法復原。`, ok: '刪除', danger: true });
          if (!ok) return;
          try { await api.deleteItem(it.id); removeItem(it.id); close(); toast('已刪除'); } catch (e) { toast(e.message, { error: true }); }
        } }, icon('trash-2', 'i-sm'), it.wish ? '刪除（不想買了）' : '刪除'),
      )
    );
    const moreBtn = h('button.btn.btn-ghost.btn-icon', {
      'aria-label': '更多操作', title: '更多操作',
      onclick: () => sheet((close2) => {
        const list = moreList();
        // 按了任何一個就先把這個小面板關掉（之後的確認、選項會另外跳出來）
        list.addEventListener('click', (e) => { if (e.target.closest('button')) close2(); }, true);
        return h('div', h('h3.display-zh', { style: { fontSize: '22px', marginBottom: '14px' } }, '更多操作'), list);
      }),
    }, icon('ellipsis'));

    return h('div',
      h('div.sheet-head', h('span.eyebrow', [it.category, it.subcategory].filter(Boolean).join(' · ')),
        h('div', { style: { display: 'flex', gap: '8px' } }, moreBtn, !it.wish && wash, fav, h('button.btn.btn-icon.sheet-close', { onclick: close, 'aria-label': '關閉' }, icon('x')))),
      hero,
      // 想買的：「買了」這排操作放在搭配分析前面，不用往下滑
      it.wish ? [tools, wishPanel(it)] : [h('div.detail-stats',
        h('div.stat', h('b', it.wearCount || 0), h('span', '次穿著')),
        h('div.stat', h('b', idle == null ? '—' : idle), h('span', idle == null ? '還沒穿過' : '天前穿過')),
        costPerWear(it) != null
          ? h('div.stat', h('b', fmtMoney(costPerWear(it))), h('span', '每次穿著成本'))
          : h('div.stat', h('b', fmtDate(it.createdAt).replace('月', '/').replace('日', '')), h('span', '加入日期')),
      ), tools],
      it.flatStatus === 'failed' && h('p.note', '上次整理失敗，可以再試一次。'),
      editor,
      it.category !== '配件' && sizeFold(it, async (patch) => { const saved = await api.updateItem(it.id, patch); upsertItem(saved); return saved; }),
      saveBar,
    );
  });
}

