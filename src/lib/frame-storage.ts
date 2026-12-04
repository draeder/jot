/**
 * In Loft, Jot runs in a frame with no address of its own, where the browser keeps nothing (IndexedDB
 * refuses it). Loft gives the frame an IndexedDB of its own that it keeps on the device, so Jot opens with
 * what it had last time and catches up from the mesh (Loft's runtime marks that with __loftIndexedDB). In
 * a Loft from before that, Jot keeps its workspaces here in memory for this visit, and they come from the
 * person's list on the storage servers each time (composables/useJot.ts). Imported first, before anything
 * opens one.
 */
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { IN_LOFT } from './loft'

if (IN_LOFT && !(globalThis as { __loftIndexedDB?: boolean }).__loftIndexedDB) {
  Object.defineProperty(globalThis, 'indexedDB', { value: new IDBFactory(), configurable: true, writable: true })
  Object.defineProperty(globalThis, 'IDBKeyRange', { value: IDBKeyRange, configurable: true, writable: true })
}
