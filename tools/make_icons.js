#!/usr/bin/env node
/* Draws the app icons (brand/*.png) from brand/icon-light.svg. Needs Playwright with Chromium.
 *   node tools/make_icons.js */
const { chromium } = require('playwright');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const BRAND = path.join(__dirname, '..', 'brand');
// name, size, share of it that the mark takes, white behind it. The system may cut a maskable icon to a circle of 80 %.
const ICONS = [['icon-192', 192, 1, false], ['icon-512', 512, 1, false], ['icon-maskable-512', 512, 0.62, true], ['apple-touch-icon', 180, 0.8, true]];

(async () => {
  const browser = await chromium.launch(), page = await browser.newPage();
  const svg = readFileSync(path.join(BRAND, 'icon-light.svg'), 'utf8');
  for (const [name, size, part, white] of ICONS) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent('<style>body{margin:0;height:100vh;display:grid;place-items:center;' + (white ? 'background:#fff' : '') +
      '}svg{width:' + size * part + 'px;height:' + size * part + 'px}</style>' + svg);
    await page.screenshot({ path: path.join(BRAND, name + '.png'), omitBackground: !white });
  }
  await browser.close();
})();
