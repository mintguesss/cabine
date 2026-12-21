// 新增衣物：拍照／相簿／商品連結 → 即時顯示辨識進度 → 確認、修改 → 加入衣櫃。
import { h, icon, sheet, toast, tempUrl, imgUrl, confirmSheet } from '../ui.js';
import { outfitsFrom } from '../photo-sets.js';
import { similarItems } from '../insights.js';
import { t as tr } from '../i18n.js';
import { api, analyze, fileToDataUrl, DEMO, takeInbox } from '../api.js';
import { state, upsertItem, loadAll } from '../state.js';
import { attrEditor, attrTags } from '../editor.js';

let queue = [];       // 還沒處理的照片（多選時）
let session = null;   // 目前這張照片的辨識狀態
let abort = null;
let toWish = false;   // 加到想買清單（還沒買）而不是衣櫃

/** 放進衣櫃還是想買清單 */
function destSeg(onChange) {
  const seg = h('div.seg.dest-seg', { role: 'group', 'aria-label': '放進' },
    [[false, '衣櫃', 'shirt'], [true, '想買清單', 'shopping-bag']].map(([v, label, ic]) => h('button', {
      'aria-pressed': String(toWish === v), onclick: () => { toWish = v; onChange(); },
    }, icon(ic, 'i-sm'), label)));
  return seg;
}

/** 從其他 App 分享進來的照片或連結（service worker 先放在快取裡） */
async function takeShared() {
  if (!('caches' in window)) return null;
  const c = await caches.open('cabine-share');
  const metaRes = await c.match('share/meta');
  if (!metaRes) return null;
  const meta = await metaRes.json();
  const files = [];
  for (let i = 0; i < meta.files; i++) {
    const r = await c.match(`share/${i}`);
    if (r) { const b = await r.blob(); files.push(new File([b], `shared-${i}.jpg`, { type: b.type || 'image/jpeg' })); }
  }
  for (const k of await c.keys()) await c.delete(k);
  // 購物 App 分享時網址常常混在文字裡
  const url = meta.url || (`${meta.text} ${meta.title}`.match(/https?:\/\/\S+/) || [])[0] || '';
  return { files, url };
}

