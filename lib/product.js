// 貼商品連結新增衣物：伺服器抓網頁，從 JSON-LD 的 Product、og:image 等標記找出商品圖、名稱、品牌、價格。
// 安全：只允許 http/https，連線前檢查目標不是內網或本機位址（避免被拿來掃內網），限制大小、時間與轉址次數。
import dns from 'node:dns/promises';
import net from 'node:net';
import { parseSizeTable } from '../public/js/sizes.js';

const UA = 'Mozilla/5.0 (compatible; Cabine/0.1; personal wardrobe app)';
const MAX_HTML = 3 * 1024 * 1024;
const MAX_IMAGE = 15 * 1024 * 1024;

export class LinkError extends Error {}

/** 本機、區網、Tailscale（100.64/10）、IPv6 ULA/link-local 等不會出現在公網上的位址 */
export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}

async function assertPublic(urlStr) {
  let u;
  try { u = new URL(urlStr); } catch { throw new LinkError('網址格式不正確'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new LinkError('只支援 http / https 網址');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new LinkError('找不到這個網站');
  if (addrs.some((a) => isPrivateIp(a.address))) throw new LinkError('不能連到內部網路的位址');
  return u;
}

/** 安全版 fetch：每一次轉址都重新檢查目標位址。 */
export async function safeFetch(urlStr, { accept, maxBytes }) {
  let url = urlStr;
  for (let hop = 0; hop < 4; hop++) {
    await assertPublic(url);
    const res = await fetch(url, {
      redirect: 'manual',
      headers: { 'user-agent': UA, accept, 'accept-language': 'zh-TW,zh;q=0.9,en;q=0.8' },
      signal: AbortSignal.timeout(12000),
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = new URL(res.headers.get('location'), url).href;
      continue;
    }
    if (!res.ok) throw new LinkError(`網站回應錯誤（${res.status}），可能擋掉了自動讀取；可以改貼商品圖片網址或截圖上傳`);
    const len = Number(res.headers.get('content-length') || 0);
    if (len > maxBytes) throw new LinkError('檔案太大');
    const chunks = [];
    let total = 0;
    for await (const c of res.body) {
      total += c.length;
      if (total > maxBytes) throw new LinkError('檔案太大');
      chunks.push(c);
    }
    return { buf: Buffer.concat(chunks), type: res.headers.get('content-type') || '', finalUrl: url };
  }
  throw new LinkError('轉址次數太多');
}

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

function metaContent(html, key) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*>`, 'i');
  const tag = html.match(re)?.[0];
  const v = tag?.match(/content=["']([^"']*)["']/i)?.[1];
  return v ? decode(v.trim()) : null;
}

function findProductLd(html) {
  const blocks = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const visit = (node) => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const n of node) { const r = visit(n); if (r) return r; } return null; }
    const t = [].concat(node['@type'] || []);
    if (t.includes('Product') || t.includes('ProductGroup')) return node;
    return visit(node['@graph']) || null;
  };
  for (const b of blocks) {
    try { const r = visit(JSON.parse(b.trim())); if (r) return r; } catch { /* 有些網站的 JSON-LD 格式不正確，跳過 */ }
  }
  return null;
}

const firstImage = (img) => (typeof img === 'string' ? img : Array.isArray(img) ? firstImage(img[0]) : img?.url || img?.contentUrl || null);

/** 網頁裡的尺寸表：找第一個看得出是尺寸表的 <table>（很多網站用圖片或 JavaScript 畫，那就找不到） */
export function findSizeChart(html) {
  const text = (s) => decode(s.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  for (const [table] of html.matchAll(/<table[\s\S]*?<\/table>/gi)) {
    const rows = [...table.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map(([tr]) => [...tr.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((m) => text(m[1])));
    const chart = rows.length >= 2 && parseSizeTable(rows);
    if (chart) return chart;
  }
  return null;
}

/** 購買地點的預設值：網站名稱（去掉 www.） */
const siteOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; } };

/**
 * 讀取商品連結。
 * @returns {Promise<{ image: Buffer, product: { title, brand, price, currency, store, link, imageUrl } }>}
 */
export async function fetchProduct(link) {
  const page = await safeFetch(link, { accept: 'text/html,image/*;q=0.9,*/*;q=0.5', maxBytes: MAX_HTML });

  // 直接貼的是圖片網址
  if (page.type.startsWith('image/')) {
    return { image: page.buf, product: { title: null, brand: null, price: null, currency: null, store: siteOf(page.finalUrl), link: page.finalUrl, imageUrl: page.finalUrl } };
  }

  const html = page.buf.toString('utf8');
  const ld = findProductLd(html);
  const offer = [].concat(ld?.offers || [])[0] || {};
  const imageUrl = firstImage(ld?.image) || metaContent(html, 'og:image') || metaContent(html, 'og:image:secure_url') ||
    metaContent(html, 'twitter:image');
  if (!imageUrl) throw new LinkError('這個網頁找不到商品圖片；可以改貼圖片網址，或截圖後上傳');

  const product = {
    title: ld?.name || metaContent(html, 'og:title') || html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() || null,
    brand: (typeof ld?.brand === 'string' ? ld.brand : ld?.brand?.name) || metaContent(html, 'product:brand') || metaContent(html, 'og:site_name'),
    price: offer.price ?? offer.lowPrice ?? metaContent(html, 'product:price:amount') ?? null,
    currency: offer.priceCurrency || metaContent(html, 'product:price:currency') || null,
    store: metaContent(html, 'og:site_name') || siteOf(page.finalUrl),
    sizeChart: findSizeChart(html),
    link: page.finalUrl,
    imageUrl: new URL(decode(imageUrl), page.finalUrl).href,
  };
  if (product.title) product.title = decode(product.title).slice(0, 120);
  if (product.store) product.store = decode(product.store).slice(0, 40);

  const img = await safeFetch(product.imageUrl, { accept: 'image/*', maxBytes: MAX_IMAGE });
  if (!img.type.startsWith('image/')) throw new LinkError('商品圖片網址不是圖片');
  return { image: img.buf, product };
}
