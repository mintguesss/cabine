/**
 * 照片裡本來就穿在一起的（人台上的上衣＋裙子）：存完問要不要存成穿搭。
 * 照片裡有好幾個人（人台）時一人一套（偵測時記下每件屬於第幾個人）；一套＝一件洋裝，或上身＋一件下身
 */
export function outfitsFrom(saved) {
  const groups = new Map();
  for (const { item, figure } of saved) {
    const k = figure ?? 'all';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(item);
  }
  const out = [];
  for (const items of groups.values()) {
    const n = (c) => items.filter((i) => i.category === c).length;
    // 同一類出現兩件以上（多半其實是好幾套混在一起）就不猜
    const ok = n('上衣') <= 1 && n('外套') <= 1 && n('內衣') <= 1 &&
      ((n('洋裝連身') === 1 && n('下身') === 0) || (n('洋裝連身') === 0 && n('下身') === 1 && n('上衣') + n('外套') >= 1));
    if (ok && items.length >= 2) out.push(items);
  }
  return out;
}
