import { expect, test, type Locator, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { dropFiles, launch, setContentSize, settleForScreenshot, type Launched } from './helpers'

// Stage 3 (N-020) through the real UI of the built app: a lab name corrected in place, the one-time "same lab?"
// question, a row kept as its own test, and that own test joined to a known test from its history.
// Screenshots go to docs/screenshots/stage3-*.png.
const ROOT = resolve(__dirname, '../..')
const T02 = resolve(ROOT, 'samples/tune/t02-hillside-en-cumulative.pdf')
const H01 = resolve(ROOT, 'samples/holdout/h01-corniche-en-text-si.pdf')
const SHOTS = resolve(ROOT, 'docs/screenshots')

let L: Launched
test.beforeEach(async ({}, info) => {
  L = await launch(info.title, { HEALTHLINE_AI_STANDIN: '1' })
})
test.afterEach(async () => {
  await L.app.close()
})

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
    await page.screenshot({ path: resolve(SHOTS, `stage3-${name}-${suffix}.png`) })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  }
  await setContentSize(app, 1440, 1000)
  await page.waitForTimeout(200)
}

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

async function acceptAllAndConfirm(page: Page): Promise<void> {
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
  await page.getByRole('button', { name: 'Confirm report' }).click()
  const patient = page.getByRole('alertdialog', { name: 'Is this report yours?' })
  if (await patient.isVisible().catch(() => false)) await patient.getByRole('button', { name: /confirm report/ }).click()
  await expect(page.locator('.review')).toHaveCount(0)
}

test('Stage 3: lab name edited in place, "same lab?" asked once, own test kept and joined', async () => {
  test.setTimeout(180_000)
  const { page, errors } = L
  const profileId = await createProfile(page)

  // 1. Correct the lab's name on Review.
  await importAndReview(page, T02, 't02-hillside-en-cumulative.pdf')
  await page.getByRole('button', { name: /^Edit lab name/ }).click()
  const name = page.getByLabel(/^Lab name/)
  await expect(name).toBeFocused()
  await name.fill('Corniche Point Lab')
  await shots('lab-edit')
  await name.press('Enter')
  await expect(page.locator('.review h1')).toHaveText(/^Review: Corniche Point Lab(, .+)?$/)
  await expect(page.locator('.review .caption').first()).toContainText('Lab printed as “Hillside Example Medical Laboratory”')

  // 2. Keep the first row as its own test (the chooser lists the suggestion, "own test", then every test).
  const firstRow = page.locator('table.review-table tbody tr').first()
  const printed = (await firstRow.locator('[data-field="test"] .caption').first().textContent())?.match(/“(.+)”/)?.[1]
  await firstRow.locator('[data-field="test"]').click()
  await page.keyboard.press('Enter')
  const chooser = page.locator('.field-editor select')
  await expect(chooser).toBeVisible()
  await chooser.selectOption('__own__')
  await chooser.press('Enter')
  await expect(firstRow.locator('[data-field="test"]')).toContainText("Not in HealthLine's list: kept as its own test")
  await acceptAllAndConfirm(page)

  // 3. Latest: the lab name can be edited there too.
  await expect(page.locator('.masthead h1.lab-name')).toHaveText(/^Corniche Point Lab(, .+)?$/)
  await expect(page.locator('.masthead').getByRole('button', { name: /^Edit lab name/ })).toBeVisible()

  // 4. A report printing a close spelling asks once; "Same lab" files it under the known lab.
  await importAndReview(page, H01, 'h01-corniche-en-text-si.pdf')
  const q = page.locator('.lab-question')
  await expect(q).toContainText('Is Corniche Point Diagnostics the same lab as Corniche Point Lab?')
  await shots('lab-question', q)
  await q.getByRole('button', { name: 'Same lab' }).click()
  await expect(q).toHaveCount(0)
  await expect(page.locator('.review h1')).toHaveText(/^Review: Corniche Point Lab(, .+)?$/)

  // 5. The own test's history offers "Same as": joining moves its result to the known test.
  const own = await page.evaluate(async () => (await window.healthline.tests.catalogue()).find((t) => t.own)?.id ?? null)
  expect(own).not.toBeNull()
  expect(printed).toBeTruthy()
  await page.evaluate((id) => (window.location.hash = `#/history/${encodeURIComponent(id)}`), own!)
  const note = page.locator('.own-test-note')
  await expect(note).toBeVisible()
  await shots('own-test')
  const target = await page.evaluate(async () => {
    const opts = [...document.querySelectorAll<HTMLOptionElement>('#own-merge option')].filter((o) => o.value)
    return opts.find((o) => o.textContent === 'Ferritin')?.value ?? opts[0].value
  })
  await page.locator('#own-merge').selectOption(target)
  await note.getByRole('button', { name: 'Join results' }).click()
  await expect(note).toHaveCount(0)
  const after = await page.evaluate(async ({ pid, id }) => (await window.healthline.history.test(pid, id)).points.length, { pid: profileId, id: target })
  expect(after).toBeGreaterThan(0)
  expect(errors).toEqual([])
})
