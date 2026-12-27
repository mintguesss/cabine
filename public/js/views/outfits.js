// 穿搭：依天氣、場合推薦整套，以雜誌拼貼呈現；可收藏、記錄今天穿了什麼。
import { h, icon, toast, imgUrl, confirmSheet, sheet } from '../ui.js';
import { api } from '../api.js';
import { state, tax, itemById, loadAll } from '../state.js';
import { openItem } from './closet.js';
import { openTryOn, tryOnAvailable } from '../tryon.js';
import { shareLook } from '../share.js';
import { tripView } from './trip.js';
import { weekView } from './week.js';
import { lang, locale, t, tr } from '../i18n.js';
import { MAX, TOPS_WITH_OUTER, groupOf, maxOf, overLimit } from '../outfit-limits.js';

const ctl = { occasion: '日常', temp: null, tab: 'suggest', anchor: null, results: null, gaps: [], loading: false, today: null, occasionPicked: false, shown: [] };
const WEATHER_KEY = 'closet-weather';
// 推薦要不要配外套、鞋子、包包：記在這台裝置上（存的是「不要配」的類別）
const OPTIONAL = ['外套', '鞋子', '包包'];
const SKIP_KEY = 'cabine-skip-cats';
const skipCats = (() => { try { return new Set((JSON.parse(localStorage.getItem(SKIP_KEY)) || []).filter((c) => OPTIONAL.includes(c))); } catch { return new Set(); } })();

// Open-Meteo（免費、不用金鑰）天氣代碼 → 圖示與文字
export function weatherInfo(code) {
  if (code == null) return { icon: 'thermometer', text: '' };
  if (code === 0) return { icon: 'sun', text: '晴' };
  if (code <= 2) return { icon: 'cloud-sun', text: '晴時多雲' };
  if (code === 3) return { icon: 'cloud', text: '陰' };
  if (code <= 48) return { icon: 'cloud-fog', text: '霧' };
  if (code <= 57) return { icon: 'cloud-drizzle', text: '毛毛雨' };
  if (code <= 67 || (code >= 80 && code <= 82)) return { icon: 'cloud-rain', text: '下雨' };
  if (code <= 77 || code === 85 || code === 86) return { icon: 'snowflake', text: '下雪' };
  return { icon: 'cloud-lightning', text: '雷雨' };
}

function savedWeather() {
  try { return JSON.parse(localStorage.getItem(WEATHER_KEY)); } catch { return null; }
}

async function fetchWeather(lat, lon, place) {
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&current=temperature_2m,apparent_temperature,weather_code&daily=temperature_2m_max,temperature_2m_min&hourly=apparent_temperature&timezone=auto&forecast_days=1`;
  const r = await fetch(u);
  if (!r.ok) throw new Error('天氣服務暫時無法使用');
  const d = await r.json();
  const w = {
    lat, lon, place,
    temp: Math.round(d.current.apparent_temperature ?? d.current.temperature_2m),
    actual: Math.round(d.current.temperature_2m),
    hi: Math.round(d.daily.temperature_2m_max[0]), lo: Math.round(d.daily.temperature_2m_min[0]),
    code: d.current.weather_code, at: Date.now(),
  };
  // 白天（7～22 點）的體感最低／最高：溫差大時推薦會配一件好穿脫的外套
  const day = (d.hourly?.apparent_temperature || []).slice(7, 23).filter((x) => x != null);
  if (day.length) { w.dayLo = Math.round(Math.min(...day)); w.dayHi = Math.round(Math.max(...day)); }
  localStorage.setItem(WEATHER_KEY, JSON.stringify(w));
  return w;
}

export async function searchCity(name) {
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=5&language=${lang}`);
  const d = await r.json();
  return (d.results || []).map((x) => ({ name: [x.name, x.admin1].filter(Boolean).join('・'), lat: x.latitude, lon: x.longitude }));
}

/** 取得目前位置。失敗時丟出說明原因的錯誤（瀏覽器只在 HTTPS 下給定位）。 */
export async function getPosition() {
  if (!window.isSecureContext) throw new Error(t('定位需要用 HTTPS 網址開啟 Cabine（例如 tailscale serve 的網址）；現在可以先輸入城市。'));
  if (!navigator.geolocation) throw new Error(t('這個瀏覽器不支援定位，請輸入城市。'));
  try {
    const pos = await new Promise((ok, bad) => navigator.geolocation.getCurrentPosition(ok, bad, { timeout: 10000, maximumAge: 3600e3 }));
    return { lat: pos.coords.latitude, lon: pos.coords.longitude };
  } catch (e) {
    throw new Error(e.code === 1
      ? t('定位權限被拒絕：請到瀏覽器或手機設定允許這個網站使用位置。')
      : t('抓不到位置，請稍後再試，或輸入城市。'));
  }
}

