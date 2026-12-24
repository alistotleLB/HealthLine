// Changes from the audit of 1.4.0 that only show in the running app: the method and sample on Review, the
// "Same report / Different reports" question, a method change on History, and leaving Add by hand with typed values.
// Invented reports, printed to PDF by the app's own browser and read by the real reader. Screenshots go to .test-data/.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { dropFiles, launch, settleForScreenshot, setContentSize } from './helpers'

const OUT = resolve(__dirname, '../../.test-data/audit-shots')
const DOCS = resolve(__dirname, '../../.test-data/audit-pdf')

interface Printed {
  accession: string
  collected: string
  amended?: boolean
  method: string
  tsh: string
}
const html = (r: Printed): string => `<!doctype html><meta charset="utf-8"><style>
body{font:12px Arial;margin:40px} h1{font-size:18px;margin:0} table{border-collapse:collapse;margin-top:24px;width:100%}
th,td{text-align:left;padding:5px 6px;vertical-align:top} th{border-bottom:1px solid #000} small{font-size:10px}</style>
<h1>Cedar Test Laboratory</h1><p>${r.amended ? '<b>AMENDED REPORT</b>' : ''}</p>
<p>Patient: Rami Haddad</p><p>Date of birth: 12/03/1984</p><p>Accession No: ${r.accession}</p><p>Collected: ${r.collected}</p>
<table><tr><th>Test</th><th>Result</th><th>Unit</th><th>Reference range</th></tr>
<tr><td>TSH<br><small>Method: ${r.method}</small></td><td>${r.tsh}</td><td>mIU/L</td><td>0.40 - 4.00</td></tr>
<tr><td>Ferritin<br><small>Specimen: Serum</small></td><td>88</td><td>ng/mL</td><td>30 - 400</td></tr>
<tr><td>Hemoglobin</td><td>14.2</td><td>g/dL</td><td>13.0 - 17.0</td></tr></table>`

