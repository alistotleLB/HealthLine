// Draws HealthLine's icon and installer art into build/ from build/icon.svg:
//   icon.png (512), icon.ico (16, 24, 32, 48, 64, 128, 256; PNG entries),
//   installerSidebar.bmp + uninstallerSidebar.bmp (164x314) and installerHeader.bmp (150x57), 24-bit BMP.
// Colours come from src/renderer/src/styles/tokens.css; the words use Inter from @fontsource/inter.
// Runs offscreen, no window. Re-run after changing the mark: npx electron tools/installer-art.mjs

import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = path.join(ROOT, 'build');
const FONTS = path.join(ROOT, 'node_modules', '@fontsource', 'inter', 'files');
const font = (w) => pathToFileURL(path.join(FONTS, `inter-latin-${w}-normal.woff2`)).href;

const INK = '#151922'; // --header
const SIGNAL = '#ffd21f'; // --signal
const ON_INK = '#f3f4f0'; // --on-header
const ON_INK_MUTED = '#b9bec6'; // --on-header-muted

const MARK = fs.readFileSync(path.join(OUT, 'icon.svg'), 'utf8');
// Bolder cut for 32 px and below: larger tile, thicker line, fewer turns, so it still reads at 16 px.
const MARK_SMALL = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect x="0" y="0" width="512" height="512" rx="96" fill="${INK}"/>
  <polyline points="64,296 168,296 232,136 304,392 352,296" fill="none" stroke="${SIGNAL}"
            stroke-width="68" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="430" cy="296" r="52" fill="${SIGNAL}"/>
</svg>`;
// The mark without its tile, for the art on ink.
const LINE = (w, style = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="64 140 400 256" width="${w}" style="${style}">
  <polyline points="88,288 184,288 232,168 296,368 340,288" fill="none" stroke="${SIGNAL}"
            stroke-width="44" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="420" cy="288" r="36" fill="${SIGNAL}"/></svg>`;

// Sets the root <svg>'s size (icon.svg carries width/height 512 on its root; the tile's own size is left alone).
const sized = (svg, s) =>
  svg.replace(/<svg\b[^>]*>/, (tag) => tag.replace(/ (width|height)="\d+"/g, '').replace('<svg ', `<svg width="${s}" height="${s}" `));

const page = (body, bg = 'transparent') => `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:Inter;font-weight:400;src:url('${font(400)}')}
@font-face{font-family:Inter;font-weight:700;src:url('${font(700)}')}
html,body{margin:0;background:${bg};overflow:hidden}
svg{display:block}
.art{position:relative;overflow:hidden;background:${INK};font-family:Inter,sans-serif;color:${ON_INK}}
</style></head><body>${body}</body></html>`;

const sidebar = `
<div class="art" style="width:164px;height:314px">
  ${LINE(124, 'position:absolute;left:20px;top:58px')}
  <div style="position:absolute;left:20px;top:150px;font-weight:700;font-size:24px;letter-spacing:-0.3px">HealthLine</div>
  <div style="position:absolute;left:20px;top:184px;width:28px;height:3px;background:${SIGNAL}"></div>
  <div style="position:absolute;left:20px;right:16px;top:198px;font-size:13px;line-height:1.4;color:${ON_INK_MUTED}">Personal medical records, with blood work at the centre.</div>
</div>`;

const header = `
<div class="art" style="width:150px;height:57px">
  ${LINE(40, 'position:absolute;left:12px;top:17px')}
  <div style="position:absolute;left:60px;top:18px;font-weight:700;font-size:15px;line-height:22px;white-space:nowrap">HealthLine</div>
</div>`;

// 24-bit uncompressed BMP from BGRA bitmap data: bottom-up rows, each padded to 4 bytes.
function toBmp(bgra, w, h) {
  const rowSize = Math.ceil((w * 3) / 4) * 4;
  const buf = Buffer.alloc(54 + rowSize * h);
  buf.write('BM', 0);
  buf.writeUInt32LE(buf.length, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(w, 18);
  buf.writeInt32LE(h, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(rowSize * h, 34);
  buf.writeInt32LE(2835, 38);
  buf.writeInt32LE(2835, 42);
  for (let y = 0; y < h; y++) {
    const dst = 54 + (h - 1 - y) * rowSize;
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4;
      buf[dst + x * 3] = bgra[s];
      buf[dst + x * 3 + 1] = bgra[s + 1];
      buf[dst + x * 3 + 2] = bgra[s + 2];
    }
  }
  return buf;
}

// ICO with PNG-compressed entries (Windows Vista and later read these at every size).
function toIco(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(({ size, png }, i) => {
    const e = 6 + i * 16;
    head.writeUInt8(size >= 256 ? 0 : size, e);
    head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt16LE(1, e + 4); // planes
    head.writeUInt16LE(32, e + 6); // bits per pixel
    head.writeUInt32LE(png.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...pngs.map((p) => p.png)]);
}

async function capture(html, w, h, transparent) {
  const tmp = path.join(os.tmpdir(), `healthline-art-${process.pid}-${w}x${h}.html`);
  fs.writeFileSync(tmp, html);
  const win = new BrowserWindow({
    width: Math.max(w, 200), height: Math.max(h, 200), show: false, frame: false, useContentSize: true,
    transparent, backgroundColor: transparent ? '#00000000' : INK,
    webPreferences: { offscreen: true, backgroundThrottling: false }
  });
  try {
    await win.loadFile(tmp);
    await win.webContents.executeJavaScript('document.fonts.load("700 20px Inter").then(() => document.fonts.ready)');
    await new Promise((r) => setTimeout(r, 300));
    let img = await win.webContents.capturePage({ x: 0, y: 0, width: w, height: h });
    const s = img.getSize();
    if (s.width !== w || s.height !== h) img = img.resize({ width: w, height: h, quality: 'best' });
    return img;
  } finally {
    win.destroy();
    fs.unlinkSync(tmp);
  }
}

app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  try {
    const write = (name, buf) => {
      fs.writeFileSync(path.join(OUT, name), buf);
      console.log('wrote build/' + name, buf.length + ' bytes');
    };
    write('icon.png', (await capture(page(sized(MARK, 512)), 512, 512, true)).toPNG());
    const pngs = [];
    for (const size of [16, 24, 32, 48, 64, 128, 256]) {
      const svg = size <= 32 ? MARK_SMALL : MARK;
      pngs.push({ size, png: (await capture(page(sized(svg, size)), size, size, true)).toPNG() });
    }
    write('icon.ico', toIco(pngs));
    const side = toBmp((await capture(page(sidebar, INK), 164, 314, false)).toBitmap(), 164, 314);
    write('installerSidebar.bmp', side);
    write('uninstallerSidebar.bmp', side);
    write('installerHeader.bmp', toBmp((await capture(page(header, INK), 150, 57, false)).toBitmap(), 150, 57));
    // A preview of every piece side by side, for checking by eye (not shipped).
    if (process.argv.includes('--preview')) {
      const dir = process.argv[process.argv.indexOf('--preview') + 1];
      const icons = pngs.map((p) => `<img src="data:image/png;base64,${p.png.toString('base64')}" style="margin:8px">`).join('');
      const prev = await capture(page(`<div style="background:#f3f4f0;padding:12px;display:flex;gap:16px;align-items:flex-start">
        ${sidebar}${header}<div style="display:flex;align-items:flex-end;flex-wrap:wrap;width:520px">${icons}</div></div>`, '#f3f4f0'), 900, 340, false);
      fs.writeFileSync(dir, prev.toPNG());
      console.log('wrote preview', dir);
    }
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  }
  app.quit();
});
