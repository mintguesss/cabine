// 備份檔的打包、還原與自動備份（用暫存資料夾，不碰 data/）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cabine-backup-'));
process.env.DATA_DIR = dir;
const store = await import('../lib/store.js');
const backup = await import('../lib/backup.js');

test('備份再還原：衣物和圖片都回來，原本的衣櫃先存一份', async () => {
  const a = await store.addItem({ name: '白T', category: '上衣' }, { thumb: Buffer.from('img-a') });
  const gz = await backup.createBackup();
  await store.deleteItem(a.id);
  assert.equal(store.listItems().length, 0);
  const r = await backup.restoreBackup(gz);
  assert.equal(r.items, 1);
  assert.equal(store.listItems()[0].name, '白T');
  assert.equal(fs.readFileSync(path.join(store.IMAGE_DIR, a.images.thumb), 'utf8'), 'img-a');
  assert.ok(fs.existsSync(path.join(dir, r.savedAs)));
  assert.throws(() => backup.inspectBackup(Buffer.from('nope')), /備份/);
});

test('自動備份一週一份、最多留 4 份', async () => {
  const day = 864e5, t0 = Date.parse('2026-01-01');
  for (let k = 0; k < 6; k++) {
    const name = await backup.autoBackup(t0 + k * 8 * day);
    assert.ok(name, '第 ' + k + ' 週沒有備份');
    // 檔案時間設成那一週，下一次才會判斷「已經過一週」
    fs.utimesSync(path.join(dir, 'backups', name), (t0 + k * 8 * day) / 1000, (t0 + k * 8 * day) / 1000);
  }
  assert.equal(await backup.autoBackup(t0 + 5 * 8 * day + day), null); // 一週內不重複
  assert.equal(fs.readdirSync(path.join(dir, 'backups')).filter((f) => f.startsWith('auto-')).length, 4);
});