export async function useLocation() {
  const p = await getPosition();
  return fetchWeather(p.lat, p.lon, '目前位置');
}
export const useCity = (c) => fetchWeather(c.lat, c.lon, c.name);

export function renderOutfits(root, params) {
  if (params.get('log')) return wearLogPage(root);
  if (params.get('anchor')) { ctl.anchor = params.get('anchor'); ctl.results = null; history.replaceState(null, '', '#/outfits'); }
  let w = savedWeather();
  if (ctl.temp == null && w) ctl.temp = w.temp;
  // 沒有天氣資料時，先用這個季節的典型氣溫
  if (ctl.temp == null) ctl.temp = { 春: 22, 夏: 30, 秋: 22, 冬: 16 }[state.status?.season] ?? 22;
  // 天氣資料超過一小時就背景更新
  if (w && Date.now() - w.at > 3600e3) fetchWeather(w.lat, w.lon, w.place).then((nw) => { ctl.temp = nw.temp; renderOutfits(root, new URLSearchParams()); }).catch(() => {});

  const t = tax();
  const usable = state.items.filter((i) => !i.archived && !i.wish);
  const head = h('section.page-head',
    h('div.closet-head',
      h('div',
        h('div.eyebrow', new Date().toLocaleDateString(locale, { month: 'long', day: 'numeric', weekday: 'long' })),
        h('h1.display', '今天穿什麼')),
      h('a.btn.btn-ghost.btn-sm', { href: '#/outfits?log=1', 'aria-label': '穿著紀錄' }, icon('calendar-days', 'i-sm'), '紀錄'),
    ),
  );

  const tabs = h('div.tabs-inline', { role: 'tablist' },
    h('button', { role: 'tab', 'aria-selected': String(ctl.tab === 'suggest'), onclick: () => { ctl.tab = 'suggest'; renderOutfits(root, new URLSearchParams()); } }, '推薦'),
    h('button', { role: 'tab', 'aria-selected': String(ctl.tab === 'saved'), onclick: () => { ctl.tab = 'saved'; renderOutfits(root, new URLSearchParams()); } }, `收藏（${state.outfits.length}）`),
    h('button', { role: 'tab', 'aria-selected': String(ctl.tab === 'week'), onclick: () => { ctl.tab = 'week'; renderOutfits(root, new URLSearchParams()); } }, '一週'),
    h('button', { role: 'tab', 'aria-selected': String(ctl.tab === 'trip'), onclick: () => { ctl.tab = 'trip'; renderOutfits(root, new URLSearchParams()); } }, '旅行打包'),
  );

  if (ctl.tab === 'saved') {
    root.replaceChildren(head, tabs, laundryBar(), savedList(root));
    return;
  }
  if (ctl.tab === 'week') {
    root.replaceChildren(head, tabs, laundryBar(), weekView(root, () => { if (ctl.tab === 'week') renderOutfits(root, new URLSearchParams()); }));
    return;
  }
  if (ctl.tab === 'trip') {
    root.replaceChildren(head, tabs, laundryBar(), tripView(root, () => renderOutfits(root, new URLSearchParams())));
    return;
  }

  if (usable.length < 2) {
    root.replaceChildren(head, tabs, laundryBar(), h('div.empty', h('h3', '衣服還不夠搭配'), h('p', '至少需要一件上衣和一件下身（或一件洋裝）。'), h('a.btn.btn-accent', { href: '#/add' }, icon('camera'), '新增衣物')));
    return;
  }

  // 天氣卡
  const wi = weatherInfo(w?.code);
  const tempLabel = h('span', ctl.temp ?? '—');
  const slider = h('input.temp-slider', {
    type: 'range', min: -5, max: 38, value: ctl.temp ?? 22, 'aria-label': '體感溫度',
    oninput: (e) => { ctl.temp = Number(e.target.value); tempLabel.textContent = ctl.temp; },
    onchange: () => generate(root),
  });
  const weather = h('div.weather',
    h('div.weather-icon', icon(wi.icon, 'i-lg')),
    h('div',
      h('div.weather-temp', tempLabel, h('small', '°C 體感')),
      h('div.weather-sub', w ? `${w.place}・${wi.text}・${w.lo}~${w.hi}°C` : '按右邊定位抓天氣，或拖曳下方調整',
        // 和推薦的判斷一樣：白天體感溫差 7 度以上、早晚低於 20 度
        w?.dayLo != null && w.dayHi - w.dayLo >= 7 && w.dayLo < 20 && h('span.swing-tag', '早晚溫差大')),
    ),
    h('button.btn.btn-ghost.btn-sm', { onclick: async (e) => {
      const b = e.currentTarget; b.disabled = true;
      try { const nw = await useLocation(); ctl.temp = nw.temp; generate(root); }
      catch (err) { toast(err.message, { error: true }); }
      b.disabled = false;
    } }, icon('map-pin', 'i-sm'), w ? '更新' : '定位'),
    // 溫度直接在天氣卡裡調，省下一列，第一套搭配不用往下捲就看得到
    h('div.weather-slider', slider),
  );

  // 行事曆：今天有行程時自動選場合（使用者自己點過場合就不再覆蓋）
  if (state.status?.calendar && !ctl.today) {
    ctl.today = { events: [] };
    api.today().then((r) => {
      ctl.today = r;
      if (r.occasion && !ctl.occasionPicked && r.occasion !== ctl.occasion) { ctl.occasion = r.occasion; generate(root); }
      else renderOutfits(root, new URLSearchParams());
    }).catch(() => {});
  }
  const todayEv = ctl.today?.events?.find((x) => x.occasion === ctl.occasion) || null;
  const anchorItem = ctl.anchor && itemById(ctl.anchor);
  const controls = h('div.controls',
    h('div', h('div.chips.chips-scroll', { 'aria-label': '場合' }, t.occasions.filter((o) => o !== '居家').map((o) => h('button.chip', {
      'aria-pressed': String(ctl.occasion === o), onclick: () => { ctl.occasion = o; ctl.occasionPicked = true; generate(root); },
    }, o)))),
    todayEv && h('div.today-event', icon('calendar-clock', 'i-sm'), `今天：${todayEv.title}`),
    anchorItem && h('div', h('div.ctrl-label', '一定要穿'),
      h('div.chips.wrap', h('button.chip.on', { onclick: () => { ctl.anchor = null; generate(root); } },
        h('img', { src: imgUrl(anchorItem), alt: '', style: { width: '20px', height: '20px', objectFit: 'contain' } }), anchorItem.name, icon('x', 'i-sm')))),
  );

  const optional = OPTIONAL.filter((c) => usable.some((i) => i.category === c));
  if (optional.length) controls.append(h('div.match-cats', h('span.ctrl-label', '一起搭配'),
    h('div.chips.wrap', optional.map((c) => h('button.chip.chip-sm', {
      'aria-pressed': String(!skipCats.has(c)),
      onclick: () => {
        skipCats.has(c) ? skipCats.delete(c) : skipCats.add(c);
        try { localStorage.setItem(SKIP_KEY, JSON.stringify([...skipCats])); } catch { /* 存不了就只記這次 */ }
        generate(root);
      },
    }, icon(skipCats.has(c) ? 'plus' : 'check', 'i-sm'), c)))));

  const looks = h('div.looks');
  if (ctl.loading) looks.append(...[0, 1, 2].map(() => h('div.skeleton', { style: { aspectRatio: '4 / 6' } })));
  else if (ctl.results?.length) looks.append(...ctl.results.map((o, k) => lookCard(o, k, root)));
  else if (ctl.results) looks.append(h('div.empty', h('p', '找不到合適的組合：試試換個場合或溫度。')));

  const regen = h('div', { style: { display: 'flex', justifyContent: 'center', marginTop: '22px' } },
    h('button.btn', { onclick: () => generate(root, true) }, icon('shuffle', 'i-sm'), ctl.results ? '換一批' : '幫我搭配'));

  const gaps = ctl.gaps.length ? h('div.gaps', h('b', '衣櫃小建議'), h('ul', ctl.gaps.map((g) => h('li', g)))) : null;
  root.replaceChildren(head, tabs, laundryBar(), h('div', { style: { marginTop: '18px' } }, weather), controls, looks, regen, gaps || '');
  if (!ctl.results && !ctl.loading) generate(root);
}

