import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import type { ReviewView } from '../../src/shared/types'
import { dropFiles, launch, setContentSize, settleForScreenshot, type Launched } from './helpers'

// Stage 2 end to end against the built app (stand-in AI): a mixed batch with per-file progress and outcomes,
// Review of a photo (straightened page image, outline, AI check state, bulk accept), an amended report that
// supersedes its original, two same-day draws both kept, and manual entry's back end through the api.
// Screenshots go to docs/screenshots/stage2-*.png.
const ROOT = resolve(__dirname, '../..')
const sample = (name: string): string => resolve(ROOT, 'samples/tune', name)
const T03 = sample('t03-qadisha-en-scan-si.pdf')
const T08 = sample('t08-zeitoun-fr-photo.png')
const T11 = sample('t11-qadisha-en-mixed.pdf')
const T12_HEIC = sample('t12-hillside-en-photo-heic.heic')
const T07A = sample('t07a-qadisha-en-original.pdf')
const T07B = sample('t07b-qadisha-en-amended.pdf')
const T09A = sample('t09a-qadisha-en-sameday-am.pdf')
const T09B = sample('t09b-qadisha-en-sameday-pm.pdf')
const NOT_A_REPORT = resolve(ROOT, 'samples/README.md')
const SHOTS = resolve(ROOT, 'docs/screenshots')

let L: Launched
test.beforeEach(async ({}, info) => {
  // The OCR fallback (no key or offline): the stand-in refuses to read pages, as with AI off (N-018).
  const fallback = /printed lines not read|without AI/i.test(info.title)
  L = await launch(info.title, { HEALTHLINE_AI_STANDIN: '1', ...(fallback ? { HEALTHLINE_AI_STANDIN_ROWS: 'off' } : {}) })
  await setContentSize(L.app, 1440, 1000)
})
test.afterEach(async () => {
  await L.app.close()
})

/** Saves a wide and a narrow screenshot of the current screen. */
async function shots(name: string, focus?: Locator): Promise<void> {
  const { app, page } = L
  for (const [w, suffix] of [
    [1440, '1440'],
    [900, 'narrow']
  ] as const) {
    await setContentSize(app, w, 1000)
    await page.waitForTimeout(400)
    if (focus) await focus.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await settleForScreenshot(app, page)
    await page.screenshot({ path: resolve(SHOTS, `stage2-${name}-${suffix}.png`) })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  }
  await setContentSize(app, 1440, 1000)
  await page.waitForTimeout(200)
}

