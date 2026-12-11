import type { ComponentType, SVGProps } from 'react'
import { Activity, Bean, Beaker, Blend, Box, Droplet, FlaskConical, Gauge, HeartPulse, Percent, Pill, Sun } from 'lucide-react'

type IconComp = ComponentType<SVGProps<SVGSVGElement> & { size?: number | string; strokeWidth?: number | string }>

// Two organ shapes lucide does not have, drawn on the same 24 px grid and 2 px line.
function Thyroid(props: SVGProps<SVGSVGElement> & { size?: number | string; strokeWidth?: number | string }) {
  const { size = 24, strokeWidth = 2, ...rest } = props
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...rest}>
      <path d="M12 9.5c-.8-3.6-3.4-6-5.6-5.4C4 4.8 3.4 9 4 13.2c.5 3.6 2.4 6.3 4.6 6.3 2 0 3-2.4 3.4-5.5" />
      <path d="M12 9.5c.8-3.6 3.4-6 5.6-5.4 2.4.7 3 4.9 2.4 9.1-.5 3.6-2.4 6.3-4.6 6.3-2 0-3-2.4-3.4-5.5" />
      <path d="M9.5 12.5h5" />
    </svg>
  )
}

function Liver(props: SVGProps<SVGSVGElement> & { size?: number | string; strokeWidth?: number | string }) {
  const { size = 24, strokeWidth = 2, ...rest } = props
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...rest}>
      <path d="M3 8.5C3 6 5.5 4.5 9 4.5c4.5 0 9.5.8 11 2.5 1.2 1.4.6 3.6-1.4 4.8-2.6 1.6-5 2.6-6.8 4.6-1.6 1.8-3.1 3.6-4.6 3-1.3-.5-.6-2.6-1.4-4.3C5 13 3 11.6 3 8.5z" />
      <path d="M12 4.7c-.4 2.3-.2 4.6.8 6.6" />
    </svg>
  )
}

const ICONS: Record<string, { Icon: IconComp; color: string }> = {
  droplet: { Icon: Droplet, color: 'var(--icon-orange)' },
  blood: { Icon: Blend, color: 'var(--icon-rose)' },
  heart: { Icon: HeartPulse, color: 'var(--icon-rose)' },
  flask: { Icon: FlaskConical, color: 'var(--icon-blue)' },
  gauge: { Icon: Gauge, color: 'var(--icon-blue)' },
  sun: { Icon: Sun, color: 'var(--icon-gold)' },
  kidney: { Icon: Bean, color: 'var(--icon-orange)' },
  liver: { Icon: Liver, color: 'var(--icon-orange)' },
  thyroid: { Icon: Thyroid, color: 'var(--icon-purple)' },
  percent: { Icon: Percent, color: 'var(--icon-purple)' },
  cube: { Icon: Box, color: 'var(--icon-blue)' },
  pill: { Icon: Pill, color: 'var(--icon-teal)' },
  activity: { Icon: Activity, color: 'var(--icon-teal)' },
  beaker: { Icon: Beaker, color: 'var(--icon-blue)' }
}

export const TEST_ICON_KEYS = Object.keys(ICONS)

export function TestIcon({ icon, size = 22 }: { icon: string; size?: number }) {
  const entry = ICONS[icon] ?? { Icon: FlaskConical, color: 'var(--muted)' }
  const { Icon, color } = entry
  return <Icon className="test-icon" aria-hidden="true" focusable="false" size={size} strokeWidth={1.75} style={{ color }} />
}
