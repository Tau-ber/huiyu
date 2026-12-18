import { contextBridge, ipcRenderer } from 'electron'
import type { API, Update } from '../shared/api'
const api: API = {
  socialBadge: () => ipcRenderer.invoke('companion:social', { op: 'badge' }),
  social: (command) => ipcRenderer.invoke('companion:social', command),
  onSocial: (cb) => {
    const listener = (_: unknown, details: import('../shared/social').SocialCount) => cb(details)
    ipcRenderer.on('companion:social', listener)
    return () => ipcRenderer.off('companion:social', listener)
  },
  onWake: (callback) => {
    const listener = (_: unknown, message?: string) => callback(message)
    ipcRenderer.on('companion:wake', listener)
    return () => ipcRenderer.off('companion:wake', listener)
  },
  run: (command) => ipcRenderer.invoke('companion:run', command),
  listen: (callback) => {
    const listener = (_: unknown, state: Update) => callback(state)
    ipcRenderer.on('companion:state', listener)
    return () => ipcRenderer.off('companion:state', listener)
  },
}
contextBridge.exposeInMainWorld('companion', api)
