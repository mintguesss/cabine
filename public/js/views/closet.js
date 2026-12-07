// 衣櫃：分類瀏覽、搜尋、篩選，點一件看詳細與修改。
import { h, icon, sheet, toast, confirmSheet, imgUrl, colorDot, fmtDate, daysSince, fold } from '../ui.js';
import { openTryOn, tryOnAvailable } from '../tryon.js';
import { state, tax, CAT_META, upsertItem, removeItem } from '../state.js';
import { api, switchProfile } from '../api.js';
import { attrEditor } from '../editor.js';
import { costPerWear, fmtMoney } from '../insights.js';

const view = { cat: '全部', q: '', sort: 'new', color: null, season: null, laundry: false };

export function renderCloset(root) {
  const t = tax();
  const items = state.items.filter((i) => !i.archived);

  const worn = items.filter((i) => i.wearCount > 0).length;
  const head = h('section.page-head',
    h('div.closet-head',
      h('div', h('div.eyebrow', greeting(), whoChip()), h('h1.display', '我的衣櫃')),
      h('a.btn.btn-sm', { href: '#/add' }, icon('plus', 'i-sm'), '新增'),
    ),
    h('div.stat-row',
      h('div.stat', h('b', items.length), h('span', '件衣物')),
      h('div.stat', h('b', state.outfits.length), h('span', '套穿搭')),
      h('div.stat', h('b', items.length ? `${Math.round((worn / items.length) * 100)}%` : '—'), h('span', '有在穿')),
    ),
  );

  if (!items.length) {
    root.replaceChildren(head, emptyState());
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
    grid.replaceChildren(...list.map((it, k) => itemCard(it, k)));
  }
  function draw() { renderCloset(root); }

  root.replaceChildren(head, toolbar, meta, grid);
  drawGrid();
}

function itemCard(it, k) {
  const palette = tax().colors;
  const idle = daysSince(it.lastWorn);
  return h('article.card', { style: { animationDelay: `${Math.min(k, 16) * 35}ms` }, onclick: () => openItem(it.id), tabindex: 0,
    onkeydown: (e) => { if (e.key === 'Enter') openItem(it.id); } },
  h('div.card-img' + (it.images?.flat ? '.flat' : ''), h('img', { src: imgUrl(it, it.images?.flat ? 'flat' : 'thumb'), alt: it.name, loading: 'lazy', decoding: 'async' }),
    // 放在圖片裡（右下角），才不會蓋到下面的名稱
    it.flatStatus === 'pending' && h('span.card-busy', icon('loader-circle', 'i-sm spin'), '整理中')),
  it.favorite && h('span.card-fav', icon('heart')),
  it.laundry ? h('span.card-tag.card-wash', icon('washing-machine', 'i-sm'), '待洗') : idle != null && idle > 60 && h('span.card-tag', `${idle} 天沒穿`),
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
    const tools = h('div.tools',
      tool('sparkles', '用這件搭配', { href: `#/outfits?anchor=${it.id}`, onclick: () => close() }),
      tryOnAvailable() && it.category !== '內衣' && tool('person-standing', '穿上試試', { onclick: () => openTryOn([it.id], it.name) }),
      flattenTool,
      it.link && tool('link', '商品頁', { href: it.link, target: '_blank', rel: 'noopener' }),
    );

    const moreActions = fold('item-more', '更多操作', '',
      h('div.settings-list',
        state.status?.engines?.local?.available && it.images?.context && h('button.btn.btn-ghost.btn-block.btn-sm', { onclick: async (e) => {
          const ok = await confirmSheet({ title: '重新處理這件？', body: '用當初的照片重新去背、校正光線、辨識種類和顏色，再重新整理成商品圖。你改過的種類、顏色等屬性會被新的結果取代。', ok: '重新處理' });
          if (!ok) return;
          const btn = e.currentTarget; btn.disabled = true;
          try { upsertItem(await api.redoItem(it.id)); close(); toast('已重新處理，商品圖整理好會自動換上'); }
          catch (err) { toast(err.message, { error: true }); btn.disabled = false; }
        } }, icon('refresh-cw', 'i-sm'), '重新去背與辨識'),
        h('button.btn.btn-ghost.btn-block.btn-sm', { onclick: async () => {
          try { upsertItem(await api.updateItem(it.id, { archived: true })); close(); toast('已封存：可以在「日誌」放回衣櫃'); }
          catch (e) { toast(e.message, { error: true }); }
        } }, icon('archive', 'i-sm'), '封存（不穿了，要賣掉或捐出）'),
        h('button.btn.btn-danger.btn-block.btn-sm', { onclick: async () => {
          const ok = await confirmSheet({ title: '刪除這件衣物？', body: `「${it.name}」和包含它的收藏穿搭都會刪除，無法復原。`, ok: '刪除', danger: true });
          if (!ok) return;
          try { await api.deleteItem(it.id); removeItem(it.id); close(); toast('已刪除'); } catch (e) { toast(e.message, { error: true }); }
        } }, icon('trash-2', 'i-sm'), '刪除'),
      ),
    );

    return h('div',
      h('div.sheet-head', h('span.eyebrow', [it.category, it.subcategory].filter(Boolean).join(' · ')),
        h('div', { style: { display: 'flex', gap: '8px' } }, wash, fav, h('button.btn.btn-icon.sheet-close', { onclick: close, 'aria-label': '關閉' }, icon('x')))),
      hero,
      h('div.detail-stats',
        h('div.stat', h('b', it.wearCount || 0), h('span', '次穿著')),
        h('div.stat', h('b', idle == null ? '—' : idle), h('span', idle == null ? '還沒穿過' : '天前穿過')),
        costPerWear(it) != null
          ? h('div.stat', h('b', fmtMoney(costPerWear(it))), h('span', '每次穿著成本'))
          : h('div.stat', h('b', fmtDate(it.createdAt).replace('月', '/').replace('日', '')), h('span', '加入日期')),
      ),
      tools,
      it.flatStatus === 'failed' && h('p.note', '上次整理失敗，可以再試一次。'),
      editor,
      moreActions,
      saveBar,
    );
  });
}