let seed = 0;
async function generate(root, shuffle = false) {
  ctl.loading = true;
  renderOutfits(root, new URLSearchParams());
  try {
    if (shuffle) seed++;
    // 換一批：把剛剛給過的組合帶上，伺服器會避開；換了溫度、場合或指定單品就重新開始
    if (!shuffle) ctl.shown = [];
    // 下雨、下雪：只有天氣資料是一小時內的才算（溫度可以手動調，但雨雪跟著實際天氣）
    const w = savedWeather();
    const code = w && Date.now() - w.at < 3 * 3600e3 ? w.code : null;
    const rain = code != null && ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95);
    const snow = code != null && ((code >= 71 && code <= 77) || code === 85 || code === 86);
    const range = code != null && w.dayLo != null ? [w.dayLo, w.dayHi] : null;
    const r = await api.suggest({ temp: ctl.temp, occasion: ctl.occasion, anchorId: ctl.anchor, count: 4, seed, rain, snow, range, avoid: (ctl.shown || []).slice(-12), skip: [...skipCats] });
    ctl.shown = [...(ctl.shown || []), ...r.outfits.map((o) => o.itemIds)].slice(-24);
    ctl.results = r.outfits;
    ctl.gaps = r.gaps;
    // 有全身照時，背景先把試穿模型準備好（按下試穿就不用等載入）
    if (tryOnAvailable() && state.status?.tryon?.photo && r.outfits.length) api.prepareTryOn(r.outfits.map((o) => o.itemIds)).catch(() => {});
  } catch (e) {
    toast(e.message, { error: true });
    ctl.results = [];
  }
  ctl.loading = false;
  renderOutfits(root, new URLSearchParams());
}

