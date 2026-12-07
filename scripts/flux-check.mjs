// AI 整理／試穿（FLUX.2 klein）的自我檢查：npm run flux:check
// 載入模型、生成一張小圖，印出用的裝置（CUDA / ROCm / Apple MPS / CPU）、精度和速度；失敗時給建議。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const py = path.join(root, 'flatten', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
if (!fs.existsSync(py)) {
  console.log('沒有安裝 AI 整理（flatten/.venv）。執行 setup 腳本時選擇安裝，或看 README 的「AI clean-up」。');
  process.exit(1);
}
const r = spawnSync(py, [path.join(root, 'flatten', 'server.py'), '--selftest'], {
  cwd: root, stdio: 'inherit', env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
});
process.exit(r.status ?? 1);
