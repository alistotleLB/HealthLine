import { describe, expect, it } from 'vitest'
import { suggestDocumentDate } from '../../src/core/docdate'

const T = '2026-12-13'
const one = (text: string) => suggestDocumentDate([{ page: 1, text }], T)

describe('suggestDocumentDate', () => {
  it('prefers a labelled date over an earlier unlabelled one', () => {
    expect(one('Printed 01/02/2026 10:00\nDr Nadim Saliba\nDate: 18 Nov 2026')).toEqual({ day: '2026-11-18', printed: '18 Nov 2026', page: 1 })
  })

  it('takes the first date when none is labelled', () => {
    expect(one('Cedar Imaging\n2026-05-18\nfollowed by 2026-06-01')?.day).toBe('2026-05-18')
  })

  it('skips birthdays, expiry dates and next appointments', () => {
    expect(one('Patient: Mira Haddad, date of birth 14/07/1985\nNext visit: 2026-03-01\nValid until 30/12/2026\nBeirut, le 03/02/2026')?.day).toBe('2026-02-03')
    expect(one('Née le 14/07/1985')).toBeNull()
    expect(one('DOB 1985-07-14')).toBeNull()
  })

  it('never suggests a date after today or before 1900', () => {
    expect(one('Date: 2027-01-05')).toBeNull()
    expect(one('Date: 1899-12-31\nIssued 2026-12-13')?.day).toBe('2026-12-13')
  })

  it('reads an either-way date only when the document shows its order', () => {
    expect(one('Date: 04/05/2025')).toBeNull()
    expect(one('Date: 04/05/2025\nPrinted 25/05/2025')?.day).toBe('2025-05-04')
    expect(one('Date: 04/05/2025\nPrinted 05/25/2025')?.day).toBe('2025-04-05')
  })

  it('looks across pages in order and reports the page', () => {
    expect(suggestDocumentDate([{ page: 1, text: 'No dates here' }, { page: 2, text: 'Ordonnance du 12 mars 2026' }], T)).toEqual({ day: '2026-03-12', printed: '12 mars 2026', page: 2 })
  })

  it('returns nothing for text without dates', () => {
    expect(one('Atorvastatin 20 mg, one tablet at night')).toBeNull()
    expect(suggestDocumentDate([], T)).toBeNull()
  })
})