/** Prints the invented report to a real PDF in a window that is never shown. */
async function pdf(app: ElectronApplication, name: string, r: Printed): Promise<string> {
  const b64 = await app.evaluate(async ({ BrowserWindow }, page) => {
    const w = new BrowserWindow({ show: false })
    await w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`)
    const out = await w.webContents.printToPDF({})
    w.destroy()
    return out.toString('base64')
  }, html(r))
  mkdirSync(DOCS, { recursive: true })
  const path = join(DOCS, name)
  writeFileSync(path, Buffer.from(b64, 'base64'))
  return path
}

async function importReport(page: Page, path: string): Promise<string> {
  const waiting = (): Promise<string[]> =>
    page.evaluate(async () => {
      const latest = await window.healthline.home.latest((await window.healthline.profiles.getActive())!.id)
      return (latest.kind === 'report' ? latest.view.pending : latest.pending).map((r) => r.id)
    })
  const before = await waiting()
  await dropFiles(page, [path])
  const done = page.getByRole('dialog', { name: 'Import finished' })
  await expect(done).toBeVisible({ timeout: 90_000 })
  const id = (await waiting()).find((x) => !before.includes(x)) ?? ''
  await done.getByRole('button', { name: /^(Done|Close)$/ }).first().click()
  return id
}

test('audit 1.4.0: method and sample, same report or not, and leaving Add by hand', async () => {
  test.setTimeout(180_000)
  mkdirSync(OUT, { recursive: true })
  const { app, page, errors } = await launch('audit-1-4-0')
  const shot = async (name: string): Promise<void> => {
    await settleForScreenshot(app, page)
    await page.screenshot({ path: join(OUT, `${name}.png`) })
  }
  try {
    await setContentSize(app, 1440, 1000)
    const profileId = await page.evaluate(async () => {
      const p = await window.healthline.profiles.create({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
      await window.healthline.profiles.setActive(p.id)
      return p.id
    })
    await page.reload()
    await page.waitForLoadState('domcontentloaded')

    // The first report: its method and sample are read from the page.
    const first = await importReport(page, await pdf(app, 'cedar-1.pdf', { accession: 'CT-20412', collected: '14/02/2025', method: 'ECLIA', tsh: '2.10' }))
    expect(first).not.toBe('')
    const rows = await page.evaluate(async (id) => (await window.healthline.review.get(id)).rows.map((r) => [r.reportedName, r.method ?? null, r.specimen ?? null]), first)
    expect(rows).toEqual([['TSH', 'ECLIA', null], ['Ferritin', null, 'Serum'], ['Hemoglobin', null, null]])
    await page.evaluate((id) => (window.location.hash = `#/review/${id}`), first)
    await expect(page.getByRole('button', { name: 'Method: ECLIA' })).toBeVisible()
    await shot('review-method')
    await page.getByRole('button', { name: 'Sample: Serum' }).click()
    await shot('review-method-edit')
    await page.getByRole('textbox', { name: 'Method' }).fill('CLIA')
    await page.getByRole('textbox', { name: 'Method' }).press('Enter')
    await expect(page.getByRole('button', { name: 'Method: CLIA · Sample: Serum' })).toBeVisible()
    // A row without either offers to add them once it is selected.
    await page.locator('table.review-table tbody tr').filter({ hasText: 'Hemoglobin' }).locator('[data-field="value"]').click()
    await expect(page.getByRole('button', { name: 'Add method or sample' })).toHaveCount(1)
    await shot('review-add-method')
    await page.evaluate(async (id) => {
      const v = await window.healthline.review.get(id)
      await window.healthline.review.accept(id, v.rows.map((r) => r.resultId))
      await window.healthline.review.confirm(id, { patientConfirmed: true })
    }, first)

    // An amended report with the same number but another collection date: Review asks, and confirming waits for it.
    const second = await importReport(page, await pdf(app, 'cedar-2.pdf', { accession: 'CT-20412', collected: '20/02/2025', amended: true, method: 'CMIA', tsh: '3.40' }))
    await page.evaluate((id) => (window.location.hash = `#/review/${id}`), second)
    const ask = page.getByRole('group', { name: 'Same report?' })
    await expect(ask).toBeVisible()
    await shot('review-same-report')
    await setContentSize(app, 900, 900)
    await shot('review-same-report-narrow')
    await setContentSize(app, 1440, 1000)
    await ask.getByRole('button', { name: 'Different reports' }).click()
    await expect(ask).toHaveCount(0)
    await page.evaluate(async (id) => {
      const v = await window.healthline.review.get(id)
      await window.healthline.review.accept(id, v.rows.map((r) => r.resultId))
      await window.healthline.review.confirm(id, { patientConfirmed: true })
    }, second)

    // Both are kept, and the known change of method starts a new group on History.
    const tsh = await page.evaluate((pid) => window.healthline.history.test(pid, 'tsh'), profileId)
    expect(tsh.points.map((p) => [p.method, p.segment])).toEqual([['ECLIA', 0], ['CMIA', 1]])
    await page.evaluate(() => (window.location.hash = '#/history/tsh'))
    await expect(page.getByRole('heading', { name: 'TSH' }).first()).toBeVisible()
    await shot('history-method-change')

    // Leaving Add by hand with typed values asks first.
    await page.evaluate(() => (window.location.hash = '#/manual'))
    const value = page.locator('main input[type="text"], main input:not([type])').first()
    await value.fill('Cedar Test Laboratory')
    await shot('manual-typed')
    const leave = page.getByRole('dialog', { name: 'Leave without saving?' })
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(leave).toBeVisible()
    await leave.getByRole('button', { name: 'Keep typing' }).click()
    await expect(value).toHaveValue('Cedar Test Laboratory')
    // Closing the window with typed values asks the same question; "Keep typing" keeps the window and the text.
    const closeWindow = (): Promise<void> => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await closeWindow()
    await expect(leave).toBeVisible()
    await shot('manual-close')
    await leave.getByRole('button', { name: 'Keep typing' }).click()
    await expect(value).toHaveValue('Cedar Test Laboratory')
    await page.getByRole('banner').getByRole('button', { name: 'Timeline' }).or(page.getByRole('banner').getByRole('link', { name: 'Timeline' })).click()
    await expect(leave).toBeVisible()
    await shot('manual-leave')
    await leave.getByRole('button', { name: 'Leave and discard' }).click()
    await expect(page.locator('main h1')).toContainText('Timeline')
    await page.evaluate(() => (window.location.hash = '#/visit'))
    await expect(page.locator('main h1')).toBeVisible()
    await page.waitForTimeout(600)
    await shot('visit')
    // Nothing typed: the window closes at once.
    const closed = page.waitForEvent('close', { timeout: 2500 })
    await closeWindow().catch(() => undefined)
    await closed
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})
