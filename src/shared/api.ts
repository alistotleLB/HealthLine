// The one bridge between renderer and main. Preload exposes it as window.healthline.
// Channel names are the keys of IPC below; the main process registers one handler per channel.
import type { AppInfo, LatestResponse, NewProfile, Profile, TestDef } from './types'

export interface HealthlineApi {
  app: { info(): Promise<AppInfo> }
  profiles: {
    list(): Promise<Profile[]>
    create(input: NewProfile): Promise<Profile>
    getActive(): Promise<Profile | null>
    setActive(id: string): Promise<void>
  }
  tests: { catalogue(): Promise<TestDef[]> }
  home: { latest(profileId: string): Promise<LatestResponse> }
  demo: { open(): Promise<Profile> } // creates the demo profile if missing, makes it active
}

export const IPC = {
  appInfo: 'app:info',
  profilesList: 'profiles:list',
  profilesCreate: 'profiles:create',
  profilesGetActive: 'profiles:getActive',
  profilesSetActive: 'profiles:setActive',
  testsCatalogue: 'tests:catalogue',
  homeLatest: 'home:latest',
  demoOpen: 'demo:open'
} as const

declare global {
  interface Window {
    healthline: HealthlineApi
  }
}
