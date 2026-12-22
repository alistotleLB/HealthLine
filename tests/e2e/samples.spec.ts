import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { dropFiles, launch, openDemo, setContentSize, settleForScreenshot, type Launched } from './helpers'

// N-033: a semen analysis and a urine analysis are told apart from blood tests at import. Both reports are invented,
// printed to PDF inside the test and imported through the real Import flow into the invented demo profile; their
// rows must land on semen and urine tests (never blood ones) and each report says what it is.
// Screenshots go to docs/screenshots/samples-*.png.
const ROOT = resolve(__dirname, '../..')
const SHOTS = resolve(ROOT, 'docs/screenshots')

let L: Launched
test.beforeEach(async ({}, info) => {
  L = await launch(info.title, { HEALTHLINE_AI_STANDIN: '1' })
})
test.afterEach(async () => {
  await L.app.close()
})

type Row = [label: string, value: string, unit: string, ref: string]
const esc = (s: string): string => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)

/** A one-page invented report in a plain lab layout: title, patient block, then sections of rows. */
function reportHtml(title: string, collected: string, sections: [string, Row[]][]): string {
  const rows = sections
    .map(([sec, rs]) => `<tr class="sec"><td colspan="4">${esc(sec)}</td></tr>` + rs.map(([l, v, u, r]) => `<tr><td>${esc(l)}</td><td class="v">${esc(v)}</td><td>${esc(u)}</td><td>${esc(r)}</td></tr>`).join(''))
    .join('')
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><style>
  @page { size: A4; margin: 0 } body { margin: 0 } .page { font: 12px Arial, sans-serif; padding: 40px 48px }
  .hd { display: flex; justify-content: space-between; border-bottom: 2px solid #234; padding-bottom: 10px }
  .lab { font-size: 22px; font-weight: bold } .doc { font-size: 15px; font-weight: bold }
  .pt td { padding: 3px 6px } table.res { width: 100%; margin-top: 14px } .res th { text-align: left; border-bottom: 1.5px solid #222; padding: 5px 6px }
  .res td { padding: 5px 6px; border-bottom: 1px solid #ddd } .res tr.sec td { background: #e8edf2; font-weight: bold }
  </style></head><body><div class="page">
  <div class="hd"><div class="lab">Cedar Example Laboratory</div><div class="doc">${esc(title)}</div></div>
  <table class="pt"><tr><td>Patient</td><td><b>Karim H.</b></td><td>Collected</td><td>${esc(collected)}</td></tr>
  <tr><td>Date of birth</td><td>14/03/1984</td><td>Sex</td><td>Male</td></tr></table>
  <table class="res"><tr><th style="width:38%">Test</th><th>Result</th><th>Unit</th><th>Reference range</th></tr>${rows}</table>
  <p style="margin-top:22px;font-size:10px;color:#666">Synthetic sample report for software testing. Not a real laboratory or patient.</p>
  </div></body></html>`
}

/** Prints HTML to a PDF with the app's own Electron (a hidden window) and saves it under .test-data/. */
async function printPdf(html: string, name: string): Promise<string> {
  const b64 = await L.app.evaluate(async ({ BrowserWindow }, h) => {
    const w = new BrowserWindow({ show: false })
    await w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(h)}`)
    const pdf = await w.webContents.printToPDF({ printBackground: true, pageSize: 'A4' })
    w.destroy()
    return pdf.toString('base64')
  }, html)
  const dir = resolve(ROOT, '.test-data', 'samples-pdf')
  mkdirSync(dir, { recursive: true })
  const path = resolve(dir, name)
  writeFileSync(path, Buffer.from(b64, 'base64'))
  return path
}

const SEMEN = reportHtml('SEMEN ANALYSIS', '28/11/2026 09:10', [
  ['Macroscopic examination', [['Volume', '3.2', 'mL', '1.4 - 6.0'], ['pH', '7.8', '', '7.2 - 8.0']]],
  [
    'Microscopic examination',
    [
      ['Sperm concentration', '45', 'million/mL', '16 - 200'],
      ['Total sperm count', '144', 'million', '39 - 800'],
      ['Progressive motility', '42', '%', '30 - 100'],
      ['Normal forms', '6', '%', '4 - 100'],
      ['Leukocytes', '0.4', 'million/mL', '0 - 1.0']
    ]
  ]
])
const URINE = reportHtml('URINE ANALYSIS', '30/11/2026 08:40', [
  ['Physical examination', [['Specific gravity', '1.020', '', '1.005 - 1.030']]],
  ['Chemical examination', [['pH', '6.0', '', '5.0 - 8.0'], ['Protein', 'Negative', '', 'Negative'], ['Glucose', 'Negative', '', 'Negative']]],
  ['Microscopic examination', [['Leukocytes', '2', '/HPF', '0 - 5']]]
])

