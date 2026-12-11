// Page layouts ("templates") for the invented sample reports.
// T1-T4 are used only by the tune set; T5-T7 only by the holdout set.
// Each template returns { pages: [html...], printed: { collected, reported }, flagText(fk) }.

import { LABS, PATIENTS } from './data.mjs';

export const TEMPLATE_SPLIT = { T1: 'tune', T2: 'tune', T3: 'tune', T4: 'tune', T5: 'holdout', T6: 'holdout', T7: 'holdout' };

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDate(iso, style) {
  const [y, m, d] = iso.split('-');
  if (style === 'dmy') return `${d}/${m}/${y}`;
  if (style === 'dmon') return `${d}-${MON[Number(m) - 1]}-${y}`;
  if (style === 'ymd') return `${y}-${m}-${d}`;
  throw new Error('date style ' + style);
}

export const FLAGS = {
  T1: { H: 'H', L: 'L', HH: 'HH', LL: 'LL', A: '*' },
  T2: { H: 'H', L: 'L', HH: 'HH', LL: 'LL', A: '*' },
  T3: { H: '↑', L: '↓', HH: '↑↑', LL: '↓↓', A: '*' },
  T4: { H: 'H', L: 'L', HH: 'HH', LL: 'LL', A: 'A' },
  T5: { H: '▲ High', L: '▼ Low', HH: '▲▲ Critical', LL: '▼▼ Critical', A: 'Abnormal' },
  T6: { H: 'H', L: 'B', HH: 'HH', LL: 'BB', A: '*' },
  T7: { H: 'مرتفع', L: 'منخفض', HH: 'حرج', LL: 'حرج', A: 'غير طبيعي' }
};

// Rows grouped into pages; a row with brk:true starts a new page.
export function paginate(report) {
  const pages = [[]];
  report.sections.forEach((sec, si) => sec.rows.forEach((row, ri) => {
    if (row.brk && pages[pages.length - 1].length) pages.push([]);
    pages[pages.length - 1].push({ sec, si, row, ri });
  }));
  return pages;
}

// Splits a page's rows into section blocks; cont = the section started on an earlier page.
function blocks(pageRows) {
  const out = [];
  for (const item of pageRows) {
    const last = out[out.length - 1];
    if (last && last.sec === item.sec) last.rows.push(item.row);
    else out.push({ sec: item.sec, rows: [item.row], cont: item.ri > 0 });
  }
  return out;
}

const BASE = `
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; }
.page { width: 794px; height: 1122px; position: relative; overflow: hidden; background: #fff; color: #111; page-break-after: always; break-after: page; }
.page:last-child { page-break-after: auto; break-after: auto; }
table { border-collapse: collapse; }
.ltr { direction: ltr; unicode-bidi: isolate; }
`;

export function wrapHtml(css, pagesHtml, { rtl = false, lang = 'en', extraHead = '' } = {}) {
  return `<!DOCTYPE html><html lang="${lang}"${rtl ? ' dir="rtl"' : ''}><head><meta charset="utf-8"><style>${BASE}${css}</style>${extraHead}</head><body>${pagesHtml.join('\n')}</body></html>`;
}

const sexEn = (s) => (s === 'M' ? 'Male' : 'Female');
const sexFr = (s) => (s === 'M' ? 'Masculin' : 'Féminin');
const sexAr = (s) => (s === 'M' ? 'ذكر' : 'أنثى');
const age = (dob, on) => {
  const [y, m, d] = dob.split('-').map(Number); const [Y, M, D] = on.split('-').map(Number);
  return Y - y - (M < m || (M === m && D < d) ? 1 : 0);
};