// 拼貼：不重疊的分格排版（像商品目錄的穿搭卡）
// 左欄：上衣／洋裝、下身；右欄由上到下：外套、包包、配件、鞋子。右欄沒東西時左欄置中
const SIDE_ORDER = ['外套', '包包', '配件', '鞋子'];
const SIDE_H = { 外套: 46, 包包: 26, 配件: 18, 鞋子: 22 };

export function collage(items, no = '') {
  const canvas = h('div.look-canvas', { 'data-no': no });
  const shown = items.filter((it) => !(it.category === '內衣' && it.baseLayer)); // 打底衣看不到，不放進拼貼
  const main = shown.filter((i) => ['上衣', '內衣', '洋裝連身', '下身'].includes(i.category));
  const side = shown.filter((i) => !main.includes(i)).sort((a, b) => SIDE_ORDER.indexOf(a.category) - SIDE_ORDER.indexOf(b.category)).slice(0, 4);
  const place = (it, L) => canvas.append(h('div.piece', { style: { left: L.left + '%', top: L.top + '%', width: L.width + '%', height: L.height + '%' } },
    h('img', { src: imgUrl(it, it.images?.flat ? 'flat' : 'cutout'), alt: it.name, loading: 'lazy' })));

  const colL = side.length ? 4 : 18, colW = side.length ? 54 : 64;
  const upper = main.filter((i) => i.category !== '下身').slice(0, TOPS_WITH_OUTER);
  const lower = main.filter((i) => i.category === '下身').slice(0, 1);
  const dress = upper.find((i) => i.category === '洋裝連身');
  if (dress && !lower.length) place(dress, { left: colL, top: 4, width: colW, height: 92 });
  else {
    const upH = lower.length ? 44 : 92;
    upper.forEach((it, k) => place(it, upper.length > 2
      ? { left: colL + k * colW * 0.25, top: 4 + k * 5, width: colW * 0.5, height: upH - 10 }
      : upper.length > 1 ? { left: colL + k * colW * 0.42, top: 4 + k * 6, width: colW * 0.58, height: upH - 6 }
      : { left: colL, top: 4, width: colW, height: upH }));
    lower.forEach((it) => place(it, upper.length ? { left: colL, top: 50, width: colW, height: 47 } : { left: colL, top: 4, width: colW, height: 92 }));
  }
  // 右欄：照比例分配高度
  const total = side.reduce((n, it) => n + SIDE_H[it.category], 0);
  const scale = Math.min(1, 92 / (total || 1));
  let y = 4;
  for (const it of side) {
    const hgt = SIDE_H[it.category] * scale;
    place(it, { left: 61, top: y, width: 35, height: hgt });
    y += hgt + 2;
  }
  return canvas;
}