async function shot(page: Page, name: string): Promise<void> {
  await settleForScreenshot(L.app, page)
  await page.screenshot({ path: resolve(SHOTS, `samples-${name}.png`) })
  await L.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
}

async function importAndOpen(page: Page, path: string, file: string): Promise<void> {
  await dropFiles(page, [path])
  const dlg = page.getByRole('dialog', { name: 'Import finished' })
  await expect(dlg).toBeVisible({ timeout: 30_000 })
  await dlg.getByRole('button', { name: `Review ${file}` }).click()
  await expect(page.locator('.review h1')).toContainText('Cedar')
}

/** The test each printed row landed on, from the Review table. */
async function reviewTests(page: Page): Promise<string> {
  return (await page.locator('table.review-table tbody').innerText()).replace(/\s+/g, ' ')
}

test('semen and urine reports are told apart from blood tests', async () => {
  test.setTimeout(180_000)
  const { app, page, errors } = L
  await setContentSize(app, 1440, 1000)
  await openDemo(page)

  // The demo's newest blood report says what it is.
  await expect(page.locator('.masthead-meta')).toContainText('Blood test')
  await shot(page, 'latest-blood')

  const semenPdf = await printPdf(SEMEN, 'semen-analysis.pdf')
  const urinePdf = await printPdf(URINE, 'urine-analysis.pdf')

  // A semen analysis: semen tests, never the blood white-cell count.
  await importAndOpen(page, semenPdf, 'semen-analysis.pdf')
  await expect(page.locator('.review-title .caption')).toContainText('Semen analysis')
  const semen = await reviewTests(page)
  for (const name of ['Semen volume', 'Semen pH', 'Sperm concentration', 'Total sperm number', 'Progressive motility', 'Normal sperm forms', 'Semen white cells'])
    expect(semen).toContain(name)
  expect(semen).not.toMatch(/White blood cells|Urine pH/)
  await shot(page, 'review-semen')
  // Every row reads clear: one click accepts them all.
  const clear = page.getByRole('button', { name: /Accept all clear rows/ })
  await clear.click()
  await expect(clear).toBeDisabled()
  await expect(page.locator('table.review-table').getByRole('button', { name: /^Accept / })).toHaveCount(0)
  await page.getByRole('button', { name: 'Confirm report' }).click()
  await expect(page.locator('.review')).toHaveCount(0)

  // Latest now shows the semen analysis (the newest report), labelled.
  await expect(page.locator('.masthead-meta')).toContainText('Semen analysis')
  await expect(page.locator('table.results')).toContainText('Sperm concentration')
  await shot(page, 'latest-semen')
  await setContentSize(app, 900, 1000)
  await page.waitForTimeout(300)
  await shot(page, 'latest-semen-narrow')
  await setContentSize(app, 1440, 1000)

  // A urine analysis with plain "examination" headings: urine tests only.
  await importAndOpen(page, urinePdf, 'urine-analysis.pdf')
  await expect(page.locator('.review-title .caption')).toContainText('Urine test')
  const urine = await reviewTests(page)
  for (const name of ['Urine specific gravity', 'Urine pH', 'Urine protein', 'Urine glucose', 'Urine white cells']) expect(urine).toContain(name)
  expect(urine).not.toMatch(/Glucose, fasting|Glucose, random|Total protein|White blood cells/)
  await shot(page, 'review-urine')
  await page.getByRole('button', { name: 'Latest results' }).click()

  // The Timeline says which report is which.
  await page.evaluate(() => (window.location.hash = '#/timeline'))
  await expect(page.getByText('Semen analysis · 7 results')).toBeVisible()
  await shot(page, 'timeline')

  // The Documents shelf for lab reports holds urine and semen reports too: "Lab tests", not "Blood tests".
  await page.evaluate(() => (window.location.hash = '#/documents'))
  await expect(page.locator('[data-doc-kind="blood_test"]')).toContainText('Lab tests')
  await shot(page, 'documents')
  expect(errors).toEqual([])
})