export function renderAdd(root) {
  const want = /[?&]wish=([01])/.exec(location.hash);
  if (want) { toWish = want[1] === '1'; history.replaceState(null, '', location.pathname + '#/add'); }
  if (session) return renderSession(root);
  if (/[?&]shared=1/.test(location.hash)) {
    history.replaceState(null, '', location.pathname + '#/add');
    takeShared().then((s) => {
      if (!s) return;
      if (s.files.length) { queue = s.files; nextPhoto(root); } else if (s.url) start({ url: s.url }, root);
    }).catch((e) => toast(e.message, { error: true }));
  }
  const camera = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onchange: (e) => pick(e.target.files) });
  const gallery = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: (e) => pick(e.target.files) });
  const linkIn = h('input.input', { type: 'url', placeholder: '貼上商品網址或圖片網址', inputmode: 'url', autocomplete: 'off' });
  const linkForm = h('form.link-form', { onsubmit: (e) => { e.preventDefault(); if (DEMO) return toast('線上試用版不能用這個功能：在自己的電腦安裝 Cabine，就能拍照辨識、AI 整理和試穿。', { error: true }); const u = linkIn.value.trim(); if (u) start({ url: u }, root); } },
    linkIn, h('button.btn', { type: 'submit' }, icon('arrow-right', 'i-sm')));

  const DEMO_MSG = '試用版不能上傳照片：點上面的示範照片看辨識，或在自己的電腦安裝 Cabine。';
  function pick(files) {
    if (DEMO) return toast(DEMO_MSG, { error: true });
    queue = [...files];
    if (queue.length) nextPhoto(root);
  }

  root.replaceChildren(
    h('section.page-head',
      h('h1.display', toWish ? '加到想買清單' : '新增衣物'),
      h('p.lede', toWish ? '貼商品連結最方便，也可以拍店裡試穿或吊牌的照片。存進來後看看能跟衣櫃裡幾件搭、穿起來怎樣。' : '拍一件或一整堆都可以，會自動找出每一件、去背並辨識顏色、材質與風格。'),
      destSeg(() => renderAdd(root)),
    ),
    DEMO && !toWish ? demoScanPicker(root) : null,
    h('div.source-grid',
      h('button.source.source-hero', { onclick: () => (DEMO ? pick([]) : camera.click()) },
        h('span.src-icon', icon('camera', 'i-lg')),
        h('div.src-title', '拍照'),
        h('div.src-sub', '攤在床上、掛著、穿在身上都行'),
      ),
      h('button.source', { onclick: () => (DEMO ? pick([]) : gallery.click()) },
        h('span.src-icon', icon('images')),
        h('div', h('div.src-title', '從相簿選'), h('div.src-sub', '可以一次選好幾張')),
      ),
      h('div.source', { style: { display: 'block', cursor: 'default' } },
        h('div', { style: { display: 'flex', gap: '16px', alignItems: 'center' } },
          h('span.src-icon', icon('link')),
          h('div', h('div.src-title', '貼商品連結'), h('div.src-sub', '網拍、品牌官網的商品頁'))),
        linkForm,
      ),
    ),
    camera, gallery,
    h('div.tips',
      tip('1', '光線充足', '靠窗的自然光最準；黃燈下的偏色會自動校正。'),
      tip('2', '衣服攤平', '盡量不要互相壓住，被壓住的會標示建議重拍。'),
      tip('3', '背景單純', '床單、地板都可以，越單純去背越乾淨。'),
    ),
  );
  // iPhone 捷徑傳來的照片（docs/ios-shortcut.md）
  if (!DEMO) api.inbox().then((names) => {
    if (!names.length || session || !root.isConnected) return;
    const banner = h('button.btn.btn-accent.btn-block', { style: { margin: '4px 0 14px' }, onclick: async () => {
      banner.disabled = true;
      try { const files = await takeInbox(); if (files.length) { queue = files; nextPhoto(root); } else banner.remove(); }
      catch (e) { toast(e.message, { error: true }); banner.disabled = false; }
    } }, icon('images', 'i-sm'), `從捷徑收到 ${names.length} 張照片，點這裡開始辨識`);
    root.querySelector('.page-head')?.after(banner);
  }).catch(() => {});
}

/** 試用版：示範照片，點了就重播在真的 Cabine 上辨識它的過程 */
function demoScanPicker(root) {
  const grid = h('div.demo-scan-grid');
  import('../demo.js').then(({ demoScans }) => demoScans()).then((list) => grid.replaceChildren(...list.map((sc) => h('button.demo-scan', {
    onclick: () => start({ scan: sc.id, image: 'images/' + sc.photo }, root),
  }, h('img', { src: 'images/' + sc.photo, alt: '', loading: 'lazy' }), h('span', sc.label))))).catch(() => {});
  return h('section.demo-scans',
    h('div.demo-scans-head', h('span.eyebrow', '試用版'), h('b', '點一張照片，看 Cabine 怎麼辨識')),
    h('p.note', '這些照片真的在本機辨識過，這裡重播當時的過程：找出每一件、去背、寫好品項和顏色。辨識完可以加進示範衣櫃。'),
    grid);
}

const tip = (n, title, body) => h('div.tip', h('span.tip-num', n), h('div', h('b', title), body));

async function nextPhoto(root) {
  const f = queue.shift();
  if (!f) return;
  const image = await fileToDataUrl(f);
  start({ image }, root);
}

function start(body, root) {
  session = { photo: null, w: 0, h: 0, imageId: null, boxes: [], results: [], product: null, running: true, stage: '上傳中…', active: null, drawing: false, error: null, pending: 0 };
  if (body.image) session.photo = body.image;
  renderSession(root);
  window.scrollTo(0, 0);
  abort = new AbortController();
  const engine = state.status?.engine;
  analyze({ ...body, engine }, (ev) => onEvent(ev, root), abort.signal).catch((e) => {
    session.error = e.message; session.running = false; renderSession(root);
  });
}

