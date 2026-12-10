import { contextBridge, ipcRenderer } from 'electron'
import type { Version } from '../main/history'
import type { SyncStatus, OneDriveInfo } from '../main/syncstatus'
import type { Attached, Backlink } from '../main/attachments'
import type { TrashEntry } from '../main/trash'
import type { Thread } from '../main/comments'
import type { WorkspaceConfig } from '../main/config'
import type { TypedHit } from '../main/search'
import type { Schema, Column, Database } from '../main/databases'
import type { Issue } from '../main/dbtools'
import type { Conflict, Resolution } from '../main/conflicts'
import type { Keymap } from '../main/keymap'
import type { Snapshot } from '../main/snapshot'
import type { Scope, ExportFormat } from '../main/exporter'
import type { ImportResult } from '../main/importer'
import type { SyncEvent } from '../main/syncwatch'

/** An HKB document opened on the web (hant-notidian#86): its version, and whether HKB lets it be edited. */
export interface HkbInfo { version: string; readonly: boolean }
import type { FileNode, TextFile, TextFormat, Unchanged } from '../main/files'
import type { HkbStatus } from '../main/hkbDesktop'

const api = {
  currentWorkspace: (): Promise<string | null> => ipcRenderer.invoke('workspace:current'),
  /** HKB connected as a knowledge base (desktop, hant-notidian#102). */
  hkbStatus: (): Promise<HkbStatus> => ipcRenderer.invoke('hkb:status'),
  /** Opens HKB's login page in the browser and waits for the sign-in. */
  hkbLogin: (): Promise<HkbStatus> => ipcRenderer.invoke('hkb:login'),
  hkbLogout: (): Promise<HkbStatus> => ipcRenderer.invoke('hkb:logout'),
  /** Signs in to the HKB at this address in the browser, then opens its workspace (made the first time). */
  hkbAdd: (url: string): Promise<string> => ipcRenderer.invoke('hkb:add', url),
  /** Stops a sign-in waiting in the browser. */
  hkbCancel: (): Promise<HkbStatus> => ipcRenderer.invoke('hkb:cancel'),
  chooseWorkspace: (): Promise<string | null> => ipcRenderer.invoke('workspace:choose'),
  listPages: () => ipcRenderer.invoke('pages:list'),
  listFiles: (open?: string[]): Promise<FileNode[]> => ipcRenderer.invoke('files:list', open),
  readText: (rel: string, since?: number | null): Promise<TextFile | Unchanged | null> => ipcRenderer.invoke('files:readText', rel, since),
  /** Returns the new mtime; with `base`, refuses (CHANGED_ON_DISK) when the file changed on disk unless `force`. */
  writeText: (rel: string, text: string, base?: number, force?: boolean, format?: TextFormat): Promise<number> => ipcRenderer.invoke('files:writeText', rel, text, base, force, format),
  createFile: (rel: string): Promise<string> => ipcRenderer.invoke('files:create', rel),
  moveEntry: (rel: string, toDir: string): Promise<string> => ipcRenderer.invoke('files:move', rel, toDir),
  copyEntry: (rel: string, toDir: string): Promise<string> => ipcRenderer.invoke('files:copy', rel, toDir),
  /** What a link points at in the workspace: a folder, a file, or nothing. */
  fileKind: (rel: string): Promise<'dir' | 'file' | null> => ipcRenderer.invoke('files:kind', rel),
  readPage: (rel: string): Promise<{ path: string; data: Record<string, unknown>; body: string; hkb?: HkbInfo }> => ipcRenderer.invoke('pages:read', rel),
  /** `base`: the HKB version the page was opened at (HKB documents on the web only); the answer has the new one. */
  writePage: (rel: string, data: Record<string, unknown>, body: string, base?: string | null): Promise<{ hkb?: { version: string } } | null | void> => ipcRenderer.invoke('pages:write', rel, data, body, base),
  readRaw: (rel: string): Promise<string> => ipcRenderer.invoke('pages:readRaw', rel),
  listConflicts: (): Promise<Conflict[]> => ipcRenderer.invoke('conflicts:list'),
  resolveConflict: (c: Conflict, how: Resolution, merged?: string): Promise<void> => ipcRenderer.invoke('conflicts:resolve', c, how, merged),
  listDatabases: (): Promise<{ path: string; name: string; icon?: string }[]> => ipcRenderer.invoke('db:list'),
  renameEntry: (rel: string, name: string): Promise<string> => ipcRenderer.invoke('pages:rename', rel, name),
  relinkPending: (from: string, to: string, page: string, text: string): Promise<string> => ipcRenderer.invoke('pages:relinkPending', from, to, page, text),
  syncTitle: (rel: string): Promise<{ path: string; renamed: boolean; taken?: boolean }> => ipcRenderer.invoke('pages:syncTitle', rel),
  duplicatePage: (rel: string): Promise<string> => ipcRenderer.invoke('pages:duplicate', rel),
  setPageIcon: (rel: string, icon: string): Promise<void> => ipcRenderer.invoke('pages:setIcon', rel, icon),
  setDatabaseIcon: (rel: string, icon: string): Promise<void> => ipcRenderer.invoke('db:setIcon', rel, icon),
  renameDatabase: (rel: string, name: string): Promise<string> => ipcRenderer.invoke('db:rename', rel, name),
  createFolder: (rel: string): Promise<string> => ipcRenderer.invoke('folders:create', rel),
  createDatabase: (schema: Schema): Promise<string> => ipcRenderer.invoke('db:create', schema),
  readDatabase: (rel: string): Promise<Database> => ipcRenderer.invoke('db:read', rel),
  updateSchema: (rel: string, cols: Column[]): Promise<Schema> => ipcRenderer.invoke('db:updateSchema', rel, cols),
  addRow: (rel: string, template?: string, extra?: Record<string, unknown>): Promise<void> => ipcRenderer.invoke('db:addRow', rel, template, extra),
  updateDbSettings: (rel: string, patch: Partial<Pick<Schema, 'description' | 'defaultView' | 'display' | 'defaultTemplate' | 'viewDefaults'>>): Promise<Schema> => ipcRenderer.invoke('db:settings', rel, patch),
  renameColumnKey: (rel: string, from: string, to: string): Promise<{ rows: number }> => ipcRenderer.invoke('db:renameKey', rel, from, to),
  deleteDatabase: (rel: string): Promise<void> => ipcRenderer.invoke('db:delete', rel),
  validateDatabase: (rel: string): Promise<Issue[]> => ipcRenderer.invoke('db:validate', rel),
  revealDatabase: (rel: string): Promise<string> => ipcRenderer.invoke('db:reveal', rel),
  listRowTemplates: (rel: string): Promise<string[]> => ipcRenderer.invoke('db:templates', rel),
  saveRowTemplate: (rel: string, name: string, fromRow?: string): Promise<string[]> => ipcRenderer.invoke('db:saveTemplate', rel, name, fromRow),
  deleteRowTemplate: (rel: string, name: string): Promise<string[]> => ipcRenderer.invoke('db:deleteTemplate', rel, name),
  exportCsv: (rel: string): Promise<{ file: string; rows: number } | null> => ipcRenderer.invoke('db:exportCsv', rel),
  importCsv: (rel?: string, name?: string): Promise<{ path: string; rows: number; skipped: string[]; ambiguous: string[]; unmatched: string[] } | null> => ipcRenderer.invoke('db:importCsv', rel, name),
  updateCell: (rel: string, id: string, col: string, v: unknown): Promise<string> => ipcRenderer.invoke('db:updateCell', rel, id, col, v),
  pressButton: (rel: string, id: string, col: string): Promise<string> => ipcRenderer.invoke('db:pressButton', rel, id, col),
  deleteRow: (rel: string, id: string): Promise<void> => ipcRenderer.invoke('db:deleteRow', rel, id),
  search: (q: string): Promise<TypedHit[]> => ipcRenderer.invoke('search:query', q),
  readKeymap: (): Promise<Keymap> => ipcRenderer.invoke('keymap:read'),
  writeKeymap: (m: Keymap): Promise<Keymap> => ipcRenderer.invoke('keymap:write', m),
  readConfig: (): Promise<WorkspaceConfig> => ipcRenderer.invoke('config:read'),
  writeConfig: (c: Partial<WorkspaceConfig>): Promise<WorkspaceConfig> => ipcRenderer.invoke('config:write', c),
  exportData: (): Promise<{ dest: string; files: number } | null> => ipcRenderer.invoke('data:export'),
  importData: (): Promise<{ folder: string; files: number } | null> => ipcRenderer.invoke('data:import'),
  listSnapshots: (): Promise<Snapshot[]> => ipcRenderer.invoke('snapshot:list'),
  createSnapshot: (): Promise<Snapshot> => ipcRenderer.invoke('snapshot:create'),
  restoreSnapshot: (name: string): Promise<string> => ipcRenderer.invoke('snapshot:restore', name),
  revealSnapshots: (): Promise<string> => ipcRenderer.invoke('snapshot:reveal'),
  exportAs: (scope: Scope, format: ExportFormat | 'pdf'): Promise<{ file: string } | null> => ipcRenderer.invoke('export:run', scope, format),
  importFrom: (kind: 'notion' | 'obsidian'): Promise<ImportResult | null> => ipcRenderer.invoke('import:run', kind),
  onImportProgress: (cb: (p: { done: number; total: number; what: string }) => void): (() => void) => {
    const h = (_e: unknown, p: { done: number; total: number; what: string }) => cb(p)
    ipcRenderer.on('import:progress', h)
    return () => { ipcRenderer.removeListener('import:progress', h) }
  },
  whoami: (): Promise<string> => ipcRenderer.invoke('comments:who'),
  listThreads: (page: string): Promise<Thread[]> => ipcRenderer.invoke('comments:list', page),
  addThread: (page: string, anchor: string, text: string): Promise<Thread[]> => ipcRenderer.invoke('comments:add', page, anchor, text),
  replyThread: (page: string, id: string, text: string): Promise<Thread[]> => ipcRenderer.invoke('comments:reply', page, id, text),
  resolveThread: (page: string, id: string, r: boolean): Promise<Thread[]> => ipcRenderer.invoke('comments:resolve', page, id, r),
  recentWorkspaces: (): Promise<string[]> => ipcRenderer.invoke('workspace:recent'),
  openWorkspace: (ws: string): Promise<string> => ipcRenderer.invoke('workspace:open', ws),
  revealWorkspace: (): Promise<string> => ipcRenderer.invoke('workspace:reveal'),
  workspaceLocations: (): Promise<{ path: string; inOneDrive: boolean; hkb?: string }[]> => ipcRenderer.invoke('workspace:locations'),
  removeWorkspace: (ws: string): Promise<void> => ipcRenderer.invoke('workspace:remove', ws),
  oneDriveFolders: (): Promise<string[]> => ipcRenderer.invoke('workspace:oneDriveFolders'),
  createWorkspace: (parent: string, name: string): Promise<string> => ipcRenderer.invoke('workspace:create', parent, name),
  moveWorkspace: (parent?: string): Promise<string | null> => ipcRenderer.invoke('workspace:move', parent),
  reveal: (rel: string): Promise<void> => ipcRenderer.invoke('shell:reveal', rel),
  deletePage: (rel: string): Promise<void> => ipcRenderer.invoke('pages:delete', rel),
  listTrash: (): Promise<TrashEntry[]> => ipcRenderer.invoke('trash:list'),
  restoreTrash: (id: string): Promise<string> => ipcRenderer.invoke('trash:restore', id),
  purgeTrash: (id: string): Promise<void> => ipcRenderer.invoke('trash:purge', id),
  openJournal: (): Promise<string> => ipcRenderer.invoke('journal:open'),
  saveAttachment: (page: string, name: string, bytes: ArrayBuffer): Promise<Attached> => ipcRenderer.invoke('attach:save', page, name, bytes),
  allPages: (): Promise<string[]> => ipcRenderer.invoke('links:pages'),
  backlinks: (page: string): Promise<Backlink[]> => ipcRenderer.invoke('links:backlinks', page),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('shell:openExternal', url),
  openFile: (rel: string): Promise<string> => ipcRenderer.invoke('shell:openFile', rel),
  listVersions: (rel: string): Promise<Version[]> => ipcRenderer.invoke('history:list', rel),
  readVersion: (rel: string, id: string): Promise<string> => ipcRenderer.invoke('history:read', rel, id),
  restoreVersion: (rel: string, id: string): Promise<void> => ipcRenderer.invoke('history:restore', rel, id),
  oneDrive: (): Promise<OneDriveInfo> => ipcRenderer.invoke('sync:onedrive'),
  onSyncEvent: (cb: (e: SyncEvent) => void): (() => void) => {
    const h = (_e: unknown, ev: SyncEvent) => cb(ev)
    ipcRenderer.on('sync:event', h)
    return () => { ipcRenderer.removeListener('sync:event', h) }
  },
  syncStatus: (): Promise<SyncStatus> => ipcRenderer.invoke('sync:status'),
  createPage: (rel: string): Promise<string> => ipcRenderer.invoke('pages:create', rel)
}
contextBridge.exposeInMainWorld('api', api)
export type Api = typeof api
