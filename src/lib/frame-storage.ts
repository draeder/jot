/**
 * In Loft, Jot runs in a frame with no address of its own, where the browser keeps nothing (IndexedDB
 * refuses it). Jot keeps its workspaces here in memory instead, for this visit: they come from the person's
 * list on the storage servers each time (composables/useJot.ts). Imported first, before anything opens one.
 */
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { IN_LOFT } from './loft'

if (IN_LOFT) {
  Object.defineProperty(globalThis, 'indexedDB', { value: new IDBFactory(), configurable: true, writable: true })
  Object.defineProperty(globalThis, 'IDBKeyRange', { value: IDBKeyRange, configurable: true, writable: true })
}
