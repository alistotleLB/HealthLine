// Registers one ipcMain handler per channel in shared/api.ts IPC.
import { app, ipcMain } from 'electron'
import { IPC } from '../shared/api'
import type { AppInfo, NewProfile } from '../shared/types'
import { CATALOGUE } from './db/catalogue'
import { ensureDemoProfile } from './db/demo'
import { Store } from './db/store'
import { buildLatest } from './services/latest'

let store: Store | null = null

/** The store, opened once at userData (HEALTHLINE_DATA_DIR overrides userData in index.ts). */
export function getStore(): Store {
  if (!store) {
    store = Store.open(app.getPath('userData'))
    store.seedCatalogue(CATALOGUE) // idempotent: first run inserts, later runs pick up catalogue updates
  }
  return store
}

export function registerIpc(): void {
  const s = getStore()
  app.on('will-quit', () => {
    store?.close()
    store = null
  })

  ipcMain.handle(IPC.appInfo, (): AppInfo => ({ name: 'HealthLine', version: app.getVersion(), dataDir: s.dataDir }))
  ipcMain.handle(IPC.profilesList, () => s.listProfiles())
  ipcMain.handle(IPC.profilesCreate, (_e, input: NewProfile) => s.createProfile(input))
  ipcMain.handle(IPC.profilesGetActive, () => s.getActiveProfile())
  ipcMain.handle(IPC.profilesSetActive, (_e, id: string) => {
    if (typeof id !== 'string') throw new Error('Profile id must be text.')
    s.setActiveProfile(id)
  })
  ipcMain.handle(IPC.testsCatalogue, () => s.listTests())
  ipcMain.handle(IPC.homeLatest, (_e, profileId: string) => {
    if (typeof profileId !== 'string') throw new Error('Profile id must be text.')
    return buildLatest(s, profileId)
  })
  ipcMain.handle(IPC.demoOpen, () => {
    const profile = ensureDemoProfile(s)
    s.setActiveProfile(profile.id)
    return profile
  })
}