function lookTitle(items) {
  const core = items.filter((i) => ['上衣', '洋裝連身', '下身', '外套'].includes(i.category));
  return core.map((i) => i.subcategory || i.name).join(' × ');
}

function lookCard(o, k, root) {
  const items = o.itemIds.map(itemById).filter(Boolean);
  const saved = state.outfits.find((x) => x.itemIds.length === o.itemIds.length && x.itemIds.every((id) => o.itemIds.includes(id)));
  const art = collage(items, `Look ${String(k + 1).padStart(2, '0')}`);
  return h('article.look', { style: { animationDelay: `${k * 80}ms` } },
    art,
    h('div.look-body',
      h('div.look-head',
        h('div.look-title', lookTitle(items)),
        h('div.look-vote',
          h('button.btn.btn-ghost.btn-icon.btn-sm', { 'aria-label': '喜歡這套', title: '喜歡這套', 'aria-pressed': String(o.vote === 1), onclick: (e) => vote(o, 1, e.currentTarget, root) }, icon('thumbs-up', 'i-sm')),
          h('button.btn.btn-ghost.btn-icon.btn-sm', { 'aria-label': '不喜歡，少推這種', title: '不喜歡，少推這種', onclick: (e) => vote(o, -1, e.currentTarget, root) }, icon('thumbs-down', 'i-sm')),
          h('button.btn.btn-ghost.btn-icon.btn-sm', { 'aria-label': '分享這套', title: '分享這套', onclick: () => shareLook(art, lookTitle(items), o.reasons) }, icon('share-2', 'i-sm')))),
      h('ul.look-reasons', o.reasons.map((r) => h('li', r))),
      h('div.look-items', items.map((i) => h('button.chip.chip-sm', { onclick: () => openItem(i.id) }, i.subcategory || i.name))),
      h('div.look-actions',
        h('button.btn.btn-ghost.btn-sm', { disabled: !!saved, onclick: async (e) => {
          e.currentTarget.disabled = true;
          try { await api.saveOutfit({ itemIds: o.itemIds, occasion: ctl.occasion, name: lookTitle(items) }); await loadAll(); toast('已收藏'); renderOutfits(root, new URLSearchParams()); }
          catch (err) { toast(err.message, { error: true }); }
        } }, icon('bookmark', 'i-sm'), saved ? '已收藏' : '收藏'),
        tryOnAvailable() && h('button.btn.btn-ghost.btn-sm', { onclick: () => openTryOn(o.itemIds, lookTitle(items)) }, icon('person-standing', 'i-sm'), '試穿'),
        h('button.btn.btn-sm', { onclick: async () => {
          try { await logWearAndAsk({ itemIds: o.itemIds, outfitId: saved?.id || null }); }
          catch (err) { toast(err.message, { error: true }); }
        } }, icon('check', 'i-sm'), '今天穿這套'),
      ),
    ),
  );
}

// 喜歡：記下來，之後的推薦會偏向類似的組合；不喜歡：這張卡片拿掉，之後少推
async function vote(o, v, btn, root) {
  try {
    await api.feedback(o.itemIds, v);
    if (v > 0) { o.vote = 1; btn.setAttribute('aria-pressed', 'true'); toast('記住了：之後會多推類似的搭配'); return; }
    ctl.results = ctl.results.filter((x) => x !== o);
    toast('好的，之後會少推這種組合');
    renderOutfits(root, new URLSearchParams());
  } catch (e) { toast(e.message, { error: true }); }
}