// ------------------------------------------------------------------ T1
const T1 = {
  css: `
  .page { font-family: Arial, Helvetica, sans-serif; font-size: 12px; padding: 40px 48px; }
  .hd { display: flex; justify-content: space-between; border-bottom: 2px solid #234; padding-bottom: 10px; }
  .lab { font-size: 22px; font-weight: bold; color: #1d3b5a; letter-spacing: .5px; }
  .sub { color: #444; margin-top: 3px; }
  .doc { text-align: right; font-size: 15px; font-weight: bold; color: #1d3b5a; }
  .pt { width: 100%; margin: 12px 0 14px; } .pt td { padding: 3px 6px; } .pt td.k { color: #555; width: 110px; }
  .amend { border: 2px solid #b00; color: #b00; padding: 8px 10px; margin: 6px 0 12px; font-weight: bold; }
  .amend .big { font-size: 18px; letter-spacing: 2px; }
  table.res { width: 100%; } .res th { text-align: left; border-bottom: 1.5px solid #222; padding: 5px 6px; font-size: 11.5px; }
  .res td { padding: 5px 6px; border-bottom: 1px solid #ddd; } .res td.v { font-weight: bold; }
  .res tr.sec td { background: #e8edf2; font-weight: bold; color: #1d3b5a; border-bottom: none; padding-top: 7px; }
  .res td.f { color: #b00; font-weight: bold; }
  .cm { margin-top: 16px; border: 1px solid #999; padding: 8px 10px; } .cm.urgent { border: 2px solid #b00; color: #900; font-weight: bold; }
  .ft { position: absolute; left: 48px; right: 48px; bottom: 30px; font-size: 10px; color: #666; border-top: 1px solid #aaa; padding-top: 6px; display: flex; justify-content: space-between; }
  `,
  render(r) {
    const lab = LABS[r.lab], p = PATIENTS[r.patient];
    const collected = `${fmtDate(r.collected.date, 'dmy')} ${r.collected.time}`;
    const reported = `${fmtDate(r.reported.date, 'dmy')} ${r.reported.time}`;
    const pg = paginate(r);
    const pages = pg.map((rows, i) => `
<div class="page">
  <div class="hd"><div><div class="lab">${esc(lab.name)}</div><div class="sub">${esc(lab.address)} · Tel ${esc(lab.phone)}</div></div>
  <div class="doc">LABORATORY REPORT<div class="sub" style="font-weight:normal;font-size:11px">Accession no. ${esc(r.accession)}</div></div></div>
  <table class="pt">
    <tr><td class="k">Patient</td><td><b>${esc(p.name)}</b></td><td class="k">Collected</td><td>${collected}</td></tr>
    <tr><td class="k">Date of birth</td><td>${fmtDate(p.dob, 'dmy')} (${age(p.dob, r.collected.date)} y)</td><td class="k">Reported</td><td>${reported}</td></tr>
    <tr><td class="k">Sex</td><td>${sexEn(p.sex)}</td><td class="k">Referred by</td><td>${esc(r.doctor)}</td></tr>
  </table>
  ${i === 0 && r.amended ? `<div class="amend"><div class="big">AMENDED REPORT</div>${esc(r.amended.note)}</div>` : ''}
  <table class="res"><tr><th style="width:38%">Test</th><th>Result</th><th>Flag</th><th>Unit</th><th>Reference range</th></tr>
  ${blocks(rows).map((b) => `<tr class="sec"><td colspan="5">${esc(b.sec.title)}${b.cont ? ' (continued)' : ''}</td></tr>` +
    b.rows.map((x) => `<tr><td>${esc(x.label)}</td><td class="v">${esc(x.value)}</td><td class="f">${esc(x.fk ? FLAGS.T1[x.fk] : '')}</td><td>${esc(x.unit)}</td><td>${esc(x.ref)}</td></tr>`).join('')).join('')}
  </table>
  ${i === pg.length - 1 ? (r.comments || []).map((c) => `<div class="cm${c.urgent ? ' urgent' : ''}">Comment: ${esc(c.text)}</div>`).join('') : ''}
  ${i === pg.length - 1 ? '<div style="margin-top:22px">Validated by: Dr. Maya Example, Clinical Pathologist (fictional)</div>' : ''}
  <div class="ft"><span>Synthetic sample report for software testing. Not a real laboratory or patient.</span><span>Page ${i + 1} of ${pg.length}</span></div>
</div>`);
    return { pages, printed: { collected, reported }, rtl: false };
  }
};

