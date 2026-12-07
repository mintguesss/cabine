// 旅行打包：選目的地、日期、天數 → 抓每天的天氣預報 → 每天穿什麼、行李要帶哪幾件（盡量少帶、互相搭配）。
import { h, icon, toast, imgUrl } from '../ui.js';
import { api } from '../api.js';
import { state, itemById, CAT_META } from '../state.js';
import { t, locale } from '../i18n.js';
import { openItem } from './closet.js';
import { searchCity, collage, weatherInfo, getPosition } from './outfits.js';

const KEY = 'cabine-trip';
const today = () => new Date().toLocaleDateString('sv');
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const trip = { place: null, start: today(), days: 3, occasion: '旅行', temp: 20, result: null, loading: false, ...load() };
const persist = () => localStorage.setItem(KEY, JSON.stringify({ ...trip, loading: false }));

function dates() {
  const out = [];
  const d = new Date(trip.start + 'T12:00:00');
  for (let i = 0; i < trip.days; i++) { out.push(new Date(d).toLocaleDateString('sv')); d.setDate(d.getDate() + 1); }
  return out;
}

// Open-Meteo 的預報只有未來 16 天：更遠的行程用手動設定的氣溫
async function forecast(place, list) {
  const end = new Date(); end.setDate(end.getDate() + 15);
  if (!place || list[0] < today() || list[list.length - 1] > end.toLocaleDateString('sv')) return null;
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${place.lat.toFixed(2)}&longitude=${place.lon.toFixed(2)}`
    + `&daily=apparent_temperature_max,apparent_temperature_min,weather_code&timezone=auto&start_date=${list[0]}&end_date=${list[list.length - 1]}`;
  const r = await fetch(u);
  if (!r.ok) return null;
  const d = (await r.json()).daily;
  return d.time.map((date, i) => {
    const code = d.weather_code[i];
    return {
      date, code,
      // 白天比較重要：最高溫佔三分之二
      temp: Math.round((d.apparent_temperature_max[i] * 2 + d.apparent_temperature_min[i]) / 3),
      hi: Math.round(d.apparent_temperature_max[i]), lo: Math.round(d.apparent_temperature_min[i]),
      rain: (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95,
      snow: (code >= 71 && code <= 77) || code === 85 || code === 86,
    };
  });
}

async function plan(root, rerender) {
  trip.loading = true; rerender();
  try {
    const list = dates();
    const fc = await forecast(trip.place, list).catch(() => null);
    const days = fc || list.map((date) => ({ date, temp: trip.temp, rain: false, snow: false }));
    const r = await api.trip({ days, occasion: trip.occasion });
    trip.result = { ...r, forecast: !!fc, days: r.days.map((d, i) => ({ ...days[i], ...d })) };
    persist();
  } catch (e) { toast(e.message, { error: true }); }
  trip.loading = false; rerender();
}

export function tripView(root, rerender) {
  const usable = state.items.filter((i) => !i.archived && !i.wish);
  if (usable.length < 2) return h('div.empty', h('p', t('衣服還不夠搭配')));

  // 目的地
  const cityIn = h('input.input', { placeholder: t('城市，例如：東京、台中'), value: trip.place?.name || '' });
  const cityHits = h('div.chips.wrap', { style: { marginTop: '8px' } });
  const doSearch = async () => {
    const q = cityIn.value.trim();
    if (!q) return;
    try {
      const hits = await searchCity(q);
      cityHits.replaceChildren(...(hits.length ? hits.map((c) => h('button.chip.chip-sm', { onclick: () => {
        trip.place = c; persist(); cityIn.value = c.name; cityHits.replaceChildren(h('span.note', { style: { margin: 0 } }, icon('check', 'i-sm'), ' ', c.name));
      } }, c.name)) : [h('span.note', { style: { margin: 0 } }, t('找不到這個城市'))]));
    } catch { toast(t('天氣服務暫時無法使用'), { error: true }); }
  };
  cityIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });

  const daysLabel = h('b', String(trip.days));
  const step = (d) => { trip.days = Math.min(14, Math.max(1, trip.days + d)); daysLabel.textContent = trip.days; persist(); };
  const tempLabel = h('span', `${trip.temp}°C`);

  const form = h('div.panel.trip-form',
    h('div.field', h('label', t('目的地')),
      h('div.link-form', { style: { marginTop: 0 } }, cityIn, h('button.btn', { type: 'button', onclick: doSearch, 'aria-label': t('搜尋') }, icon('search', 'i-sm'))),
      h('button.btn.btn-ghost.btn-sm', { type: 'button', style: { marginTop: '8px' }, onclick: async (e) => {
        const b = e.currentTarget; b.disabled = true;
        try {
          const p = await getPosition();
          trip.place = { name: t('目前位置'), lat: p.lat, lon: p.lon }; persist();
          cityIn.value = trip.place.name;
          cityHits.replaceChildren(h('span.note', { style: { margin: 0 } }, icon('check', 'i-sm'), ' ', trip.place.name));
        } catch (err) { toast(err.message, { error: true }); }
        b.disabled = false;
      } }, icon('map-pin', 'i-sm'), t('用目前位置')),
      cityHits),
    h('div.two-col',
      h('div.field', h('label', t('出發日')), h('input.input', { type: 'date', value: trip.start, onchange: (e) => { trip.start = e.target.value || today(); persist(); } })),
      h('div.field', h('label', t('天數')), h('div.stepper',
        h('button.btn.btn-ghost.btn-icon.btn-sm', { type: 'button', onclick: () => step(-1), 'aria-label': '−' }, '−'),
        daysLabel,
        h('button.btn.btn-ghost.btn-icon.btn-sm', { type: 'button', onclick: () => step(1), 'aria-label': '+' }, '+'))),
    ),
    h('div.field', h('label', t('場合')), h('div.chips.wrap', ['旅行', '日常', '上班', '正式場合', '運動'].map((o) => h('button.chip.chip-sm', {
      'aria-pressed': String(trip.occasion === o), onclick: (e) => { trip.occasion = o; persist(); e.currentTarget.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); },
    }, t(o))))),
    h('div.field', h('label', t('預估氣溫（沒有預報時用）'), ' ', tempLabel),
      h('input.temp-slider', { type: 'range', min: -10, max: 38, value: trip.temp, oninput: (e) => { trip.temp = Number(e.target.value); tempLabel.textContent = `${trip.temp}°C`; }, onchange: persist })),
    h('p.note', { style: { margin: '0 0 12px' } }, t('16 天內的行程會用目的地的天氣預報；更遠的用上面的預估氣溫。')),
    h('button.btn.btn-accent.btn-block', { disabled: trip.loading, onclick: () => plan(root, rerender) },
      icon(trip.loading ? 'loader-circle' : 'luggage', trip.loading ? 'i-sm spin' : 'i-sm'), t('排出每天的穿搭')),
  );

  return h('div', { style: { marginTop: '18px' } }, form, trip.result ? result(trip.result) : '');
}

function result(r) {
  const items = r.itemIds.map(itemById).filter(Boolean);
  const order = Object.keys(CAT_META);
  items.sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category));
  const fmt = (ds) => new Date(ds + 'T12:00:00').toLocaleDateString(locale, { month: 'numeric', day: 'numeric', weekday: 'short' });
  const checks = load().checked || {};
  const check = (key, label) => h('label.trip-check',
    h('input', { type: 'checkbox', checked: !!checks[key], onchange: (e) => {
      const s = load(); s.checked = { ...(s.checked || {}), [key]: e.target.checked }; localStorage.setItem(KEY, JSON.stringify(s));
    } }), label);

  return h('div',
    h('h2.section-title', t('行李清單'), h('small', t('帶 {n} 件就夠了', { n: items.length }))),
    !r.forecast && h('p.note', t('沒有用到天氣預報（目的地沒選、或行程超過 16 天後），每天都用預估氣溫。')),
    h('div.panel',
      h('div.trip-items', items.map((i) => h('button.trip-item', { onclick: () => openItem(i.id) },
        h('img', { src: imgUrl(i, i.images?.flat ? 'flat' : 'thumb'), alt: i.name }),
        h('span', i.name)))),
      h('div.trip-checks', items.map((i) => check(i.id, i.name)), r.extras.map((x) => check('x:' + x, t(x.replace(/× \d+/, '× {n}'), { n: trip.days })))),
    ),
    h('h2.section-title', t('每天穿什麼')),
    h('div.trip-days', r.days.map((d) => {
      const its = d.itemIds.map(itemById).filter(Boolean);
      const wi = weatherInfo(d.code);
      return h('article.look.trip-day',
        collage(its),
        h('div.look-body',
          h('div.day-date', fmt(d.date)),
          h('div.trip-weather', icon(d.rain ? 'cloud-rain' : d.snow ? 'snowflake' : wi.icon, 'i-sm'),
            d.hi != null ? `${d.lo}～${d.hi}°C` : `${d.temp}°C`, wi.text ? `・${t(wi.text)}` : ''),
          h('ul.look-reasons', d.reasons.map((x) => h('li', x)))),
      );
    })),
  );
}
