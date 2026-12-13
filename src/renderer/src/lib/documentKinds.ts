// The four document shelves (Stage 6 part 2), in screen order. One place for their names and icons.
import { ClipboardList, Paperclip, Pill, ScanLine, type LucideIcon } from 'lucide-react'
import type { DocumentKind } from '../../../shared/types'

export const SHELVES: { kind: DocumentKind; label: string; one: string; Icon: LucideIcon }[] = [
  { kind: 'prescription', label: 'Prescriptions', one: 'Prescription', Icon: Pill },
  { kind: 'imaging', label: 'Imaging reports', one: 'Imaging report', Icon: ScanLine },
  { kind: 'visit_note', label: 'Visit notes', one: 'Visit note', Icon: ClipboardList },
  { kind: 'other', label: 'Other', one: 'Other', Icon: Paperclip }
]

export const kindWord = (k: DocumentKind): string => SHELVES.find((s) => s.kind === k)?.one ?? 'Other'
