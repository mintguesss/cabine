// 衣物屬性編輯表單：新增時的確認、衣櫃裡的修改都用這一份。
import { h, icon, fold } from './ui.js';
import { tax, state } from './state.js';
import { t as tl, tr } from './i18n.js';

const LENGTHS = { 上衣: ['短版', '一般', '長版'], 外套: ['短版', '一般', '長版'], 下身: ['短', '及膝', '中長', '長'], 洋裝連身: ['短', '及膝', '中長', '長'] };
const SCALE_HINT = { warmth: ['很薄', '薄', '適中', '保暖', '很保暖'], formality: ['居家', '休閒', '日常', '正式', '禮服'] };

/**
 * @param attrs 目前的屬性（會被直接修改）
 * @param onChange 每次修改後呼叫，參數是改了哪些欄位
 */
export function attrEditor(attrs, onChange = () => {}) {
  const t = tax();
  let set = (k, v) => { attrs[k] = v; onChange({ [k]: v }); };
  const wrap = h('div.editor');

  // collapse：選項很多時（風格）平常只列已選的，按「＋」才展開全部
  const chipToggle = (list, key, { max = 99, collapse = false } = {}) => {
    const box = h('div.chips.wrap');
    let expanded = !collapse;
    const draw = () => {
      const shown = expanded ? list : list.filter((v) => (attrs[key] || []).includes(v));
      const toggle = collapse && h('button.chip.chip-sm.chip-more', { type: 'button', onclick: () => { expanded = !expanded; draw(); } },
        expanded ? '收起' : shown.length ? '＋ 其他' : '＋ 選擇');
      box.replaceChildren(...shown.map((v) => h('button.chip.chip-sm', {
        type: 'button', 'aria-pressed': String((attrs[key] || []).includes(v)),
        onclick: () => {
          const cur = new Set(attrs[key] || []);
          if (cur.has(v)) cur.delete(v); else { if (cur.size >= max) return; cur.add(v); }
          set(key, list.filter((x) => cur.has(x)));
          draw();
        },
      }, v)), toggle || '');
    };
    draw();
    return box;
  };

  const scale = (key) => {
    const box = h('div.dots-scale');
    const hint = h('span', { style: { fontSize: '12.5px', color: 'var(--muted)', alignSelf: 'center', marginLeft: '6px' } });
    const draw = () => {
      box.replaceChildren(...[1, 2, 3, 4, 5].map((n) => h('button' + (attrs[key] === n ? '.on' : ''), {
        type: 'button', onclick: () => { set(key, n); draw(); }, 'aria-label': `${n} / 5`,
      }, n)), hint);
      hint.textContent = tr(SCALE_HINT[key][(attrs[key] || 1) - 1]);
    };
    draw();
    return box;
  };

  // 下拉選單（可以留空＝不確定）
  const pick = (key, list) => h('select.select', { onchange: (e) => set(key, e.target.value || null) },
    [['', '不確定'], ...list.map((v) => [v, v])].map(([v, label]) => h('option', { value: v, selected: (attrs[key] || '') === v }, label)));

  // 名稱
  const nameIn = h('input.input.input-title', { value: attrs.name || '', 'aria-label': '名稱', oninput: (e) => set('name', e.target.value) });

  // 類別＋品項
  const subList = h('datalist', { id: 'subs-' + Math.random().toString(36).slice(2) });
  const fillSubs = () => subList.replaceChildren(...(t.subcategories[attrs.category] || []).map((s) => h('option', { value: s })));
  fillSubs();
  const catSel = h('select.select', {
    onchange: (e) => { set('category', e.target.value); fillSubs(); },
  }, t.categories.map((c) => h('option', { value: c, selected: c === attrs.category }, c)));
  const subIn = h('input.input', { value: attrs.subcategory || '', list: subList.id, oninput: (e) => set('subcategory', e.target.value) });
  subIn.setAttribute('list', subList.id);

  // 顏色：點選順序就是主色、配色
  const colorBox = h('div.color-picker');
  const drawColors = () => {
    const chosen = (attrs.colors || []).map((c) => c.name);
    colorBox.replaceChildren(...Object.entries(t.colors).map(([name, hex]) => h('button' + (chosen.includes(name) ? '.on' : ''), {
      type: 'button', title: name, 'aria-label': name, 'data-rank': chosen.indexOf(name) + 1 || '',
      style: { background: hex },
      onclick: () => {
        let cols = [...(attrs.colors || [])];
        if (chosen.includes(name)) cols = cols.filter((c) => c.name !== name);
        else if (cols.length < 3) cols.push({ name, hex, share: cols.length ? 0.2 : 0.7 });
        set('colors', cols);
        drawColors();
      },
    })));
    colorNames.textContent = tr(chosen.length ? chosen.join('、') : '未選');
    colorDots?.replaceChildren(...(attrs.colors || []).map((c) => h('span.swatch', { style: { background: c.hex || t.colors[c.name] } })));
  };
  const colorNames = h('span');
  let colorDots = null;

  const sel = (key, list) => h('select.select', { onchange: (e) => set(key, e.target.value) },
    (list.includes(attrs[key]) ? list : [attrs[key], ...list]).filter(Boolean).map((v) => h('option', { value: v, selected: v === attrs[key] }, v)));

  // 常用的放外面；其他屬性和購買資訊收起來，標題列顯示摘要
  const attrSummary = () => [
    attrs.pattern, attrs.material, attrs.neckline, ...(attrs.styles || []),
    attrs.seasons?.length === 4 ? '四季' : (attrs.seasons || []).join(''),
    attrs.warmth && `${tl('保暖度')} ${attrs.warmth}`,
  ].filter(Boolean).map(tr).join('・');
  const buySummary = () => [attrs.brand, attrs.price != null && attrs.price !== '' && `$${attrs.price}`, attrs.store]
    .filter(Boolean).map(tr).join('・') || tl('還沒填');
  const stores = [...new Set(state.items.map((i) => i.store).filter(Boolean))];
  const storeList = h('datalist', { id: 'stores-' + Math.random().toString(36).slice(2) }, stores.map((s) => h('option', { value: s })));
  const storeIn = h('input.input', { value: attrs.store || '', placeholder: '例如 UNIQLO 信義店、蝦皮', oninput: (e) => set('store', e.target.value.trim() || null) });
  storeIn.setAttribute('list', storeList.id);
  const linkIn = h('input.input', { type: 'url', value: attrs.link || '', placeholder: 'https://…', inputmode: 'url', oninput: (e) => set('link', e.target.value.trim() || null) });

  // 顏色：標題列顯示色點和名稱，點開才是整個色盤
  colorDots = h('span.fold-dots');
  const colors = fold(null, '顏色', '', colorBox);
  colors.querySelector('.fold-sum').before(colorDots);
  colors.querySelector('.fold-sum').append(colorNames);
  drawColors();
  const more = fold(null, '更多屬性', attrSummary,
    h('div.two-col',
      h('div.field', h('label', '花紋'), sel('pattern', t.patterns)),
      h('div.field', h('label', '材質'), sel('material', t.materials)),
    ),
    ['上衣', '洋裝連身', '外套'].includes(attrs.category) && h('div.two-col',
      // 袖長：「綁在前面」是有長袖、但展示時袖子繞到前面綁起來（商品圖不會在兩邊多畫袖子，試穿會穿在手臂上）
      h('div.field', h('label', '袖長'),
        h('select.select', { onchange: (e) => { const v = e.target.value; set('tiedSleeves', v === 'tied'); set('sleeve', v === 'tied' ? '長袖' : v || null); } },
          [['', '不確定'], ['無袖', '無袖'], ['短袖', '短袖'], ['長袖', '長袖'], ...(attrs.category === '上衣' ? [['tied', '長袖（袖子綁在前面）']] : [])]
            .map(([v, label]) => h('option', { value: v, selected: (attrs.tiedSleeves ? 'tied' : attrs.sleeve || '') === v }, label)))),
      h('div.field', h('label', '領型'),
        h('select.select', { onchange: (e) => set('neckline', e.target.value || null) },
          [['', '一般'], ['一字領', '一字領（平肩）'], ['平口', '平口（有肩帶）'], ['V領', 'V 領'], ['方領', '方領']].map(([v, label]) => h('option', { value: v, selected: (attrs.neckline || '') === v }, label))))),
    // 下襬：試穿時上衣要蓋在裙子、褲子外面還是紮進去
    attrs.category === '上衣' && h('div.field', h('label', '下襬'),
      h('select.select', { onchange: (e) => set('hem', e.target.value || null) },
        [['', '不指定'], ['外放', '放在外面（蓋住裙頭、褲頭）'], ['紮進', '紮進去']].map(([v, label]) => h('option', { value: v, selected: (attrs.hem || '') === v }, label)))),
    // 版型、長度：穿搭推薦看上下身比例（上寬下窄、短版配高腰…）
    LENGTHS[attrs.category] && h('div.two-col',
      h('div.field', h('label', '版型'), pick('fitType', ['寬鬆', '一般', '合身'])),
      h('div.field', h('label', '長度'), pick('length', LENGTHS[attrs.category])),
    ),
    h('div.field', h('label', '風格（最多 3 個）'), chipToggle(t.styles, 'styles', { max: 3, collapse: true })),
    h('div.field', h('label', '季節'), chipToggle(t.seasons, 'seasons')),
    h('div.two-col.scales',
      h('div.field', h('label', '保暖度'), scale('warmth')),
      h('div.field', h('label', '正式度'), scale('formality')),
    ),
    h('div.field', h('label', '適合場合'), chipToggle(t.occasions, 'occasions')),
  );
  const buy = fold(null, '購買資訊', buySummary,
    h('div.two-col',
      h('div.field', h('label', '品牌'), h('input.input', { value: attrs.brand || '', oninput: (e) => set('brand', e.target.value || null) })),
      h('div.field', h('label', '價格'), h('input.input', { value: attrs.price ?? '', inputmode: 'decimal', placeholder: '例如 590',
        oninput: (e) => set('price', e.target.value.trim() || null) })),
    ),
    h('div.field', h('label', '在哪裡買'), storeIn, storeList),
    h('div.field', h('label', '商品連結'), linkIn),
  );
  const origSet = set;
  set = (k, v) => { origSet(k, v); more.update(); buy.update(); };

  wrap.append(
    h('div.field', nameIn),
    h('div.two-col',
      h('div.field', h('label', '類別'), catSel),
      h('div.field', h('label', '品項'), subIn, subList),
    ),
    colors,
    more,
    buy,
  );
  if (attrs.category === '內衣') {
    const vis = h('button.chip' + (attrs.visible ? '.on' : ''), {
      type: 'button', onclick: () => { set('visible', !attrs.visible); vis.classList.toggle('on', attrs.visible); },
    }, icon('eye-off', 'i-sm'), '可以外露（會出現在穿搭推薦）');
    wrap.append(h('div.field', vis));
  }
  return wrap;
}

/** 簡短的屬性標籤列（卡片、辨識結果用）。 */
export function attrTags(a) {
  const palette = tax().colors;
  return [
    a.colors?.[0] && h('span', h('span.swatch', { style: { background: a.colors[0].hex || palette[a.colors[0].name] } }), a.colors.map((c) => c.name).join('・')),
    a.pattern && a.pattern !== '素色' && h('span', a.pattern),
    a.material && h('span', a.material),
    ...(a.styles || []).slice(0, 2).map((s) => h('span', s)),
    a.seasons?.length && h('span', a.seasons.length === 4 ? '四季' : a.seasons.join('')),
  ].filter(Boolean);
}
