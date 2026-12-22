import { expect, test } from '@playwright/test'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { dropFiles, firstScreen, launch, launchAt, openDemo, setContentSize, settleForScreenshot } from './helpers'

// Profiles on the built app: the welcome step on a fresh install, "New profile…" (1.3.0) and "Delete profile…" (1.4.0)
// in the profile menu. Users never get a demo profile; tests write it into the data folder (helpers.ts openDemo).
const ROOT = resolve(__dirname, '../..')
const SHOTS = join(ROOT, 'docs', 'screenshots')
const USER = { HEALTHLINE_SKIP_INTRO: '0' }

test('welcome step on every start until a profile exists; New profile… adds a second person and switches to them', async () => {
  const first = await launch('profiles-welcome', USER)
  await setContentSize(first.app, 1440, 1000)
  const welcome = first.page.getByRole('dialog', { name: 'Welcome to HealthLine' })
  await expect(welcome).toBeVisible()
  await expect(welcome).toContainText('You can add more people later from the profile menu.')
  await settleForScreenshot(first.app, first.page)
  await first.page.screenshot({ path: join(SHOTS, 'profiles-welcome-1440.png') })
  await first.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  // A missing field says what to add and keeps what was typed.
  await welcome.getByRole('textbox', { name: 'Name' }).fill('Maya K.')
  await welcome.getByRole('button', { name: 'Create profile' }).click()
  await expect(welcome.getByRole('alert')).toHaveText('Add a date of birth.')
  await expect(welcome.getByRole('textbox', { name: 'Name' })).toHaveValue('Maya K.')
  // "Not now": the tour follows, and nothing is created.
  await welcome.getByRole('button', { name: 'Not now' }).click()
  const tour = first.page.getByRole('dialog', { name: 'Getting around HealthLine' })
  await expect(tour).toBeVisible()
  await tour.getByRole('button', { name: 'Skip tour' }).click()
  await expect(first.page.getByText(/demo profile/i)).toHaveCount(0)
  const dataDir = await first.page.evaluate(async () => (await window.healthline.app.info()).dataDir)
  expect(first.errors).toEqual([])
  await first.app.close()

  // Next start: still no profile, so the welcome step again (never the tour again).
  const { app, page, errors } = await launchAt(dataDir, USER)
  await setContentSize(app, 1440, 1000)
  const again = page.getByRole('dialog', { name: 'Welcome to HealthLine' })
  await expect(again).toBeVisible()
  await again.getByRole('textbox', { name: 'Name' }).fill('Maya K.')
  await again.getByLabel('Date of birth').fill('1990-05-02')
  await again.getByRole('radio', { name: 'Female' }).check()
  await again.getByRole('button', { name: 'Create profile' }).click()
  await expect(again).toBeHidden()
  await expect(page.getByRole('heading', { name: 'No reports for Maya K. yet' })).toBeVisible()
  await page.waitForTimeout(500)
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // The profile menu: the person, New profile…, no demo.
  await page.getByRole('button', { name: /Maya K\./ }).click()
  await expect(page.getByRole('menuitemradio', { name: /Maya K\./ })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByRole('menuitem', { name: /demo/i })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'New profile…' }).click()
  const add = page.getByRole('dialog', { name: 'New profile' })
  await expect(add).toBeVisible()
  await expect(add.getByRole('textbox', { name: 'Name' })).toBeFocused()
  await add.getByRole('textbox', { name: 'Name' }).fill('Sami K.')
  await add.getByLabel('Date of birth').fill('2015-09-21')
  await add.getByRole('radio', { name: 'Male', exact: true }).check()
  await add.getByRole('button', { name: 'Create profile' }).click()
  await expect(add).toBeHidden()
  // Created and switched to; no file picker or import opened.
  await expect(page.getByRole('heading', { name: 'No reports for Sami K. yet' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // Both listed; switching back works.
  await page.getByRole('button', { name: /Sami K\./ }).click()
  await expect(page.getByRole('menuitemradio')).toHaveText([/Maya K\./, /Sami K\./])
  await settleForScreenshot(app, page)
  await page.screenshot({ path: join(SHOTS, 'profiles-menu-1440.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  await page.getByRole('menuitemradio', { name: /Maya K\./ }).click()
  await expect(page.getByRole('heading', { name: 'No reports for Maya K. yet' })).toBeVisible()

  // Cancel on New profile… changes nothing.
  await page.getByRole('button', { name: /Maya K\./ }).click()
  await page.getByRole('menuitem', { name: 'New profile…' }).click()
  await page.getByRole('dialog', { name: 'New profile' }).getByRole('button', { name: 'Cancel' }).click()
  expect(await page.evaluate(async () => (await window.healthline.profiles.list()).length)).toBe(2)
  expect(errors).toEqual([])
  await app.close()
})

test('Delete profile…: asks first, Cancel keeps it, Delete removes the person and their files only; the last one brings the welcome step', async () => {
  const { app, page, errors } = await launch('profiles-delete')
  await setContentSize(app, 1440, 1000)
  // Maya with one entry of her own, then a profile left by an older version (the demo, labelled "(demo)") made active.
  await firstScreen(page)
  const dataDir = await page.evaluate(async () => {
    const p = await window.healthline.profiles.create({ name: 'Maya K.', dateOfBirth: '1990-05-02', sex: 'female' })
    await window.healthline.timeline.addEvent(p.id, { kind: 'note', title: 'Dr Haddad', startsOn: '2026-12-01', endsOn: null, details: 'My own note.' })
    return (await window.healthline.app.info()).dataDir
  })
  await openDemo(page)
  expect(readdirSync(join(dataDir, 'files')).length).toBe(4) // the demo's four documents

  await page.getByRole('button', { name: /Karim H\./ }).click()
  await expect(page.getByRole('menuitemradio', { name: /Karim H\. \(demo\)/ })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Delete profile…' }).click()
  const dlg = page.getByRole('alertdialog', { name: 'Delete Karim H.?' })
  await expect(dlg).toBeVisible()
  await expect(dlg).toContainText("This can't be undone.")
  await expect(dlg.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await settleForScreenshot(app, page)
  await page.screenshot({ path: join(SHOTS, 'profiles-delete-1440.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  await dlg.getByRole('button', { name: 'Cancel' }).click()
  await expect(dlg).toBeHidden()
  expect(await page.evaluate(async () => (await window.healthline.profiles.list()).length)).toBe(2)

  await page.getByRole('button', { name: /Karim H\./ }).click()
  await page.getByRole('menuitem', { name: 'Delete profile…' }).click()
  await dlg.getByRole('button', { name: 'Delete profile' }).click()
  await expect(dlg).toBeHidden()
  await expect(page.getByText('Karim H. deleted.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'No reports for Maya K. yet' })).toBeVisible()
  expect(readdirSync(join(dataDir, 'files'))).toEqual([])
  const maya = await page.evaluate(async () => {
    const list = await window.healthline.profiles.list()
    const tl = await window.healthline.timeline.get(list[0].id)
    return { names: list.map((p) => p.name), notes: tl.entries.filter((e) => e.kind === 'note').length }
  })
  expect(maya).toEqual({ names: ['Maya K.'], notes: 1 })

  // The last profile: the welcome step asks for the person again.
  await page.getByRole('button', { name: /Maya K\./ }).click()
  await page.getByRole('menuitem', { name: 'Delete profile…' }).click()
  await page.getByRole('alertdialog', { name: 'Delete Maya K.?' }).getByRole('button', { name: 'Delete profile' }).click()
  await expect(page.getByRole('dialog', { name: 'Welcome to HealthLine' })).toBeVisible()
  expect(await page.evaluate(async () => (await window.healthline.profiles.list()).length)).toBe(0)
  expect(errors).toEqual([])
  await app.close()
})

test("going back to a report after switching profile never opens it as the other person's", async () => {
  const { app, page, errors } = await launch('profiles-review-back', { HEALTHLINE_AI_STANDIN: '1' })
  await setContentSize(app, 1440, 1000)
  await firstScreen(page)
  await page.evaluate(async () => {
    const p = window.healthline.profiles
    await p.create({ name: 'Maya Khalil', dateOfBirth: '1991-09-05', sex: 'female' })
    const rami = await p.create({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
    await p.setActive(rami.id)
  })
  await page.reload()
  await page.getByRole('button', { name: /Rami Haddad/ }).waitFor()
  await dropFiles(page, [join(ROOT, 'samples/tune/t01-qadisha-en-text.pdf')])
  await page.getByRole('button', { name: 'Review t01-qadisha-en-text.pdf' }).click({ timeout: 90_000 })
  await expect(page.locator('.review h1')).toBeVisible()
  const reportId = await page.evaluate(() => decodeURIComponent(window.location.hash.replace('#/review/', '')))

  await page.evaluate(() => (window.location.hash = '#/'))
  await page.getByRole('button', { name: /Rami Haddad/ }).click()
  await page.getByRole('menuitemradio', { name: /Maya Khalil/ }).click()
  await expect(page.getByRole('heading', { name: 'No reports for Maya Khalil yet' })).toBeVisible()
  await page.evaluate((id) => (window.location.hash = `#/review/${id}`), reportId)

  const message = "This report is Rami Haddad's. Switch to that profile to open it."
  await expect(page.locator('main')).toContainText(message)
  await expect(page.locator('table.review-table')).toHaveCount(0)
  await expect(page.locator('main').getByRole('button', { name: /Delete|Discard|Confirm/ })).toHaveCount(0)
  await settleForScreenshot(app, page)
  await page.screenshot({ path: join(SHOTS, 'review-other-profile-1440.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  // No screen call gets through either.
  const refused = await page.evaluate(async (id) => {
    const r = window.healthline.review
    const tries = [() => r.get(id), () => r.confirm(id, { patientConfirmed: true }), () => r.discard(id)]
    return Promise.all(tries.map((t) => t().then(() => 'allowed', (e: Error) => String(e.message))))
  }, reportId)
  for (const m of refused) expect(m).toContain(message)

  // Back on Rami's profile the report is still there, whole.
  await page.getByRole('button', { name: /Maya Khalil/ }).click()
  await page.getByRole('menuitemradio', { name: /Rami Haddad/ }).click()
  await page.evaluate((id) => (window.location.hash = `#/review/${id}`), reportId)
  await expect(page.locator('table.review-table')).toBeVisible()
  expect(errors.filter((e) => !e.includes(message))).toEqual([])
  await app.close()
})