function onEvent(ev, root) {
  const s = session;
  if (!s) return;
  switch (ev.type) {
    case 'stage': s.stage = ev.text; break;
    case 'photo': s.photo = ev.preview; s.w = ev.width; s.h = ev.height; break;
    case 'product': s.product = ev.product; break;
    case 'cost': s.cost = ev; break;
    case 'detected':
      s.imageId = ev.imageId; s.boxes = ev.boxes; s.pending = ev.boxes.length; s.worn = !!ev.worn;
      if (!ev.boxes.length) s.stage = '找不到衣物，可以手動框選';
      break;
    case 'item':
      s.results[ev.index] = { ...ev, attrs: { ...ev.attrs } };
      s.pending--; break;
    case 'item-error': s.results[ev.index] = { error: ev.message }; s.pending--; break;
    case 'done': s.running = false; s.stage = ev.count ? `找到 ${ev.count} 件` : '找不到衣物，可以手動框選'; break;
    case 'error': s.running = false; s.error = ev.message; break;
  }
  renderSession(root);
}

function renderSession(root) {
  const s = session;
  // 圖片元素重複使用，避免每次更新進度都重新解碼、閃一下
  const inner = h('div.stage-inner');
  const stage = h('div.stage', inner);
  if (s.photo) {
    if (!s.imgEl || s.imgEl.dataset.src !== s.photo.slice(-64)) {
      s.imgEl = h('img', { src: s.photo, alt: '上傳的照片' });
      s.imgEl.dataset.src = s.photo.slice(-64);
    }
    inner.append(s.imgEl);
  } else {
    inner.append(h('div.skeleton', { style: { width: 'min(80vw, 420px)', aspectRatio: '3 / 4', borderRadius: 0 } }));
  }
  if (s.running) inner.append(h('div.scan'));
  s.boxes.forEach((b, k) => {
    const r = s.results[k];
    const label = r?.attrs?.subcategory || r?.attrs?.category || b.category;
    inner.append(h('div.box' + (b.role !== '主要' ? '.dim' : '') + (s.active === k ? '.active' : ''), {
      style: pos(b.box), onclick: () => { s.active = k; renderSession(root); },
    }, h('span.box-label', label)));
  });
  if (s.drawing) attachDraw(inner, root);

  const busy = s.running ? icon('loader-circle', 'spin') : s.error ? icon('circle-alert') : icon('check');
  const selected = s.results.filter((r) => r?.tempId && r.selected);
  const bar = h('div.stage-bar',
    h('div.progress-text', busy, s.error || s.stage),
    h('div', { style: { display: 'flex', gap: '8px' } },
      s.imageId && !s.running && !DEMO && h('button.btn.btn-ghost.btn-sm', {
        onclick: () => { s.drawing = !s.drawing; renderSession(root); },
        'aria-pressed': String(s.drawing),
      }, icon('square-dashed', 'i-sm'), s.drawing ? '取消框選' : '手動框選'),
      h('button.btn.btn-ghost.btn-sm', { onclick: () => { abort?.abort(); session = null; queue = []; renderAdd(root); } }, '重選'),
    ),
  );

  const list = h('div.results');
  if (s.product) {
    list.append(h('div.product-card', icon('shopping-bag'),
      h('div', h('div.pc-title', s.product.title || '商品'),
        h('div.pc-meta', [s.product.brand, s.product.price && `${s.product.currency || ''} ${s.product.price}`].filter(Boolean).join('・')))));
  }
  const n = Math.max(s.boxes.length, s.results.length);
  for (let k = 0; k < n; k++) {
    const r = s.results[k];
    if (!r) { list.append(h('div.skeleton.result-skel')); continue; }
    if (r.error) { list.append(h('div.result', h('div.result-flag', icon('circle-alert', 'i-sm'), r.error))); continue; }
    list.append(resultRow(r, k, root));
  }
  if (!s.running && !n && !s.error) list.append(h('div.empty', h('p', '沒有找到衣物。按「手動框選」在照片上拖出衣服的範圍。')));

  const head = h('section.page-head', { style: { paddingBottom: '8px' } },
    h('h1.display-zh', s.running ? '辨識中' : selected.length ? '確認要加入的衣物' : '辨識結果'),
    queue.length ? h('p.lede', `還有 ${queue.length} 張照片等著處理`) : null,
  );

  const layout = h('div.analyze' + (s.drawing ? '.drawing' : ''),
    h('div.stage-wrap', stage, bar, s.drawing && h('div.hint-bar', icon('info', 'i-sm'), '在照片上拖曳，框出漏掉的衣服')),
    list,
  );
  const saveBar = selected.length && !s.running ? h('div.save-bar.add-save', destSeg(() => renderSession(root)), h('button.btn.btn-accent', { onclick: () => saveAll(root) },
    icon('check', 'i-sm'), toWish ? tr('加到想買清單（{n} 件）', { n: selected.length }) : `加入衣櫃（${selected.length} 件）`)) : null;
  root.replaceChildren(head, layout, saveBar || '');
}