/** Creates the profile through the api and reloads, so drops import straight away. */
async function createProfile(page: Page): Promise<string> {
  const id = await page.evaluate(async () => {
    const p = await window.healthline.profiles.create({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
    await window.healthline.profiles.setActive(p.id)
    return p.id
  })
  await page.reload()
  await page.waitForLoadState('domcontentloaded')
  return id
}

const finished = (page: Page): Locator => page.getByRole('dialog', { name: 'Import finished' })

async function importAndReview(page: Page, path: string, fileName: string): Promise<void> {
  await dropFiles(page, [path])
  await expect(finished(page)).toBeVisible({ timeout: 90_000 })
  await finished(page).getByRole('button', { name: `Review ${fileName}` }).click()
  await expect(page.locator('.review h1')).toBeVisible()
}

async function acceptAll(page: Page): Promise<void> {
  const clear = page.getByRole('button', { name: /Accept all clear rows/ })
  if (await clear.isEnabled()) {
    await clear.click()
    await expect(clear).toBeDisabled()
  }
  const rowAccept = page.locator('table.review-table').getByRole('button', { name: /^Accept / })
  for (let n = await rowAccept.count(); n > 0; n = await rowAccept.count()) {
    await rowAccept.first().click()
    await expect(rowAccept).toHaveCount(n - 1)
  }
}

/** Answers any two-way date with its first reading through the api (Stage 1's e2e covers the date dialog). */
async function answerDates(page: Page): Promise<void> {
  const answered = await page.evaluate(async () => {
    const id = decodeURIComponent(window.location.hash.replace('#/review/', ''))
    const view = await window.healthline.review.get(id)
    let n = 0
    for (const q of view.dateQuestions) {
      if (q.answer || !q.options.length) continue
      await window.healthline.review.answerDate(id, q.field, q.options[0].iso)
      n++
    }
    return n
  })
  if (answered) {
    await page.reload()
    await expect(page.locator('.review h1')).toBeVisible()
  }
}

/** Chooses "Glucose, fasting" for rows printed as plain "Glucose" (no test chosen) and reloads the review. */
async function chooseGlucose(page: Page): Promise<ReviewView> {
  const view = await page.evaluate(async () => {
    const id = decodeURIComponent(window.location.hash.replace('#/review/', ''))
    let v = await window.healthline.review.get(id)
    for (const r of v.rows) {
      if (!r.testId && /glucose/i.test(r.reportedName)) v = await window.healthline.review.correct({ resultId: r.resultId, field: 'test', value: 'glucose-fasting' })
    }
    return v
  })
  await page.reload()
  await expect(page.locator('.review h1')).toBeVisible()
  return view
}

async function acceptAllAndConfirm(page: Page): Promise<void> {
  await answerDates(page)
  await acceptAll(page)
  await page.getByRole('button', { name: 'Confirm report' }).click()
  const patient = page.getByRole('alertdialog', { name: 'Is this report yours?' })
  if (await patient.isVisible().catch(() => false)) await patient.getByRole('button', { name: /confirm report/ }).click()
  await expect(page.locator('.review')).toHaveCount(0)
}

test('Stage 2: batch import with progress, and Review of a photo', async () => {
  test.setTimeout(240_000)
  const { page, errors } = L
  await createProfile(page)

  // A batch of four: scan PDF, photo, mixed PDF and a file that is not a report.
  await dropFiles(page, [T03, T08, T11, NOT_A_REPORT])
  const running = page.getByRole('dialog', { name: 'Importing reports' })
  await expect(running).toBeVisible()
  await expect(running.locator('.import-item')).toHaveCount(4)
  await shots('import-progress')
  await expect(finished(page)).toBeVisible({ timeout: 180_000 })
  const dlg = finished(page)
  await expect(dlg.locator('.import-item[data-state="imported"]')).toHaveCount(3)
  const bad = dlg.locator('.import-item').filter({ hasText: 'README.md' })
  await expect(bad).not.toHaveAttribute('data-state', 'imported')
  await expect(bad).toHaveAttribute('data-state', 'unsupported')
  await expect(bad).toContainText('Not supported')
  await shots('import-finished')

  // Review the photo: the straightened page image with the selected row outlined on it.
  await dlg.getByRole('button', { name: 'Review t08-zeitoun-fr-photo.png' }).click()
  await expect(page.locator('.review h1')).toContainText(/zeitoun/i)
  const img = page.locator('.review-source img')
  await expect(img).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(100)
  const firstValue = page.locator('table.review-table tbody tr').first().locator('[data-field="value"]')
  await firstValue.click()
  const outline = page.locator('.review-source .source-outline')
  await expect(outline).toBeVisible()
  const box = await outline.boundingBox()
  expect(box && box.width > 5 && box.height > 3).toBeTruthy()

  // The AI check state is known (the stand-in model reads the page), and the view says so.
  const view = await page.evaluate(async () => {
    const id = decodeURIComponent(window.location.hash.replace('#/review/', ''))
    return window.healthline.review.get(id)
  })
  expect(view.rows.every((r) => r.reportedName.trim().length > 0)).toBe(true)
  expect(view.pages.some((p) => p.view === 'image')).toBe(true)
  expect(['done', 'not_run', 'failed']).toContain(view.aiCheck.state)
  if (view.aiCheck.state !== 'done') await expect(page.locator('.read-once').first()).toBeVisible()
  await shots('review-image', page.locator('.review-source'))

  // Bulk accept takes only clear rows; rows with an issue still wait to be accepted one by one.
  const flagged = view.rows.filter((r) => r.issues.length > 0 && !r.accepted).length
  const clear = page.getByRole('button', { name: /Accept all clear rows/ })
  if (await clear.isEnabled()) {
    await clear.click()
    await expect(clear).toBeDisabled()
  }
  await expect(page.locator('table.review-table').getByRole('button', { name: /^Accept / })).toHaveCount(flagged)

  expect(errors).toEqual([])
})

test('Stage 2: an iPhone photo (HEIC) imports in the built app', async () => {
  // 1.3.0: the HEIC reader was loaded by a name Node refuses at run time, so every HEIC failed in the app (unit tests
  // resolve it differently and passed).
  test.setTimeout(180_000)
  const { page, errors } = L
  await createProfile(page)
  await dropFiles(page, [T12_HEIC])
  await expect(finished(page)).toBeVisible({ timeout: 150_000 })
  const item = finished(page).locator('.import-item').filter({ hasText: 't12-hillside-en-photo-heic.heic' })
  await expect(item).toHaveAttribute('data-state', 'imported')
  await expect(item).toContainText(/Imported: \d+ results?/)
  expect(errors).toEqual([])
})

test('Stage 2: amended report supersedes, same-day draws are both kept', async () => {
  test.setTimeout(240_000)
  const { page, errors } = L
  const profileId = await createProfile(page)

  // t07a then t07b: Review shows what changed; confirming supersedes the original.
  await importAndReview(page, T07A, 't07a-qadisha-en-original.pdf')
  await acceptAllAndConfirm(page)
  await importAndReview(page, T07B, 't07b-qadisha-en-amended.pdf')
  const amend = page.locator('.review .notice').filter({ has: page.locator('.amend-changes') })
  await expect(amend).toBeVisible()
  await expect(amend).toContainText('Ferritin')
  await expect(amend).toContainText('81')
  await shots('review-amended', amend)
  await acceptAllAndConfirm(page)
  const ferritin = await page.evaluate((pid) => window.healthline.history.test(pid, 'ferritin'), profileId)
  expect(JSON.stringify(ferritin)).toContain('81')
  expect(JSON.stringify(ferritin)).not.toMatch(/"18"/)

  // t09a and t09b: two draws the same day. Their plain "Glucose" row needs a test chosen; then t09b's row is asked
  // about as a possible repeat, which defaults to keep both and never blocks confirming. Both results are kept.
  await importAndReview(page, T09A, 't09a-qadisha-en-sameday-am.pdf')
  await chooseGlucose(page)
  await acceptAllAndConfirm(page)
  await importAndReview(page, T09B, 't09b-qadisha-en-sameday-pm.pdf')
  const dup = await chooseGlucose(page)
  expect(dup.duplicates.length).toBe(1)
  expect(dup.blockers.join(' ')).not.toMatch(/duplicate|repeat|same/i)
  await expect(page.locator('.review .notice').filter({ hasText: /Keep both/ }).first()).toBeVisible()
  await acceptAllAndConfirm(page)
  const glucose = await page.evaluate((pid) => window.healthline.history.test(pid, 'glucose-fasting'), profileId)
  expect(glucose.points.length).toBe(2)

  expect(errors).toEqual([])
})

test('Stage 2: manual entry back end through the api', async () => {
  const { page, errors } = L
  const profileId = await createProfile(page)
  const res = await page.evaluate(async (pid) => {
    const line = (valueText: string) => ({
      profileId: pid, collectedAt: '2026-11-02', labName: null, fasting: null,
      lines: [{ testId: 'glucose-fasting', valueText, unit: 'mg/dL', refText: '70 - 99', markedRight: false }]
    })
    const state = async (valueText: string) => {
      const out = await window.healthline.manual.addReport(line(valueText), true)
      return out.kind === 'checked' ? out.lines[0].state : out.kind
    }
    const ambiguous = await state('6,800')
    const implausible = await state('9600')
    const plain = await state('96')
    const again = await state('96')
    const history = await window.healthline.history.test(pid, 'glucose-fasting')
    return { ambiguous, implausible, plain, again, rows: history.points.length + history.excluded.length }
  }, profileId)
  expect(res.ambiguous).toBe('invalid')
  expect(res.implausible).toBe('check')
  expect(res.plain).toBe('saved')
  expect(res.again).toBe('check') // same test, day and value as a confirmed result
  expect(res.rows).toBe(1)
  expect(errors).toEqual([])
})

test('Stage 2: add results by hand from a paper report', async () => {
  test.setTimeout(180_000)
  const { page, errors } = L
  const profileId = await createProfile(page)

  // A lab report first, so the hand-entered results are newer than the report Latest shows.
  await importAndReview(page, T07A, 't07a-qadisha-en-original.pdf')
  await acceptAllAndConfirm(page)
  // Latest reloads quietly after Confirm and can briefly show the report as still waiting for review: read the
  // masthead only once the fresh view is in (the flash is set after that reload).
  await expect(page.locator('.flash')).toContainText('added to your records')
  await expect(page.locator('.masthead')).toContainText('Confirmed by you on')
  await expect(page.locator('table.results tbody tr').first()).toBeVisible()
  const shownBefore = await page.locator('.masthead').innerText()

  await page.getByRole('banner').getByRole('button', { name: 'Add by hand' }).click()
  await expect(page.getByRole('heading', { name: 'Add results by hand' })).toBeVisible()
  await expect(page.getByText('No tests yet.')).toBeVisible()
  await shots('manual-empty')

  await page.getByLabel('Collected').fill('2026-11-02')
  await expect(page.locator('.mn-date-words')).toHaveText('2 Nov 2026')
  await page.getByPlaceholder('Lab name as printed').fill('Cedar Lab, Jounieh')
  await page.getByRole('button', { name: 'Yes', exact: true }).click()
  await page.getByRole('button', { name: 'Lipids' }).click()
  await expect(page.locator('.mn-line[data-line]')).toHaveCount(4)
  // Any catalogue test can be added by search too.
  await page.getByRole('combobox', { name: 'Add a test' }).fill('ferrit')
  await page.getByRole('option', { name: /Ferritin/ }).click()
  await expect(page.locator('.mn-line[data-line]')).toHaveCount(5)

  await page.getByLabel('Cholesterol, total result').fill('196')
  await page.getByLabel('Cholesterol, total lab range').fill('< 200')
  await page.getByLabel('LDL cholesterol result').fill('1180')
  await page.getByLabel('HDL cholesterol result').fill('46')
  await page.getByLabel('HDL cholesterol lab range').fill('> 40')
  const ldl = page.locator('.mn-line').filter({ has: page.getByLabel('LDL cholesterol result') })
  await expect(ldl.locator('.mn-flag')).toContainText(/decimal point/)
  await expect(page.locator('.mn-tocheck')).toContainText('1 to check before saving')
  const save = page.getByRole('button', { name: /^Save 3 results/ })
  await expect(save).toBeDisabled()
  await page.getByLabel('HDL cholesterol result').focus()
  await shots('manual-typing', ldl)

  // 200% text: nothing runs off the side and no text box is cut.
  const fullWidth = await page.evaluate(() => window.innerWidth)
  const laidOutAt = async (w: number): Promise<void> => {
    await expect.poll(async () => Math.abs((await page.evaluate(() => window.innerWidth)) - w) <= 1).toBe(true)
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  }
  await L.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2))
  await laidOutAt(fullWidth / 2)
  const overflow = await page.evaluate(() => {
    const wide = document.documentElement.scrollWidth > window.innerWidth + 1
    const clipped = [...document.querySelectorAll<HTMLElement>('.mn .mn-name, .mn .mn-flag-text, .mn button, .mn-summary p')]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.textContent)
    return { wide, clipped }
  })
  expect(overflow).toEqual({ wide: false, clipped: [] })
  await ldl.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await settleForScreenshot(L.app, page)
  // page.screenshot would save CSS pixels (720x500); capture the real window instead.
  const png = await L.app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
  writeFileSync(resolve(SHOTS, 'stage2-manual-typing-zoom200.png'), Buffer.from(png, 'base64'))
  await L.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.webContents.setZoomFactor(1)
    win.setIgnoreMouseEvents(false)
  })
  await laidOutAt(fullWidth)

  await ldl.getByRole('button', { name: "It's right" }).click()
  await expect(ldl.locator('.mn-flag')).toContainText('Marked right')
  await expect(save).toBeEnabled()
  await save.click()

  // Back on Latest: the lab report stays on top; the hand-entered results are listed below it.
  await expect(page.locator('.flash')).toContainText('3 results from 2 Nov 2026 added by hand')
  await expect.poll(() => page.locator('.masthead').innerText()).toBe(shownBefore)
  const list = page.locator('.by-hand')
  await expect(list.getByRole('heading', { name: 'Added by hand since this report' })).toBeVisible()
  await expect(list.locator('li')).toHaveCount(3)
  await expect(list).toContainText('1180')
  await expect(list).toContainText('196')
  await expect(list).toContainText('46')
  await list.scrollIntoViewIfNeeded()
  await shots('manual-latest', list)

  // One report holds all three; history shows them; the empty lines were left out.
  const data = await page.evaluate(async (pid) => {
    const ldlH = await window.healthline.history.test(pid, 'ldl')
    const hdlH = await window.healthline.history.test(pid, 'hdl')
    const trig = await window.healthline.history.test(pid, 'triglycerides')
    return {
      ldl: ldlH.points.map((p) => [p.original.text, p.collectedAt, p.reportId]),
      hdl: hdlH.points.map((p) => [p.original.text, p.collectedAt, p.reportId]),
      trig: trig.points.filter((p) => p.collectedAt.startsWith('2026-11-02')).length
    }
  }, profileId)
  const ldlHand = data.ldl.find((p) => p[1].startsWith('2026-11-02'))
  const hdlHand = data.hdl.find((p) => p[1].startsWith('2026-11-02'))
  expect(ldlHand?.[0]).toBe('1180')
  expect(hdlHand?.[0]).toBe('46')
  expect(ldlHand?.[2]).toBe(hdlHand?.[2])
  expect(data.trig).toBe(0)

  // A listed result opens its history.
  await list.getByRole('button', { name: /HDL cholesterol 46/ }).click()
  await expect(page).toHaveURL(/#\/history\/hdl/)
  expect(errors).toEqual([])
})

