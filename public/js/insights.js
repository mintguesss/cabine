// 衣櫃分析：每次穿著成本、很久沒穿的衣物、新增時「已經有很像的」提醒。
import { tax } from './state.js';

/** 價格（商品連結抓到的，或自己填的）轉成數字；沒有就是 null。 */
export function priceOf(it) {
  if (it.price == null || it.price === '') return null;
  const n = Number(String(it.price).replace(/[^\d.]/g, ''));
  return n > 0 ? n : null;
}

/** 每次穿著成本：價格 ÷ 穿著次數（還沒穿過就是整個價格）。 */
export function costPerWear(it) {
  const p = priceOf(it);
  return p == null ? null : p / Math.max(1, it.wearCount || 0);
}

export const fmtMoney = (n) => (n >= 100 ? Math.round(n).toLocaleString() : n.toFixed(n < 10 ? 1 : 0));

const DAY = 864e5;
/**
 * 可以考慮賣掉或捐出的：半年以上沒穿，或加入兩個月以上還沒穿過。內衣不列。
 * 依閒置天數排序（最久的在前）。
 */
export function idleItems(items, now = Date.now()) {
  return items
    .filter((i) => !i.archived && !i.wish && i.category !== '內衣')
    .map((i) => {
      const last = i.lastWorn ? new Date(i.lastWorn).getTime() : null;
      const added = new Date(i.createdAt || now).getTime();
      const days = Math.floor((now - (last ?? added)) / DAY);
      return { item: i, days, never: !last };
    })
    .filter((x) => (x.never ? x.days >= 60 : x.days >= 180))
    .sort((a, b) => b.days - a.days);
}

/** 最近 N 天穿過的衣物佔衣櫃的比例（0～1）。 */
export function utilization(items, wears, days = 90, now = Date.now()) {
  const since = new Date(now - days * DAY).toISOString().slice(0, 10);
  const worn = new Set(wears.filter((w) => w.date >= since).flatMap((w) => w.itemIds));
  const pool = items.filter((i) => !i.archived && !i.wish && i.category !== '內衣');
  return pool.length ? pool.filter((i) => worn.has(i.id)).length / pool.length : 0;
}

// ---------- 顏色距離（CIE76，Lab 空間）：判斷兩件衣服是不是「差不多的顏色」 ----------
function hexToLab(hex) {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex || '');
  if (!m) return null;
  const [r, g, b] = m.slice(1).map((x) => {
    const c = parseInt(x, 16) / 255;
    return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92;
  });
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047);
  const y = f(r * 0.2126 + g * 0.7152 + b * 0.0722);
  const z = f((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const hexOf = (c) => c?.hex || tax().colors[c?.name];
function colorDistance(a, b) {
  const la = hexToLab(hexOf(a)), lb = hexToLab(hexOf(b));
  if (!la || !lb) return a?.name && a.name === b?.name ? 0 : 99;
  return Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2]);
}

/**
 * 衣櫃裡和這件「很像」的衣物：同品項、主色接近（花紋相同再加分）。
 * 用在新增時提醒「你已經有一件很像的了」，貼購物連結前特別有用。
 */
export function similarItems(attrs, items, excludeId = null) {
  if (!attrs?.subcategory) return [];
  return items
    .filter((i) => !i.archived && !i.wish && i.id !== excludeId && i.category === attrs.category && i.subcategory === attrs.subcategory)
    .map((i) => {
      const d = colorDistance(attrs.colors?.[0], i.colors?.[0]);
      const score = (d < 12 ? 2 : d < 22 ? 1 : -9) + (i.pattern && i.pattern === attrs.pattern ? 1 : 0);
      return { item: i, score, d };
    })
    .filter((x) => x.score >= 2)
    .sort((a, b) => b.score - a.score || a.d - b.d)
    .slice(0, 2)
    .map((x) => x.item);
}

/**
 * 錢花在哪裡：依店家或品牌（key＝'store'／'brand'）分組，
 * 每組的總花費、件數、平均每件穿幾次。依花費排序（沒填價格的也算件數）。
 */
export function spendBy(items, key) {
  const groups = new Map();
  for (const i of items) {
    const name = String(i[key] || '').trim();
    if (!name) continue;
    const k = name.toLowerCase();
    const g = groups.get(k) || { name, total: 0, count: 0, wears: 0 };
    g.total += priceOf(i) || 0; g.count++; g.wears += i.wearCount || 0;
    groups.set(k, g);
  }
  return [...groups.values()].map((g) => ({ ...g, avgWears: g.wears / g.count }))
    .sort((a, b) => b.total - a.total || b.count - a.count);
}
