// 小量測試 Claude 引擎：node --env-file=.env scripts/try-claude.mjs <照片...>
// 每張呼叫一次 API，印出找到的物品與花費（受 CLAUDE_BUDGET_USD 限制）。
import fs from 'node:fs';
import { normalizeImage } from '../lib/image.js';
import { analyzeWithClaude, usageSummary } from '../lib/claude.js';

for (const f of process.argv.slice(2)) {
  const t = Date.now();
  try {
    const norm = await normalizeImage(fs.readFileSync(f));
    const { items, cost } = await analyzeWithClaude(norm);
    console.log(`\n${f.split(/[\/]/).pop()}  ${Date.now() - t}ms  本次 US$${cost.thisCall.toFixed(4)}  累計 US$${cost.total.toFixed(4)}`);
    for (const it of items) {
      const b = it.box, a = it.attrs;
      console.log(`  [${it.role}] ${a.category}/${a.subcategory}  ${a.name}  色:${a.colors.map((c) => c.name).join('、')}  ${a.pattern}/${a.material}  框 ${[b.x1, b.y1, b.x2, b.y2].map((v) => v.toFixed(2)).join(',')}`);
    }
  } catch (e) { console.log(f, '失敗：', e.message); if (/上限|金鑰/.test(e.message)) break; }
}
console.log('\n用量', usageSummary());