// ------------------------------------------------------------------ T2
const T2 = {
  css: `
  .page { font-family: 'Segoe UI', Arial, sans-serif; font-size: 11.5px; padding: 0 0 40px; }
  .bar { background: #0f5c6e; color: #fff; padding: 18px 40px 14px; display: flex; justify-content: space-between; align-items: flex-end; }
  .bar .lab { font-size: 20px; font-weight: 600; } .bar .sm { font-size: 10.5px; opacity: .9; }
  .info { margin: 12px 40px; display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 4px 18px; border: 1px solid #c7d6da; padding: 8px 12px; background: #f4f8f9; }
  .info b { color: #0f5c6e; font-weight: 600; display: block; font-size: 10px; text-transform: uppercase; letter-spacing: .4px; }
  .title { margin: 6px 40px 6px; font-size: 14px; font-weight: 600; color: #0f5c6e; }
  table.res { margin: 0 40px; width: 714px; }
  .res th { background: #dbe8eb; text-align: left; padding: 5px 6px; font-weight: 600; font-size: 10.5px; border: 1px solid #b9cdd2; }
  .res td { padding: 4px 6px; border: 1px solid #dde6e8; } .res td.v { font-weight: 600; } .res td.p { color: #555; }
  .res td.f { color: #c00; font-weight: 700; text-align: center; }
  .res tr.sec td { font-weight: 600; background: #fff; color: #0f5c6e; border-left: none; border-right: none; padding-top: 9px; font-size: 12px; }
  .ft { position: absolute; left: 40px; right: 40px; bottom: 24px; font-size: 9.5px; color: #666; display: flex; justify-content: space-between; }
  `,
  render(r) {
    const lab = LABS[r.lab], p = PATIENTS[r.patient];
    const collected = `${fmtDate(r.collected.date, 'dmy')} ${r.collected.time}`;
    const reported = `${fmtDate(r.reported.date, 'dmy')} ${r.reported.time}`;
    const prevHead = `Previous<br><span style="font-weight:400">${fmtDate(r.previousDate, 'dmy')}</span>`;
    const pg = paginate(r);
    const pages = pg.map((rows, i) => `
<div class="page">
  <div class="bar"><div><div class="lab">${esc(lab.name)}</div><div class="sm">${esc(lab.address)} | ${esc(lab.phone)}</div></div><div class="sm">CUMULATIVE REPORT<br>Lab no: ${esc(r.accession)}</div></div>
  <div class="info">
    <div><b>Patient name</b>${esc(p.name)}</div><div><b>Sex / Age</b>${sexEn(p.sex)} / ${age(p.dob, r.collected.date)} years</div><div><b>Referring doctor</b>${esc(r.doctor)}</div>
    <div><b>Sample collected</b>${collected}</div><div><b>Report date</b>${reported}</div><div><b>Date of birth</b>${fmtDate(p.dob, 'dmy')}</div>
  </div>
  <div class="title">Results</div>
  <table class="res"><tr><th style="width:30%">Test</th><th>Current</th><th>Flag</th><th>${prevHead}</th><th>Unit</th><th>Reference range</th></tr>
  ${blocks(rows).map((b) => `<tr class="sec"><td colspan="6">${esc(b.sec.title)}${b.cont ? ' (cont.)' : ''}</td></tr>` +
    b.rows.map((x) => `<tr><td>${esc(x.label)}</td><td class="v">${esc(x.value)}</td><td class="f">${esc(x.fk ? FLAGS.T2[x.fk] : '')}</td><td class="p">${x.prev ? esc(x.prev.value) + (x.prev.fk ? ' <b style="color:#c00">' + FLAGS.T2[x.prev.fk] + '</b>' : '') : '—'}</td><td>${esc(x.unit)}</td><td>${esc(x.ref)}</td></tr>`).join('')).join('')}
  </table>
  ${i === pg.length - 1 ? '<div style="margin:18px 40px 0;color:#333">Electronically validated. Dr. Hala Example, Laboratory Director (fictional).</div>' : ''}
  <div class="ft"><span>SYNTHETIC SAMPLE. Invented lab and patient, for software testing only.</span><span>Page ${i + 1}/${pg.length}</span></div>
</div>`);
    return { pages, printed: { collected, reported }, rtl: false };
  }
};

