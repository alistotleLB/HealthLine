import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { dropFiles, launch, openDemo, setContentSize, settleForScreenshot, type Launched } from './helpers'

// Stage 6 part 2: the Documents library (direction B "Shelves") through the real UI of the built app, on the demo
// profile's invented documents plus synthetic files from samples/. Screenshots go to docs/screenshots/stage6-*.png.
const ROOT = resolve(__dirname, '../..')
const SHOTS = resolve(ROOT, 'docs/screenshots')

let L: Launched
test.beforeEach(async ({}, info) => {
  L = await launch(info.title)
})
test.afterEach(async () => {
  await L.app.close()
})

async function shot(name: string, narrow = true): Promise<void> {
  const { app, page } = L
  const sizes = narrow ? ([[1440, '1440'], [900, 'narrow']] as const) : ([[1440, '1440']] as const)
  for (const [w, suffix] of sizes) {
    await setContentSize(app, w, 1000)
    await page.waitForTimeout(400)
    await settleForScreenshot(app, page)
    await page.screenshot({ path: resolve(SHOTS, `stage6-${name}-${suffix}.png`) })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(false))
  }
  await setContentSize(app, 1440, 1000)
}

test('Stage 6: documents are added on their shelf, read for search, linked to the timeline and removed', async () => {
  test.setTimeout(240_000)
  const { app, page, errors } = L
  await setContentSize(app, 1440, 1000)
  await openDemo(page)

  await page.getByRole('link', { name: 'Documents' }).click()
  await expect(page.getByRole('heading', { name: 'Documents', level: 1 })).toBeVisible()
  const shelf = (name: RegExp) => page.getByRole('region', { name })
  await expect(shelf(/^Prescriptions/)).toContainText('Vitamin D3 2000 IU')
  await expect(shelf(/^Imaging reports/)).toContainText('Abdominal ultrasound')
  await expect(shelf(/^Visit notes/)).toContainText('Check-up: vitamin D and lipids')
  await expect(shelf(/^Other/)).toContainText('Flu vaccination record')
  await expect(page.locator('.doc-thumb img')).toHaveCount(4)
  await shot('documents')

  // Selecting a card opens the drawer with the page, details and links.
  await page.getByRole('button', { name: /Abdominal ultrasound/ }).click()
  const drawer = page.getByRole('complementary', { name: 'Document: Abdominal ultrasound' })
  await expect(drawer).toBeVisible()
  await expect(drawer).toContainText('Heartburn (symptom)')
  await expect(drawer).toContainText('Text read: you can search it.')
  await expect(drawer.locator('canvas')).toBeVisible()
  await shot('documents-drawer')

  // Search filters the shelves as you type and shows where the words are.
  const search = page.getByLabel('Search documents and their text')
  await search.fill('gallbladder')
  await expect(page.locator('.doc-card')).toHaveCount(1)
  await expect(page.locator('.doc-excerpt mark')).toHaveText('Gallbladder')
  await expect(page.getByText('1 document matches “gallbladder”.')).toBeVisible()
  await shot('documents-search', false)
  await search.fill('zzzz')
  await expect(page.getByText('No documents match “zzzz”.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear the search' }).click()
  await expect(page.locator('.doc-card')).toHaveCount(4)

  // Drop a PDF on the Visit notes shelf: the kind is already chosen; the date is suggested from the document
  // (the collection date, not the date of birth) and can be changed; an empty date is refused.
  await dropFiles(page, [resolve(ROOT, 'samples/tune/t01-qadisha-en-text.pdf')], '[data-doc-kind="visit_note"]')
  const add = page.getByRole('dialog', { name: 'Add a document' })
  await expect(add).toBeVisible()
  await expect(add.getByLabel('Kind')).toHaveValue('visit_note')
  await expect(add.getByLabel('Title')).toHaveValue('T01 qadisha en text')
  await expect(add.getByLabel('Date on the document')).toHaveValue('2025-02-14', { timeout: 15_000 })
  await expect(add.getByText(/^Suggested from the document: .*page 1\. Check it\.$/)).toBeVisible()
  await shot('documents-add-suggested', false)
  await add.getByLabel('Date on the document').fill('')
  await expect(add.getByText(/Suggested from the document/)).toBeHidden()
  await add.getByRole('button', { name: 'Add document' }).click()
  await expect(add.getByText('Choose the date on the document.')).toBeVisible()
  await add.getByLabel('Date on the document').fill('2026-11-18')
  await add.getByLabel(/From/).fill('Dr Lina Khoury')
  await add.getByRole('button', { name: 'Add document' }).click()
  await expect(add).toBeHidden()
  await expect(page.getByText('1 document added.', { exact: false })).toBeVisible()
  const added = page.getByRole('complementary', { name: 'Document: T01 qadisha en text' })
  await expect(added).toContainText('Text read: you can search it.', { timeout: 30_000 })
  await expect(shelf(/^Visit notes/).locator('.doc-card')).toHaveCount(2)

  // Its text is searchable.
  await search.fill('qadisha ridge')
  await expect(page.locator('.doc-card')).toHaveCount(1)
  await search.fill('')

  // Edit details.
  await added.getByRole('button', { name: 'Edit details' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit details' })
  await edit.getByLabel('Title').fill('Cardiology follow-up')
  await edit.getByRole('button', { name: 'Save details' }).click()
  await expect(edit).toBeHidden()
  const drawer2 = page.getByRole('complementary', { name: 'Document: Cardiology follow-up' })
  await expect(drawer2).toBeVisible()

  // Link it to the flu on the timeline.
  await drawer2.getByRole('button', { name: 'Link to timeline' }).click()
  const link = page.getByRole('dialog', { name: /Link “Cardiology follow-up” to your timeline/ })
  await link.getByLabel('Find a timeline entry').fill('flu')
  await link.getByRole('button', { name: /Flu/ }).click()
  await expect(link).toBeHidden()
  await expect(drawer2).toContainText('Flu (illness)')
  await expect(page.locator('.doc-card-selected .doc-link-chip')).toContainText('Flu')

  // Open the original, exactly as added.
  await drawer2.getByRole('button', { name: 'Open original' }).click()
  const original = page.getByRole('dialog', { name: 'Cardiology follow-up' })
  await expect(original.locator('canvas')).toBeVisible()
  await original.getByRole('button', { name: 'Close' }).click()

  // A photo on the Imaging shelf is read by the local OCR.
  await dropFiles(page, [resolve(ROOT, 'samples/tune/t08-zeitoun-fr-photo.png')], '[data-doc-kind="imaging"]')
  const addPhoto = page.getByRole('dialog', { name: 'Add a document' })
  await expect(addPhoto.getByLabel('Kind')).toHaveValue('imaging')
  await addPhoto.getByLabel('Date on the document').fill('2026-09-02')
  await addPhoto.getByRole('button', { name: 'Add document' }).click()
  await expect(addPhoto).toBeHidden()
  const photo = page.getByRole('complementary', { name: 'Document: T08 zeitoun fr photo' })
  await expect(photo).toContainText('Photo')
  await expect(photo).toContainText('Text read: you can search it.', { timeout: 120_000 })

  // On the Timeline: the document is its own row, and the flu row links to it.
  await page.getByRole('link', { name: 'Timeline' }).click()
  const rows = page.locator('.tl-table tbody tr')
  await expect(page.locator('.tl-table tbody tr[data-kind="document"]').filter({ hasText: 'Cardiology follow-up' })).toHaveCount(1)
  await expect(page.locator('.tl-doc')).toHaveCount(6)
  const flu = rows.filter({ hasText: 'Flu' }).filter({ hasText: 'Illness' })
  await flu.locator('.tl-date').click()
  await shot('timeline-documents', false)
  await flu.getByRole('button', { name: /Cardiology follow-up/ }).click()
  await expect(page.getByRole('complementary', { name: 'Document: Cardiology follow-up' })).toBeVisible()

  // Remove it: own dialog; the card and its timeline row go.
  await page.getByRole('complementary', { name: 'Document: Cardiology follow-up' }).getByRole('button', { name: 'Remove' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Remove “Cardiology follow-up”?' })
  await expect(confirm.getByRole('button', { name: 'Keep it' })).toBeFocused()
  await confirm.getByRole('button', { name: 'Remove document' }).click()
  await expect(confirm).toBeHidden()
  await expect(page.getByText('Removed “Cardiology follow-up”.')).toBeVisible()
  await expect(shelf(/^Visit notes/).locator('.doc-card')).toHaveCount(1)
  await page.getByRole('link', { name: 'Timeline' }).click()
  await expect(rows.filter({ hasText: 'Cardiology follow-up' })).toHaveCount(0)

  expect(errors).toEqual([])
})

test('Stage 6: a new profile’s Documents explains what to do first', async () => {
  const { app, page } = L
  await setContentSize(app, 1440, 1000)
  await page.getByRole('button', { name: /open the demo profile/i }).waitFor()
  await page.evaluate(async () => {
    const p = await window.healthline.profiles.create({ name: 'Rami Haddad', dateOfBirth: '1984-03-12', sex: 'male' })
    await window.healthline.profiles.setActive(p.id)
  })
  await page.reload()
  await page.evaluate(() => (window.location.hash = '#/documents'))
  await expect(page.getByRole('heading', { name: 'Keep your prescriptions, scans and visit notes here' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add documents' })).toHaveCount(1)
  await expect(page.getByLabel('Search documents and their text')).toHaveCount(0)
  await shot('documents-empty', false)
})
