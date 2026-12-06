// 日誌：穿著月曆＋衣櫃統計（類別、色彩分布、最常穿、很久沒穿）。
import { h, icon, imgUrl, sheet, daysSince, toast } from '../ui.js';
import { state, tax, itemById, upsertItem } from '../state.js';
import { api } from '../api.js';
import { t as tr, locale } from '../i18n.js';
import { priceOf, costPerWear, fmtMoney, idleItems, utilization } from '../insights.js';
import { openItem } from './closet.js';
import { collage } from './outfits.js';

let month = new Date(); month.setDate(1);

export function renderJournal(root) {
  const items = state.items.filter((i) => !i.archived);
  root.replaceChildren(
    h('section.page-head', h('h1.display', '穿著日誌')),
    calendar(root),
    items.length ? stats(items) : h('div.empty', h('p', '加入衣物後，這裡會出現衣櫃的統計。')),
    items.length ? checkup(items, root) : '',
  );
}

function calendar(root) {
  const y = month.getFullYear(), m = month.getMonth();
  const first = new Date(y, m, 1);
  const startDow = (first.getDay() + 6) % 7; // 週一開頭
  const days = new Date(y, m + 1, 0).getDate();
  const todayStr = new Date().toLocaleDateString('sv');
  const byDate = new Map(state.wears.map((w) => [w.date, w]));
  const cells = [];
  for (let i = 0; i < startDow; i++) cells.push(h('div.cal-day.out'));
  for (let d = 1; d <= days; d++) {
    const ds = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const w = byDate.get(ds);
    const its = w ? w.itemIds.map(itemById).filter(Boolean).filter((i) => i.category !== '配件').slice(0, 4) : [];
    cells.push(h('div.cal-day' + (ds === todayStr ? '.today' : ''), {
      onclick: w ? () => showDay(ds, w) : null, style: w ? { cursor: 'pointer' } : {},
    }, h('span.n', d), its.length ? h('div.mini', its.map((i) => h('img', { src: imgUrl(i), alt: '' }))) : null));
  }
  const wornThisMonth = state.wears.filter((w) => w.date.startsWith(`${y}-${String(m + 1).padStart(2, '0')}`)).length;
  return h('div.cal',
    h('div.cal-head',
      h('div.cal-month', first.toLocaleDateString(locale, { month: 'long' }), h('small', `${y} 年・記錄 ${wornThisMonth} 天`)),
      h('div', { style: { display: 'flex', gap: '6px' } },
        h('button.btn.btn-ghost.btn-icon.btn-sm', { 'aria-label': '上個月', onclick: () => { month = new Date(y, m - 1, 1); renderJournal(root); } }, icon('chevron-left', 'i-sm')),
        h('button.btn.btn-ghost.btn-icon.btn-sm', { 'aria-label': '下個月', onclick: () => { month = new Date(y, m + 1, 1); renderJournal(root); } }, icon('chevron-right', 'i-sm')),
      ),
    ),
    h('div.cal-grid', ['一', '二', '三', '四', '五', '六', '日'].map((d) => h('div.cal-dow', d)), cells),
    !state.wears.length && h('p.note', '在「穿搭」按「今天穿這套」，就會記錄在月曆上。'),
  );
}

function showDay(ds, w) {
  const items = w.itemIds.map(itemById).filter(Boolean);
  sheet((close) => h('div',
    h('div.sheet-head', h('span.eyebrow', ds), h('button.btn.btn-icon.sheet-close', { onclick: close, 'aria-label': '關閉' }, icon('x'))),
    h('div.look', { style: { boxShadow: 'none' } }, collage(items)),
    h('div.look-items', { style: { marginTop: '14px' } }, items.map((i) => h('button.chip.chip-sm', { onclick: () => { close(); openItem(i.id); } }, i.name))),
  ));
}

