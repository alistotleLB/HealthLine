// Page layouts ("templates") for the invented sample reports.
// T1-T4 and T8 are used only by the tune set; T5-T7 and T9-T14 only by the holdout set.
// Each template returns { pages: [html...], printed: { collected, reported }, flagText(fk) }.

import { LABS, PATIENTS } from './data.mjs';

export const TEMPLATE_SPLIT = { T1: 'tune', T2: 'tune', T3: 'tune', T4: 'tune', T5: 'holdout', T6: 'holdout', T7: 'holdout', T8: 'tune', T9: 'holdout', T10: 'holdout', T11: 'holdout', T12: 'holdout', T13: 'holdout', T14: 'holdout' };

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDate(iso, style) {
  const [y, m, d] = iso.split('-');
  if (style === 'dmy') return `${d}/${m}/${y}`;
  if (style === 'dmon') return `${d}-${MON[Number(m) - 1]}-${y}`;
  if (style === 'ymd') return `${y}-${m}-${d}`;
  if (style === 'dot') return `${d}.${m}.${y}`;
  if (style === 'wdmon') return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(+y, +m - 1, +d)).getUTCDay()]} ${d} ${MON[Number(m) - 1]} ${y}`;
  throw new Error('date style ' + style);
}

export const FLAGS = {
  T1: { H: 'H', L: 'L', HH: 'HH', LL: 'LL', A: '*' },
  T2: { H: 'H', L: 'L', HH: 'HH', LL: 'LL', A: '*' },
  T3: { H: '↑', L: '↓', HH: '↑↑', LL: '↓↓', A: '*' },
  T4: { H: 'H', L: 'L', HH: 'HH', LL: 'LL', A: 'A' },
  T5: { H: '▲ High', L: '▼ Low', HH: '▲▲ Critical', LL: '▼▼ Critical', A: 'Abnormal' },
  T6: { H: 'H', L: 'B', HH: 'HH', LL: 'BB', A: '*' },
  T7: { H: 'مرتفع', L: 'منخفض', HH: 'حرج', LL: 'حرج', A: 'غير طبيعي' },
  T8: { H: 'مرتفع', L: 'منخفض', HH: 'حرج', LL: 'حرج', A: 'غير طبيعي' },
  T9: { H: '(H)', L: '(L)', HH: '(HH)', LL: '(LL)', A: '(A)' },
  T10: { H: '+', L: '-', HH: '++', LL: '--', A: '*' },
  T11: { H: 'عالٍ ↑', L: 'منخفض ↓', HH: 'حرج ↑↑', LL: 'حرج ↓↓', A: 'غير سوي' },
  T12: { H: 'Above range', L: 'Below range', HH: 'Critically high', LL: 'Critically low', A: 'Abnormal' },
  T13: { H: '↑', L: '↓', HH: '↑↑', LL: '↓↓', A: '≠' },
  T14: { H: 'HI', L: 'LO', HH: 'CRIT HI', LL: 'CRIT LO', A: 'ABN' }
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

// ------------------------------------------------------------------ T8 (tune, mostly-Arabic: Arabic test names and labels, Western digits)
const T8 = {
  css: `
  .page { font-family: 'Segoe UI', Tahoma, Arial, sans-serif; font-size: 14px; padding: 38px 48px; }
  .hd { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #1f4e79; padding-bottom: 10px; }
  .lab { font-size: 24px; font-weight: bold; color: #1f4e79; } .sub { color: #555; font-size: 12.5px; margin-top: 2px; }
  .tt { font-size: 18px; font-weight: bold; color: #1f4e79; border: 1.5px solid #1f4e79; padding: 6px 14px; }
  .pt { width: 100%; margin: 14px 0; border: 1px solid #b7c7d8; } .pt td { padding: 5px 10px; } .pt td.k { color: #1f4e79; font-weight: bold; width: 130px; }
  table.res { width: 100%; } .res th { border-top: 2px solid #1f4e79; border-bottom: 2px solid #1f4e79; padding: 6px; text-align: right; color: #1f4e79; }
  .res td { padding: 6px; border-bottom: 1px dotted #9fb3c8; text-align: right; } .res td.v { font-weight: bold; }
  .res td.f { color: #b00; font-weight: bold; }
  .res tr.sec td { font-weight: bold; color: #fff; background: #1f4e79; padding: 4px 10px; }
  .ft { position: absolute; left: 48px; right: 48px; bottom: 26px; font-size: 11.5px; color: #666; border-top: 1px solid #aaa; padding-top: 5px; display: flex; justify-content: space-between; }
  `,
  render(r) {
    const lab = LABS[r.lab], p = PATIENTS[r.patient];
    const collected = `${fmtDate(r.collected.date, 'dmy')} ${r.collected.time}`;
    const reported = `${fmtDate(r.reported.date, 'dmy')} ${r.reported.time}`;
    const L = (s) => `<span class="ltr">${esc(s)}</span>`;
    const pg = paginate(r);
    const pages = pg.map((rows, i) => `
<div class="page">
  <div class="hd"><div><div class="lab">${esc(lab.nameAr)}</div><div class="sub">${esc(lab.address)} - هاتف ${L(lab.phone)}</div></div><div class="tt">تقرير نتائج المختبر</div></div>
  <table class="pt">
    <tr><td class="k">اسم المريض</td><td><b>${esc(p.nameAr)}</b></td><td class="k">رقم الطلب</td><td>${L(r.accession)}</td></tr>
    <tr><td class="k">العمر</td><td>${age(p.dob, r.collected.date)} سنة</td><td class="k">تاريخ سحب العينة</td><td>${L(collected)}</td></tr>
    <tr><td class="k">الجنس</td><td>${sexAr(p.sex)}</td><td class="k">تاريخ صدور النتيجة</td><td>${L(reported)}</td></tr>
    <tr><td class="k">الطبيب المعالج</td><td colspan="3">${esc(r.doctor)}</td></tr>
  </table>
  <table class="res"><tr><th style="width:38%">اسم الفحص</th><th>النتيجة</th><th>ملاحظة</th><th>الوحدة</th><th>القيم المرجعية</th></tr>
  ${blocks(rows).map((b) => `<tr class="sec"><td colspan="5">${esc(b.sec.title)}${b.cont ? ' (تابع)' : ''}</td></tr>` +
    b.rows.map((x) => `<tr><td>${esc(x.label)}</td><td class="v">${/[؀-ۿ]/.test(x.value) ? esc(x.value) : L(x.value)}</td><td class="f">${x.fk ? esc(FLAGS.T8[x.fk]) : ''}</td><td>${x.unit ? L(x.unit) : ''}</td><td>${/[؀-ۿ]/.test(x.ref) ? esc(x.ref) : L(x.ref)}</td></tr>`).join('')).join('')}
  </table>
  ${i === pg.length - 1 ? '<div style="margin-top:22px">توقيع المسؤول: د. سلمى مثال (اسم مختلق)</div>' : ''}
  <div class="ft"><span>تقرير مختلق لاختبار البرمجيات فقط. المختبر والمريض غير حقيقيين.</span><span>صفحة ${i + 1} من ${pg.length}</span></div>
</div>`);
    return { pages, printed: { collected, reported }, rtl: true };
  }
};

// ------------------------------------------------------------------ T9 (holdout, English: Previous column BEFORE Current, bracketed flags)
const T9 = {
  css: `
  .page { font-family: Verdana, Geneva, sans-serif; font-size: 11.5px; padding: 30px 42px; }
  .hd { display: flex; align-items: center; gap: 14px; } .mk { width: 46px; height: 46px; background: #2f6f4f; color: #fff; font-weight: bold; font-size: 20px; display: flex; align-items: center; justify-content: center; transform: rotate(45deg); }
  .mk span { transform: rotate(-45deg); } .lab { font-size: 21px; font-weight: bold; color: #2f6f4f; } .sub { color: #555; font-size: 10.5px; }
  .meta { margin: 14px 0 10px; display: flex; gap: 0; border: 1px solid #2f6f4f; } .meta div { flex: 1; padding: 6px 9px; border-right: 1px solid #2f6f4f; line-height: 1.55; } .meta div:last-child { border-right: none; }
  .meta i { font-style: normal; color: #2f6f4f; font-size: 9.5px; display: block; }
  table.res { width: 100%; margin-top: 6px; } .res th { background: #2f6f4f; color: #fff; text-align: left; padding: 5px 6px; font-weight: normal; font-size: 10.5px; }
  .res td { padding: 6px; border-bottom: 1px solid #cfe0d6; } .res td.p { color: #666; } .res td.v { font-weight: bold; }
  .res td.v b { color: #a40000; margin-left: 5px; }
  .res tr.sec td { font-weight: bold; color: #2f6f4f; border-bottom: 2px solid #2f6f4f; padding-top: 12px; font-size: 12.5px; }
  .ft { position: absolute; left: 42px; right: 42px; bottom: 22px; font-size: 9.5px; color: #666; display: flex; justify-content: space-between; }
  `,
  render(r) {
    const lab = LABS[r.lab], p = PATIENTS[r.patient];
    const collected = `${fmtDate(r.collected.date, 'dmon')}, ${r.collected.time}`;
    const reported = `${fmtDate(r.reported.date, 'dmon')}, ${r.reported.time}`;
    const pg = paginate(r);
    const pages = pg.map((rows, i) => `
<div class="page">
  <div class="hd"><div class="mk"><span>A</span></div><div><div class="lab">${esc(lab.name)}</div><div class="sub">${esc(lab.address)} · Phone ${esc(lab.phone)}</div></div></div>
  <div class="meta">
    <div><i>PATIENT</i><b>${esc(p.name)}</b><br>${sexEn(p.sex)}, born ${fmtDate(p.dob, 'dmon')}</div>
    <div><i>REQUEST</i>${esc(r.accession)}<br>${esc(r.doctor)}</div>
    <div><i>COLLECTED</i>${collected}<br><i>AUTHORISED</i>${reported}</div>
  </div>
  <table class="res"><tr><th style="width:32%">Test</th><th>Last result<br>${fmtDate(r.previousDate, 'dmon')}</th><th>This result</th><th>Units</th><th>Expected range</th></tr>
  ${blocks(rows).map((b) => `<tr class="sec"><td colspan="5">${esc(b.sec.title)}${b.cont ? ' (continued)' : ''}</td></tr>` +
    b.rows.map((x) => `<tr><td>${esc(x.label)}</td><td class="p">${x.prev ? esc(x.prev.value) + (x.prev.fk ? ' ' + esc(FLAGS.T9[x.prev.fk]) : '') : '..'}</td><td class="v">${esc(x.value)}${x.fk ? `<b>${esc(FLAGS.T9[x.fk])}</b>` : ''}</td><td>${esc(x.unit)}</td><td>${esc(x.ref)}</td></tr>`).join('')).join('')}
  </table>
  ${i === pg.length - 1 ? '<div style="margin-top:20px;font-size:10.5px">Results authorised by Dr. Omar Example, Consultant Pathologist (fictional).</div>' : ''}
  <div class="ft"><span>Synthetic sample: invented lab and patient, for software testing only.</span><span>Sheet ${i + 1} of ${pg.length}</span></div>
</div>`);
    return { pages, printed: { collected, reported }, rtl: false };
  }
};

// ------------------------------------------------------------------ T10 (holdout, French: two side-by-side result panels)
const T10 = {
  css: `
  .page { font-family: Calibri, Candara, 'Segoe UI', sans-serif; font-size: 12.5px; padding: 34px 40px; }
  .hd { display: flex; justify-content: space-between; border-bottom: 3px solid #7a5c00; padding-bottom: 8px; }
  .lab { font-size: 22px; font-weight: bold; color: #7a5c00; } .sub { font-size: 11px; color: #555; }
  .pt { display: flex; justify-content: space-between; margin: 12px 0 14px; line-height: 1.6; } .pt .box { border-left: 4px solid #7a5c00; padding-left: 10px; }
  .cols { display: flex; gap: 18px; align-items: flex-start; } .col { flex: 1; }
  table.res { width: 100%; } .res th { text-align: left; font-size: 10.5px; color: #7a5c00; border-bottom: 1px solid #7a5c00; padding: 3px 4px; font-weight: normal; }
  .res td { padding: 4px; border-bottom: 1px solid #eee2c0; vertical-align: top; } .res td.v { font-weight: bold; text-align: right; white-space: nowrap; }
  .res td.f { font-weight: bold; color: #a00; width: 16px; } .res td.r { font-size: 11px; color: #333; white-space: nowrap; }
  .res tr.sec td { font-weight: bold; background: #f6eed5; color: #5c4500; padding: 4px 6px; }
  .ft { position: absolute; left: 40px; right: 40px; bottom: 24px; font-size: 10px; color: #666; text-align: center; border-top: 1px solid #ccc; padding-top: 5px; }
  `,
  render(r) {
    const lab = LABS[r.lab], p = PATIENTS[r.patient];
    const collected = `${fmtDate(r.collected.date, 'dmy')} ${r.collected.time}`;
    const reported = `${fmtDate(r.reported.date, 'dmy')} ${r.reported.time}`;
    const pg = paginate(r);
    const table = (bs) => `<table class="res"><tr><th style="width:40%">Examen</th><th style="text-align:right">Résultat</th><th></th><th>Unité</th><th>Valeurs usuelles</th></tr>
    ${bs.map((b) => `<tr class="sec"><td colspan="5">${esc(b.sec.title)}${b.cont ? ' (suite)' : ''}</td></tr>` +
      b.rows.map((x) => `<tr><td>${esc(x.label)}</td><td class="v">${esc(x.value)}</td><td class="f">${esc(x.fk ? FLAGS.T10[x.fk] : '')}</td><td>${esc(x.unit)}</td><td class="r">${esc(x.ref)}</td></tr>`).join('')).join('')}</table>`;
    const pages = pg.map((rows, i) => {
      const bs = blocks(rows);
      const half = Math.ceil(bs.length / 2);
      return `
<div class="page">
  <div class="hd"><div><div class="lab">${esc(lab.name)}</div><div class="sub">${esc(lab.address)} · ${esc(lab.phone)}</div></div><div class="sub" style="text-align:right">BILAN BIOLOGIQUE<br>Réf. ${esc(r.accession)}</div></div>
  <div class="pt"><div class="box"><b>${esc(p.nameFr)}</b><br>${sexFr(p.sex)} · né(e) le ${fmtDate(p.dob, 'dmy')}<br>Prescripteur : ${esc(r.doctor)}</div>
  <div>Prélèvement : ${collected}<br>Validation : ${reported}</div></div>
  <div class="cols"><div class="col">${table(bs.slice(0, half))}</div><div class="col">${table(bs.slice(half))}</div></div>
  ${i === pg.length - 1 ? '<div style="margin-top:26px">Biologiste : Dr Claire Exemple (fictive)</div>' : ''}
  <div class="ft">Compte rendu synthétique - laboratoire et patient fictifs - page ${i + 1}/${pg.length}</div>
</div>`;
    });
    return { pages, printed: { collected, reported }, rtl: false };
  }
};

// ------------------------------------------------------------------ T11 (holdout, Arabic: Arabic-name column beside the English-name column,
// range before result, Previous then Current at the far side, dotted dates, centred rule section titles)
const T11 = {
  css: `
  .page { font-family: 'Simplified Arabic', 'Arabic Typesetting', 'Times New Roman', serif; font-size: 15px; padding: 30px 40px; }
  .top { display: flex; justify-content: space-between; align-items: center; }
  .top .ar { font-size: 25px; font-weight: bold; color: #7a1f3d; } .top .en { font-family: 'Trebuchet MS', sans-serif; font-size: 13px; color: #7a1f3d; text-align: left; line-height: 1.5; }
  .pill { margin: 10px auto 6px; width: 300px; text-align: center; border: 2px solid #7a1f3d; border-radius: 22px; padding: 3px 0; font-size: 19px; font-weight: bold; color: #7a1f3d; }
  .addr { text-align: center; font-size: 13px; color: #444; }
  .pt { width: 100%; margin: 12px 0 8px; } .pt td { padding: 3px 6px; font-size: 14px; } .pt td.k { color: #7a1f3d; white-space: nowrap; width: 1%; }
  .pt td.d { border-bottom: 1px dotted #7a1f3d; }
  .st { display: flex; align-items: center; gap: 10px; margin: 12px 0 2px; color: #7a1f3d; font-weight: bold; font-size: 16px; }
  .st::before, .st::after { content: ''; flex: 1; border-top: 1px solid #7a1f3d; }
  .st .e { font-family: 'Trebuchet MS', sans-serif; font-size: 11px; font-weight: normal; }
  table.res { width: 100%; } .res th { font-size: 13px; color: #fff; background: #7a1f3d; padding: 4px 5px; text-align: center; font-weight: normal; }
  .res th .e { display: block; font-family: 'Trebuchet MS', sans-serif; font-size: 9.5px; opacity: .9; }
  .res td { padding: 4px 5px; text-align: center; font-family: 'Trebuchet MS', sans-serif; font-size: 12px; border-bottom: 1px solid #ead7de; }
  .res td.ar { text-align: right; font-family: 'Simplified Arabic', 'Times New Roman', serif; font-size: 14px; }
  .res td.en { text-align: left; } .res td.p { color: #666; } .res td.v { font-weight: bold; font-size: 13px; }
  .res td.f { color: #b00; font-weight: bold; font-family: 'Simplified Arabic', 'Times New Roman', serif; font-size: 14px; }
  .sig { margin-top: 18px; display: flex; justify-content: space-between; font-size: 14px; }
  .ft { position: absolute; left: 40px; right: 40px; bottom: 22px; font-size: 12px; color: #666; display: flex; justify-content: space-between; border-top: 1px dotted #999; padding-top: 4px; }
  `,
  render(r) {
    const lab = LABS[r.lab], p = PATIENTS[r.patient];
    const collected = `${fmtDate(r.collected.date, 'dot')} - ${r.collected.time}`;
    const reported = `${fmtDate(r.reported.date, 'dot')} - ${r.reported.time}`;
    const L = (s) => `<span class="ltr">${esc(s)}</span>`;
    const pg = paginate(r);
    const pages = pg.map((rows, i) => `
<div class="page">
  <div class="top"><div class="ar">${esc(lab.nameAr)}</div><div class="en ltr">${esc(lab.name)}<br>Tel. ${esc(lab.phone)}</div></div>
  <div class="addr">${esc(lab.address)}</div>
  <div class="pill">نتائج التحاليل المخبرية</div>
  <table class="pt">
    <tr><td class="k">اسم المريض:</td><td class="d"><b>${esc(p.nameAr)}</b> - ${L(p.name)}</td><td class="k">الجنس:</td><td class="d">${sexAr(p.sex)}</td><td class="k">تاريخ الميلاد:</td><td class="d">${L(fmtDate(p.dob, 'dot'))}</td></tr>
    <tr><td class="k">رقم العينة:</td><td class="d">${L(r.accession)}</td><td class="k">أخذ العينة:</td><td class="d" colspan="3">${L(collected)}</td></tr>
    <tr><td class="k">الطبيب المحوّل:</td><td class="d">${esc(r.doctor)}</td><td class="k">صدور النتائج:</td><td class="d" colspan="3">${L(reported)}</td></tr>
  </table>
  ${blocks(rows).map((b) => `<div class="st"><span>${esc(b.sec.title)}${b.cont ? ' (تتمة)' : ''} <span class="e ltr">${esc(b.sec.titleEn)}</span></span></div>
  <table class="res"><tr><th style="width:20%">التحليل</th><th style="width:22%">Test<span class="e">بالإنكليزية</span></th><th>القيمة المرجعية<span class="e">Ref. values</span></th><th>الوحدة<span class="e">Unit</span></th><th>السابقة<span class="e">${fmtDate(r.previousDate, 'dot')}</span></th><th>الحالية<span class="e">${fmtDate(r.collected.date, 'dot')}</span></th><th>الدلالة</th></tr>
  ${b.rows.map((x) => `<tr><td class="ar">${esc(x.alt)}</td><td class="en">${L(x.label)}</td><td>${L(x.ref)}</td><td>${L(x.unit)}</td><td class="p">${x.prev ? L(x.prev.value) + (x.prev.fk ? ' <span style="color:#b00">' + esc(FLAGS.T11[x.prev.fk]) + '</span>' : '') : '---'}</td><td class="v">${L(x.value)}</td><td class="f">${x.fk ? esc(FLAGS.T11[x.fk]) : ''}</td></tr>`).join('')}
  </table>`).join('')}
  ${i === pg.length - 1 ? '<div class="sig"><span>أخصائي المختبر: د. هالة مثال (اسم مختلق)</span><span>الختم والتوقيع</span></div>' : ''}
  <div class="ft"><span>تقرير مختلق لاختبار البرمجيات. لا يمثل مختبراً أو مريضاً حقيقياً.</span><span>${L(`${i + 1} / ${pg.length}`)}</span></div>
</div>`);
    return { pages, printed: { collected, reported }, rtl: true };
  }
};

// ------------------------------------------------------------------ T12 (holdout, English: units inside the result cell,
// worded remark column, "Up to" / "Above" ranges, numbered section headings, weekday dates)
const T12 = {
  css: `
  .page { font-family: 'Book Antiqua', 'Palatino Linotype', Palatino, serif; font-size: 12.5px; padding: 36px 46px; }
  .hd { display: flex; justify-content: space-between; align-items: stretch; }
  .stamp { border: 3px double #33415c; padding: 8px 14px; font-size: 17px; letter-spacing: 3px; color: #33415c; display: flex; align-items: center; }
  .labb { text-align: right; } .lab { font-size: 21px; color: #33415c; font-weight: bold; } .sub { font-size: 11px; color: #555; font-style: italic; }
  table.pt { width: 100%; margin: 14px 0 6px; border: 1px solid #9aa5b8; } .pt td { padding: 4px 8px; border: 1px solid #c9d0dc; }
  .pt td.k { background: #e9edf3; color: #33415c; width: 95px; font-size: 11.5px; }
  .h2 { margin: 16px 0 4px; font-size: 13px; letter-spacing: 1.5px; color: #33415c; text-transform: uppercase; }
  .h2 .n { display: inline-block; width: 20px; height: 20px; line-height: 20px; text-align: center; background: #33415c; color: #fff; border-radius: 50%; margin-right: 8px; letter-spacing: 0; font-size: 11px; }
  table.res { width: 100%; } .res th { text-align: left; font-weight: normal; font-style: italic; color: #555; padding: 3px 8px; font-size: 11.5px; border-bottom: 1px solid #33415c; }
  .res td { padding: 5px 8px; } .res tr:nth-child(odd) td { background: #f3f5f8; }
  .res td.v { font-weight: bold; white-space: nowrap; } .res td.v .u { font-weight: normal; color: #333; }
  .res td.f { font-style: italic; color: #8a1010; font-weight: bold; }
  .cm { margin-top: 16px; font-size: 11.5px; border-top: 1px solid #9aa5b8; padding-top: 6px; }
  .ft { position: absolute; left: 46px; right: 46px; bottom: 26px; font-size: 10px; color: #666; display: flex; justify-content: space-between; }
  `,
  render(r) {
    const lab = LABS[r.lab], p = PATIENTS[r.patient];
    const collected = `${fmtDate(r.collected.date, 'wdmon')} ${r.collected.time}`;
    const reported = `${fmtDate(r.reported.date, 'wdmon')} ${r.reported.time}`;
    const pg = paginate(r);
    const pages = pg.map((rows, i) => `
<div class="page">
  <div class="hd"><div class="stamp">PATHOLOGY RESULTS</div>
  <div class="labb"><div class="lab">${esc(lab.name)}</div><div class="sub">${esc(lab.address)}</div><div class="sub">Telephone ${esc(lab.phone)}</div></div></div>
  <table class="pt">
    <tr><td class="k">Name</td><td><b>${esc(`${p.name.split(' ').slice(-1)[0].toUpperCase()}, ${p.name.split(' ')[0]}`)}</b></td><td class="k">Ref.</td><td>${esc(r.accession)}</td></tr>
    <tr><td class="k">Born</td><td>${fmtDate(p.dob, 'wdmon').slice(4)} · ${sexEn(p.sex)}</td><td class="k">Sample date</td><td>${collected}</td></tr>
    <tr><td class="k">Requested by</td><td>${esc(r.doctor)}</td><td class="k">Issued</td><td>${reported}</td></tr>
  </table>
  ${blocks(rows).map((b) => `<div class="h2"><span class="n">${r.sections.indexOf(b.sec) + 1}</span>${esc(b.sec.title)}${b.cont ? ' (cont.)' : ''}</div>
  <table class="res"><tr><th style="width:38%">Analyte</th><th style="width:24%">Outcome</th><th style="width:20%">Normal values</th><th>Comment</th></tr>
  ${b.rows.map((x) => `<tr><td>${esc(x.label)}</td><td class="v">${esc(x.value)}${x.unit ? ` <span class="u">${esc(x.unit)}</span>` : ''}</td><td>${esc(x.ref)}</td><td class="f">${esc(x.fk ? FLAGS.T12[x.fk] : '')}</td></tr>`).join('')}
  </table>`).join('')}
  ${i === pg.length - 1 ? (r.comments || []).map((c) => `<div class="cm">Note: ${esc(c.text)}</div>`).join('') : ''}
  ${i === pg.length - 1 ? '<div style="margin-top:18px;font-style:italic">Reviewed and released by Dr. Samir Example, Pathologist (fictional)</div>' : ''}
  <div class="ft"><span>Synthetic document for software testing. Invented laboratory and patient.</span><span>p. ${i + 1} of ${pg.length}</span></div>
</div>`);
    return { pages, printed: { collected, reported }, rtl: false };
  }
};

// ------------------------------------------------------------------ T13 (holdout, French: a two-sheet cumulative report squeezed onto one
// page; condensed type, bracketed ranges, arrows beside the value, Previous column with its date at the far right, black tab section titles)
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const frLong = (iso) => { const [y, m, d] = iso.split('-'); return `${Number(d)} ${MOIS[Number(m) - 1]} ${y}`; };
const T13 = {
  css: `
  .page { font-family: 'Arial Narrow', Arial, sans-serif; font-stretch: condensed; font-size: 13px; padding: 26px 32px; letter-spacing: -0.1px; }
  .hd { display: flex; justify-content: space-between; align-items: flex-start; }
  .pt { line-height: 1.5; font-size: 12px; } .pt .k { display: inline-block; width: 140px; color: #444; }
  .labb { text-align: right; border-right: 5px solid #0b6e4f; padding-right: 8px; } .lab { font-size: 17px; font-weight: bold; color: #0b6e4f; } .sub { font-size: 9.5px; color: #555; }
  .sheet { margin-top: 14px; border: 1px solid #777; padding: 4px 8px 6px; }
  .sh { display: flex; justify-content: space-between; font-size: 9px; color: #666; border-bottom: 1px dashed #999; padding-bottom: 2px; margin-bottom: 3px; }
  table.res { width: 100%; } .res th { font-size: 11px; font-weight: normal; color: #333; text-align: left; padding: 3px 4px; background: #eee; }
  .res td { padding: 5px 4px; border-bottom: 1px dotted #bbb; } .res td.v { font-weight: bold; white-space: nowrap; } .res td.v b { color: #a00; margin-left: 3px; }
  .res td.b { white-space: nowrap; color: #222; } .res td.p { color: #555; white-space: nowrap; border-left: 1px solid #999; }
  .res tr.sec td { border-bottom: none; padding: 6px 0 1px; } .res tr.sec span { background: #111; color: #fff; padding: 1px 7px; font-weight: bold; font-size: 10px; letter-spacing: .6px; }
  .val { margin-top: 10px; font-size: 10px; } .ft { position: absolute; left: 30px; right: 30px; bottom: 16px; font-size: 8.5px; color: #777; text-align: center; }
  `,
  render(r) {
    const lab = LABS[r.lab], p = PATIENTS[r.patient];
    const collected = `${frLong(r.collected.date)}, ${r.collected.time}`;
    const reported = `${frLong(r.reported.date)}, ${r.reported.time}`;
    const prevD = fmtDate(r.previousDate, 'dmy');
    const sheet = (bs, n, of) => `<div class="sheet"><div class="sh"><span>${esc(p.nameFr)} · Enregistrement ${esc(r.accession)}${n > 1 ? ' · suite' : ''}</span><span>Feuillet ${n}/${of}</span></div>
  <table class="res"><tr><th style="width:34%">Paramètre</th><th>Ce jour</th><th>Bornes</th><th>U.</th><th>Précédent ${prevD}</th></tr>
  ${bs.map((b) => `<tr class="sec"><td colspan="5"><span>${esc(b.sec.title.toUpperCase())}</span></td></tr>` +
    b.rows.map((x) => `<tr><td>${esc(x.label)}</td><td class="v">${esc(x.value)}${x.fk ? `<b>${esc(FLAGS.T13[x.fk])}</b>` : ''}</td><td class="b">${esc(x.ref)}</td><td>${esc(x.unit)}</td><td class="p">${x.prev ? esc(x.prev.value) + (x.prev.fk ? ' ' + esc(FLAGS.T13[x.prev.fk]) : '') : '/'}</td></tr>`).join('')).join('')}
  </table></div>`;
    const pg = paginate(r);
    const pages = pg.map((rows) => {
      const bs = blocks(rows), half = Math.ceil(bs.length / 2);
      return `
<div class="page">
  <div class="hd"><div class="pt"><b style="font-size:13px">${esc(p.nameFr)}</b><br><span class="k">Date de naissance</span>${fmtDate(p.dob, 'dmy')} · ${sexFr(p.sex)}<br>
  <span class="k">N° d'enregistrement</span>${esc(r.accession)}<br><span class="k">Échantillon recueilli le</span>${collected}<br><span class="k">Résultats validés le</span>${reported}<br><span class="k">Médecin demandeur</span>${esc(r.doctor)}</div>
  <div class="labb"><div class="lab">${esc(lab.name)}</div><div class="sub">${esc(lab.address)}</div><div class="sub">Standard ${esc(lab.phone)}</div><div class="sub" style="margin-top:4px;font-weight:bold;color:#0b6e4f">RÉSULTATS CUMULÉS</div></div></div>
  ${sheet(bs.slice(0, half), 1, 2)}
  ${sheet(bs.slice(half), 2, 2)}
  <div class="val">Validation biologique : Dr Nadia Exemple (fictive)</div>
  <div class="ft">Compte rendu fictif, établi pour tester un logiciel. Aucun laboratoire ni patient réel.</div>
</div>`;
    });
    return { pages, printed: { collected, reported }, rtl: false };
  }
};

// ------------------------------------------------------------------ T14 (holdout, English: one bordered box per test panel, the reference
// range printed under the value on a second line, status words HI / LO, month-first dates, serif type)
const T14 = {
  css: `
  .page { font-family: Cambria, Georgia, serif; font-size: 12.5px; padding: 34px 44px; }
  .hd { text-align: center; } .lab { font-size: 23px; letter-spacing: 1px; color: #5b2a86; } .sub { font-size: 11px; color: #555; }
  .rule { height: 4px; border-top: 2px solid #5b2a86; border-bottom: 1px solid #5b2a86; margin: 8px 0 10px; }
  .pt { display: grid; grid-template-columns: 1.3fr 1fr 1fr; gap: 2px 16px; font-size: 12px; line-height: 1.5; } .pt span { color: #5b2a86; font-variant: small-caps; margin-right: 6px; }
  .panel { border: 1.5px solid #5b2a86; border-radius: 4px; margin-top: 14px; padding: 0 10px 4px; position: relative; }
  .panel .pn { position: relative; top: -9px; display: inline-block; background: #fff; padding: 0 6px; font-weight: bold; color: #5b2a86; font-size: 12.5px; }
  .row { display: flex; align-items: flex-start; padding: 4px 0; border-top: 1px solid #e6def0; } .row:first-of-type { border-top: none; }
  .row .n { width: 46%; } .row .v { width: 34%; } .row .v b { font-size: 13.5px; } .row .v .rr { display: block; font-size: 10.5px; color: #666; font-style: italic; }
  .row .s { width: 20%; text-align: right; font-weight: bold; color: #a3001b; letter-spacing: 1px; }
  .sig { margin-top: 22px; font-style: italic; } .ft { position: absolute; left: 44px; right: 44px; bottom: 24px; font-size: 10px; color: #777; display: flex; justify-content: space-between; }
  `,
  render(r) {
    const lab = LABS[r.lab], p = PATIENTS[r.patient];
    const us = (iso) => { const [y, m, d] = iso.split('-'); return `${MON[Number(m) - 1]} ${Number(d)}, ${y}`; };
    const collected = `${us(r.collected.date)} ${r.collected.time}`;
    const reported = `${us(r.reported.date)} ${r.reported.time}`;
    const pg = paginate(r);
    const pages = pg.map((rows, i) => `
<div class="page">
  <div class="hd"><div class="lab">${esc(lab.name)}</div><div class="sub">${esc(lab.address)} &nbsp;|&nbsp; ${esc(lab.phone)}</div></div>
  <div class="rule"></div>
  <div class="pt"><div><span>Client</span><b>${esc(p.name)}</b></div><div><span>Visit no.</span>${esc(r.accession)}</div><div><span>Obtained</span>${collected}</div>
  <div><span>DOB / gender</span>${us(p.dob)} / ${sexEn(p.sex)}</div><div><span>Clinician</span>${esc(r.doctor)}</div><div><span>Finalised</span>${reported}</div></div>
  ${blocks(rows).map((b) => `<div class="panel"><div class="pn">${esc(b.sec.title)}${b.cont ? ' (contd.)' : ''}</div>
  ${b.rows.map((x) => `<div class="row"><div class="n">${esc(x.label)}</div><div class="v"><b>${esc(x.value)}</b> ${esc(x.unit)}<span class="rr">${esc(x.ref)}</span></div><div class="s">${esc(x.fk ? FLAGS.T14[x.fk] : '')}</div></div>`).join('')}
  </div>`).join('')}
  ${i === pg.length - 1 ? '<div class="sig">Verified by Dr. Leila Example, Laboratory Physician (fictional)</div>' : ''}
  <div class="ft"><span>Invented report for software testing; the laboratory and client do not exist.</span><span>Leaf ${i + 1} of ${pg.length}</span></div>
</div>`);
    return { pages, printed: { collected, reported }, rtl: false };
  }
};

export const TEMPLATES = { T1, T2, T3, T4, T5, T6, T7, T8, T9, T10, T11, T12, T13, T14 };
