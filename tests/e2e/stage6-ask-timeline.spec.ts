import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { launch, openDemo, setContentSize, settleForScreenshot, type Launched } from './helpers'

// Stage 6 part 4: Ask my records gets the timeline. Through the real UI of the built app, on the demo profile, with
// the stand-in model (never the real API): a "since starting" question is answered with a chip for the medicine's
// timeline entry, which opens that row of the Timeline; adding to the timeline then marks the answer outdated.
// Screenshots go to docs/screenshots/stage6-ask-timeline-*.png.
const SHOTS = resolve(__dirname, '../../docs/screenshots')

let L: Launched
test.beforeEach(async ({}, info) => {
  L = await launch(info.title, { HEALTHLINE_AI_STANDIN: '1' })
})
test.afterEach(async () => {
  await L.app.close()
})

test('Stage 6: Ask my records answers from the timeline and links each entry', async () => {
  test.setTimeout(120_000)
  const { app, page, errors } = L
  await setContentSize(app, 1440, 1000)
  await openDemo(page)

  await page.getByRole('link', { name: 'Ask my records' }).click()
  const box = page.getByLabel('Your question')
  await box.fill('Which tests have I had since starting Vitamin D3?')
  await box.press('Enter')
  const answer = page.locator('.ask-turn').first().locator('.ask-answer')
  await expect(answer).toContainText('You started Vitamin D3 on 27 Nov 2025.', { timeout: 30_000 })
  await expect(page.locator('.ask-compose')).toContainText('and your timeline')

  // The medicine's entry is a chip with its kind in words for screen readers; results keep their own chips.
  const entry = answer.locator('a.ask-chip-entry')
  await expect(entry).toHaveCount(1)
  await expect(entry).toHaveText('27 Nov 2025 · Vitamin D3')
  await expect(entry).toHaveAccessibleName(/^Supplement: Vitamin D3, Started: 1000 IU daily, 27 Nov 2025\. Open on your timeline\.$/)
  expect(await answer.locator('button.ask-chip').count()).toBeGreaterThan(0)
  for (const w of [1440, 900]) {
    await setContentSize(app, w, 1000)
    await page.waitForTimeout(400)
    await settleForScreenshot(app, page)
    await page.screenshot({ path: resolve(SHOTS, `stage6-ask-timeline-${w === 1440 ? '1440' : 'narrow'}.png`) })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  }
  await setContentSize(app, 1440, 1000)

  // The chip opens that row of the Timeline, selected.
  await entry.click()
  await expect(page.getByRole('heading', { name: 'Timeline', level: 1 })).toBeVisible()
  const sel = page.locator('tr.is-selected')
  await expect(sel).toContainText('Vitamin D3')
  await expect(sel).toContainText('Started: 1000 IU daily')

  // A change to the timeline makes the answer outdated (it was built from the timeline as it was).
  await page.getByRole('button', { name: 'Add entry' }).click()
  const add = page.getByRole('dialog', { name: 'Add to your timeline' })
  await add.getByText('Symptom', { exact: true }).click()
  await add.getByLabel('Name').fill('Headache')
  await add.getByRole('button', { name: 'Add symptom' }).click()
  await expect(add).toBeHidden()
  await page.getByRole('link', { name: 'Ask my records' }).click()
  await expect(page.locator('.ask-turn').first().locator('.ai-outdated')).toHaveText('Outdated: your records or HealthLine’s checks changed after this answer. Ask again for a fresh one.')

  expect(errors).toEqual([])
})