// ------------------------------------------------------------------ T3 (French)
const T3 = {
  css: `
  .page { font-family: Georgia, 'Times New Roman', serif; font-size: 12.5px; padding: 38px 54px; }
  .hd { text-align: center; border-bottom: 1px double #333; padding-bottom: 8px; }
  .lab { font-size: 20px; font-variant: small-caps; letter-spacing: 1px; } .sub { font-size: 11px; color: #444; font-style: italic; }
  .pt { margin: 14px 0; display: flex; justify-content: space-between; line-height: 1.55; }
  .box { border: 1px solid #333; padding: 6px 12px; min-width: 300px; }
  table.res { width: 100%; margin-top: 6px; } .res th { font-weight: normal; font-style: italic; border-bottom: 1px solid #333; padding: 4px 6px; text-align: left; }
  .res td { padding: 4px 6px; } .res td.v { font-weight: bold; text-align: right; padding-right: 4px; } .res td.f { width: 26px; font-weight: bold; }
  .res td.r { color: #333; }
  .res tr.sec td { text-transform: uppercase; font-weight: bold; text-decoration: underline; padding-top: 12px; letter-spacing: .5px; }
  .sig { margin-top: 26px; text-align: right; font-style: italic; }
  .ft { position: absolute; left: 54px; right: 54px; bottom: 28px; font-size: 9.5px; color: #555; text-align: center; border-top: 1px solid #999; padding-top: 5px; }
  `,
  render(r) {
    const lab = LABS[r.lab], p = PATIENTS[r.patient];
    const hm = (t) => t.replace(':', 'h');
    const collected = `${fmtDate(r.collected.date, 'dmy')} à ${hm(r.collected.time)}`;
    const reported = `${fmtDate(r.reported.date, 'dmy')} à ${hm(r.reported.time)}`;
    const pg = paginate(r);
    const pages = pg.map((rows, i) => `
<div class="page">
  <div class="hd"><div class="lab">${esc(lab.name)}</div><div class="sub">${esc(lab.address)} - Tél. ${esc(lab.phone)}</div></div>
  <div class="pt"><div>Dossier n° <b>${esc(r.accession)}</b><br>Prélevé le ${collected}<br>Édité le ${reported}<br>Prescripteur : ${esc(r.doctor)}</div>
  <div class="box"><b>${esc(p.nameFr)}</b><br>Né(e) le ${fmtDate(p.dob, 'dmy')}<br>Sexe : ${sexFr(p.sex)}</div></div>
  <table class="res"><tr><th style="width:40%">Analyse</th><th style="text-align:right">Résultat</th><th></th><th>Unités</th><th>Valeurs de référence</th></tr>
  ${blocks(rows).map((b) => `<tr class="sec"><td colspan="5">${esc(b.sec.title)}${b.cont ? ' (suite)' : ''}</td></tr>` +
    b.rows.map((x) => `<tr><td>${esc(x.label)}</td><td class="v">${esc(x.value)}</td><td class="f">${esc(x.fk ? FLAGS.T3[x.fk] : '')}</td><td>${esc(x.unit)}</td><td class="r">${esc(x.ref)}</td></tr>`).join('')).join('')}
  </table>
  ${i === pg.length - 1 ? '<div class="sig">Le biologiste responsable,<br>Dr Élise Exemple (fictive)</div>' : ''}
  <div class="ft">Compte rendu synthétique pour tests logiciels. Laboratoire et patient fictifs. — Page ${i + 1}/${pg.length}</div>
</div>`);
    return { pages, printed: { collected, reported }, rtl: false };
  }
};

