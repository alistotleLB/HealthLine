// What the app shows when it opens (the first-run tour or What's new) and the changelog it is built from.
// CHANGELOG.md ships inside the app (electron-builder.yml `files`) and is the one source for What's new.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChangelogEntry, IntroDecision } from '../shared/types'
import { entriesBetween, introToShow, parseChangelog } from '../core/release'
import { app } from 'electron'
import type { Store } from './db/store'

/**
 * The folder holding package.json and CHANGELOG.md: the app itself when installed; the project folder otherwise
 * (out/main/index.js started directly, as the end-to-end tests do, makes Electron report its own version).
 */
export function appRoot(): string {
  return app.isPackaged ? app.getAppPath() : join(__dirname, '../..')
}

let version: string | null = null
/** HealthLine's version, from package.json (the only place it is kept). */
export function appVersion(): string {
  if (version) return version
  if (app.isPackaged) return (version = app.getVersion())
  try {
    version = (JSON.parse(readFileSync(join(appRoot(), 'package.json'), 'utf8')) as { version: string }).version
  } catch {
    version = app.getVersion()
  }
  return version
}

export const LAST_SEEN_KEY = 'app.lastSeenVersion'
export const TOUR_DONE_KEY = 'app.tourDone'

/** The changelog's entries, newest first; empty when the file is missing or unreadable (What's new then says so). */
export function readChangelog(appPath: string): ChangelogEntry[] {
  try {
    return parseChangelog(readFileSync(join(appPath, 'CHANGELOG.md'), 'utf8'))
  } catch {
    return []
  }
}

/**
 * Decides, then records this version as seen, so the tour and What's new each show only once (a reload shows nothing).
 * With no profile yet it also asks for the welcome step (every start until a profile exists). HEALTHLINE_SKIP_INTRO=1
 * (end-to-end tests that are not about the tour) shows nothing and records nothing.
 */
export function decideIntro(store: Store, version: string, changelog: ChangelogEntry[], skip = false): IntroDecision {
  if (skip) return { show: 'none', whatsNew: [] }
  const welcome = store.listProfiles().length === 0
  const decision = decideShow(store, version, changelog, welcome)
  return welcome ? { ...decision, welcome } : decision
}

/** welcome: the tour waits behind the welcome step, so a fresh install closed there still gets it next time (the
 *  version is recorded only once the tour can show; ending the tour records app.tourDone). */
function decideShow(store: Store, version: string, changelog: ChangelogEntry[], welcome: boolean): IntroDecision {
  const lastSeen = store.getSetting(LAST_SEEN_KEY)
  const show = introToShow({
    lastSeen,
    current: version,
    // An install from before 0.15.0 recorded no version: a profile or any setting (AI, backups) shows it was used.
    hasProfiles: store.listProfiles().length > 0 || store.hasSettingsOutside('app.'),
    tourDone: store.getSetting(TOUR_DONE_KEY) === '1'
  })
  if (!(welcome && show === 'tour')) store.setSetting(LAST_SEEN_KEY, version)
  if (show !== 'whats-new') return { show, whatsNew: [] }
  // Data from before 0.15.0 recorded no version: show this version's entry only, not the whole history.
  const whatsNew = entriesBetween(changelog, lastSeen, version).slice(0, lastSeen === null ? 1 : 3)
  // An update whose changelog says nothing (a stripped file) shows nothing rather than an empty dialog.
  return whatsNew.length > 0 ? { show, whatsNew } : { show: 'none', whatsNew: [] }
}

export function markTourDone(store: Store): void {
  store.setSetting(TOUR_DONE_KEY, '1')
}
