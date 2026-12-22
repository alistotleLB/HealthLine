// Invented demo documents (Stage 6 part 2) and the small text-PDF writer that makes them. Every name, clinic and
// text below is made up. The demo's text is stored as read, since HealthLine wrote the PDF itself.
import { removeOriginal, sha256, writeOriginal } from '../../src/main/files'
import type { Store } from '../../src/main/db/store'

/** A plain text PDF (Helvetica, A4), one page per entry, one line per string. Latin-1 text only. */
export function textPdf(pages: string[][]): Uint8Array {
  const esc = (t: string): string =>
    t
      .replace(/[^\x20-\xff]/g, '?')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)')
  const objs: string[] = []
  const pageIds = pages.map((_, i) => 4 + i * 2)
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objs[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
  pages.forEach((lines, i) => {
    const pageId = pageIds[i]
    const body = ['BT', '/F1 11 Tf', '14 TL', '56 780 Td', ...lines.map((l, k) => (k === 0 ? `(${esc(l)}) Tj` : `T* (${esc(l)}) Tj`)), 'ET'].join('\n')
    objs[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageId + 1} 0 R >>`
    objs[pageId + 1] = `<< /Length ${Buffer.byteLength(body, 'latin1')} >>\nstream\n${body}\nendstream`
  })
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let id = 1; id < objs.length; id++) {
    offsets[id] = Buffer.byteLength(out, 'latin1')
    out += `${id} 0 obj\n${objs[id]}\nendobj\n`
  }
  const xref = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`
  for (let id = 1; id < objs.length; id++) out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new Uint8Array(Buffer.from(out, 'latin1'))
}

interface DemoDoc {
  kind: string
  title: string
  datedOn: string
  author: string
  fileName: string
  pages: string[][]
  /** Link to the demo timeline: a medicine by name or an event by title. */
  link?: { medicine: string } | { event: string }
}

const DOCS: DemoDoc[] = [
  {
    kind: 'prescription',
    title: 'Vitamin D3 2000 IU',
    datedOn: '2026-05-18',
    author: 'Dr Nadim Saliba',
    fileName: 'prescription-vitamin-d3.pdf',
    link: { medicine: 'Vitamin D3' },
    pages: [['Dr Nadim Saliba - General practice (invented)', 'Hamra Street, Beirut', '', 'Prescription', 'Date: 18/05/2026', 'Patient: Karim H.', '', 'Vitamin D3 (cholecalciferol) 2000 IU', 'One capsule daily with a meal, for 6 months.', '', 'Recheck 25-OH vitamin D at the next blood test.', '', 'Signed: N. Saliba']]
  },
  {
    kind: 'visit_note',
    title: 'Check-up: vitamin D and lipids',
    datedOn: '2026-05-18',
    author: 'Dr Nadim Saliba',
    fileName: 'visit-note-2026-05-18.pdf',
    link: { event: 'Dr Saliba' },
    pages: [
      ['Visit note (invented)', 'Dr Nadim Saliba, 18 May 2026', 'Patient: Karim H.', '', 'Reason: review of blood test of 12 May 2026.', 'Vitamin D 19 ng/mL, still below range. LDL cholesterol 136 mg/dL, above range.', 'Plan: raise vitamin D3 to 2000 IU daily. Diet changes for LDL; recheck lipids at the next test.'],
      ['Visit note (invented), page 2', 'Blood pressure 126/82 mmHg. Weight 82.9 kg.', 'No chest pain. Sleeps well.', 'Next visit after the November blood test.']
    ]
  },
  {
    kind: 'imaging',
    title: 'Abdominal ultrasound',
    datedOn: '2024-10-02',
    author: 'Cedar Imaging Centre',
    fileName: 'ultrasound-abdomen-2024-10.pdf',
    link: { event: 'Heartburn' },
    pages: [['Cedar Imaging Centre (invented)', 'Abdominal ultrasound', 'Date of exam: 02/10/2024', 'Patient: Karim H.', '', 'Indication: heartburn after meals for 6 weeks.', 'Liver: normal size and echotexture. Gallbladder: no stones.', 'Pancreas and kidneys: normal.', '', 'Conclusion: normal abdominal ultrasound.', 'Reported by Dr Lina Khoury, radiologist.']]
  },
  {
    kind: 'other',
    title: 'Flu vaccination record',
    datedOn: '2025-10-15',
    author: 'Hamra Pharmacy',
    fileName: 'flu-vaccination-2025.pdf',
    pages: [['Hamra Pharmacy (invented)', 'Vaccination record', '', 'Influenza vaccine, season 2025-2026', 'Given on 15/10/2025, left arm.', 'Batch: FLU-25-0412 (invented)', 'Patient: Karim H.']]
  }
]

const DEMO_DOCUMENTS_KEY = 'demo_documents_v1:'

/** Adds the invented documents to a demo profile once (setting demo_documents_v1:<id>). */
export function addDemoDocuments(store: Store, profileId: string): void {
  if (store.getSetting(DEMO_DOCUMENTS_KEY + profileId)) return
  const written: string[] = []
  try {
    store.transaction(() => {
      const medicines = store.listMedicines(profileId)
      const events = store.listTimelineEvents(profileId)
      for (const d of DOCS) {
        const bytes = textPdf(d.pages)
        const hash = sha256(bytes)
        if (store.findDocumentBySha(profileId, hash)) continue
        const storedPath = writeOriginal(store, bytes, 'application/pdf', d.fileName)
        written.push(storedPath)
        const id = store.addDocument({ profileId, kind: d.kind, title: d.title, datedOn: d.datedOn, author: d.author, note: null, sha256: hash, storedPath, mime: 'application/pdf', originalName: d.fileName, sizeBytes: bytes.byteLength })
        store.saveDocumentText(id, {
          pageCount: d.pages.length,
          state: 'read',
          failedPages: [],
          pages: d.pages.map((lines, i) => ({ page: i + 1, source: 'text' as const, text: lines.filter(Boolean).join('\n') }))
        })
        if (d.link && 'medicine' in d.link) {
          const name = d.link.medicine
          const m = medicines.find((x) => x.name === name)
          if (m) store.addDocumentLink(id, { type: 'medicine', id: m.id })
        } else if (d.link) {
          const title = d.link.event
          // The event nearest the document's date with that title.
          const e = events.filter((x) => x.title === title).sort((a, b) => Math.abs(Date.parse(a.startsOn) - Date.parse(d.datedOn)) - Math.abs(Date.parse(b.startsOn) - Date.parse(d.datedOn)))[0]
          if (e) store.addDocumentLink(id, { type: 'event', id: e.id })
        }
      }
      store.setSetting(DEMO_DOCUMENTS_KEY + profileId, new Date().toISOString())
    })
  } catch (err) {
    for (const p of written) removeOriginal(store, p)
    throw err
  }
}