// ------------------------------------------------------------------ T4 (Arabic)
const T4 = {
  css: `
  .page { font-family: Tahoma, 'Segoe UI', Arial, sans-serif; font-size: 12px; padding: 36px 46px; }
  .hd { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #2e6b3a; padding-bottom: 10px; }
  .lab { font-size: 22px; font-weight: bold; color: #2e6b3a; } .labl { font-size: 13px; color: #2e6b3a; } .sub { color: #555; font-size: 11px; }
  .logo { width: 60px; height: 60px; border-radius: 50%; border: 3px solid #2e6b3a; display: flex; align-items: center; justify-content: center; color: #2e6b3a; font-weight: bold; font-size: 18px; }
  .pt { width: 100%; margin: 12px 0; background: #f2f6f2; } .pt td { padding: 4px 8px; } .pt td.k { color: #2e6b3a; font-weight: bold; width: 120px; }
  table.res { width: 100%; } .res th { background: #2e6b3a; color: #fff; padding: 6px; text-align: right; }
  .res th .en { font-weight: normal; font-size: 10px; display: block; }
  .res td { padding: 5px 6px; border-bottom: 1px solid #d7e2d7; text-align: right; } .res td.v { font-weight: bold; }
  .res td .alt { display: block; color: #666; font-size: 10.5px; }
  .res td.f { color: #b00; font-weight: bold; }
  .res tr.sec td { background: #e3ede3; font-weight: bold; color: #2e6b3a; }
  .cm { margin-top: 14px; border: 2px solid #b00; padding: 8px 10px; color: #900; font-weight: bold; line-height: 1.6; }
  .ft { position: absolute; left: 46px; right: 46px; bottom: 26px; font-size: 10px; color: #666; border-top: 1px solid #aaa; padding-top: 5px; display: flex; justify-content: space-between; }
  `,
  render(r) {
    const lab = LABS[r.lab], p = PATIENTS[r.patient];
    const collected = `${fmtDate(r.collected.date, 'dmy')} ${r.collected.time}`;
    const reported = `${fmtDate(r.reported.date, 'dmy')} ${r.reported.time}`;
    const pg = paginate(r);
    const L = (s) => `<span class="ltr">${esc(s)}</span>`;
    const pages = pg.map((rows, i) => `
<div class="page">
  <div class="hd"><div><div class="lab">${esc(lab.nameAr)}</div><div class="labl ltr">${esc(lab.name)}</div><div class="sub">${esc(lab.address)} · هاتف ${L(lab.phone)}</div></div><div class="logo">WS</div></div>
  <table class="pt">
    <tr><td class="k">اسم المريض</td><td><b>${esc(p.nameAr)}</b> / ${L(p.name)}</td><td class="k">رقم الطلب</td><td>${L(r.accession)}</td></tr>
    <tr><td class="k">تاريخ الولادة</td><td>${L(fmtDate(p.dob, 'dmy'))}</td><td class="k">تاريخ سحب العينة</td><td>${L(collected)}</td></tr>
    <tr><td class="k">الجنس</td><td>${sexAr(p.sex)}</td><td class="k">تاريخ التقرير</td><td>${L(reported)}</td></tr>
    <tr><td class="k">الطبيب المعالج</td><td colspan="3">${esc(r.doctor)}</td></tr>
  </table>
  <table class="res"><tr><th style="width:36%">الفحص<span class="en">Test</span></th><th>النتيجة<span class="en">Result</span></th><th>ملاحظة<span class="en">Flag</span></th><th>الوحدة<span class="en">Unit</span></th><th>المعدل الطبيعي<span class="en">Normal range</span></th></tr>
  ${blocks(rows).map((b) => `<tr class="sec"><td colspan="5">${esc(b.sec.title)} - ${L(b.sec.titleEn)}${b.cont ? ' (تابع)' : ''}</td></tr>` +
    b.rows.map((x) => `<tr><td>${L(x.label)}<span class="alt">${esc(x.alt)}</span></td><td class="v">${L(x.value)}</td><td class="f">${x.fk ? L(FLAGS.T4[x.fk]) : ''}</td><td>${L(x.unit)}</td><td>${L(x.ref)}</td></tr>`).join('')).join('')}
  </table>
  ${i === pg.length - 1 ? (r.comments || []).map((c) => `<div class="cm">تعليق المختبر: ${esc(c.text)}</div>`).join('') : ''}
  ${i === pg.length - 1 ? '<div style="margin-top:20px">المسؤول عن المختبر: د. سلمى مثال (اسم مختلق)</div>' : ''}
  <div class="ft"><span>تقرير تجريبي مختلق لاختبار البرمجيات فقط. المختبر والمريض غير حقيقيين.</span><span>صفحة ${i + 1} من ${pg.length}</span></div>
</div>`);
    return { pages, printed: { collected, reported }, rtl: true };
  }
};

