// 全域狀態：伺服器狀態、分類表、衣物、收藏的穿搭、穿著紀錄。
import { api, cacheLoad, cacheSave } from './api.js';

export const state = {
  status: null,
  items: [],
  outfits: [],
  wears: [],
  offline: false,
  loaded: false,
};

const listeners = new Set();
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const emit = () => listeners.forEach((fn) => fn(state));

export async function loadAll() {
  const cached = cacheLoad();
  // 離線快取只補還沒有的資料：剛從伺服器拿到的狀態不能被舊快取蓋掉
  if (cached && !state.loaded) Object.assign(state, cached, { loaded: true, status: state.status || cached.status });
  try {
    const [items, outfits, wears] = await Promise.all([api.items(), api.outfits(), api.wears()]);
    Object.assign(state, { items, outfits, wears, offline: false, loaded: true });
    cacheSave({ items, outfits, wears, status: state.status });
    watchFlatten();
  } catch (e) {
    if (e.code === 'offline') state.offline = true; else throw e;
  }
  emit();
}

// 有衣物正在 AI 整理時定時重抓，整理好的圖會自動出現
let pollTimer = null;
const busy = (i) => i.flatStatus === 'pending' || i.redoStatus === 'running';
export function watchFlatten() {
  if (pollTimer || !state.items.some(busy)) return;
  pollTimer = setInterval(async () => {
    try {
      const items = await api.items();
      const changed = items.some((n) => { const o = state.items.find((x) => x.id === n.id); return !o || o.flatStatus !== n.flatStatus || o.redoStatus !== n.redoStatus || o.images?.flat !== n.images?.flat || o.images?.cutout !== n.images?.cutout; });
      if (changed) { state.items = items; cacheSave({ items, outfits: state.outfits, wears: state.wears, status: state.status }); emit(); }
      if (!items.some(busy)) { clearInterval(pollTimer); pollTimer = null; }
    } catch { /* 離線時下次再試 */ }
  }, 4000);
}

export const tax = () => state.status?.taxonomy || { categories: [], subcategories: {}, colors: {}, patterns: [], materials: [], styles: [], occasions: [], seasons: [] };
export const itemById = (id) => state.items.find((i) => i.id === id);

export function upsertItem(item) {
  const k = state.items.findIndex((i) => i.id === item.id);
  if (k >= 0) state.items[k] = item; else state.items.unshift(item);
  cacheSave({ items: state.items, outfits: state.outfits, wears: state.wears, status: state.status });
  emit();
  watchFlatten();
}
export function removeItem(id) {
  state.items = state.items.filter((i) => i.id !== id);
  state.outfits = state.outfits.filter((o) => !o.itemIds.includes(id));
  cacheSave({ items: state.items, outfits: state.outfits, wears: state.wears, status: state.status });
  emit();
}

// 類別在介面上的順序與英文小標（雜誌風）
export const CAT_META = {
  上衣: { en: 'Tops', icon: 'shirt' },
  下身: { en: 'Bottoms', icon: 'layers' },
  洋裝連身: { en: 'Dresses', icon: 'sparkles' },
  外套: { en: 'Outerwear', icon: 'layers' },
  鞋子: { en: 'Shoes', icon: 'footprints' },
  包包: { en: 'Bags', icon: 'shopping-bag' },
  配件: { en: 'Accessories', icon: 'tag' },
  內衣: { en: 'Intimates', icon: 'heart' },
};
