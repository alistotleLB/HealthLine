import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type HealthlineApi } from '../shared/api'

const api: HealthlineApi = {
  app: { info: () => ipcRenderer.invoke(IPC.appInfo) },
  profiles: {
    list: () => ipcRenderer.invoke(IPC.profilesList),
    create: (input) => ipcRenderer.invoke(IPC.profilesCreate, input),
    getActive: () => ipcRenderer.invoke(IPC.profilesGetActive),
    setActive: (id) => ipcRenderer.invoke(IPC.profilesSetActive, id)
  },
  tests: { catalogue: () => ipcRenderer.invoke(IPC.testsCatalogue) },
  home: { latest: (profileId) => ipcRenderer.invoke(IPC.homeLatest, profileId) },
  demo: { open: () => ipcRenderer.invoke(IPC.demoOpen) }
}

contextBridge.exposeInMainWorld('healthline', api)
