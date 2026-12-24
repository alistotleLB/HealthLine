import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { Check, ChevronDown, Folder, Info, LayoutList, MessageSquareText, PenLine, Search, Settings, TestTube, TrendingUp, Trash2, Upload, User, UserPlus } from 'lucide-react'
import type { Profile } from '../../../shared/types'
import { getApi } from '../api'
import { UpdatePill } from './Release'

export type NavKey = 'latest' | 'all-results' | 'timeline' | 'documents' | 'ask'

export const NAV: { key: NavKey; label: string; href: string; Icon: typeof TestTube }[] = [
  { key: 'latest', label: 'Latest', href: '#/', Icon: TestTube },
  { key: 'all-results', label: 'All results', href: '#/all-results', Icon: LayoutList },
  { key: 'timeline', label: 'Timeline', href: '#/timeline', Icon: TrendingUp },
  { key: 'documents', label: 'Documents', href: '#/documents', Icon: Folder },
  { key: 'ask', label: 'Ask my records', href: '#/ask', Icon: MessageSquareText }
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
  onNewProfile,
  onDeleteProfile,
  onOpenSettings,
  onOpenAbout
}: {
  profile: Profile | null
  onSwitch: (id: string) => void
  onNewProfile: () => void
  onDeleteProfile: (profile: Profile) => void
  onOpenSettings: () => void
  onOpenAbout: () => void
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

  return (
    <div className="profile" ref={wrap}>
      <button
        ref={button}
        type="button"
        className="btn btn-outline-light profile-button"
        aria-haspopup="menu"
        aria-expanded={open}
        data-tour="profile"
        title={profile ? profile.name : undefined}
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
                button.current?.focus() // the item is about to go; a question asked first gives focus back here
                if (p.id !== profile?.id) onSwitch(p.id)
              }}
            >
              <span className="menu-check">{p.id === profile?.id && <Check aria-hidden="true" size={16} />}</span>
              {p.name}
              {p.isDemo && <span className="caption"> (demo)</span>}
            </button>
          ))}
          {profiles && (
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                setOpen(false)
                button.current?.focus()
                onNewProfile()
              }}
            >
              <span className="menu-check">
                <UserPlus aria-hidden="true" size={16} />
              </span>
              New profile…
            </button>
          )}
          {profiles && profile && (
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                setOpen(false)
                button.current?.focus()
                onDeleteProfile(profile)
              }}
            >
              <span className="menu-check">
                <Trash2 aria-hidden="true" size={16} />
              </span>
              Delete profile…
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
                  button.current?.focus()
                  onOpenSettings()
                }}
              >
                <span className="menu-check">
                  <Settings aria-hidden="true" size={16} />
                </span>
                Settings
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  setOpen(false)
                  // The menu item is about to go: focus the profile button first, so it gets focus back when About closes.
                  button.current?.focus()
                  onOpenAbout()
                }}
              >
                <span className="menu-check">
                  <Info aria-hidden="true" size={16} />
                </span>
                About HealthLine
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** Search everything from any screen (Ali 2026-12-13, "Both"). A box on wide windows, a magnifier button where the
 *  header has no room for one; both lead to the Search page, which has the full box. Hidden on the Search page itself. */
function HeaderSearch({ onSearch }: { onSearch: (query: string, replace: boolean) => boolean }) {
  const [value, setValue] = useState('')
  // Letters typed before the Search page has opened replace its address rather than adding one per letter.
  const opened = useRef(false)
  return (
    <div className="header-search" role="search">
      <div className="header-search-box">
        <Search className="header-search-icon" aria-hidden="true" size={18} />
        <input
          id="header-search"
          type="search"
          value={value}
          placeholder="Search everything"
          aria-label="Search everything"
          aria-keyshortcuts="Control+F"
          title="Search everything (Ctrl+F)"
          maxLength={200}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            // The first letter typed opens the Search page, which carries on with the same words (also any typed
            // while it opens).
            setValue(e.target.value)
            if (e.target.value.trim()) {
              opened.current = onSearch(e.target.value, opened.current)
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              opened.current = onSearch(value, opened.current)
            }
          }}
        />
      </div>
      <button
        type="button"
        className="btn btn-outline-light header-search-button"
        onClick={() => onSearch('', false)}
        aria-label="Search everything"
        title="Search everything (Ctrl+F)"
        aria-keyshortcuts="Control+F"
      >
        <Search aria-hidden="true" size={18} />
      </button>
    </div>
  )
}

export function Header({
  current,
  profile,
  showSearch,
  onNavigate,
  onSearch,
  onImport,
  onAddByHand,
  onSwitchProfile,
  onNewProfile,
  onDeleteProfile,
  onOpenSettings,
  onOpenAbout,
  onWhatsNew
}: {
  current: NavKey | null
  profile: Profile | null
  showSearch: boolean
  /** A link of the top bar was clicked (its #/ address). */
  onNavigate: (href: string) => void
  /** replace: change the address without a new history entry. Returns false when it asked first instead of going. */
  onSearch: (query: string, replace: boolean) => boolean
  onImport: () => void
  onAddByHand: () => void
  onSwitchProfile: (id: string) => void
  onNewProfile: () => void
  onDeleteProfile: (profile: Profile) => void
  onOpenSettings: () => void
  onOpenAbout: () => void
  /** The ready update's notes (the header pill's "See what's new"). */
  onWhatsNew: () => void
}) {
  const follow = (e: ReactMouseEvent, href: string): void => {
    e.preventDefault()
    onNavigate(href)
  }
  return (
    <header className="app-header">
      <a className="brand" href="#/" onClick={(e) => follow(e, '#/')} aria-label="HealthLine, latest results">
        <Logo />
        <span className="brand-name">HealthLine</span>
      </a>
      <span className="header-divider" aria-hidden="true" />
      <nav aria-label="Main" className="main-nav">
        <ul>
          {NAV.map(({ key, label, href, Icon }) => (
            <li key={key}>
              <a
                href={href}
                onClick={(e) => follow(e, href)}
                className={key === current ? 'nav-item is-current' : 'nav-item'}
                aria-current={key === current ? 'page' : undefined}
                data-tour={key}
              >
                <Icon aria-hidden="true" size={18} />
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {showSearch && <HeaderSearch onSearch={onSearch} />}
      <div className="header-actions">
        <UpdatePill onWhatsNew={onWhatsNew} />
        <ProfileMenu profile={profile} onSwitch={onSwitchProfile} onNewProfile={onNewProfile} onDeleteProfile={onDeleteProfile} onOpenSettings={onOpenSettings} onOpenAbout={onOpenAbout} />
        <button type="button" className="btn btn-outline-light" onClick={onAddByHand}>
          <PenLine aria-hidden="true" size={18} />
          Add by hand
        </button>
        <button type="button" className="btn btn-primary" onClick={onImport} data-tour="import">
          <Upload aria-hidden="true" size={18} />
          Import reports
        </button>
      </div>
    </header>
  )
}
