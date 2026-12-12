// Checks every LOINC code in src/main/db/catalogue.ts against the NLM Clinical Table Search Service
// (LOINC content, https://clinicaltables.nlm.nih.gov/api/loinc_items/v3/search).
// Prints one line per code: code | test id | our name | LOINC long common name, or MISSING when the code
// is not found. A human still decides whether the long common name fits the test (analyte, specimen,
// property and unit); only codes that fit are kept in the catalogue, with loincVerified: true.
// Usage: node tools/catalogue/verify-loinc.mjs [--missing-only]
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const src = readFileSync(join(here, '../../src/main/db/catalogue.ts'), 'utf8')
const missingOnly = process.argv.includes('--missing-only')

// t('id', 'Name', ... , 'loinc' | null, 'icon', [aliases])
const rows = []
for (const line of src.split('\n')) {
  const m = /^\s*t\('([^']+)',\s*'([^']*)'.*?,\s*(null|'([^']*)')\s*,\s*'([a-z]+)'\s*,\s*\[/.exec(line)
  if (m) rows.push({ id: m[1], name: m[2], code: m[4] ?? null })
}

async function lookup(code) {
  const url = `https://clinicaltables.nlm.nih.gov/api/loinc_items/v3/search?terms=${encodeURIComponent(code)}&df=LOINC_NUM,LONG_COMMON_NAME&maxList=20`
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      const hit = (data[3] ?? []).find((r) => r[0] === code)
      return hit ? hit[1] : null
    } catch (e) {
      if (attempt === 2) return `ERROR ${e.message}`
    }
  }
}

const withCode = rows.filter((r) => r.code)
const results = []
const queue = [...withCode]
await Promise.all(
  Array.from({ length: 6 }, async () => {
    while (queue.length) {
      const r = queue.shift()
      results.push({ ...r, loincName: await lookup(r.code) })
    }
  })
)
results.sort((a, b) => withCode.indexOf(withCode.find((x) => x.id === a.id)) - withCode.indexOf(withCode.find((x) => x.id === b.id)))
let missing = 0
for (const r of results) {
  if (!r.loincName) missing++
  if (missingOnly && r.loincName) continue
  console.log(`${r.code.padEnd(8)} | ${r.id.padEnd(26)} | ${r.name.padEnd(34)} | ${r.loincName ?? 'MISSING'}`)
}
console.log(`\n${rows.length} tests, ${withCode.length} with a code, ${missing} missing, ${rows.length - withCode.length} without a code.`)