// ------------------------------------------------------------------ T5 (holdout, English modern)
const T5 = {
  css: `
  .page { font-family: Bahnschrift, 'Segoe UI', sans-serif; font-size: 12px; padding: 34px 44px 34px 64px; }
  .stripe { position: absolute; left: 0; top: 0; bottom: 0; width: 22px; background: linear-gradient(#e07a2e, #c2410c); }
  .hd { display: flex; justify-content: space-between; align-items: baseline; }
  .lab { font-size: 26px; font-weight: 700; color: #c2410c; letter-spacing: -0.5px; } .sub { color: #555; font-size: 10.5px; }
  .cards { display: flex; gap: 10px; margin: 14px 0 16px; } .card { flex: 1; border: 1px solid #e5d3c5; border-radius: 6px; padding: 7px 10px; line-height: 1.5; }
  .card .k { color: #9a3412; font-size: 9.5px; text-transform: uppercase; letter-spacing: .6px; }
  .sec { margin: 14px 0 4px; font-size: 13px; font-weight: 700; color: #9a3412; border-bottom: 2px solid #f1c9a8; padding-bottom: 3px; }
  table.res { width: 100%; } .res th { font-size: 10px; color: #777; text-align: left; font-weight: 400; padding: 3px 6px; text-transform: uppercase; letter-spacing: .5px; }
  .res td { padding: 6px; border-bottom: 1px dashed #e8ddd4; } .res td.v { font-weight: 700; font-size: 13px; }
  .res .fl { display: inline-block; margin-left: 8px; font-size: 10.5px; font-weight: 700; color: #b91c1c; }
  .ft { position: absolute; left: 64px; right: 44px; bottom: 22px; font-size: 9.5px; color: #777; display: flex; justify-content: space-between; }
  `,
  render(r) {
    const lab = LABS[r.lab], p = PATIENTS[r.patient];
    const collected = `${fmtDate(r.collected.date, 'dmon')} ${r.collected.time}`;
    const reported = `${fmtDate(r.reported.date, 'dmon')} ${r.reported.time}`;
    const pg = paginate(r);
    const pages = pg.map((rows, i) => `
<div class="page"><div class="stripe"></div>
  <div class="hd"><div><div class="lab">${esc(lab.name)}</div><div class="sub">${esc(lab.address)} — ${esc(lab.phone)}</div></div><div class="sub">Order ${esc(r.accession)}</div></div>
  <div class="cards">
    <div class="card"><div class="k">Patient</div><b>${esc(p.name.toUpperCase())}</b><br>DOB ${fmtDate(p.dob, 'dmon')} · ${sexEn(p.sex)}</div>
    <div class="card"><div class="k">Specimen</div>Drawn ${collected}<br>Released ${reported}</div>
    <div class="card"><div class="k">Ordering physician</div>${esc(r.doctor)}</div>
  </div>
  ${blocks(rows).map((b) => `<div class="sec">${esc(b.sec.title)}${b.cont ? ' — continued' : ''}</div>
  <table class="res"><tr><th style="width:40%">Investigation</th><th>Result</th><th>Units</th><th>Reference interval</th></tr>
  ${b.rows.map((x) => `<tr><td>${esc(x.label)}</td><td class="v">${esc(x.value)}${x.fk ? `<span class="fl">${esc(FLAGS.T5[x.fk])}</span>` : ''}</td><td>${esc(x.unit)}</td><td>${esc(x.ref)}</td></tr>`).join('')}
  </table>`).join('')}
  ${i === pg.length - 1 ? (r.comments || []).map((c) => `<div style="margin-top:14px;border-left:4px solid #b91c1c;padding:6px 10px;color:#7f1d1d">${esc(c.text)}</div>`).join('') : ''}
  <div class="ft"><span>Synthetic sample, invented lab and patient. For software testing only.</span><span>${i + 1} / ${pg.length}</span></div>
</div>`);
    return { pages, printed: { collected, reported }, rtl: false };
  }
};

