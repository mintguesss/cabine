import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { withVram } from '../lib/gpu-lease.js';

/** 假的 LocalDeck：answer(body, n) 決定第 n 次申請的回應 */
async function deck(answer, fn) {
  const log = [];
  let n = 0;
  const s = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => { b += d; }).on('end', () => {
      const body = b ? JSON.parse(b) : null;
      if (req.method !== 'GET') log.push([req.method, req.url, body]);
      const out = req.method === 'POST' && req.url === '/api/gpu/lease' ? answer(body, ++n) : {};
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  process.env.LOCALDECK_URL = `http://127.0.0.1:${s.address().port}`;
  try { await fn(log); } finally { delete process.env.LOCALDECK_URL; s.closeAllConnections(); s.close(); }
}
const grant = (b) => ({ decision: 'grant', lease: { id: 'L1', mb: b.mb } });
const opts = { client: 't', mb: 8000, minMb: 7000 };

test('申請到才做，做完歸還；工作失敗也歸還', () => deck(grant, async (log) => {
  assert.equal(await withVram(opts, async () => { assert.equal(log.length, 1); return 5; }), 5);
  assert.deepEqual(log.map((x) => x.slice(0, 2)), [['POST', '/api/gpu/lease'], ['DELETE', '/api/gpu/lease/L1']]);
  await assert.rejects(withVram(opts, async () => { throw new Error('壞了'); }), /壞了/);
  assert.equal(log.at(-1)[0], 'DELETE');
}));

test('額度差一點但跑得動：改申請剩下的量', () => deck((b) => (b.mb > 7600 ? { decision: 'wait', free: 7600 } : grant(b)), async (log) => {
  await withVram(opts, async () => {});
  assert.deepEqual(log.filter((x) => x[1] === '/api/gpu/lease').map((x) => x[2].mb), [8000, 7600]);
}));

test('真的被占滿：先讓出自己的，等不到就說忙，不硬跑', () => deck(() => ({ decision: 'wait', free: 1000 }), async () => {
  let ran = false, freed = 0;
  await assert.rejects(withVram({ ...opts, waitSec: 0, onWait: () => { freed++; } }, async () => { ran = true; }), (e) => e.code === 'gpu-busy' && e.status === 503);
  assert.equal(ran, false);
  assert.equal(freed, 1);
}));

test('LocalDeck 沒開、關掉、回應看不懂：照常執行', async () => {
  process.env.LOCALDECK_URL = 'http://127.0.0.1:1';
  assert.equal(await withVram(opts, async () => 1), 1);
  process.env.LOCALDECK_URL = 'off';
  assert.equal(await withVram(opts, async () => 2), 2);
  delete process.env.LOCALDECK_URL;
  await deck(() => ({ error: 'unknown owner' }), async () => assert.equal(await withVram(opts, async () => 3), 3));
});
