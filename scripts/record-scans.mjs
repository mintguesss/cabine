// 線上試用版的辨識展示：把示範照片交給一台正在跑的 Cabine 辨識，錄下進度和切出來的圖，存到 demo/scans。
// 試用版的新增頁會照錄下的時間重播（public/js/demo.js 的 demoAnalyze）。
//
//   node scripts/record-scans.mjs http://localhost:3188 床上平拍=bed.jpg 鏡子自拍=mirror.jpg …
//
// 照片只用生成的或授權清楚的，不要用自己衣櫃、testdata/user 的照片。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'demo', 'scans');
const [base, ...args] = process.argv.slice(2);
if (!base || !args.length) { console.error('用法：node scripts/record-scans.mjs <Cabine 網址> 標籤=照片 …'); process.exit(1); }

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const scans = [];
for (const [k, arg] of args.entries()) {
  const [label, file] = arg.split('=');
  const id = String(k + 1);
  const image = 'data:image/jpeg;base64,' + fs.readFileSync(file).toString('base64');
  const t0 = Date.now();
  const res = await fetch(base + '/api/analyze', { method: 'POST', headers: { 'content-type': 'application/json', 'x-lang': 'zh' }, body: JSON.stringify({ image, engine: 'local' }) });
  if (!res.ok) throw new Error(`${file}：${res.status} ${await res.text()}`);
  const events = [];
  for (const line of (await res.text()).trim().split('\n')) {
    const ev = JSON.parse(line);
    if (ev.type === 'cost') continue;
    if (ev.type === 'error') throw new Error(`${file}：${ev.message}`);
    events.push({ ...ev, t: Date.now() - t0 });
  }
  // 回應是一次讀完的：時間改用伺服器處理的順序平均分配會失真，所以照事件類型給一個接近實際的節奏
  let t = 0;
  for (const ev of events) {
    t += { stage: 700, photo: 300, detected: 900, item: 650, 'item-error': 300, done: 300 }[ev.type] || 300;
    ev.t = t;
  }
  const photo = events.find((e) => e.type === 'photo');
  const photoName = `scan-${id}.jpg`;
  await sharp(Buffer.from(photo.preview.split(',')[1], 'base64')).resize({ width: 900, height: 1200, fit: 'inside' }).jpeg({ quality: 84 }).toFile(path.join(OUT, photoName));
  delete photo.preview;
  for (const ev of events.filter((e) => e.type === 'item')) {
    const tempId = `scan-${id}-${ev.index}`;
    for (const kind of ['thumb', 'cutout']) {
      const r = await fetch(`${base}/api/tmp/${ev.tempId}/${kind}`);
      if (!r.ok) throw new Error(`${file}：拿不到 ${kind}`);
      await sharp(Buffer.from(await r.arrayBuffer())).resize({ width: kind === 'thumb' ? 480 : 900, height: kind === 'thumb' ? 480 : 900, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 }).toFile(path.join(OUT, `${tempId}-${kind}.webp`));
    }
    ev.tempId = tempId;
    delete ev.product;
  }
  const n = events.filter((e) => e.type === 'item').length;
  scans.push({ id, label, photo: photoName, events });
  console.log(`${label}：${n} 件`, events.filter((e) => e.type === 'item').map((e) => e.attrs.name).join('、'));
}
fs.writeFileSync(path.join(root, 'demo', 'scans.json'), JSON.stringify(scans) + '\n');
console.log('demo/scans.json：', scans.length, '張');