function savedList(root) {
  const build = h('div.build-cta', h('button.btn.btn-accent', { onclick: () => openBuilder(root) }, icon('plus', 'i-sm'), '自己搭一套'));
  if (!state.outfits.length) return h('div', build, h('div.empty', h('h3', '還沒有收藏'), h('p', '在推薦裡按「收藏」，或按「自己搭一套」從衣櫃挑衣服，喜歡的組合會留在這裡。')));
  return h('div', build, h('div.looks', state.outfits.map((o, k) => {
    const items = o.itemIds.map(itemById).filter(Boolean);
    const art = collage(items, o.occasion || '');
    // 有試穿封面就顯示穿起來的樣子，點一下換成衣服拼貼；分享一律用拼貼（不會不小心把自己的照片傳出去）
    let showCover = !!o.cover;
    const stage = h('div.look-stage');
    const drawStage = () => stage.replaceChildren(showCover
      ? h('div.look-canvas.look-cover', h('img', { src: 'images/' + o.cover, alt: '試穿封面', loading: 'lazy' }))
      : art,
    o.cover ? h('button.chip.chip-sm.look-flip', { onclick: () => { showCover = !showCover; drawStage(); } },
      icon(showCover ? 'shirt' : 'person-standing', 'i-sm'), showCover ? '看衣服' : '看試穿') : '');
    drawStage();
    return h('article.look', { style: { animationDelay: `${k * 60}ms` } },
      stage,
      h('div.look-body',
        h('div.look-head',
          h('div.look-title', o.name || lookTitle(items)),
          h('div.look-vote', h('button.btn.btn-ghost.btn-icon.btn-sm', { 'aria-label': '分享這套', title: '分享這套', onclick: () => shareLook(art, o.name || lookTitle(items), o.note ? [o.note] : []) }, icon('share-2', 'i-sm')))),
        h('div.look-actions',
          h('button.btn.btn-ghost.btn-sm', { onclick: async () => {
            try { await api.deleteOutfit(o.id); await loadAll(); renderOutfits(root, new URLSearchParams()); } catch (e) { toast(e.message, { error: true }); }
          } }, icon('trash-2', 'i-sm'), '移除'),
          h('button.btn.btn-ghost.btn-sm', { onclick: () => openBuilder(root, o) }, icon('pencil', 'i-sm'), '編輯'),
          tryOnAvailable() && h('button.btn.btn-ghost.btn-sm', { onclick: () => openTryOn(o.itemIds, o.name || lookTitle(items)) }, icon('person-standing', 'i-sm'), '試穿'),
          h('button.btn.btn-sm', { onclick: async () => {
            try { await logWearAndAsk({ itemIds: o.itemIds, outfitId: o.id }); } catch (e) { toast(e.message, { error: true }); }
          } }, icon('check', 'i-sm'), '今天穿這套'),
        ),
      ),
    );
  })));
}

/** 穿著紀錄：一天一行，最新的在上面；按錯可以刪掉（有復原） */
/** 穿著紀錄（一整頁）：一天一行，最新的在上面；刪除前先確認，刪了還能復原 */
function wearLogPage(root) {
  const list = h('div.wear-log');
  const count = h('small.wear-count');
  const draw = () => {
    const wears = [...state.wears].sort((a, b) => b.date.localeCompare(a.date));
    count.textContent = t('{n} 天', { n: wears.length });
    if (!wears.length) { list.replaceChildren(h('div.empty', h('p', '還沒有紀錄。按「今天穿這套」就會記在這裡。'))); return; }
    list.replaceChildren(...wears.map((w) => {
      const items = w.itemIds.map(itemById).filter(Boolean);
      const [y, m, d] = w.date.split('-').map(Number);
      const day = new Date(y, m - 1, d).toLocaleDateString(locale, { ...(y !== new Date().getFullYear() && { year: 'numeric' }), month: 'numeric', day: 'numeric', weekday: 'short' });
      return h('div.wear-row',
        h('div.wear-date', day),
        h('div.wear-thumbs', items.map((i) => h('img', { src: imgUrl(i), alt: i.name, title: i.name, onclick: () => openItem(i.id) }))),
        h('div.wear-names', items.map((i) => i.name).join('、') || t('（衣物已刪除）')),
        h('button.btn.btn-ghost.btn-icon.btn-sm', { 'aria-label': t('刪除這天的紀錄'), onclick: async () => {
          const ok = await confirmSheet({ title: t('刪除{d}的紀錄？', { d: day }), body: items.map((i) => i.name).join('、'), ok: t('刪除'), danger: true });
          if (!ok) return;
          try {
            await api.deleteWear(w.date);
            setDue([]);
            await loadAll(); draw();
            toast(t('已刪除這天的紀錄'), { action: { label: t('復原'), onClick: async () => {
              try { await api.logWear({ date: w.date, itemIds: w.itemIds, outfitId: w.outfitId || null }); await loadAll(); draw(); }
              catch (e) { toast(e.message, { error: true }); }
            } } });
          } catch (e) { toast(e.message, { error: true }); }
        } }, icon('trash-2', 'i-sm')),
      );
    }));
  };
  draw();
  window.scrollTo(0, 0);
  root.replaceChildren(
    h('section.page-head',
      h('div.closet-head',
        h('div',
          h('a.eyebrow.wear-back', { href: '#/outfits' }, icon('chevron-left', 'i-sm'), '穿搭'),
          h('h1.display', '穿著紀錄', count)),
      ),
    ),
    list,
  );
}