// ------------------------------------------------------------------ T6 (holdout, French monospace with leaders)
const T6 = {
  css: `
  .page { font-family: 'Courier New', Consolas, monospace; font-size: 12.5px; padding: 40px 50px; }
  .hd { border: 2px solid #000; padding: 8px 12px; text-transform: uppercase; }
  .lab { font-size: 18px; font-weight: bold; } .sub { font-size: 11px; }
  .pt { margin: 12px 0 10px; line-height: 1.6; }
  table.res { width: 100%; } .res td { padding: 3px 4px; vertical-align: bottom; }
  .res td.l { width: 44%; } .res td.l span.lead { display: block; border-bottom: 1px dotted #000; }
  .res td.v { font-weight: bold; text-align: right; width: 70px; } .res td.f { width: 30px; font-weight: bold; }
  .res td.a { font-size: 11px; color: #333; }
  .res tr.sec td { font-weight: bold; padding-top: 14px; text-decoration: underline; }
  .cm { margin-top: 14px; border: 2px dashed #000; padding: 8px; font-weight: bold; }
  .ft { position: absolute; left: 50px; right: 50px; bottom: 26px; font-size: 10px; text-align: center; }
  `,
  render(r) {
    const lab = LABS[r.lab], p = PATIENTS[r.patient];
    const collected = `${fmtDate(r.collected.date, 'dmy')} à ${r.collected.time}`;
    const reported = `${fmtDate(r.reported.date, 'dmy')} à ${r.reported.time}`;
    const prevDate = r.previousDate ? fmtDate(r.previousDate, 'dmy') : '';
    const pg = paginate(r);
    const pages = pg.map((rows, i) => `
<div class="page">
  <div class="hd"><div class="lab">${esc(lab.name)}</div><div class="sub">${esc(lab.address)} * ${esc(lab.phone)}</div></div>
  <div class="pt">PATIENT ........ ${esc(p.nameFr)}  (${sexFr(p.sex)}, né(e) le ${fmtDate(p.dob, 'dmy')})<br>
  DEMANDE N° ..... ${esc(r.accession)}<br>PRÉLÈVEMENT DU . ${collected}<br>COMPTE RENDU DU  ${reported}<br>MÉDECIN ........ ${esc(r.doctor)}</div>
  <table class="res"><tr><td></td><td style="text-align:right">Résultat</td><td></td><td>Unité</td><td>Normes</td><td class="a">Antériorité</td></tr>
  ${blocks(rows).map((b) => `<tr class="sec"><td colspan="6">${esc(b.sec.title)}${b.cont ? ' (SUITE)' : ''}</td></tr>` +
    b.rows.map((x) => `<tr><td class="l"><span class="lead">${esc(x.label)}</span></td><td class="v">${esc(x.value)}</td><td class="f">${esc(x.fk ? FLAGS.T6[x.fk] : '')}</td><td>${esc(x.unit)}</td><td>(${esc(x.ref)})</td><td class="a">${x.prev ? `${esc(x.prev.value)}${x.prev.fk ? ' ' + FLAGS.T6[x.prev.fk] : ''} le ${prevDate}` : ''}</td></tr>`).join('')).join('')}
  </table>
  ${i === pg.length - 1 ? (r.comments || []).map((c) => `<div class="cm">${esc(c.text)}</div>`).join('') : ''}
  ${i === pg.length - 1 ? '<div style="margin-top:20px">VALIDÉ PAR : DR PAUL EXEMPLE (FICTIF)</div>' : ''}
  <div class="ft">DOCUMENT SYNTHÉTIQUE - LABORATOIRE ET PATIENT FICTIFS - FEUILLET ${i + 1}/${pg.length}</div>
</div>`);
    return { pages, printed: { collected, reported }, rtl: false };
  }
};

