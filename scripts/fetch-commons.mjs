// 從 Wikimedia Commons 下載測試照片（1280px 縮圖），並記錄來源與授權到 SOURCES.json。
// 用法：node scripts/fetch-commons.mjs <輸出資料夾> <清單.json>   清單：{ "存檔名": "File:標題.jpg" }
import fs from 'node:fs';
import path from 'node:path';

const [dir, listFile] = process.argv.slice(2);
const list = JSON.parse(fs.readFileSync(listFile, 'utf8'));
const UA = 'cabine-eval/0.1 (personal wardrobe-app test set; low volume)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const srcFile = path.join(dir, 'SOURCES.json');
const sources = fs.existsSync(srcFile) ? JSON.parse(fs.readFileSync(srcFile, 'utf8')) : {};
const strip = (s) => (s || '').replace(/<[^>]+>/g, '').trim();

const entries = Object.entries(list).filter(([name]) => !fs.existsSync(path.join(dir, name + '.jpg')));
for (let i = 0; i < entries.length; i += 40) {
  const batch = entries.slice(i, i + 40);
  const u = new URL('https://commons.wikimedia.org/w/api.php');
  Object.entries({ action: 'query', format: 'json', titles: batch.map((e) => e[1]).join('|'), prop: 'imageinfo',
    iiprop: 'url|extmetadata', iiurlwidth: '1280' }).forEach(([k, v]) => u.searchParams.set(k, v));
  const j = await (await fetch(u, { headers: { 'user-agent': UA } })).json();
  const norm = Object.fromEntries((j.query.normalized || []).map((n) => [n.from, n.to]));
  const pages = Object.values(j.query.pages);
  for (const [name, title] of batch) {
    const p = pages.find((x) => x.title === (norm[title] || title));
    const ii = p?.imageinfo?.[0];
    if (!ii) { console.log('找不到', title); continue; }
    await sleep(2500);
    const r = await fetch(ii.thumburl || ii.url, { headers: { 'user-agent': UA } });
    if (!r.ok) { console.log('下載失敗', r.status, title); continue; }
    fs.writeFileSync(path.join(dir, name + '.jpg'), Buffer.from(await r.arrayBuffer()));
    sources[name] = { title: p.title, page: ii.descriptionurl, license: ii.extmetadata?.LicenseShortName?.value, author: strip(ii.extmetadata?.Artist?.value) };
    console.log('ok', name);
  }
}
fs.writeFileSync(srcFile, JSON.stringify(sources, null, 2));