function stats(items) {
  const t = tax();
  const byCat = t.categories.map((c) => [c, items.filter((i) => i.category === c).length]).filter(([, n]) => n);
  const max = Math.max(...byCat.map(([, n]) => n));
  const colorCount = new Map();
  for (const i of items) { const c = i.colors?.[0]; if (c) colorCount.set(c.name, (colorCount.get(c.name) || 0) + 1); }
  const colors = [...colorCount.entries()].sort((a, b) => b[1] - a[1]);
  const most = [...items].filter((i) => i.wearCount).sort((a, b) => b.wearCount - a.wearCount).slice(0, 4);
  const idle = [...items].filter((i) => i.category !== '內衣').sort((a, b) => (a.lastWorn || a.createdAt || '').localeCompare(b.lastWorn || b.createdAt || '')).slice(0, 4);
  const mini = (i, sub) => h('div.mini-item', { onclick: () => openItem(i.id) },
    h('div.thumb', h('img', { src: imgUrl(i), alt: '' })), h('div', h('div.nm', i.name), h('div.sub', sub)), icon('chevron-right', 'i-sm'));

  return h('div',
    h('h2.section-title', '衣櫃組成', h('small', `${items.length} 件`)),
    h('div.stats-grid',
      h('div.panel', h('h4', '類別'), byCat.map(([c, n]) => h('div.bar-row', h('span', c), h('div.bar', h('i', { style: { width: `${(n / max) * 100}%` } })), h('span.v', n)))),
      h('div.panel', h('h4', '色彩分布'),
        h('div.palette-strip', colors.map(([c, n]) => h('span', { style: { flex: n, background: t.colors[c] }, title: `${tr(c)} ${n}` }))),
        h('div.palette-legend', colors.slice(0, 8).map(([c, n]) => h('span', h('span.swatch', { style: { background: t.colors[c] } }), `${tr(c)} ${n}`)))),
    ),
    h('div.stats-grid', { style: { marginTop: '14px' } },
      h('div.panel', h('h4', '最常穿'), most.length ? h('div.mini-list', most.map((i) => mini(i, `穿了 ${i.wearCount} 次`))) : h('p.note', '還沒有穿著紀錄')),
      h('div.panel', h('h4', '很久沒穿'), h('div.mini-list', idle.map((i) => {
        const d = daysSince(i.lastWorn);
        return mini(i, d == null ? '還沒穿過' : `${d} 天沒穿`);
      }))),
    ),
  );
}

const miniRow = (i, sub, action) => h('div.mini-item', { onclick: () => openItem(i.id) },
  h('div.thumb', h('img', { src: imgUrl(i), alt: '' })), h('div', h('div.nm', i.name), h('div.sub', sub)),
  action || icon('chevron-right', 'i-sm'));

async function setArchived(it, archived, root) {
  try {
    upsertItem(await api.updateItem(it.id, { archived }));
    toast(archived ? tr('已封存：不會再出現在衣櫃和推薦裡') : tr('已放回衣櫃'));
    renderJournal(root);
  } catch (e) { toast(e.message, { error: true }); }
}

// 衣櫃健檢：利用率、每次穿著成本、可以整理掉的衣物、已封存
function checkup(items, root) {
  const used = utilization(state.items, state.wears);
  const priced = items.filter((i) => priceOf(i) != null);
  const total = priced.reduce((n, i) => n + priceOf(i), 0);
  const wornPriced = priced.filter((i) => i.wearCount > 0).sort((a, b) => costPerWear(a) - costPerWear(b));
  const idle = idleItems(items).slice(0, 6);
  const archived = state.items.filter((i) => i.archived);
  const smallBtn = (label, onclick) => h('button.btn.btn-ghost.btn-sm', { onclick: (e) => { e.stopPropagation(); onclick(); } }, label);

  return h('div',
    h('h2.section-title', tr('衣櫃健檢')),
    h('div.stats-grid',
      h('div.panel',
        h('h4', tr('利用率')),
        h('div.big-num', `${Math.round(used * 100)}%`),
        h('p.note', { style: { margin: '4px 0 0' } }, state.wears.length
          ? tr('近 90 天穿過的衣物佔衣櫃的比例。一般人常穿的只有兩三成。')
          : tr('記錄穿搭後，這裡會算出你真的有在穿的衣服比例。'))),
      h('div.panel',
        h('h4', tr('每次穿著成本')),
        priced.length
          ? h('div',
            h('div.big-num', fmtMoney(total), h('small', tr('衣櫃總值（{n} 件有價格）', { n: priced.length }))),
            wornPriced.length ? h('div.mini-list', { style: { marginTop: '10px' } },
              wornPriced.slice(0, 3).map((i) => miniRow(i, tr('每次 {c}・穿了 {n} 次', { c: fmtMoney(costPerWear(i)), n: i.wearCount })))) : null)
          : h('p.note', { style: { margin: 0 } }, tr('在衣物的編輯畫面填上價格（貼商品連結會自動抓），就能看出哪件最划算。'))),
    ),
    h('div.stats-grid', { style: { marginTop: '14px' } },
      h('div.panel',
        h('h4', tr('可以整理掉的')),
        idle.length
          ? h('div',
            h('p.note', { style: { margin: '0 0 8px' } }, tr('半年沒穿，或加入兩個月還沒穿過。封存後不會再出現在推薦裡，可以拿去賣或捐。')),
            h('div.mini-list', idle.map((x) => miniRow(x.item,
              x.never ? tr('加入 {d} 天還沒穿過', { d: x.days }) : tr('{d} 天沒穿', { d: x.days }),
              smallBtn(tr('封存'), () => setArchived(x.item, true, root))))))
          : h('p.note', { style: { margin: 0 } }, tr('每件衣服最近都有穿到，很棒！'))),
      archived.length ? h('div.panel',
        h('h4', tr('已封存（{n}）', { n: archived.length })),
        h('div.mini-list', archived.slice(0, 8).map((i) => miniRow(i, [i.subcategory, priceOf(i) != null && fmtMoney(priceOf(i))].filter(Boolean).join('・'),
          smallBtn(tr('放回'), () => setArchived(i, false, root)))))) : null,
    ),
  );
}
