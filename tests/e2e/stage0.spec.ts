import { expect, test } from '@playwright/test'
import { launch, openDemo, type Launched } from './helpers'

const MOCKUP_ORDER = [
  'Ferritin',
  'Haemoglobin',
  'LDL cholesterol',
  'HDL cholesterol',
  'Triglycerides',
  'TG/HDL ratio', // calculated (Stage 4)
  'Glucose, fasting',
  'HbA1c',
  'TSH',
  'Vitamin D, 25-OH',
  'Creatinine',
  'eGFR',
  'ALT'
]

let L: Launched
test.beforeEach(async ({}, info) => {
  L = await launch(info.title)
})
test.afterEach(async () => {
  await L.app.close()
})

test('first run shows the empty screen', async () => {
  const { page } = L
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/No reports/)
  await expect(page.locator('main').getByRole('button', { name: /Import reports/i })).toBeVisible()
  // 1.3.0: no demo profile for users.
  await expect(page.getByText(/demo profile/i)).toHaveCount(0)
})

test('demo profile matches the mockup masthead and rows', async () => {
  const { page } = L
  await openDemo(page)
  const date = page.locator('.date-block')
  await expect(date).toHaveAttribute('aria-label', /28 Nov(ember)? 2026/i)
  expect((await date.innerText()).replace(/\s+/g, ' ').trim().toUpperCase()).toBe('28 NOV 2026')
  const chips = page.locator('.masthead .chips')
  await expect(chips).toContainText('11 lab results')
  await expect(chips).toContainText('2 calculated')
  await expect(chips).toContainText('2 outside lab range')
  const names = await page.locator('table.results tbody .test-name').allInnerTexts()
  expect(names.map((n) => n.trim())).toEqual(MOCKUP_ORDER)
})

test('Inter is the font in use', async () => {
  const { page } = L
  await openDemo(page)
  const r = await page.evaluate(async () => {
    await document.fonts.ready
    const cell = document.querySelector('table.results tbody td') as HTMLElement
    return {
      w600: document.fonts.check('600 16px Inter'),
      w700: document.fonts.check('700 16px Inter'),
      family: getComputedStyle(cell).fontFamily
    }
  })
  expect(r.w600).toBe(true)
  expect(r.w700).toBe(true)
  expect(r.family.replace(/["']/g, '')).toMatch(/^Inter/)
})

test('keyboard selection updates the side column and Enter opens history', async () => {
  const { page } = L
  await openDemo(page)
  const rows = page.locator('table.results tbody tr')
  await rows.filter({ hasText: 'Haemoglobin' }).click()
  await expect(page.locator('#side-test-name')).toHaveText('Haemoglobin')
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('#side-test-name')).toHaveText('LDL cholesterol', { timeout: 500 })
  const ldl = rows.filter({ hasText: 'LDL cholesterol' })
  await expect(ldl).toHaveAttribute('aria-selected', 'true')
  await expect(ldl).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/history\//)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('LDL cholesterol')
})

test('rulers are labelled and out-of-range rows say High or Low', async () => {
  const { page } = L
  await openDemo(page)
  const rulers = page.locator('table.results svg.ruler')
  expect(await rulers.count()).toBe(13) // 11 lab rows + eGFR + TG/HDL ratio (Stage 4)
  for (const label of await rulers.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))) {
    expect(label.length).toBeGreaterThan(10)
  }
  const out = page.locator('table.results tbody tr.is-out')
  expect(await out.count()).toBe(2)
  await expect(out.filter({ hasText: 'LDL cholesterol' }).locator('.c-flag')).toContainText('High')
  await expect(out.filter({ hasText: 'Vitamin D' }).locator('.c-flag')).toContainText('Low')
})

