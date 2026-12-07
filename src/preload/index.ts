import { contextBridge, ipcRenderer } from 'electron'
import type { SearchHit } from '../main/search'
import type { Schema, Database } from '../main/databases'
import type { Conflict, Resolution } from '../main/conflicts'

const api = {
  chooseWorkspace: (): Promise<string | null> => ipcRenderer.invoke('workspace:choose'),
  listPages: () => ipcRenderer.invoke('pages:list'),
  readPage: (rel: string) => ipcRenderer.invoke('pages:read', rel),
  writePage: (rel: string, data: Record<string, unknown>, body: string): Promise<void> => ipcRenderer.invoke('pages:write', rel, data, body),
  readRaw: (rel: string): Promise<string> => ipcRenderer.invoke('pages:readRaw', rel),
  listConflicts: (): Promise<Conflict[]> => ipcRenderer.invoke('conflicts:list'),
  resolveConflict: (c: Conflict, how: Resolution, merged?: string): Promise<void> => ipcRenderer.invoke('conflicts:resolve', c, how, merged),
  listDatabases: (): Promise<{ path: string; name: string }[]> => ipcRenderer.invoke('db:list'),
  createDatabase: (schema: Schema): Promise<string> => ipcRenderer.invoke('db:create', schema),
  readDatabase: (rel: string): Promise<Database> => ipcRenderer.invoke('db:read', rel),
  addRow: (rel: string): Promise<void> => ipcRenderer.invoke('db:addRow', rel),
  updateCell: (rel: string, id: string, col: string, v: unknown): Promise<void> => ipcRenderer.invoke('db:updateCell', rel, id, col, v),
  deleteRow: (rel: string, id: string): Promise<void> => ipcRenderer.invoke('db:deleteRow', rel, id),
  search: (q: string): Promise<SearchHit[]> => ipcRenderer.invoke('search:query', q),
  createPage: (rel: string): Promise<void> => ipcRenderer.invoke('pages:create', rel)
}
contextBridge.exposeInMainWorld('api', api)
export type Api = typeof api
