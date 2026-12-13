import { expect, test } from '@playwright/test'
import { join, resolve } from 'node:path'
import { launch, setContentSize, settleForScreenshot, type Launched } from './helpers'

// The dark header stays one row from 1440 px up whatever the profile is called: a long name ends in "…" and the full
// name stays in the button's tooltip and accessible name. Screenshots go to docs/screenshots/header-*.png.
const SHOTS = resolve(__dirname, '../../docs/screenshots')

const headerHeight = (L: Launched): Promise<number> =>
  L.page.locator('.app-header').evaluate((h) => h.getBoundingClientRect().height)

async function useProfile(L: Launched, name: string): Promise<void> {
  await L.page.evaluate(async (n) => {
    const p = await window.healthline.profiles.create({ name: n, dateOfBirth: '1984-03-12', sex: 'male' })
    await window.healthline.profiles.setActive(p.id)
  }, name)
  await L.page.reload()
  await expect(L.page.locator('.profile-name')).toHaveText(name)
}

async function shot(L: Launched, file: string): Promise<void> {
  await settleForScreenshot(L.app, L.page)
  await L.page.screenshot({ path: join(SHOTS, file), clip: { x: 0, y: 0, width: await L.page.evaluate(() => innerWidth), height: 140 } })
  await L.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
}

test('header: a long profile name is shortened with "…" and the header stays one row at 1440 and wider', async () => {
  test.setTimeout(120_000)
  const L = await launch('header-long-name')
  const { app, page, errors } = L
  await setContentSize(app, 1440, 1000)
  await page.getByRole('button', { name: /no profile yet/i }).waitFor()

  for (const name of ['Rami Haddad', 'Alexandra Montgomery-Haddad']) {
    await useProfile(L, name)
    const button = page.locator('[data-tour="profile"]')
    await expect(button).toHaveAttribute('title', name)
    await expect(button).toHaveAccessibleName(new RegExp(name))
    // Settings scrolls, so the scrollbar takes its width too: the tightest case.
    for (const hash of ['#/', '#/settings', '#/all-results', '#/search']) {
      await page.evaluate((h) => (window.location.hash = h), hash)
      for (const w of [1440, 1600, 1920]) {
        await setContentSize(app, w, 1000)
        await expect.poll(() => headerHeight(L), { message: `${name} ${hash} at ${w}` }).toBeLessThan(70)
      }
      await setContentSize(app, 1440, 1000)
    }
    await page.evaluate(() => (window.location.hash = '#/settings'))
    await expect.poll(() => page.evaluate(() => document.documentElement.clientWidth)).toBeLessThan(1440)
    await expect.poll(() => headerHeight(L)).toBeLessThan(70)
    // Nothing in the header row is cut off at the right edge.
    const right = await page.evaluate(() => {
      const h = document.querySelector('.app-header') as HTMLElement
      const last = h.querySelector('.header-actions > :last-child') as HTMLElement
      return { header: h.getBoundingClientRect().right, last: last.getBoundingClientRect().right }
    })
    expect(right.last).toBeLessThanOrEqual(right.header)
    await shot(L, `header-${name.split(' ')[0].toLowerCase()}-1440.png`)
  }
  // The long one really is shortened; the menu still lists it in full.
  const cut = await page.locator('.profile-name').evaluate((el) => el.scrollWidth > el.clientWidth)
  expect(cut).toBe(true)
  await page.locator('[data-tour="profile"]').click()
  await expect(page.getByRole('menuitemradio', { name: 'Alexandra Montgomery-Haddad' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  // The icons keep their size however long the name is.
  const iconWidths = await page.locator('.profile-button svg').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)))
  expect(iconWidths).toEqual([18, 16])

  // Narrower windows still fold the header onto two rows rather than cutting anything off.
  await setContentSize(app, 900, 1000)
  await expect.poll(() => headerHeight(L)).toBeGreaterThan(70)
  await shot(L, 'header-alexandra-narrow.png')
  expect(errors).toEqual([])
  await app.close()
})

test('header: with the "Update ready" button showing, a long name still fits one row at 1440', async () => {
  test.setTimeout(120_000)
  const L = await launch('header-long-name-pill', { HEALTHLINE_UPDATE_STANDIN: 'ready' })
  const { app, page, errors } = L
  await setContentSize(app, 1440, 1000)
  await page.getByRole('button', { name: /no profile yet/i }).waitFor()
  await useProfile(L, 'Rami Haddad')
  await expect(page.getByRole('button', { name: 'Update ready' })).toBeVisible()
  await page.evaluate(() => (window.location.hash = '#/settings'))
  for (const w of [1440, 1560, 1650, 1920]) {
    await setContentSize(app, w, 1000)
    await expect.poll(() => headerHeight(L), { message: `pill at ${w}` }).toBeLessThan(70)
  }
  await setContentSize(app, 1440, 1000)
  await expect.poll(() => headerHeight(L)).toBeLessThan(70)
  await shot(L, 'header-rami-pill-1440.png')
  expect(errors).toEqual([])
  await app.close()
})
