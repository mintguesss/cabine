// 一週穿搭：抓未來 7 天的天氣預報，加上行事曆的場合，每天排一套、整週盡量不重複。
import { h, icon, toast } from '../ui.js';
import { api } from '../api.js';
import { state, itemById } from '../state.js';
import { t, locale } from '../i18n.js';
import { collage, weatherInfo } from './outfits.js';
import { openItem } from './closet.js';

const week = { result: null, loading: false, at: 0 };
const savedWeather = () => { try { return JSON.parse(localStorage.getItem('closet-weather')); } catch { return null; } };

async function forecast(w) {
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${w.lat.toFixed(2)}&longitude=${w.lon.toFixed(2)}`
    + '&daily=apparent_temperature_max,apparent_temperature_min,weather_code,precipitation_probability_max&hourly=apparent_temperature&timezone=auto&forecast_days=7';
  const r = await fetch(u);
  if (!r.ok) throw new Error(t('天氣服務暫時無法使用'));
  const d = await r.json();
  return d.daily.time.map((date, i) => {
    const code = d.daily.weather_code[i];
    const hi = Math.round(d.daily.apparent_temperature_max[i]), lo = Math.round(d.daily.apparent_temperature_min[i]);
    // 白天（7～22 點）的體感範圍：溫差大時會配一件好穿脫的外套
    const day = (d.hourly.apparent_temperature || []).slice(i * 24 + 7, i * 24 + 23).filter((x) => x != null);
    return {
      date, code, hi, lo,
      temp: Math.round((hi * 2 + lo) / 3),
      range: day.length ? [Math.round(Math.min(...day)), Math.round(Math.max(...day))] : null,
      rain: (d.daily.precipitation_probability_max?.[i] ?? 0) >= 50 || (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95,
      snow: (code >= 71 && code <= 77) || code === 85 || code === 86,
    };
  });
}

async function plan(rerender) {
  const w = savedWeather();
  if (!w) return;
  week.loading = true; rerender();
  try {
    week.result = await api.week(await forecast(w));
    week.at = Date.now();
  } catch (e) { toast(e.message, { error: true }); }
  week.loading = false; rerender();
}

export function weekView(root, rerender) {
  const w = savedWeather();
  if (!w) return h('div.empty', h('h3', '還不知道你在哪裡'), h('p', '先到「推薦」按定位，或在設定選城市，才能抓一週的天氣預報。'));
  if (!week.result && !week.loading) { plan(rerender); }
  if (week.loading && !week.result) return h('div.empty', icon('loader-circle', 'i-lg spin'), h('p', '正在看這週的天氣和行程…'));
  const days = week.result?.days || [];
  const fmt = (d) => new Date(d + 'T12:00:00').toLocaleDateString(locale, { weekday: 'short', month: 'numeric', day: 'numeric' });
  const todayStr = new Date().toLocaleDateString('sv');
  return h('div',
    h('p.note', { style: { marginTop: '16px' } }, t('{0} 未來 7 天的天氣預報，加上行事曆的行程排的；整週盡量不重複。', { 0: w.place })),
    h('div.trip-days', days.map((d) => {
      const its = d.itemIds.map(itemById).filter(Boolean);
      const wi = weatherInfo(d.code);
      return h('article.look.trip-day',
        collage(its),
        h('div.look-body',
          // 日期放在文字區：拼貼上的小標籤在手機上會壓到衣服，所以不用它
          h('div.day-date', fmt(d.date), d.date === todayStr ? h('span.day-today', t('今天')) : null),
          h('div.trip-weather', icon(d.rain ? 'cloud-rain' : d.snow ? 'snowflake' : wi.icon, 'i-sm'),
            `${d.lo}～${d.hi}°C`, wi.text ? `・${t(wi.text)}` : '', d.occasion && d.occasion !== '日常' ? `・${t(d.occasion)}` : ''),
          d.events?.length ? h('div.note', { style: { margin: '4px 0 0' } }, d.events.join('、')) : null,
          h('ul.look-reasons', d.reasons.map((x) => h('li', x))),
          h('div.look-items', its.map((i) => h('button.chip.chip-sm', { onclick: () => openItem(i.id) }, i.subcategory || i.name)))),
      );
    })),
    h('button.btn.btn-ghost.btn-block', { style: { marginTop: '16px' }, disabled: week.loading, onclick: () => plan(rerender) },
      icon('refresh-cw', 'i-sm'), week.loading ? '重新排…' : '重新排（更新天氣與行程）'),
  );
}
