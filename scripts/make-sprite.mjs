// 從 lucide-static（ISC 授權）挑出用到的圖示，組成 public/sprite.svg：<svg><use href="/sprite.svg#i-名稱"/></svg>
import fs from 'node:fs';
const ICONS = ['shirt', 'plus', 'camera', 'image', 'images', 'link', 'sparkles', 'calendar-days', 'settings', 'heart', 'trash-2', 'x',
  'check', 'chevron-left', 'chevron-right', 'search', 'sliders-horizontal', 'sun', 'cloud', 'cloud-rain', 'snowflake', 'thermometer',
  'shuffle', 'bookmark', 'shopping-bag', 'scan-line', 'square-dashed', 'pencil', 'layers', 'wand-sparkles', 'moon', 'refresh-cw',
  'map-pin', 'footprints', 'circle-alert', 'info', 'wifi-off', 'lock', 'chart-pie', 'loader-circle', 'cloud-sun', 'cloud-drizzle',
  'cloud-fog', 'cloud-lightning', 'grid-2x2', 'house', 'user-round', 'palette', 'tag', 'cpu', 'zap', 'arrow-right', 'eye-off', 'ellipsis', 'download', 'person-standing',
  'thumbs-up', 'thumbs-down', 'luggage', 'archive', 'bell', 'bell-off', 'languages', 'calendar-clock', 'upload', 'washing-machine', 'share-2', 'users', 'user-plus',
  'crop', 'zoom-in', 'zoom-out', 'maximize', 'star', 'list-checks'];
const dir = 'node_modules/lucide-static/icons/';
const symbols = ICONS.map((n) => {
  const svg = fs.readFileSync(dir + n + '.svg', 'utf8');
  const inner = svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>')).trim().replace(/\s+/g, ' ');
  return `<symbol id="i-${n}" viewBox="0 0 24 24">${inner}</symbol>`;
});
fs.writeFileSync('public/sprite.svg', `<svg xmlns="http://www.w3.org/2000/svg"><!-- icons: lucide (ISC) -->${symbols.join('')}</svg>\n`);
console.log(`public/sprite.svg：${ICONS.length} 個圖示`);
