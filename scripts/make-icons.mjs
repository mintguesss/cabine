// 從 icon.svg 產生 PWA 需要的 PNG 圖示
import sharp from 'sharp';
const svg = 'public/icons/icon.svg';
for (const s of [192, 512]) await sharp(svg).resize(s, s).png().toFile(`public/icons/icon-${s}.png`);
// maskable：四周留安全邊距，圖示縮到 80%
const inner = await sharp(svg).resize(410, 410).png().toBuffer();
await sharp({ create: { width: 512, height: 512, channels: 4, background: '#1c1a17' } })
  .composite([{ input: inner, gravity: 'center' }]).png().toFile('public/icons/maskable-512.png');
console.log('icons ok');
