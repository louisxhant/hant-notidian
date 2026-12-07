import { contextBridge, ipcRenderer } from 'electron'

const api = {
  chooseWorkspace: (): Promise<string | null> => ipcRenderer.invoke('workspace:choose'),
  listPages: () => ipcRenderer.invoke('pages:list'),
  readPage: (rel: string) => ipcRenderer.invoke('pages:read', rel),
  writePage: (rel: string, data: Record<string, unknown>, body: string): Promise<void> => ipcRenderer.invoke('pages:write', rel, data, body),
  createPage: (rel: string): Promise<void> => ipcRenderer.invoke('pages:create', rel)
}
contextBridge.exposeInMainWorld('api', api)
export type Api = typeof api