test('Stage 2: printed lines not read are outlined, then added or dismissed before confirming (without AI)', async () => {
  test.setTimeout(240_000)
  const { page, errors } = L
  const profileId = await createProfile(page)

  // The tune photo with two more result lines printed far below its table, where the reader does not look for rows
  // (drawn in the renderer at the page's own tilt): HealthLine must not lose them silently.
  const b64 = readFileSync(T08).toString('base64')
  const out = await page.evaluate(async (src) => {
    const img = new Image()
    img.src = `data:image/png;base64,${src}`
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.naturalWidth
    c.height = img.naturalHeight
    const x = c.getContext('2d')!
    x.drawImage(img, 0, 0)
    x.fillStyle = '#1d1a16'
    x.font = '23px Georgia, serif'
    const line = (left: number, top: number, cells: [number, string][]): void => {
      x.save()
      x.translate(left, top)
      x.rotate((2.5 * Math.PI) / 180)
      for (const [dx, t] of cells) x.fillText(t, dx, 0)
      x.restore()
    }
    line(228, 1150, [[0, 'Ferritine'], [545, '85'], [630, 'ng/mL'], [770, '30 - 400']])
    line(218, 1330, [[0, 'Vitamine D'], [545, '32'], [630, 'ng/mL'], [770, '30 - 100']])
    return c.toDataURL('image/png').split(',')[1]
  }, b64)
  const file = resolve(ROOT, '.test-data', `t08-extra-lines-${process.pid}.png`)
  writeFileSync(file, Buffer.from(out, 'base64'))
  await importAndReview(page, file, basename(file))

  const items = page.locator('.unread-item')
  await expect(items.first()).toBeVisible({ timeout: 20_000 })
  // Matched by label: OCR may read the value differently (it has read "85" as "8,5"), which is why Ali types it.
  const ferritin = items.filter({ hasText: /Ferritine/ })
  const vitD = items.filter({ hasText: /Vitamine/ })
  await expect(ferritin).toHaveCount(1)
  await expect(vitD).toHaveCount(1)
  await expect(page.locator('.blockers')).toContainText(/printed lines? (were|was) not read/)
  await expect(page.getByRole('button', { name: 'Confirm report' })).toBeDisabled()
  // Each unanswered line is outlined on the page image with its number; selecting one outlines it in yellow.
  await expect(page.locator('.review-source .source-unread')).toHaveCount(await items.count())
  await ferritin.locator('.unread-line').click()
  await expect(page.locator('.review-source .source-outline')).toBeVisible()
  await shots('review-unread', page.locator('.unread-panel'))

  // Bulk accept never answers them.
  const clear = page.getByRole('button', { name: /Accept all clear rows/ })
  if (await clear.isEnabled()) await clear.click()
  await expect(ferritin.getByRole('button', { name: 'Not a result', exact: true })).toBeVisible()

  // Dismiss one: from the keyboard (the buttons are in the Tab order).
  await vitD.getByRole('button', { name: 'Not a result', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(vitD).toContainText('Not a result')
  await expect(vitD.getByRole('button', { name: 'Not a result', exact: true })).toHaveCount(0)

  // Add the other: it becomes a row with the text as read; the value is typed with the usual correction flow.
  await ferritin.getByRole('button', { name: 'Add as a result', exact: true }).click()
  await expect(ferritin).toContainText('Added as a row')
  const added = page.locator('table.review-table tbody tr.is-selected')
  await expect(added).toContainText(/Ferritine/)
  await expect(added.locator('[data-field="value"]')).toBeFocused()
  await page.keyboard.press('Enter')
  await page.locator('.field-editor input').fill('85')
  await page.keyboard.press('Enter')
  await expect(added.locator('[data-field="value"]')).toContainText('85')
  await page.evaluate(async () => {
    const id = decodeURIComponent(window.location.hash.replace('#/review/', ''))
    const v = await window.healthline.review.get(id)
    const row = v.rows.find((r) => r.resultId === v.unreadLines.find((l) => l.answer === 'added')?.resultId)!
    await window.healthline.review.correct({ resultId: row.resultId, field: 'unit', value: 'ng/mL' })
    if (row.testId !== 'ferritin') await window.healthline.review.correct({ resultId: row.resultId, field: 'test', value: 'ferritin' })
  })
  await page.reload()
  await expect(page.locator('.review h1')).toBeVisible()

  // Any other line the reading left (OCR may find more on a photo) is dismissed; then the report confirms.
  for (let b = page.getByRole('button', { name: 'Not a result', exact: true }); (await b.count()) > 0; ) await b.first().click()
  await expect(page.locator('.blockers').filter({ hasText: /not read/ })).toHaveCount(0)
  await chooseGlucose(page)
  await acceptAllAndConfirm(page)
  const h = await page.evaluate((pid) => window.healthline.history.test(pid, 'ferritin'), profileId)
  expect(JSON.stringify(h)).toContain('85')
  expect(errors).toEqual([])
})

test('AI-first: a photo is read by the AI and its clear results are added automatically', async () => {
  test.setTimeout(240_000)
  const { page, errors } = L
  const profileId = await createProfile(page)

  await dropFiles(page, [T08])
  const dlg = finished(page)
  await expect(dlg).toBeVisible({ timeout: 120_000 })
  const item = dlg.locator('.import-item').filter({ hasText: 't08-zeitoun-fr-photo.png' })
  await expect(item).toContainText(/Added: \d+ results?/)
  await shots('ai-import-added')

  await dlg.getByRole('button', { name: 'Review t08-zeitoun-fr-photo.png' }).click()
  await expect(page.locator('.review h1')).toContainText(/zeitoun/i)
  const view = await page.evaluate(async () => {
    const id = decodeURIComponent(window.location.hash.replace('#/review/', ''))
    return window.healthline.review.get(id)
  })
  expect(view.aiFirst).toBe(true)
  expect(view.report.status).toBe('confirmed')
  expect(view.unreadLines).toEqual([])
  const added = view.rows.filter((r) => r.added)
  expect(added.length).toBeGreaterThan(0)
  expect(view.autoAdded).toBe(added.length)
  await expect(page.locator('.notice').filter({ hasText: 'Added automatically' })).toBeVisible()
  await expect(page.locator('.read-once')).toHaveCount(0)
  await expect(page.locator('table.review-table .accepted').filter({ hasText: 'Added' })).toHaveCount(added.length)
  await shots('ai-review-added')

  // Every added result can be removed (the app's own dialog), and leaves the record.
  const first = page.locator('table.review-table tbody tr').filter({ has: page.locator('.accepted', { hasText: 'Added' }) }).first()
  await first.locator('[data-field="value"]').click()
  await first.getByRole('button', { name: /^Remove / }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Remove this result?' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Remove result' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('table.review-table .accepted').filter({ hasText: 'Added' })).toHaveCount(added.length - 1)

  // 1.3.0: Latest shows the removal at once, whichever way Review is left (here the header tab), not after a restart.
  await page.getByRole('link', { name: 'Latest', exact: true }).click()
  await expect(page.locator('table.results tbody tr').first()).toBeVisible()
  await expect(page.locator('.masthead').first().getByText(new RegExp(`^${added.length - 1} lab results?$`))).toBeVisible()
  await page.goBack()
  await expect(page.locator('.review h1')).toContainText(/zeitoun/i)

  // Rows still waiting are checked, then added; the report leaves the waiting list.
  const waiting = view.rows.filter((r) => !r.added).length
  if (waiting > 0) {
    await chooseGlucose(page)
    await acceptAll(page)
    await page.getByRole('button', { name: 'Add checked rows' }).click()
    await expect(page.locator('.review')).toHaveCount(0)
  }
  const latest = await page.evaluate((pid) => window.healthline.home.latest(pid), profileId)
  expect(latest.kind).toBe('report')
  if (latest.kind === 'report') {
    expect(latest.view.pending).toEqual([])
    expect(latest.view.report.addedAutomatically).toBe(true)
  }
  expect(errors).toEqual([])
})