test('Ferritin and LDL rates are marked concerning, with a reason in words', async () => {
  const { page } = L
  await openDemo(page)
  const rows = page.locator('table.results tbody tr')
  for (const name of ['Ferritin', 'LDL cholesterol']) {
    const rate = rows.filter({ hasText: name }).locator('.c-rate [data-concern="true"]')
    await expect(rate).toHaveCount(1)
    await expect(rate).toHaveAttribute('title', /lab range/)
    await expect(rate.locator('.sr-only')).toContainText('Concerning rate')
    expect(await rate.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(180, 42, 24)')
  }
  await expect(rows.filter({ hasText: 'TSH' }).locator('.c-rate [data-concern="true"]')).toHaveCount(0)
})

test('every ruler with a lab range shows a red concerning-edge zone', async () => {
  const { page } = L
  await openDemo(page)
  const rulers = await page.locator('table.results tbody tr').evaluateAll((trs) =>
    trs.map((tr) => {
      const svg = tr.querySelector('svg.ruler')!
      return {
        name: tr.querySelector('.test-name')!.textContent!.trim(),
        hasRange: !tr.querySelector('.c-range .muted'),
        edges: Number(svg.getAttribute('data-concern-edges')),
        outStops: svg.querySelectorAll('stop[data-tone="out"]').length,
        nearStops: svg.querySelectorAll('stop[data-tone="near"]').length
      }
    })
  )
  expect(rulers.filter((r) => r.hasRange).length).toBe(11)
  for (const r of rulers) {
    if (r.hasRange) {
      expect(r.edges, r.name).toBeGreaterThanOrEqual(1)
      expect(r.outStops, r.name).toBeGreaterThanOrEqual(2)
      expect(r.nearStops, r.name).toBeGreaterThanOrEqual(1)
    } else expect(r.outStops, r.name).toBe(0)
  }
  // The side-column trend chart shows the same zones.
  await expect(page.locator('svg.trend stop[data-tone="out"]').first()).toBeAttached()
})

// N-006. Measures the visible text itself (a Range over each text node), not layout boxes: an earlier version
// measured invisible sizing boxes that lined up while the digits on screen did not.
test('result values end at one x, units start at one x, with a small even gap', async () => {
  const { page } = L
  await openDemo(page)
  const rows = await page.locator('table.results tbody tr').evaluateAll((trs) => {
    const ink = (el: Element | null) => {
      if (!el) return null
      const r = document.createRange()
      r.selectNodeContents(el)
      const b = r.getBoundingClientRect()
      return { left: b.left, right: b.right }
    }
    return trs.map((tr) => ({
      value: ink(tr.querySelector('td.c-result .value')),
      unit: ink(tr.querySelector('td.c-unit .unit')),
      prev: ink(tr.querySelector('td.c-prev .stack > span:first-child')),
      prevDate: ink(tr.querySelector('td.c-prev .caption'))
    }))
  })
  expect(rows.length).toBe(13)
  const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs)
  // A ratio has no unit (Stage 4), so its empty unit cell is left out of the unit checks.
  const withUnit = rows.filter((r) => r.unit && r.unit.right > r.unit.left)
  const values = withUnit.map((r) => r.value!)
  const units = withUnit.map((r) => r.unit!)
  expect(spread(values.map((v) => v.right))).toBeLessThanOrEqual(1)
  expect(spread(units.map((u) => u.left))).toBeLessThanOrEqual(1)
  for (let i = 0; i < withUnit.length; i++) {
    const gap = units[i].left - values[i].right
    expect(gap, `gap between value and unit in row ${i}`).toBeGreaterThanOrEqual(4)
    expect(gap, `gap between value and unit in row ${i}`).toBeLessThanOrEqual(14)
  }
  const prevs = rows.filter((r) => r.prev).map((r) => r.prev!.right)
  const dates = rows.filter((r) => r.prevDate).map((r) => r.prevDate!.right)
  expect(spread(prevs)).toBeLessThanOrEqual(1)
  expect(spread(dates)).toBeLessThanOrEqual(1)
  expect(Math.abs(prevs[0] - dates[0])).toBeLessThanOrEqual(1)
})

test('change arrows are coloured by whether the change is better or worse', async () => {
  const { page } = L
  await openDemo(page)
  const rows = page.locator('table.results tbody tr')
  const ferritin = rows.filter({ hasText: 'Ferritin' }).locator('.change')
  await expect(ferritin).toHaveAttribute('data-quality', 'worse')
  await expect(ferritin).toHaveAttribute('title', 'Moving toward the edge of the lab range')
  const trig = rows.filter({ hasText: /^Triglycerides/ }).locator('.change')
  await expect(trig).toHaveAttribute('data-quality', 'better')
  expect(await trig.locator('.change-arrow').evaluate((el) => getComputedStyle(el).color)).toBe('rgb(30, 107, 58)')
})

test('no console errors across the main flow', async () => {
  const { page, errors } = L
  await openDemo(page)
  await page.locator('table.results tbody tr').nth(1).click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  // 1.4.0: the style tile (and its invented sample names) is development only; the built app shows Latest instead.
  await page.goto(page.url().replace(/#.*$/, '#/style-tile'))
  await page.waitForTimeout(300)
  await expect(page.locator('.style-tile')).toHaveCount(0)
  await expect(page.locator('table.results tbody tr').first()).toBeVisible()
  expect(errors).toEqual([])
})
