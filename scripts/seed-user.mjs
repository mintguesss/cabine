// 把 testdata/user 的照片全部辨識並存進衣櫃（測試用；伺服器要先啟動）。
// 用法：node scripts/seed-user.mjs [伺服器網址]
import fs from 'node:fs';
const base = process.argv[2] || 'http://localhost:3187';
for (const f of fs.readdirSync('testdata/user').filter((f) => f.endsWith('.jpg'))) {
  const image = 'data:image/jpeg;base64,' + fs.readFileSync('testdata/user/' + f).toString('base64');
  const r = await fetch(base + '/api/analyze', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ image }) });
  for (const line of (await r.text()).trim().split('\n')) {
    const o = JSON.parse(line);
    if (o.type === 'error') console.log(f, '錯誤', o.message);
    if (o.type !== 'item' || !o.selected) continue;
    const saved = await (await fetch(base + '/api/items', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tempId: o.tempId }) })).json();
    console.log(f, '存入', saved.name, saved.id);
  }
}
