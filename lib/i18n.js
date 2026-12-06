// 伺服器端的多語系：通知內容、推薦理由等跟著使用者的介面語言。
// 翻譯和前端共用 public/js/i18n/（key 是繁中原文）。語言由前端每個請求帶的 X-Lang 標頭決定，
// 用 AsyncLocalStorage 記在這個請求裡，函式之間不用一路傳參數。
// （回傳給前端的文字前端還會再翻一次，所以這裡只有不經過前端的內容——推播通知——一定要翻。）
import { AsyncLocalStorage } from 'node:async_hooks';
import EN, { TERMS } from '../public/js/i18n/en.js';
import { makeTranslator } from '../public/js/i18n/translate.js';

const als = new AsyncLocalStorage();
export const withLang = (lang, fn) => als.run({ lang: lang === 'en' ? 'en' : 'zh' }, fn);
export const currentLang = () => als.getStore()?.lang || 'zh';

const cap = (s) => s[0].toUpperCase() + s.slice(1);
const en = makeTranslator({ ...Object.fromEntries(Object.entries(TERMS).map(([k, v]) => [k, cap(v)])), ...EN }, TERMS);
const fill = (s, params) => (params ? s.replace(/\{(\w+)\}/g, (_, k) => (params[k] ?? '')) : s);

export const t = (s, params) => (currentLang() === 'en' ? en.t(s, params) : fill(s, params));
export const tr = (s) => (currentLang() === 'en' ? en.tr(s) : s);

export function langMiddleware(req, _res, next) {
  withLang(req.headers['x-lang'], next);
}
