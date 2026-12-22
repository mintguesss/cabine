// 用顯示卡之前先向 LocalDeck（同一台電腦上的顯示卡排程，https://github.com/mintguesss/localdeck）登記，
// 免得和別的程式（上課轉錄、Ollama）同時搶顯示記憶體而當掉。
// 沒裝、沒開、沒回應都照常執行。LOCALDECK_URL 可以改網址，設成 off 就完全不用。
const base = () => {
  const u = process.env.LOCALDECK_URL || 'http://127.0.0.1:8800';
  return u === 'off' ? null : u.replace(/\/+$/, '');
};
const OWNER = 'cabine-flatten';
const TTL = 600;

async function call(method, path, body, ms) {
  const r = await fetch(base() + path, {
    method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(ms),
  });
  return { status: r.status, data: await r.json().catch(() => null) };
}
const alive = () => call('GET', '/api/gpu/lease', null, 2000).then(() => true, () => false);

/** 顯示卡正被別的工作占著（e.code === 'gpu-busy'） */
const busy = () => Object.assign(new Error('顯示卡正被其他工作使用（例如上課轉錄），晚點再試'), { status: 503, code: 'gpu-busy' });

/**
 * 登記到顯示記憶體才執行 work，做完歸還。要在排隊（serial）裡面呼叫，不要排隊時就占著額度。
 * mb：最好有這麼多；minMb：至少要這麼多才跑得動（申請不到 mb 時改申請小一點的）；
 * waitSec：最多等多久，等不到丟出 gpu-busy；onWait：第一次要等時先做的事（例如放掉自己的辨識模型）。
 */
export async function withVram({ client, mb, minMb = mb, waitSec = 75, onWait = null }, work) {
  if (!base() || !(await alive())) return work();
  const deadline = Date.now() + waitSec * 1000;
  let lease = null;
  for (let first = true; ; first = false) {
    const ask = (n) => call('POST', '/api/gpu/lease', { client, owner: OWNER, mb: n, ttlSec: TTL }, 20e3);
    let r;
    try {
      r = await ask(mb);
      const free = Math.floor(r.data?.free ?? 0);
      if (r.data?.decision === 'wait' && free < mb && free >= minMb) r = await ask(free);
    } catch { return work(); } // 半路沒回應：不要因此不能用
    if (r.data?.decision === 'grant' && r.data.lease?.id) { lease = r.data.lease; break; }
    if (r.data?.decision !== 'wait') return work(); // 看不懂的回應（沒設定這個服務、埠上是別的程式）
    if (first) {
      console.log(`${client}：等顯示卡（${r.data.reason || '記憶體不夠'}）`);
      await onWait?.();
    }
    const left = deadline - Date.now();
    if (left <= 0) throw busy();
    // LocalDeck 每 8 秒才重量一次：剛放掉的模型要等下一次才看得到
    await new Promise((ok) => setTimeout(ok, Math.min(left, 4000, (r.data.retryAfterSec || 15) * 1000)));
  }
  const id = encodeURIComponent(lease.id);
  const renew = setInterval(() => { call('POST', `/api/gpu/lease/${id}/renew`, { ttlSec: TTL }, 5000).catch(() => {}); }, TTL / 3 * 1000);
  renew.unref();
  try {
    return await work();
  } catch (e) {
    if (/out of memory/i.test(e.message)) call('POST', '/api/gpu/oom', { client, service: OWNER, message: e.message.slice(0, 300), triedMB: lease.mb }, 5000).catch(() => {});
    throw e;
  } finally {
    clearInterval(renew);
    await call('DELETE', `/api/gpu/lease/${id}`, null, 5000).catch(() => {});
  }
}
