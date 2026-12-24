/**
 * Renders every icon file and the link preview from `public/icon.svg`, the only source of the logo.
 * Usage: pnpm --filter @nexus-hems/web icons
 *
 * Set CHROME_PATH to use an installed Chrome instead of the Playwright browser.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = join(web, 'public');
const tauriDir = join(web, 'src-tauri/icons');
const androidDir = join(tauriDir, 'android');

const source = readFileSync(join(publicDir, 'icon.svg'), 'utf8');
const [, tileRadius, tile] =
  source.match(/<rect id="tile" [^>]*?rx="(\d+)" fill="(#[\da-f]{6})"/) ?? [];
const [, markColor, markPath] =
  source.match(/<path id="mark" fill="(#[\da-f]{6})"[^>]*? d="([^"]+)"/) ?? [];
if (!tile || !markPath) throw new Error('icon.svg: #tile or #mark has an unexpected form');
const radius = Number(tileRadius);
const mark = `<path fill="${markColor}" fill-rule="evenodd" d="${markPath}"/>`;

const svg = (content, width = 512, height = 512) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${content}</svg>`;
const background = (rx) => `<rect width="512" height="512" rx="${rx}" fill="${tile}"/>`;
const scaled = (factor) => {
  const offset = 256 * (1 - factor);
  return `<g transform="translate(${offset} ${offset}) scale(${factor})">${mark}</g>`;
};

const variants = {
  /** Rounded tile: browser and desktop. */
  icon: svg(background(radius) + mark),
  /** Without transparent corners: iOS rounds the icon itself and rejects transparency. */
  square: svg(background(0) + mark),
  /** Content inside the central 80 % circle that every Android launcher shows. */
  maskable: svg(background(0) + scaled(0.72)),
  round: svg(background(256) + scaled(0.78)),
  /** Adaptive icon layer: only the central 66 of 108 units are always visible. */
  foreground: svg(scaled(0.55)),
  social: svg(
    `<rect width="1200" height="630" fill="${tile}"/><g transform="translate(344 59)">${mark}</g>`,
    1200,
    630,
  ),
};

/** PNG entries for 256 px and uncompressed bitmaps below, which every Windows version can read. */
function encodeIco(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  const bodies = images.map(({ size, png, rgba }, index) => {
    const body = size === 256 ? png : encodeBitmap(size, rgba);
    const entry = 6 + index * 16;
    header.writeUInt8(size % 256, entry);
    header.writeUInt8(size % 256, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(body.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += body.length;
    return body;
  });
  return Buffer.concat([header, ...bodies]);
}

/** Bottom-up BGRA rows, followed by an empty transparency mask. */
function encodeBitmap(size, rgba) {
  const info = Buffer.alloc(40);
  info.writeUInt32LE(40, 0);
  info.writeInt32LE(size, 4);
  info.writeInt32LE(size * 2, 8);
  info.writeUInt16LE(1, 12);
  info.writeUInt16LE(32, 14);
  const pixels = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i += 1) {
    const from = i * 4;
    const to = ((size - 1 - Math.floor(i / size)) * size + (i % size)) * 4;
    pixels[to] = rgba[from + 2];
    pixels[to + 1] = rgba[from + 1];
    pixels[to + 2] = rgba[from];
    pixels[to + 3] = rgba[from + 3];
  }
  return Buffer.concat([info, pixels, Buffer.alloc(Math.ceil(size / 32) * 4 * size)]);
}

function encodeIcns(entries) {
  const blocks = entries.map(([type, png]) => {
    const head = Buffer.alloc(8);
    head.write(type, 'latin1');
    head.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([head, png]);
  });
  const head = Buffer.alloc(8);
  head.write('icns', 'latin1');
  head.writeUInt32BE(8 + blocks.reduce((sum, block) => sum + block.length, 0), 4);
  return Buffer.concat([head, ...blocks]);
}

const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const page = await browser.newPage();

async function render(variant, width, height = width, withPixels = false) {
  const { png, rgba } = await page.evaluate(
    async ({ markup, width, height, withPixels }) => {
      const image = new Image(width, height);
      image.src = `data:image/svg+xml,${encodeURIComponent(markup)}`;
      await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0, width, height);
      return {
        png: canvas.toDataURL('image/png').split(',')[1],
        rgba: withPixels ? Array.from(context.getImageData(0, 0, width, height).data) : [],
      };
    },
    { markup: variants[variant], width, height, withPixels },
  );
  return { size: width, png: Buffer.from(png, 'base64'), rgba };
}

