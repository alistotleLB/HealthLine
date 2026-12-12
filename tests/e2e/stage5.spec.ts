import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { launch, openDemo, setContentSize, settleForScreenshot, type Launched } from './helpers'

// Stage 5 through the real UI of the built app, on the demo profile, with the stand-in model (never the real API):
// Ask my records as a chat (N-023, direction A) and Before your visit (findings + questions for the doctor).
// Screenshots go to docs/screenshots/stage5-*.png.
const ROOT = resolve(__dirname, '../..')
const SHOTS = resolve(ROOT, 'docs/screenshots')

let L: Launched
test.beforeEach(async ({}, info) => {
  L = await launch(info.title, { HEALTHLINE_AI_STANDIN: '1' })
})
test.afterEach(async () => {
  await L.app.close()
})

async function shot(name: string): Promise<void> {
  const { app, page } = L
  for (const [w, suffix] of [
    [1440, '1440'],
    [900, 'narrow']
  ] as const) {
    await setContentSize(app, w, 1000)
    await page.waitForTimeout(400)
    await settleForScreenshot(app, page)
    await page.screenshot({ path: resolve(SHOTS, `stage5-${name}-${suffix}.png`) })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  }
  await setContentSize(app, 1440, 1000)
}

test('Stage 5: ask my records as a chat, then prepare the visit', async () => {
  test.setTimeout(180_000)
  const { app, page, errors } = L
  await setContentSize(app, 1440, 1000)
  await openDemo(page)

  // Ask my records from the header: an empty chat with suggested questions.
  await page.getByRole('link', { name: 'Ask my records' }).click()
  await expect(page.getByRole('heading', { name: 'Ask my records' })).toBeVisible()
  await shot('ask-empty')
  const suggestion = page.getByRole('button', { name: 'Which tests were flagged more than once?' })
  await expect(suggestion).toBeEnabled()
  await suggestion.click()

  // The answer: lavender AI text, a chip per cited result, the exact-value table HealthLine built.
  const turns = page.locator('.ask-turn')
  await expect(turns).toHaveCount(1)
  const first = turns.nth(0)
  await expect(first.locator('.ask-question')).toContainText('Which tests were flagged more than once?')
  await expect(first.locator('.ask-answer')).toContainText('outside the lab range', { timeout: 30_000 })
  await expect(first.locator('.ask-answer .ai-tag')).toHaveText('AI-generated')
  const rows = first.locator('.ask-table tbody tr')
  expect(await rows.count()).toBeGreaterThan(1)
  await expect(rows.first().locator('.pill')).toContainText(/High|Low/)
  const chips = first.locator('.ask-chip')
  expect(await chips.count()).toBe(await rows.count())
  await chips.nth(1).click()
  await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'true')
  await expect(rows.nth(1)).toHaveClass(/is-selected/)
  await expect(page.locator('.ask-compose')).toContainText(/Answers use only your \d+ confirmed results up to 28 Nov 2026/)

  // A follow-up typed in the box (Enter sends) carries the earlier exchange.
  const box = page.getByLabel('Your question')
  await box.fill('And which of those were the most recent?')
  await box.press('Enter')
  await expect(turns).toHaveCount(2)
  await expect(turns.nth(1).locator('.ask-answer')).toContainText('Following on from your earlier question', { timeout: 30_000 })
  await expect(box).toHaveValue('')

  // A medicine question is not answered from the records; it can go to the doctor questions.
  await box.fill('Should I take iron tablets?')
  await page.getByRole('button', { name: 'Ask', exact: true }).click()
  const iron = turns.nth(2)
  await expect(iron.locator('.ask-answer')).toContainText("can't advise on medicines", { timeout: 30_000 })
  await expect(iron.locator('.ask-table')).toHaveCount(0)
  await iron.getByRole('button', { name: 'Add to my doctor questions' }).click()
  await expect(iron.getByText('Added to your doctor questions')).toBeVisible()
  await shot('ask-chat')

  // Before your visit: HealthLine's findings and the question just added.
  await page.getByRole('button', { name: 'Before your visit' }).click()
  await expect(page.getByRole('heading', { name: 'Before your next visit' })).toBeVisible()
  const findings = page.locator('.visit-finding')
  await expect(findings).toHaveCount(3)
  await expect(findings.first().locator('.visit-finding-text')).not.toHaveClass(/is-ai/)
  await expect(page.locator('.visit-question')).toHaveCount(1)
  await expect(page.locator('.visit-question').first()).toContainText('Should I take iron tablets?')

  // The AI rewords the findings (stand-in); the counts beside them stay HealthLine's.
  await page.getByRole('button', { name: 'Reword with AI' }).click()
  await expect(findings.first().locator('.visit-finding-text')).toHaveClass(/is-ai/, { timeout: 30_000 })
  await expect(findings.first().locator('.ai-tag')).toHaveText('AI-generated')
  await expect(page.getByRole('button', { name: 'Reword with AI' })).toHaveCount(0)

  // Add a question for a finding: an AI draft joins the list and the finding says so.
  await findings.first().getByRole('button', { name: 'Add a question' }).click()
  await expect(findings.first()).toContainText('In your questions', { timeout: 30_000 })
  const questions = page.locator('.visit-question')
  await expect(questions).toHaveCount(2)
  await expect(questions.nth(1)).toContainText('AI draft')

  // Edit it: it becomes the person's own (no longer marked as an AI draft).
  await page.getByRole('button', { name: 'Edit question 2' }).click()
  await page.getByLabel('Question', { exact: true }).fill('Should we recheck this at my next visit?')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(questions.nth(1)).toContainText('Should we recheck this at my next visit?')
  await expect(questions.nth(1)).not.toContainText('AI draft')

  // Move it to the top, add one by hand, remove one through the app's own dialog.
  await page.getByRole('button', { name: 'Move question 2 up' }).click()
  await expect(questions.nth(0)).toContainText('Should we recheck this')
  await page.getByRole('button', { name: 'Add a question' }).last().click()
  await page.getByLabel('Question', { exact: true }).fill('Do I need to fast before the next test?')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(questions).toHaveCount(3)
  await shot('visit')
  await page.getByRole('button', { name: 'Remove question 2' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Remove this question?' })
  await expect(dialog).toContainText('Should I take iron tablets?')
  await dialog.getByRole('button', { name: 'Remove' }).click()
  await expect(questions).toHaveCount(2)
  await expect(page.locator('.visit-questions')).not.toContainText('iron tablets')

  // "See results" opens that test's history.
  await findings.first().getByRole('button', { name: /^See \d+ results$/ }).click()
  await expect(page).toHaveURL(/#\/history\//)

  // Back on Ask my records the conversation is still there; New conversation starts over and lists earlier questions.
  await page.getByRole('link', { name: 'Ask my records' }).click()
  await expect(turns).toHaveCount(3)
  await page.getByRole('button', { name: 'New conversation' }).click()
  await expect(turns).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Earlier questions' })).toBeVisible()
  await page.getByRole('button', { name: 'Should I take iron tablets?' }).click()
  await expect(turns).toHaveCount(1)
  await expect(turns.first().locator('.ask-answer')).toContainText("can't advise on medicines")

  expect(errors).toEqual([])
})

test('Stage 5: with AI off, the chat says so and findings keep HealthLine wording', async () => {
  test.setTimeout(120_000)
  const { app, page, errors } = L
  await setContentSize(app, 1440, 1000)
  await openDemo(page)
  await page.evaluate(() => window.healthline.ai.setSettings({ provider: 'none', model: 'claude-opus-5-5' }))

  await page.getByRole('link', { name: 'Ask my records' }).click()
  await expect(page.getByRole('heading', { name: 'Ask my records' })).toBeVisible()
  await expect(page.locator('.ask-off')).toContainText('Ask my records needs AI')
  await expect(page.getByRole('button', { name: 'Open settings' })).toBeVisible()
  await expect(page.getByLabel('Your question')).toHaveCount(0)

  await page.getByRole('button', { name: 'Before your visit' }).click()
  const findings = page.locator('.visit-finding')
  await expect(findings).toHaveCount(3)
  await expect(page.locator('.visit-finding-text.is-ai')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Reword/ })).toHaveCount(0)
  // Without AI, "Add a question" adds HealthLine's own plain question.
  await findings.first().getByRole('button', { name: 'Add a question' }).click()
  await expect(page.locator('.visit-question').first()).toContainText(/^1\.Could we talk about my .+ results\?$/)
  await shot('visit-ai-off')
  expect(errors).toEqual([])
})
