import { describe, expect, it } from 'vitest'
import { needsChecking } from '../../src/core/review-rules'
import type { ReviewIssue } from '../../src/shared/types'

const check = (field: ReviewIssue['field']): ReviewIssue => ({ field, kind: 'low_confidence', severity: 'check', message: 'Check this.' })

describe('needsChecking (audit A18, A32)', () => {
  it('correcting the flag does not clear a check on the value', () => {
    expect(needsChecking({ accepted: false, corrected: ['labFlag'], issues: [check('value')] })).toBe(true)
  })
  it('correcting the field that had the check clears it', () => {
    expect(needsChecking({ accepted: false, corrected: ['value'], issues: [check('value')] })).toBe(false)
  })
  it('a meaning issue always needs checking until accepted', () => {
    const meaning: ReviewIssue = { ...check('value'), kind: 'implausible', severity: 'meaning' }
    expect(needsChecking({ accepted: false, corrected: ['value'], issues: [meaning] })).toBe(true)
    expect(needsChecking({ accepted: true, corrected: [], issues: [meaning] })).toBe(false)
  })
  it('an untouched row needs checking; a corrected clear row does not', () => {
    expect(needsChecking({ accepted: false, corrected: [], issues: [] })).toBe(true)
    expect(needsChecking({ accepted: false, corrected: ['unit'], issues: [] })).toBe(false)
  })
})
