// Typed measurements on the timeline (Stage 6, N-024). One fixed unit per kind, so HealthLine never converts them.
// The bounds only catch typing slips (a missing or extra digit); they are not clinical ranges and never flag a value.
import type { MeasurementKind } from '../shared/types'
import { parseNumber } from './parse'

export interface MeasurementDef {
  kind: MeasurementKind
  label: string // sentence case, as on screen
  unit: string // shown after the value
  /** Second value (diastolic) for blood pressure. */
  pair: boolean
  decimals: number // most decimals accepted
  min: number
  max: number
  /** Second value's bounds when pair. */
  min2?: number
  max2?: number
}

export const MEASUREMENTS: Record<MeasurementKind, MeasurementDef> = {
  weight: { kind: 'weight', label: 'Weight', unit: 'kg', pair: false, decimals: 1, min: 2, max: 400 },
  blood_pressure: { kind: 'blood_pressure', label: 'Blood pressure', unit: 'mmHg', pair: true, decimals: 0, min: 50, max: 260, min2: 30, max2: 160 },
  pulse: { kind: 'pulse', label: 'Pulse', unit: 'beats/min', pair: false, decimals: 0, min: 25, max: 250 },
  temperature: { kind: 'temperature', label: 'Temperature', unit: '°C', pair: false, decimals: 1, min: 30, max: 45 }
}

export const MEASUREMENT_KINDS = Object.keys(MEASUREMENTS) as MeasurementKind[]

export function isMeasurementKind(k: unknown): k is MeasurementKind {
  return typeof k === 'string' && Object.prototype.hasOwnProperty.call(MEASUREMENTS, k)
}

export type MeasurementCheck = { ok: true; value: number; value2: number | null } | { ok: false; field: 'value' | 'value2'; message: string }

function fmt(n: number): string {
  return String(n)
}

function readOne(text: string | null, label: string, unit: string, min: number, max: number, decimals: number): { ok: true; value: number } | { ok: false; message: string } {
  const t = (text ?? '').trim()
  if (!t) return { ok: false, message: `Type the ${label}.` }
  const p = parseNumber(t)
  if (!p || p.comparator || !Number.isFinite(p.value)) return { ok: false, message: `Type the ${label} as a number.` }
  if (p.decimals > decimals)
    return { ok: false, message: decimals === 0 ? `Type the ${label} as a whole number.` : `Use at most ${decimals} decimal place for the ${label}.` }
  if (p.value < min || p.value > max) return { ok: false, message: `Check the ${label}: ${t} ${unit} is outside ${fmt(min)} to ${fmt(max)} ${unit}.` }
  return { ok: true, value: p.value }
}

/** Parses and checks what was typed. Decimal commas are accepted ("82,4"). */
export function checkMeasurement(kind: MeasurementKind, value: string | null, value2: string | null): MeasurementCheck {
  const d = MEASUREMENTS[kind]
  if (!d.pair) {
    const a = readOne(value, d.label.toLowerCase(), d.unit, d.min, d.max, d.decimals)
    return a.ok ? { ok: true, value: a.value, value2: null } : { ok: false, field: 'value', message: a.message }
  }
  const a = readOne(value, 'top number (systolic)', d.unit, d.min, d.max, d.decimals)
  if (!a.ok) return { ok: false, field: 'value', message: a.message }
  const b = readOne(value2, 'bottom number (diastolic)', d.unit, d.min2!, d.max2!, d.decimals)
  if (!b.ok) return { ok: false, field: 'value2', message: b.message }
  if (b.value >= a.value) return { ok: false, field: 'value2', message: 'The bottom number (diastolic) should be lower than the top number. Check the order.' }
  return { ok: true, value: a.value, value2: b.value }
}

/** "82.4 kg", "128/84 mmHg". */
export function measurementText(m: { kind: MeasurementKind; value: number; value2: number | null }): string {
  const d = MEASUREMENTS[m.kind]
  const v = m.value.toFixed(Math.min(d.decimals, decimalsIn(m.value)))
  return d.pair && m.value2 !== null ? `${v}/${m.value2.toFixed(0)} ${d.unit}` : `${v} ${d.unit}`
}

function decimalsIn(n: number): number {
  const s = String(n)
  const i = s.indexOf('.')
  return i < 0 ? 0 : s.length - i - 1
}