/** 記錄今天穿的；有衣服穿到該洗的次數，問要不要直接標成待洗 */
export async function logWearAndAsk(w) {
  // 用手機當地的日期（伺服器預設是 UTC，台灣早上 8 點前會記成前一天）
  const date = w.date || new Date().toLocaleDateString('sv');
  const prev = state.wears.find((x) => x.date === date); // 同一天原本的紀錄會被蓋掉，復原時放回去
  const r = await api.logWear({ ...w, date });
  // 先回饋、資料在背景更新；該洗的衣服不跳視窗打斷，穿搭頁上方留一條提示，穿完再按
  toast('已記錄今天的穿搭', { action: { label: t('復原'), onClick: async () => {
    try {
      if (prev) await api.logWear({ itemIds: prev.itemIds, outfitId: prev.outfitId || null, date });
      else await api.deleteWear(date);
      setDue([]); document.querySelector('.laundry-bar')?.remove();
      await loadAll();
      toast(prev ? '已改回原本的紀錄' : '已取消今天的紀錄');
    } catch (e) { toast(e.message, { error: true }); }
  } } });
  setDue(r.due || []);
  // 穿搭頁不會因為資料更新整頁重畫（推薦結果會不見），提示條直接插在分頁下面
  const tabsEl = document.querySelector('.tabs-inline');
  if (tabsEl) { tabsEl.parentElement.querySelector('.laundry-bar')?.remove(); const bar = laundryBar(); if (bar) tabsEl.after(bar); }
  loadAll().catch(() => {});
}

// 「穿到該洗的次數」的衣服，記在這台裝置上，直到按了待洗或不用
const DUE_KEY = 'cabine-laundry-due';
function setDue(ids) {
  if (ids.length) localStorage.setItem(DUE_KEY, JSON.stringify(ids)); else localStorage.removeItem(DUE_KEY);
}
function dueItems() {
  let ids = [];
  try { ids = JSON.parse(localStorage.getItem(DUE_KEY)) || []; } catch { /* 壞掉就當沒有 */ }
  return ids.map(itemById).filter((i) => i && !i.laundry && !i.archived);
}
/** 直接看收藏（從別的頁面過來） */
export function showSaved() { ctl.tab = 'saved'; location.hash = '#/outfits'; }
function laundryBar() {
  const due = dueItems();
  if (!due.length) return '';
  const redraw = () => bar.remove();
  const bar = h('div.laundry-bar',
    icon('washing-machine', 'i-sm'),
    h('div.laundry-text', h('b', '穿完記得洗'), h('span', due.map((i) => i.name).join('、'))),
    h('button.btn.btn-sm', { onclick: async () => {
      try {
        for (const it of due) await api.updateItem(it.id, { laundry: true });
        setDue([]); await loadAll(); redraw();
        toast('已標成待洗');
      } catch (e) { toast(e.message, { error: true }); }
    } }, '標成待洗'),
    h('button.btn.btn-ghost.btn-icon.btn-sm', { 'aria-label': '不用', onclick: () => { setDue([]); redraw(); } }, icon('x', 'i-sm')),
  );
  return bar;
}

