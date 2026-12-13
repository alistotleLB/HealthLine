// Words and line icons for each kind of timeline entry: one meaning per icon, shared by Timeline and Ask my records.
import { Activity, FileText, FlaskConical, Paperclip, Pill, Stethoscope, Thermometer, type LucideIcon } from 'lucide-react'
import type { TimelineEntryKind } from '../../../shared/types'

export const KIND_LABEL: Record<TimelineEntryKind, string> = {
  lab_report: 'Lab report',
  medicine: 'Medicine',
  supplement: 'Supplement',
  measurement: 'Measurement',
  symptom: 'Symptom',
  illness: 'Illness',
  note: "Doctor's note",
  document: 'Document'
}

export const KIND_ICON: Record<TimelineEntryKind, LucideIcon> = {
  lab_report: FlaskConical,
  medicine: Pill,
  supplement: Pill,
  measurement: Activity,
  symptom: Stethoscope,
  illness: Thermometer,
  note: FileText,
  document: Paperclip
}
