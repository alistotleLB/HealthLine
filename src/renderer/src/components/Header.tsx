import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, Folder, LayoutList, MessageSquareText, PenLine, Settings, TestTube, TrendingUp, Upload, User } from 'lucide-react'
import type { Profile } from '../../../shared/types'
import { getApi } from '../api'

export type NavKey = 'latest' | 'all-results' | 'timeline' | 'documents' | 'ask'

export const NAV: { key: NavKey; label: string; href: string; Icon: typeof TestTube }[] = [
  { key: 'latest', label: 'Latest', href: '#/', Icon: TestTube },
  { key: 'all-results', label: 'All results', href: '#/later/all-results', Icon: LayoutList },
  { key: 'timeline', label: 'Timeline', href: '#/later/timeline', Icon: TrendingUp },
  { key: 'documents', label: 'Documents', href: '#/later/documents', Icon: Folder },
  { key: 'ask', label: 'Ask my records', href: '#/later/ask', Icon: MessageSquareText }
]

function Logo() {
  return (
    <svg className="logo" viewBox="0 0 32 32" width={32} height={32} aria-hidden="true" focusable="false">
      <circle cx="16" cy="16" r="15" fill="#1f8a86" />
      <path d="M6 17h5l2.5-6 4 11 2.8-7H26" fill="none" stroke="#fff" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function ProfileMenu({
  profile,
  onSwitch,
  onOpenDemo,
  onOpenSettings
}: {
  profile: Profile | null
  onSwitch: (id: string) => void
  onOpenDemo: () => void
  onOpenSettings: () => void
}) {
  const [open, setOpen] = useState(false)
  const [profiles, setProfiles] = useState<Profile[] | null>(null)
  const [failed, setFailed] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    let alive = true
    setFailed(false)
    getApi()
      .then((api) => api.profiles.list())
      .then((list) => alive && setProfiles(list))
      .catch(() => alive && setFailed(true))
    const onDoc = (e: MouseEvent): void => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => {
      alive = false
      document.removeEventListener('mousedown', onDoc)
    }
  }, [open])

  useEffect(() => {
    if (open && profiles) menu.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus()
  }, [open, profiles])

  const close = (): void => {
    setOpen(false)
    button.current?.focus()
  }

  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])
    const i = items.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      items[(i + 1) % items.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      items[(i - 1 + items.length) % items.length]?.focus()
    } else if (e.key === 'Tab') setOpen(false)
  }

  const hasDemo = profiles?.some((p) => p.isDemo) ?? false
  return (
    <div className="profile" ref={wrap}>
      <button
        ref={button}
        type="button"
        className="btn btn-outline-light profile-button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <User aria-hidden="true" size={18} />
        <span className="profile-name">{profile ? profile.name : 'No profile yet'}</span>
        <ChevronDown aria-hidden="true" size={16} />
      </button>
      {open && (
        <div className="menu" role="menu" aria-label="Profiles" ref={menu} onKeyDown={onMenuKey}>
          {failed && <p className="menu-note">Couldn't load the profiles.</p>}
          {!failed && !profiles && <p className="menu-note">Loading profiles…</p>}
          {profiles?.map((p) => (
            <button
              key={p.id}
              type="button"
              role="menuitemradio"
              aria-checked={p.id === profile?.id}
              className="menu-item"
              onClick={() => {
                setOpen(false)
                if (p.id !== profile?.id) onSwitch(p.id)
              }}
            >
              <span className="menu-check">{p.id === profile?.id && <Check aria-hidden="true" size={16} />}</span>
              {p.name}
              {p.isDemo && <span className="caption"> (demo)</span>}
            </button>
          ))}
          {profiles && !hasDemo && (
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                setOpen(false)
                onOpenDemo()
              }}
            >
              <span className="menu-check" />
              Open the demo profile
            </button>
          )}
          {(profiles || failed) && (
            <>
              <div className="menu-sep" role="separator" />
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  setOpen(false)
                  onOpenSettings()
                }}
              >
                <span className="menu-check">
                  <Settings aria-hidden="true" size={16} />
                </span>
                Settings
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

export function Header({
  current,
  profile,
  onImport,
  onAddByHand,
  onSwitchProfile,
  onOpenDemo,
  onOpenSettings
}: {
  current: NavKey | null
  profile: Profile | null
  onImport: () => void
  onAddByHand: () => void
  onSwitchProfile: (id: string) => void
  onOpenDemo: () => void
  onOpenSettings: () => void
}) {
  return (
    <header className="app-header">
      <a className="brand" href="#/" aria-label="HealthLine, latest results">
        <Logo />
        <span className="brand-name">HealthLine</span>
      </a>
      <span className="header-divider" aria-hidden="true" />
      <nav aria-label="Main" className="main-nav">
        <ul>
          {NAV.map(({ key, label, href, Icon }) => (
            <li key={key}>
              <a href={href} className={key === current ? 'nav-item is-current' : 'nav-item'} aria-current={key === current ? 'page' : undefined}>
                <Icon aria-hidden="true" size={18} />
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="header-actions">
        <ProfileMenu profile={profile} onSwitch={onSwitchProfile} onOpenDemo={onOpenDemo} onOpenSettings={onOpenSettings} />
        <button type="button" className="btn btn-outline-light" onClick={onAddByHand}>
          <PenLine aria-hidden="true" size={18} />
          Add by hand
        </button>
        <button type="button" className="btn btn-primary" onClick={onImport}>
          <Upload aria-hidden="true" size={18} />
          Import reports
        </button>
      </div>
    </header>
  )
}