function resultRow(r, k, root) {
  const s = session;
  const a = r.attrs;
  // 衣櫃裡已經有很像的：買之前（貼商品連結）或重複拍到同一件時提醒
  const twins = similarItems(a, state.items);
  return h('div.result' + (r.selected ? '' : '.off') + (s.active === k ? '.active' : ''), { onclick: () => { s.active = k; renderSession(root); } },
    h('div.result-img', h('img', { src: tempUrl(r.tempId), alt: a.name })),
    h('div',
      h('div.result-name', a.name),
      h('div.result-tags', attrTags(a)),
      r.flags?.slice(0, 2).map((f) => h('div.result-flag', icon('info', 'i-sm'), f)),
      twins.length ? h('div.result-twin',
        h('img', { src: imgUrl(twins[0]), alt: '' }),
        h('span', s.product
          ? tr('衣櫃裡已經有很像的「{name}」（穿過 {n} 次），確定還要買嗎？', { name: twins[0].name, n: twins[0].wearCount || 0 })
          : tr('衣櫃裡已經有很像的「{name}」，是同一件嗎？', { name: twins[0].name }))) : null,
    ),
    h('div.result-actions',
      h('button.check', { role: 'checkbox', 'aria-checked': String(!!r.selected), 'aria-label': '加入這件',
        onclick: (e) => { e.stopPropagation(); r.selected = !r.selected; renderSession(root); } }, icon('check')),
      h('button.btn.btn-ghost.btn-icon.btn-sm', { 'aria-label': '修改', style: { width: '34px', height: '34px' },
        onclick: (e) => { e.stopPropagation(); editResult(r, root); } }, icon('pencil', 'i-sm')),
    ),
  );
}

function editResult(r, root) {
  sheet((close) => h('div',
    h('div.sheet-head', h('span.eyebrow', '修改'), h('button.btn.btn-icon.sheet-close', { onclick: close, 'aria-label': '關閉' }, icon('x'))),
    h('div.detail-hero', { style: { aspectRatio: '4 / 3' } }, h('img', { src: tempUrl(r.tempId, 'cutout'), alt: r.attrs.name })),
    r.attrs.subcategoryOptions?.length > 1 && h('div.field', h('div.field-label', '也可能是'),
      h('div.chips.wrap', r.attrs.subcategoryOptions.slice(1, 5).map((sub) => h('button.chip.chip-sm', {
        onclick: () => { r.attrs.subcategory = sub; r.attrs.name = r.attrs.name.replace(/[^色]*$/, '') + sub; close(); renderSession(root); editResult(r, root); },
      }, sub)))),
    attrEditor(withProduct(r.attrs, s.product), () => {}),
    h('button.btn.btn-accent.btn-block', { style: { marginTop: '12px' }, onclick: () => { r.selected = true; close(); renderSession(root); } }, '完成'),
  ), { onClose: () => renderSession(root) });
}

function pos(b) {
  return { left: `${b.x1 * 100}%`, top: `${b.y1 * 100}%`, width: `${(b.x2 - b.x1) * 100}%`, height: `${(b.y2 - b.y1) * 100}%` };
}