// ---------- 自己搭一套：從衣櫃挑幾件，存進收藏（也可以先試穿） ----------
// 只能一件的類別點別件就換掉；可以好幾件的（上衣、配件）選太多不會偷偷拿掉，會說哪裡有問題、不讓存
const BUILD_ORDER = ['上衣', '外套', '洋裝連身', '下身', '鞋子', '包包', '配件', '內衣'];
/** 選太多件時的說明：哪一類、幾件、是哪幾件 */
function limitText({ group, max, items }) {
  const p = { cat: tr(group), n: items.length, max, more: TOPS_WITH_OUTER, names: items.slice(0, 4).map((i) => tr(i.name)).join('、') + (items.length > 4 ? '…' : '') };
  return group === '上衣' && max < TOPS_WITH_OUTER
    ? t('{cat}選了 {n} 件，沒有外套時最多 {max} 件（有外套可以 {more} 件）：{names}', p)
    : t('{cat}選了 {n} 件，最多 {max} 件：{names}', p);
}
/** start：一打開就先放好的衣服（衣櫃多選帶過來的）；onSaved：存好之後做什麼（沒給就切到收藏） */
export function openBuilder(root, edit = null, { start = [], onSaved = null } = {}) {
  const owned = state.items.filter((i) => !i.wish);
  const picked = new Set((edit?.itemIds || []).filter((id) => owned.some((i) => i.id === id)));
  for (const id of start) if (owned.some((i) => i.id === id)) picked.add(id);
  let named = !!edit?.name;
  sheet((close) => {
    const preview = h('div.build-preview');
    const nameIn = h('input.input', { value: edit?.name || '', maxlength: 40, placeholder: '名稱（不填就用品項名）', 'aria-label': '名稱', oninput: () => { named = !!nameIn.value.trim(); } });
    const countEl = h('span.build-count');
    const tryBtn = tryOnAvailable() && h('button.btn.btn-ghost', { onclick: () => picked.size && openTryOn([...picked], nameIn.value.trim() || lookTitle(items())) }, icon('person-standing', 'i-sm'), '試穿');
    const saveBtn = h('button.btn.btn-accent', { onclick: save }, icon('bookmark', 'i-sm'), edit ? '儲存變更' : '存進收藏');
    const items = () => [...picked].map(itemById).filter(Boolean);
    const sections = h('div.build-sections');
    const problem = h('div.build-problem', { role: 'alert' });
    const draw = () => {
      const list = items();
      preview.replaceChildren(list.length ? collage(list) : h('div.build-empty', icon('shirt', 'i-lg'), h('span', '從下面挑衣服')));
      if (!named) nameIn.placeholder = list.length ? lookTitle(list) || t('名稱') : t('名稱（不填就用品項名）');
      countEl.textContent = t('已選 {n} 件', { n: list.length });
      const over = overLimit(list);
      problem.replaceChildren(...(over.length ? [h('strong', '還不能存'), ...over.map((g) => h('p', limitText(g)))] : []));
      saveBtn.disabled = !list.length || over.length > 0;
      if (tryBtn) tryBtn.disabled = saveBtn.disabled;
      sections.replaceChildren(...BUILD_ORDER.map((cat) => {
        const pool = owned.filter((i) => i.category === cat);
        if (!pool.length) return null;
        return h('section.build-cat',
          h('div.build-cat-head', h('span', cat), MAX[cat] ? h('small', t('最多 {n} 件', { n: maxOf(cat, list) })) : null),
          h('div.build-row', pool.map((it) => h('button.build-item' + (picked.has(it.id) ? '.on' : ''), {
            'aria-pressed': String(picked.has(it.id)), title: it.name,
            onclick: () => toggle(it),
          }, h('img', { src: imgUrl(it), alt: '', loading: 'lazy' }), h('span', it.name)))));
      }).filter(Boolean));
    };
    const toggle = (it) => {
      if (picked.has(it.id)) picked.delete(it.id);
      else {
        const same = items().filter((x) => groupOf(x) === groupOf(it));
        if (same.length === 1 && maxOf(groupOf(it), items()) === 1) picked.delete(same[0].id); // 只能一件的：換掉原本那件
        picked.add(it.id);
      }
      draw();
    };
    async function save() {
      const list = items();
      if (!list.length || overLimit(list).length) return;
      saveBtn.disabled = true;
      try {
        await api.saveOutfit({ itemIds: list.map((i) => i.id), name: nameIn.value.trim() || lookTitle(list), occasion: edit?.occasion || null, note: edit?.note || '' });
        if (edit) await api.deleteOutfit(edit.id);
        await loadAll();
        close();
        if (onSaved) return onSaved();
        toast(edit ? '已更新這套' : '已存進收藏');
        ctl.tab = 'saved';
        renderOutfits(root, new URLSearchParams());
      } catch (e) { toast(e.message, { error: true }); saveBtn.disabled = false; }
    }
    draw();
    return h('div.build-sheet',
      h('div.sheet-head',
        h('div', h('span.eyebrow', '自己搭'), h('div.look-title', { style: { marginTop: '2px' } }, edit ? '編輯這套' : '搭一套新的')),
        h('button.btn.btn-icon.sheet-close', { onclick: close, 'aria-label': '關閉' }, icon('x'))),
      preview,
      h('div.build-bar', nameIn, countEl),
      sections,
      h('div.build-actions', problem, tryBtn, saveBtn),
      edit?.cover ? h('p.note', '改了衣服之後，原本的試穿封面會拿掉，可以再試穿一次存新的。') : null,
    );
  });
}
