// Renders the app icon SVG to PNGs with the preinstalled Chromium. Run once; PNGs are committed.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const svg = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" fill="#1f3a5f"/>
<g transform="translate(${pad} ${pad}) scale(${(512 - 2 * pad) / 512})">
<rect x="96" y="150" width="320" height="60" rx="10" fill="#111"/>
<rect x="96" y="226" width="320" height="60" rx="10" fill="#dd2c2c"/>
<rect x="96" y="302" width="320" height="60" rx="10" fill="#f2b632"/>
<path d="M150 120 q106 -60 212 0" stroke="#eef3fa" stroke-width="18" fill="none" stroke-linecap="round"/>
<path d="M150 392 q106 60 212 0" stroke="#eef3fa" stroke-width="18" fill="none" stroke-linecap="round"/>
</g></svg>`;
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size, pad] of [['icon-192', 192, 0], ['icon-512', 512, 0], ['icon-maskable-512', 512, 60], ['apple-touch-icon', 180, 0]]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{width:${size}px;height:${size}px;display:block}</style>${svg(pad)}`);
  await page.screenshot({ path: `public/icons/${name}.png` });
}
await browser.close();