// ------------------------------------------------------------------ T7 (holdout, Arabic sectioned cumulative)
const T7 = {
  css: `
  .page { font-family: 'Sakkal Majalla', 'Traditional Arabic', Tahoma, sans-serif; font-size: 15px; padding: 34px 44px; }
  .hd { text-align: center; } .lab { font-size: 28px; font-weight: bold; color: #4a2c7a; } .labl { font-family: 'Segoe UI', sans-serif; font-size: 12px; color: #4a2c7a; letter-spacing: 2px; text-transform: uppercase; }
  .sub { font-size: 13px; color: #555; }
  .pt { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 30px; margin: 12px 0; padding: 8px 14px; border-top: 1px solid #4a2c7a; border-bottom: 1px solid #4a2c7a; }
  .sec { background: #4a2c7a; color: #fff; padding: 4px 12px; margin-top: 12px; font-weight: bold; border-radius: 3px; }
  table.res { width: 100%; } .res th { color: #4a2c7a; border-bottom: 1px solid #b9a6d6; padding: 5px; text-align: right; font-size: 14px; }
  .res td { padding: 4px 5px; border-bottom: 1px solid #eee; text-align: right; font-family: 'Segoe UI', Tahoma, sans-serif; font-size: 12px; }
  .res td.lbl .alt { font-family: 'Sakkal Majalla', Tahoma, sans-serif; font-size: 14px; color: #555; margin-right: 6px; }
  .res td.v { font-weight: bold; } .res td.f { color: #b00; font-weight: bold; font-family: 'Sakkal Majalla', Tahoma, sans-serif; font-size: 14px; }
  .ft { position: absolute; left: 44px; right: 44px; bottom: 22px; font-size: 13px; color: #666; text-align: center; }
  `,
  render(r) {
    const lab = LABS[r.lab], p = PATIENTS[r.patient];
    const collected = `${fmtDate(r.collected.date, 'ymd')} ${r.collected.time}`;
    const reported = `${fmtDate(r.reported.date, 'ymd')} ${r.reported.time}`;
    const L = (s) => `<span class="ltr">${esc(s)}</span>`;
    const pg = paginate(r);
    const pages = pg.map((rows, i) => `
<div class="page">
  <div class="hd"><div class="lab">${esc(lab.nameAr)}</div><div class="labl ltr">${esc(lab.name)}</div><div class="sub">${esc(lab.address)} - ${L(lab.phone)}</div></div>
  <div class="pt">
    <div>المريض: <b>${esc(p.nameAr)}</b> (${L(p.name)})</div><div>رقم الملف: ${L(r.accession)}</div>
    <div>العمر: ${age(p.dob, r.collected.date)} سنة - ${sexAr(p.sex)}</div><div>تاريخ السحب: ${L(collected)}</div>
    <div>الطبيب: ${esc(r.doctor)}</div><div>تاريخ الإصدار: ${L(reported)}</div>
  </div>
  ${blocks(rows).map((b) => `<div class="sec">${esc(b.sec.title)} ${L(b.sec.titleEn)}${b.cont ? ' (تابع)' : ''}</div>
  <table class="res"><tr><th style="width:34%">الفحص</th><th>النتيجة الحالية</th><th>ملاحظة</th><th>النتيجة السابقة<br><span class="ltr" style="font-size:11px">${fmtDate(r.previousDate, 'ymd')}</span></th><th>الوحدة</th><th>المجال المرجعي</th></tr>
  ${b.rows.map((x) => `<tr><td class="lbl">${L(x.label)}<span class="alt">${esc(x.alt)}</span></td><td class="v">${L(x.value)}</td><td class="f">${x.fk ? esc(FLAGS.T7[x.fk]) : ''}</td><td>${x.prev ? L(x.prev.value) + (x.prev.fk ? ' <span style="color:#b00">' + esc(FLAGS.T7[x.prev.fk]) + '</span>' : '') : '-'}</td><td>${L(x.unit)}</td><td>${L(x.ref)}</td></tr>`).join('')}
  </table>`).join('')}
  ${i === pg.length - 1 ? '<div style="margin-top:20px">اعتمد النتائج: د. رنا مثال (اسم مختلق)</div>' : ''}
  <div class="ft">نموذج تقرير مختلق لأغراض اختبار البرمجيات - صفحة ${i + 1} من ${pg.length}</div>
</div>`);
    return { pages, printed: { collected, reported }, rtl: true };
  }
};

export const TEMPLATES = { T1, T2, T3, T4, T5, T6, T7 };
