// Generates HealthLine's synthetic sample lab reports into samples/.
// Run: npm run samples   (or: npx electron tools/samples/generate.mjs [--previews <dir>])
// Everything is invented. Uses an offscreen BrowserWindow: printToPDF for text PDFs,
// capturePage + a canvas effects page for scans and phone photos.

import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPORTS, LABS, PATIENTS } from './data.mjs';
import { TEMPLATES, TEMPLATE_SPLIT, FLAGS, paginate, wrapHtml } from './templates.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const OUT = path.join(ROOT, 'samples');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'healthline-samples-'));
const argPrev = process.argv.indexOf('--previews');
const PREVIEWS = argPrev > 0 ? path.resolve(process.argv[argPrev + 1]) : null;

const ZOOM = 2; // capture scale: A4 794x1122 css px -> 1588x2244 px (about 192 dpi)
const CAP_W = 794 * ZOOM, CAP_H = 1122 * ZOOM;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.disableHardwareAcceleration();

// ------------------------------------------------------------ browser helpers
async function withWin(w, h, fn) {
  const win = new BrowserWindow({
    show: false, width: w, height: h, useContentSize: true, enableLargerThanScreen: true,
    webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true }
  });
  try { return await fn(win); } finally { win.destroy(); }
}

async function loadSettled(win, file) {
  await win.loadFile(file);
  await win.webContents.executeJavaScript(
    'document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(1)))))');
  await sleep(300);
}

let tmpN = 0;
function tmpFile(ext, content) {
  const f = path.join(TMP, `f${++tmpN}.${ext}`);
  if (content !== undefined) fs.writeFileSync(f, content);
  return f;
}

async function htmlToPdf(html, outPath) {
  const file = tmpFile('html', html);
  await withWin(794, 1122, async (win) => {
    await loadSettled(win, file);
    const pdf = await win.webContents.printToPDF({
      printBackground: true, preferCSSPageSize: true, pageSize: 'A4',
      margins: { top: 0, bottom: 0, left: 0, right: 0 }
    });
    fs.writeFileSync(outPath, pdf);
  });
}

// Windows clamps window height to the screen, so the page is captured in two
// halves (shifting the page between them) and stitched on a canvas.
const HALF = CAP_H / 2;
async function htmlToPng(html) {
  const file = tmpFile('html', html.replace('</head>', `<style>html{zoom:${ZOOM}}body{overflow:hidden}</style></head>`));
  const halves = await withWin(CAP_W, HALF, async (win) => {
    await loadSettled(win, file);
    const out = [];
    for (const y of [0, 1122 / 2]) {
      await win.webContents.executeJavaScript(`document.body.style.transform = 'translateY(-${y}px)'; new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))`);
      await sleep(250);
      let img = await win.webContents.capturePage();
      for (let i = 0; i < 10 && img.isEmpty(); i++) { await sleep(200); img = await win.webContents.capturePage(); }
      const { width, height } = img.getSize();
      if (width !== CAP_W || height !== HALF) throw new Error(`capture size ${width}x${height}, expected ${CAP_W}x${HALF}`);
      out.push(img.toPNG());
    }
    return out;
  });
  return effect('stitch', halves, { w: CAP_W, h: CAP_H });
}

