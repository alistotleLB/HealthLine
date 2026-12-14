import { expect, test } from '@playwright/test'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launch, launchAt, openDemo, setContentSize, settleForScreenshot } from './helpers'

// 1.3.0 profiles on the built app: the welcome step on a fresh install, "New profile…" in the profile menu, and the
// demo profile gone for users (an old untouched demo is deleted at start-up; one holding the person's own entries stays).
const ROOT = resolve(__dirname, '../..')
const SHOTS = join(ROOT, 'docs', 'screenshots')
const USER = { HEALTHLINE_SKIP_INTRO: '0', HEALTHLINE_DEMO: '0' }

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

test('an old demo holding only invented data is deleted at start-up, with its files; one with the person’s own entry stays', async () => {
  // Made by "an older version" (the test switch offers the demo).
  const old = await launch('profiles-old-demo')
  await openDemo(old.page)
  const dataDir = await old.page.evaluate(async () => (await window.healthline.app.info()).dataDir)
  expect(readdirSync(join(dataDir, 'files')).length).toBeGreaterThan(0) // the demo's four documents
  await old.app.close()

  const now = await launchAt(dataDir, { HEALTHLINE_DEMO: '0' })
  await expect(now.page.getByRole('heading', { name: 'No reports yet' })).toBeVisible()
  expect(await now.page.evaluate(async () => (await window.healthline.profiles.list()).length)).toBe(0)
  expect(await now.page.evaluate(async () => await window.healthline.profiles.getActive())).toBeNull()
  expect(readdirSync(join(dataDir, 'files'))).toEqual([])
  expect(now.errors).toEqual([])
  await now.app.close()

  // A demo someone wrote their own note into is kept.
  const kept = await launch('profiles-kept-demo')
  await openDemo(kept.page)
  const keptDir = await kept.page.evaluate(async () => {
    const p = (await window.healthline.profiles.getActive())!
    await window.healthline.timeline.addEvent(p.id, { kind: 'note', title: 'Dr Haddad', startsOn: '2026-12-01', endsOn: null, details: 'My own note.' })
    return (await window.healthline.app.info()).dataDir
  })
  await kept.app.close()
  const after = await launchAt(keptDir, { HEALTHLINE_DEMO: '0' })
  await after.page.locator('table.results tbody tr').first().waitFor()
  expect(await after.page.evaluate(async () => (await window.healthline.profiles.list()).map((p) => p.name))).toEqual(['Karim H.'])
  expect(after.errors).toEqual([])
  await after.app.close()
})
