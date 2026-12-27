// 一套穿搭裡每一類最多幾件。超過時不讓存，並說清楚是哪一類、哪幾件。
// 外套自己算一類，不佔上衣的件數；發熱衣這種打底衣也另外算，不和胸罩、內褲擠在一起。
export const MAX = { 上衣: 2, 配件: 4, 內衣: 2 };
export const TOPS_WITH_OUTER = 3;

export const groupOf = (it) => (it.category === '內衣' && it.baseLayer ? '打底衣' : it.category);
/** 這一類最多幾件：外面有外套時，裡面可以多疊一件上衣 */
export const maxOf = (group, items) => (group === '上衣' && items.some((i) => i.category === '外套') ? TOPS_WITH_OUTER : MAX[group] || 1);

/** 超過上限的類別：[{ group, max, items }]，沒問題就是空的 */
export function overLimit(items) {
  const groups = new Map();
  for (const it of items) groups.set(groupOf(it), [...(groups.get(groupOf(it)) || []), it]);
  return [...groups].map(([group, list]) => ({ group, max: maxOf(group, items), items: list })).filter((g) => g.items.length > g.max);
}
