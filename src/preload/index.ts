import { contextBridge, ipcRenderer } from 'electron'
import type { Conflict, Resolution } from '../main/conflicts'

const api = {
  chooseWorkspace: (): Promise<string | null> => ipcRenderer.invoke('workspace:choose'),
  listPages: () => ipcRenderer.invoke('pages:list'),
  readPage: (rel: string) => ipcRenderer.invoke('pages:read', rel),
  writePage: (rel: string, data: Record<string, unknown>, body: string): Promise<void> => ipcRenderer.invoke('pages:write', rel, data, body),
  readRaw: (rel: string): Promise<string> => ipcRenderer.invoke('pages:readRaw', rel),
  listConflicts: (): Promise<Conflict[]> => ipcRenderer.invoke('conflicts:list'),
  resolveConflict: (c: Conflict, how: Resolution, merged?: string): Promise<void> => ipcRenderer.invoke('conflicts:resolve', c, how, merged),
  createPage: (rel: string): Promise<void> => ipcRenderer.invoke('pages:create', rel)
}
contextBridge.exposeInMainWorld('api', api)
export type Api = typeof api