let count = 0;
const save = (path, content) => {
  writeFileSync(path, content);
  count += 1;
};
const savePng = async (path, variant, width, height) =>
  save(path, (await render(variant, width, height)).png);
const ico = async (sizes) => {
  const images = [];
  for (const size of sizes) images.push(await render('icon', size, size, size < 256));
  return encodeIco(images);
};

// Web and installed web app
for (const size of [72, 96, 128, 144, 152, 192, 384, 512]) {
  await savePng(join(publicDir, `icon-${size}x${size}.png`), 'icon', size);
}
for (const size of [192, 512]) {
  await savePng(join(publicDir, `icon-${size}x${size}-maskable.png`), 'maskable', size);
}
await savePng(join(publicDir, 'favicon-32x32.png'), 'icon', 32);
await savePng(join(publicDir, 'apple-touch-icon.png'), 'square', 180);
await savePng(join(publicDir, 'social-preview.png'), 'social', 1200, 630);
save(join(publicDir, 'icon-maskable.svg'), `${variants.maskable}\n`);
save(join(publicDir, 'favicon.ico'), await ico([16, 32, 48]));

// Desktop
for (const [name, size] of [
  ['32x32', 32],
  ['64x64', 64],
  ['128x128', 128],
  ['128x128@2x', 256],
  ['icon', 512],
  ['StoreLogo', 50],
  ...[30, 44, 71, 89, 107, 142, 150, 284, 310].map((size) => [`Square${size}x${size}Logo`, size]),
]) {
  await savePng(join(tauriDir, `${name}.png`), 'icon', size);
}
save(join(tauriDir, 'icon.ico'), await ico([32, 16, 24, 48, 64, 256]));
const icns = [];
for (const [type, size] of [
  ['ic11', 32],
  ['ic12', 64],
  ['ic07', 128],
  ['ic13', 256],
  ['ic08', 256],
  ['ic14', 512],
  ['ic09', 512],
  ['ic10', 1024],
]) {
  icns.push([type, (await render('icon', size)).png]);
}
save(join(tauriDir, 'icon.icns'), encodeIcns(icns));

// Phones: the file name holds the iOS size, "AppIcon-20x20@2x-1.png" is 40 px
for (const name of readdirSync(join(tauriDir, 'ios'))) {
  const [, points, scale] = name.match(/^AppIcon-([\d.]+)(?:x[\d.]+)?@(\d)x/) ?? [];
  if (points) await savePng(join(tauriDir, 'ios', name), 'square', Number(points) * Number(scale));
}
for (const [density, factor] of [
  ['mdpi', 1],
  ['hdpi', 1.5],
  ['xhdpi', 2],
  ['xxhdpi', 3],
  ['xxxhdpi', 4],
]) {
  const dir = join(androidDir, `mipmap-${density}`);
  await savePng(join(dir, 'ic_launcher.png'), 'icon', 48 * factor);
  await savePng(join(dir, 'ic_launcher_round.png'), 'round', 48 * factor);
  await savePng(join(dir, 'ic_launcher_foreground.png'), 'foreground', 108 * factor);
}
save(
  join(androidDir, 'values/ic_launcher_background.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
  <color name="ic_launcher_background">${tile}</color>
</resources>
`,
);

await browser.close();
console.log(`${count} files written`);