function attachDraw(stage, root) {
  let start = null, rect = null;
  const rel = (e) => {
    const r = stage.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  stage.addEventListener('pointerdown', (e) => {
    stage.setPointerCapture(e.pointerId);
    start = rel(e);
    rect = h('div.draw-box'); stage.append(rect);
  });
  stage.addEventListener('pointermove', (e) => {
    if (!start) return;
    const p = rel(e);
    Object.assign(rect.style, pos({ x1: Math.min(start.x, p.x), y1: Math.min(start.y, p.y), x2: Math.max(start.x, p.x), y2: Math.max(start.y, p.y) }));
  });
  stage.addEventListener('pointerup', async (e) => {
    if (!start) return;
    const p = rel(e);
    const box = { x1: Math.min(start.x, p.x), y1: Math.min(start.y, p.y), x2: Math.max(start.x, p.x), y2: Math.max(start.y, p.y) };
    start = null;
    if ((box.x2 - box.x1) * (box.y2 - box.y1) < 0.004) { rect.remove(); return; }
    const s = session;
    s.drawing = false;
    const k = s.boxes.length;
    s.boxes.push({ box, category: '辨識中', role: '主要' });
    s.running = true; s.stage = '辨識框選的範圍…';
    renderSession(root);
    try {
      const r = await api.region({ imageId: s.imageId, box });
      s.results[k] = { ...r, selected: true };
      s.boxes[k].category = r.attrs.category;
      s.stage = '已加入框選的衣物';
    } catch (err) {
      s.results[k] = { error: err.message };
    }
    s.running = false;
    renderSession(root);
  });
}

/** 從商品連結加入：品牌、價格、店家、連結先帶入，確認時可以改 */
function withProduct(attrs, p) {
  if (p) for (const k of ['brand', 'price', 'store', 'link']) if (attrs[k] == null && p[k]) attrs[k] = p[k];
  return attrs;
}

/** 照片裡本來就穿在一起的（人台上的上衣＋裙子）：存完問要不要存成穿搭（一人一套，見 photo-sets.js） */
async function suggestSet(saved) {
  const sets = outfitsFrom(saved);
  if (!sets.length) return;
  const names = (items) => items.map((i) => i.name).join('＋');
  const yes = await confirmSheet(sets.length === 1 ? {
    title: tr('存成一套穿搭？'),
    body: tr('照片裡這幾件是穿在一起的：{0}。要存進「穿搭 → 收藏」嗎？', { 0: names(sets[0]) }),
    ok: tr('存成一套'),
  } : {
    title: tr('存成 {n} 套穿搭？', { n: sets.length }),
    body: tr('照片裡有 {n} 套是穿在一起的：{0}。要存進「穿搭 → 收藏」嗎？', { n: sets.length, 0: sets.map((s, k) => `${k + 1}. ${names(s)}`).join('；') }),
    ok: tr('全部存起來'),
  });
  if (!yes) return;
  try {
    for (const [k, items] of sets.entries()) {
      await api.saveOutfit({ itemIds: items.map((i) => i.id), name: sets.length === 1 ? tr('照片裡的這套') : tr('照片裡的第 {n} 套', { n: k + 1 }) });
    }
    await loadAll();
    toast(tr('已收藏'));
  } catch (e) { toast(e.message, { error: true }); }
}

async function saveAll(root) {
  const s = session;
  const chosen = s.results.map((r, k) => ({ r, figure: s.boxes[k]?.figure })).filter(({ r }) => r?.tempId && r.selected);
  let ok = 0;
  const savedItems = [];
  for (const { r, figure } of chosen) {
    try {
      const { subcategoryOptions, confidence, ...attrs } = r.attrs;
      const saved = await api.saveItem(r.tempId, { ...attrs, ...(toWish ? { wish: true } : {}) }, s.product);
      upsertItem(saved); ok++; savedItems.push({ item: saved, figure });
    } catch (e) { toast(e.message, { error: true }); }
  }
  if (ok) toast(toWish ? tr('已加到想買清單（{n} 件）', { n: ok }) : `已加入 ${ok} 件到衣櫃`);
  if (!toWish && s.worn) await suggestSet(savedItems);
  session = null;
  if (queue.length) nextPhoto(root);
  else { location.hash = toWish ? '#/closet?wish=1' : '#/closet'; toWish = false; }
}
