import { contextBridge, ipcRenderer } from 'electron'
import type { DesktopRuntime, TaskState } from '../../src/runtime'

const runtime: DesktopRuntime = {
  platform: process.platform,
  electron: process.versions.electron,
  start: query => ipcRenderer.invoke('compass:start', query),
  snapshot: () => ipcRenderer.invoke('compass:state'),
  onChange(listener) {
    const handle = (_event: Electron.IpcRendererEvent, state: TaskState) => listener(state)
    ipcRenderer.on('compass:change', handle)
    return () => { ipcRenderer.removeListener('compass:change', handle) }
  },
  listReports: kind => ipcRenderer.invoke('compass:list', kind),
  readReport: id => ipcRenderer.invoke('compass:read', id),
  openFolder: id => ipcRenderer.invoke('compass:folder', id),
}

contextBridge.exposeInMainWorld('desktopRuntime', runtime)