// Canvas effects page (scan look, phone-photo look). Seeded so output is repeatable.
const FX_HTML = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script>
function rng(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
async function img(src){const i=new Image();i.src=src;await i.decode();return i}
function cv(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c}
function noise(c,amt,r){const x=c.getContext('2d');const d=x.getImageData(0,0,c.width,c.height);const a=d.data;for(let i=0;i<a.length;i+=4){const n=(r()-0.5)*amt;a[i]+=n;a[i+1]+=n;a[i+2]+=n}x.putImageData(d,0,0)}
async function scan(src,o){
  const im=await img(src),r=rng(o.seed),w=im.width,h=im.height,c=cv(w,h),x=c.getContext('2d');
  x.fillStyle='#fff';x.fillRect(0,0,w,h);
  x.filter='grayscale(1) contrast(1.25) brightness(1.02)';
  x.translate(w/2,h/2);x.rotate(o.angle*Math.PI/180);x.drawImage(im,-w/2,-h/2);x.setTransform(1,0,0,1,0,0);x.filter='none';
  const g=x.createLinearGradient(0,0,60,0);g.addColorStop(0,'rgba(0,0,0,0.30)');g.addColorStop(1,'rgba(0,0,0,0)');x.fillStyle=g;x.fillRect(0,0,60,h);
  x.fillStyle='rgba(30,30,30,0.55)';for(let i=0;i<700;i++){const s=r()*2.2+0.6;x.fillRect(r()*w,r()*h,s,s)}
  noise(c,26,r);
  return c.toDataURL('image/jpeg',0.82);
}
function ready(){return 'data:,'}
async function stitch(srcs,o){
  const c=cv(o.w,o.h),x=c.getContext('2d');let y=0;for(const s of srcs){const im=await img(s);x.drawImage(im,0,y);y+=im.height}
  return c.toDataURL('image/png');
}
async function phone(src,o){
  const im=await img(src),r=rng(o.seed),w=im.width,h=im.height;
  const P=cv(w,h);let x=P.getContext('2d');x.drawImage(im,0,0);
  x.globalCompositeOperation='multiply';x.fillStyle='#f1e9d6';x.fillRect(0,0,w,h);x.globalCompositeOperation='source-over';noise(P,10,r);
  const W=cv(w,h);x=W.getContext('2d');const top=1-o.persp;
  for(let y=0;y<h;y++){const t=y/h,s=top+(1-top)*t,dw=w*s,dx=(w-dw)/2+o.skew*(1-t);x.drawImage(P,0,y,w,1,dx,y,dw,1.6)}
  const FW=Math.round(w*1.18),FH=Math.round(h*1.14),F=cv(FW,FH);x=F.getContext('2d');
  const bg=x.createLinearGradient(0,0,FW,FH);bg.addColorStop(0,'#6e5c49');bg.addColorStop(1,'#3b2f24');x.fillStyle=bg;x.fillRect(0,0,FW,FH);noise(F,20,r);
  x.save();x.translate(FW/2+(r()-0.5)*40,FH/2+(r()-0.5)*40);x.rotate(o.angle*Math.PI/180);
  x.shadowColor='rgba(0,0,0,0.55)';x.shadowBlur=50;x.shadowOffsetX=12;x.shadowOffsetY=16;x.drawImage(W,-w/2,-h/2);x.restore();
  const lx=o.light[0]*FW,ly=o.light[1]*FH;
  x.globalCompositeOperation='multiply';
  const rg=x.createRadialGradient(lx,ly,FW*0.05,lx,ly,FW*1.15);rg.addColorStop(0,'rgb(255,253,246)');rg.addColorStop(1,'rgb(150,138,120)');x.fillStyle=rg;x.fillRect(0,0,FW,FH);
  x.globalCompositeOperation='screen';
  const hs=x.createRadialGradient(lx,ly,0,lx,ly,FW*0.35);hs.addColorStop(0,'rgba(255,250,235,0.30)');hs.addColorStop(1,'rgba(255,250,235,0)');x.fillStyle=hs;x.fillRect(0,0,FW,FH);
  x.globalCompositeOperation='source-over';
  const OW=Math.round(FW*0.8),OH=Math.round(FH*0.8),O=cv(OW,OH),ox=O.getContext('2d');
  ox.filter='blur('+o.blur+'px)';ox.drawImage(F,0,0,OW,OH);ox.filter='none';noise(O,9,r);
  return O.toDataURL(o.format==='png'?'image/png':'image/jpeg',0.86);
}
</script></body></html>`;

// One long-lived effects window; images are passed as files next to it.
let fxWin = null;
async function effect(kind, pngBufs, opts) {
  if (!fxWin) {
    fxWin = new BrowserWindow({ show: false, width: 400, height: 300, webPreferences: { offscreen: true, backgroundThrottling: false } });
    const fx = path.join(TMP, 'fx.html');
    fs.writeFileSync(fx, FX_HTML);
    await fxWin.loadFile(fx);
  }
  const srcs = (Array.isArray(pngBufs) ? pngBufs : [pngBufs]).map((b) => path.basename(tmpFile('png', b)));
  const arg = Array.isArray(pngBufs) ? srcs : srcs[0];
  const url = await fxWin.webContents.executeJavaScript(`${kind}(${JSON.stringify(arg)}, ${JSON.stringify(opts)})`);
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
}

// ------------------------------------------------------------ ground truth
function parseValue(text, lang) {
  const m = text.match(/^\s*(<=|>=|≤|≥|<|>)\s*/);
  const comparator = m ? m[1] : null;
  let rest = m ? text.slice(m[0].length) : text;
  if (!/^[\d.,\s  ]+$/.test(rest)) return { comparator, number: null };
  rest = lang === 'fr' ? rest.replace(/[\s  ]/g, '').replace(',', '.') : rest.replace(/,/g, '');
  return { comparator, number: Number(rest) };
}

const FK_NAME = { H: 'high', L: 'low', HH: 'critical_high', LL: 'critical_low', A: 'abnormal' };

function buildTruth(r, printed, files) {
  const lab = LABS[r.lab], p = PATIENTS[r.patient];
  const rows = [];
  paginate(r).forEach((pageRows, pi) => pageRows.forEach(({ sec, row }) => {
    const base = { page: pi + 1, section: sec.titleEn ? `${sec.title} / ${sec.titleEn}` : sec.title, label: row.label };
    if (row.alt) base.labelAlt = row.alt;
    const v = parseValue(row.value, r.lang);
    rows.push({ ...base, current: true, date: r.collected.date, value: row.value, comparator: v.comparator, number: v.number,
      unit: row.unit || null, reference: row.ref || null, flag: row.fk ? FLAGS[r.template][row.fk] : null, flagKind: row.fk ? FK_NAME[row.fk] : null });
    if (row.prev) {
      const pv = parseValue(row.prev.value, r.lang);
      rows.push({ ...base, current: false, date: r.previousDate, value: row.prev.value, comparator: pv.comparator, number: pv.number,
        unit: row.unit || null, reference: null, flag: row.prev.fk ? FLAGS[r.template][row.prev.fk] : null, flagKind: row.prev.fk ? FK_NAME[row.prev.fk] : null });
    }
  }));
  return {
    id: r.id, synthetic: true, split: r.split, layout: r.template, language: r.lang, kind: r.kind, units: r.units, files,
    lab: { name: lab.name, ...(lab.nameAr ? { nameAr: lab.nameAr } : {}), address: lab.address, phone: lab.phone },
    patient: { name: p.name, ...(r.lang === 'fr' ? { printedName: p.nameFr } : {}), ...(r.lang === 'ar' ? { nameAr: p.nameAr } : {}), dob: p.dob, sex: p.sex, isMainProfile: r.patient === 'rami' },
    accession: r.accession,
    collection: { date: r.collected.date, time: r.collected.time, printed: printed.collected },
    report: { date: r.reported.date, time: r.reported.time, printed: printed.reported },
    previousResultsDate: r.previousDate || null,
    amended: r.amended ? { supersedes: r.amended.supersedes, note: r.amended.note } : null,
    ambiguousDate: r.ambiguousDate || null,
    comments: (r.comments || []).map((c) => ({ urgent: !!c.urgent, text: c.text })),
    imagePages: r.kind === 'scan-pdf' ? paginate(r).map((_, i) => i + 1) : (r.imagePages || []),
    pageCount: paginate(r).length,
    specialCases: r.cases,
    rows
  };
}

// ------------------------------------------------------------ main
const KIND_LABEL = {
  'text-pdf': 'Text PDF', 'scan-pdf': 'Scan PDF (image only)', 'mixed-pdf': 'Mixed PDF (text page + image page)',
  'photo-jpg': 'Phone photo (JPG)', 'photo-png': 'Phone photo (PNG)'
};
const LANG_LABEL = { en: 'English', fr: 'French', ar: 'Arabic (RTL, Latin test names)' };

async function renderReport(r) {
  if (TEMPLATE_SPLIT[r.template] !== r.split) throw new Error(`${r.id}: layout ${r.template} belongs to ${TEMPLATE_SPLIT[r.template]}`);
  const T = TEMPLATES[r.template];
  const { pages, printed, rtl } = T.render(r);
  const dir = path.join(OUT, r.split);
  const files = [];
  const pageHtml = (i) => wrapHtml(T.css, [pages[i]], { rtl, lang: r.lang });
  const pngs = [];
  for (let i = 0; i < pages.length; i++) {
    const png = await htmlToPng(pageHtml(i));
    pngs.push(png);
    if (PREVIEWS) fs.writeFileSync(path.join(PREVIEWS, `${r.id}-p${i + 1}.png`), png);
  }

  if (r.kind === 'text-pdf') {
    const f = `${r.id}.pdf`; await htmlToPdf(wrapHtml(T.css, pages, { rtl, lang: r.lang }), path.join(dir, f)); files.push(f);
  } else if (r.kind === 'scan-pdf' || r.kind === 'mixed-pdf') {
    const imgPages = r.kind === 'scan-pdf' ? pages.map((_, i) => i + 1) : r.imagePages;
    const out = [];
    for (let i = 0; i < pages.length; i++) {
      if (imgPages.includes(i + 1)) {
        const jpg = await effect('scan', pngs[i], { angle: r.scan.angle + i * 0.3, seed: r.scan.seed + i });
        const jf = tmpFile('jpg', jpg);
        if (PREVIEWS) fs.writeFileSync(path.join(PREVIEWS, `${r.id}-p${i + 1}-scan.jpg`), jpg);
        out.push(`<div class="page"><img src="${path.basename(jf)}" style="width:794px;height:1122px;display:block"></div>`);
      } else out.push(pages[i]);
    }
    const f = `${r.id}.pdf`; await htmlToPdf(wrapHtml(T.css, out, { rtl, lang: r.lang }), path.join(dir, f)); files.push(f);
  } else if (r.kind === 'photo-jpg' || r.kind === 'photo-png') {
    const ext = r.kind === 'photo-jpg' ? 'jpg' : 'png';
    for (let i = 0; i < pages.length; i++) {
      const buf = await effect('phone', pngs[i], { ...r.photo, seed: r.photo.seed + i, format: ext });
      const f = pages.length === 1 ? `${r.id}.${ext}` : `${r.id}-p${i + 1}.${ext}`;
      fs.writeFileSync(path.join(dir, f), buf); files.push(f);
    }
  } else throw new Error('unknown kind ' + r.kind);

  const truth = buildTruth(r, printed, files.map((f) => `${r.split}/${f}`));
  fs.writeFileSync(path.join(OUT, 'truth', `${r.id}.json`), JSON.stringify(truth, null, 2) + '\n');
  return truth;
}

function readme(truths) {
  const rows = truths.map((t) => `| \`${t.files.join('`, `')}\` | ${t.split} | ${t.layout} | ${LANG_LABEL[t.language]} | ${KIND_LABEL[t.kind]} | ${t.units} | ${t.specialCases.join('; ')} |`);
  const count = (pred) => truths.filter(pred).length;
  return `# Synthetic sample lab reports

Every lab, patient, doctor, address, phone number and result in this folder is invented, for testing HealthLine's import.
Nothing here is real medical data. Regenerate with \`npm run samples\` (script: \`tools/samples/generate.mjs\`, data: \`tools/samples/data.mjs\`, layouts: \`tools/samples/templates.mjs\`).

- \`tune/\`: reports whose layouts may be used while building and tuning extraction (layouts T1-T4).
- \`holdout/\`: reports whose layouts (T5-T7) never appear in \`tune/\`. Measure on these; do not tune on them.
- \`truth/<id>.json\`: the ground truth for each report.

${truths.length} reports: ${count((t) => t.split === 'tune')} tune, ${count((t) => t.split === 'holdout')} holdout; ${count((t) => t.language === 'en')} English, ${count((t) => t.language === 'fr')} French, ${count((t) => t.language === 'ar')} Arabic.

| File | Split | Layout | Language | Kind | Units | Special cases covered |
| --- | --- | --- | --- | --- | --- | --- |
${rows.join('\n')}

## Special cases and where to find them

| Case | Reports |
| --- | --- |
| Current / Previous / Reference range columns | t02, t10 (tune); h03, h04, h05, h06 (holdout) |
| Bounded value \`<0.01\` | t03 (tune, scan); h01 (holdout) |
| Ranges \`3.5 - 5.0\` and \`< 200\` | t01 (and most others) |
| Ambiguous date \`04/05/2025\` (DD/MM, 4 May) | t04; also \`03/06/2025\` in h06 |
| Table running across two pages | t02 (Clinical chemistry section splits); h06 (Biochimie splits) |
| Mixed PDF: text page + image page | t11 |
| Amended report superseding an earlier one (same accession, "AMENDED") | t07a (original) and t07b (amended) |
| Two genuine same-day draws, same value, different times | t09a (07:40) and t09b (16:15), glucose 112 mg/dL |
| Family-member report (different patient) | t10 and h05 (Nour Haddad; everything else is Rami Haddad) |
| Critical flag with urgent lab comment | t06 (potassium 6.8); h06 (glycémie 4,52 g/L) |
| Qualitative results (Negative, Trace, Négatif) | t05, h03, h05 |
| Decimal commas and space thousands separators | t04, t08, h03, h06 |
| Comma thousands separators | t02, t11, h02 |
| SI units | t03, t04, t08, h01, h04; conventional elsewhere (French g/L in h03, h06) |

## Ground truth format

Each \`truth/<id>.json\` holds: \`lab\`, \`patient\` (with \`isMainProfile\`), \`accession\`, \`collection\` and \`report\` (ISO date, time and the text exactly as printed),
\`previousResultsDate\`, \`amended\`, \`ambiguousDate\`, \`comments\`, \`imagePages\`, \`specialCases\` and \`rows\`.

Each row: \`page\`, \`section\`, \`label\` (as printed; \`labelAlt\` for the Arabic name under it), \`current\` (false = a value from the Previous column),
\`date\` (collection date it belongs to), \`value\` (text exactly as printed, e.g. \`<0.01\`, \`7 800\`, \`5,6\`, \`Trace\`), \`comparator\` (\`<\`, \`>\` or null),
\`number\` (the parsed number, decimal point, null for qualitative), \`unit\`, \`reference\` (as printed; null on Previous rows, which share the current row's range),
\`flag\` (as printed: H, L, HH, ↑, ▲ High, مرتفع ...) and \`flagKind\` (high, low, critical_high, critical_low, abnormal, or null).

## Not generated

- HEIC photos: Electron/Chromium has no HEIC encoder, so no HEIC samples are generated. Test HEIC import with a real phone photo of one of these printed reports, or a converted file.
- Phone photos are simulated (rotation 2-6°, mild perspective, uneven lighting, off-white paper, slight blur, noise); they are not real camera captures.
`;
}

async function main() {
  for (const d of ['tune', 'holdout', 'truth']) {
    fs.rmSync(path.join(OUT, d), { recursive: true, force: true });
    fs.mkdirSync(path.join(OUT, d), { recursive: true });
  }
  if (PREVIEWS) fs.mkdirSync(PREVIEWS, { recursive: true });
  await effect('ready', [], {}); // open the effects window before any other (loading it later fails with ERR_FAILED)
  const truths = [];
  for (const r of REPORTS) {
    const t = await renderReport(r);
    truths.push(t);
    console.log(`ok  ${r.split.padEnd(7)} ${t.files.join(', ')}  (${t.rows.length} rows, ${t.pageCount} page${t.pageCount > 1 ? 's' : ''})`);
  }
  fs.writeFileSync(path.join(OUT, 'README.md'), readme(truths));
  if (fxWin) fxWin.destroy();
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`Done: ${truths.length} reports in ${OUT}`);
}

app.whenReady().then(main).then(() => app.exit(0)).catch((e) => { console.error(e); app.exit(1); });
