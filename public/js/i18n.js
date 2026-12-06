// 介面語言：繁體中文（原文）與英文。文字直接用繁中原文當 key，英文翻譯放在 i18n/en.js。
// 預設跟著瀏覽器語言（zh-* → 繁中，其他 → 英文），設定頁可以切換。
// 衣物資料（類別、品項、顏色…）一律用中文存，只在顯示時翻譯，換語言不用改資料。
// ui.js 的 h() 會自動翻譯所有顯示的文字，所以大部分程式碼直接寫中文就好；
// 只有自己組字串、或設定 textContent 的地方才要呼叫 t()。
import EN, { TERMS } from './i18n/en.js';
import { makeTranslator } from './i18n/translate.js';

export const LANGS = [['zh', '繁體中文'], ['en', 'English']];
const KEY = 'cabine-lang';
const saved = localStorage.getItem(KEY);
export const lang = saved || (/^zh/i.test(navigator.language) ? 'zh' : 'en');
document.documentElement.lang = lang === 'zh' ? 'zh-Hant' : 'en';

export function setLang(l) {
  localStorage.setItem(KEY, l);
  location.reload();
}

const cap = (s) => s[0].toUpperCase() + s.slice(1);
const engine = lang === 'en' ? makeTranslator({ ...Object.fromEntries(Object.entries(TERMS).map(([k, v]) => [k, cap(v)])), ...EN }, TERMS) : null;
const fill = (s, params) => (params ? s.replace(/\{(\w+)\}/g, (_, k) => (params[k] ?? '')) : s);

/** 翻譯一段指定的文字（key 是繁中原文）；{name} 會換成 params 裡的值。 */
export const t = (s, params) => (engine ? engine.t(s, params) : fill(s, params));
/** 自動翻譯任何顯示的文字（認得的才翻，不認得的原樣回傳）。h() 用這個。 */
export const tr = (s) => (engine ? engine.tr(s) : s);

/** 日期、數字格式 */
export const locale = lang === 'zh' ? 'zh-TW' : 'en-US';

/** 把 index.html 裡寫死的中文（導覽列、標題）換成目前語言 */
export function translateStatic(root = document) {
  if (!engine) return;
  document.title = 'Cabine';
  const walker = document.createTreeWalker(root.body || root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue.trim()) n.nodeValue = tr(n.nodeValue);
  (root.body || root).querySelectorAll('[aria-label],[title]').forEach((el) => {
    for (const a of ['aria-label', 'title']) if (el.hasAttribute(a)) el.setAttribute(a, tr(el.getAttribute(a)));
  });
}
