/**
 * Who a person is on jot. Nobody has to sign in: a browser has keys of its own (PeerPigeon's, kept
 * between visits), and its workspaces are kept here. Signing in to an account (PigeonIdP: the same
 * accounts as PigeonChess, PigeonFeed and the console) brings a person's workspaces to every device.
 *
 * Accounts are signed records (pigeonidp/records): name, public keys, and the private keys sealed with
 * the password. The mesh's storage servers keep them (pigeonidp/accounts), not relays: a name belongs to
 * the key that claimed it first, and any app finds any account. Accounts are post-quantum
 * (version 2 records, unsea 3); an older one is moved over at its next login.
 */
import { computed, ref, shallowRef } from 'vue'
import * as unsea from 'unsea'
import { createAccountRecord, isPostQuantumRecord, openAccountRecord, upgradeAccountRecord, validAlias, type AccountRecord } from 'pigeonidp/records'
import { createAccountStore } from 'pigeonidp/accounts'
import { browserKeys, openRoom, signAs, type Keys } from './useMesh'
import { IN_LOFT, loft } from '@/lib/loft'

/** PigeonChess's namespace: an account made there signs in here, and a name is one person on both. */
const NAMESPACE = 'pigeon-chess'

// Staying signed in on this device until logging out: the account's keys, encrypted with an AES key kept
// in IndexedDB beside them. On a secure page (https, localhost) that key is the browser's own and will not
// be handed out (non-extractable). On a plain-http page there is no WebCrypto, so the key is kept as bytes
// and used with unsea's stand-in: weaker, but such a page can be changed in transit anyway.
const SESSION_DB = 'jot-session'
const openDb = (): Promise<IDBDatabase> => new Promise((resolve, reject) => {
  const req = indexedDB.open(SESSION_DB, 1)
  req.onupgradeneeded = () => req.result.createObjectStore('kv')
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(req.error)
})
const idb = async <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<T> => {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction('kv', mode).objectStore('kv'))
      req.onsuccess = () => resolve(req.result as T)
      req.onerror = () => reject(req.error)
    })
  } finally { db.close() }
}
const deviceKey = async (): Promise<CryptoKey> => {
  const subtle = unsea.getSubtle()
  if (unsea.hasNativeSubtle()) {
    const kept = await idb<CryptoKey | undefined>('readonly', (s) => s.get('device-key'))
    if (kept) return kept
    const key = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']) as CryptoKey
    await idb('readwrite', (s) => s.put(key, 'device-key'))
    return key
  }
  let raw = await idb<Uint8Array | undefined>('readonly', (s) => s.get('device-key-bytes'))
  if (!raw) {
    raw = crypto.getRandomValues(new Uint8Array(32))
    await idb('readwrite', (s) => s.put(raw, 'device-key-bytes'))
  }
  return subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}
async function keepSession(session: { alias: string; keys: Keys }): Promise<void> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await unsea.getSubtle().encrypt({ name: 'AES-GCM', iv }, await deviceKey(), new TextEncoder().encode(JSON.stringify(session)))
  await idb('readwrite', (s) => s.put({ iv, data }, 'session'))
}
async function keptSession(): Promise<{ alias: string; keys: Keys } | null> {
  const kept = await idb<{ iv: Uint8Array; data: ArrayBuffer } | undefined>('readonly', (s) => s.get('session'))
  if (!kept) return null
  const plain = await unsea.getSubtle().decrypt({ name: 'AES-GCM', iv: kept.iv as BufferSource }, await deviceKey(), kept.data)
  return JSON.parse(new TextDecoder().decode(plain))
}

/** The account signed in here, if any. */
const account = shallowRef<{ alias: string; keys: Keys } | null>(null)
/** This browser's own keys (once the mesh is up). */
const browser = shallowRef<Keys | null>(null)
/** The keys this page writes and reads with now. */
const keys = computed<Keys | null>(() => account.value?.keys ?? browser.value)
const signer = computed<string | null>(() => keys.value?.pub ?? null)
const ready = ref(false)

// Accounts live on the storage servers (pigeonidp/accounts), not on relays: any app finds any account,
// whatever relay it is on, and a name belongs to the key that claimed it first.
const accounts = createAccountStore({ open: (room: string, options: { owner?: string; signingKeys?: { pub: string; priv: string; qpub?: string; qpriv?: string } | null }) => openRoom(room, options) })

/** Keep a record on the storage servers (with the account's keys, newer versions too). 'taken': the name is another key's. */
async function publishRecord(record: AccountRecord, k: Keys | null = null): Promise<'ok' | 'taken'> {
  return accounts.publish(record, k)
}

/** The verified record for a name, from the storage servers. waitMs: keep asking that long. */
async function findRecord(alias: string, waitMs = 0): Promise<AccountRecord | null> {
  return accounts.find(NAMESPACE, alias, { waitMs })
}

const coded = (message: string, code: string) => Object.assign(new Error(message), { code })

/**
 * Puts what the storage servers hold of this account (its record, passkeys and notification settings) in the list
 * its post-quantum key signs (PigeonIdP spec §11.4): after signing in, and when the page opens signed in. Later than
 * the page's own start, and never in its way: what fails is done the next time.
 */
function coverAccount(alias: string, k: Keys): void {
  setTimeout(() => {
    void (async () => {
      if (account.value?.keys.pub !== k.pub || !k.qpriv) return
      const record = await accounts.find(NAMESPACE, alias, { waitMs: 15000 })
      if (record?.pub === k.pub && account.value?.keys.pub === k.pub) await accounts.cover(record, k)
    })().catch(() => {})
  }, 8000)
}

function signIn(alias: string, k: Keys): void {
  account.value = { alias, keys: k }
  signAs(k)
  try { localStorage.setItem('jot:username', alias) } catch { /* not kept */ }
  void keepSession({ alias, keys: k }).catch((e) => console.warn('Could not keep the session:', e))
  coverAccount(alias, k)
}

/**
 * In Loft: the person is Loft's (their PigeonIdP name), signing with Jot's own key for them, which Loft
 * gives (the same on all their devices: their workspaces follow them). No log in here.
 */
async function initFromLoft(): Promise<void> {
  const l = await loft()
  try {
    if (!l) throw new Error('Loft did not answer')
    const me = await l.identity()
    const k = (await l.appKey()).keys as unknown as Keys
    account.value = { alias: me.alias, keys: k }
    browser.value = k
    signAs(k)
  } catch (e) { console.warn('jot: not signed in to Loft:', e) }
  ready.value = true
}

/** Start: this browser's keys, and the account signed in here before (until logging out). */
export async function initIdentity(): Promise<void> {
  if (IN_LOFT) return initFromLoft()
  const session = await keptSession().catch(() => null)
  if (session?.alias && session.keys?.pub && session.keys.priv) {
    account.value = session
    signAs(session.keys)
    coverAccount(session.alias, session.keys)
  }
  browser.value = await browserKeys()
  ready.value = true
}

/** This browser's keys again (the node made again after it could not start). */
export async function refreshBrowserKeys(): Promise<void> {
  if (IN_LOFT) return
  browser.value = (await browserKeys()) ?? browser.value
}

export async function createAccount(alias: string, password: string): Promise<void> {
  if (!validAlias(alias)) throw coded("That name can't be used", 'bad-name')
  if (await findRecord(alias, 1000)) throw coded('That name is already taken', 'name-taken')
  const k = await unsea.generateRandomPair() as Keys // with post-quantum keys
  const record = await createAccountRecord({ alias, namespace: NAMESPACE, keys: k, password })
  if (await publishRecord(record, k) === 'taken') throw coded('That name is already taken', 'name-taken')
  await unsea.saveKeys(alias, k, password).catch(() => {})
  signIn(alias, k)
}

export async function logIn(alias: string, password: string): Promise<void> {
  // This device first: keys saved here at registration or an earlier login.
  let k: Keys | null = null
  try { k = (await unsea.loadKeys(alias, password)) as Keys ?? null } catch { k = null }
  const had = k
  let record: AccountRecord | null = null
  if (!k) {
    // Another device's account: the signed record from the storage servers. Right after the page opens
    // the links that hold it may still be forming.
    record = await findRecord(alias, 15000)
    if (!record) throw coded('Account not found', 'not-found')
    k = await openAccountRecord(record, password) as Keys // throws on a wrong password
  }
  // Bring the account up to date: post-quantum keys, and a version 2 record wherever accounts are kept.
  try {
    record ??= await findRecord(alias, 0)
    if (record && record.pub === k.pub) {
      if (isPostQuantumRecord(record)) {
        if (k.qpub !== record.qpub || !k.qpriv || !k.kpriv) k = await openAccountRecord(record, password) as Keys
      } else {
        const upgraded = await upgradeAccountRecord(record, password)
        k = upgraded.keys as Keys
        record = upgraded.record
        await publishRecord(record, k)
      }
    } else if (!record) {
      // An account kept only on this device: given to the storage servers now, post-quantum.
      if (!unsea.hasPostQuantumKeys(k)) k = unsea.upgradePair(k) as Keys
      await publishRecord(await createAccountRecord({ alias, namespace: NAMESPACE, keys: k, password }), k)
    }
  } catch (error) {
    console.warn('Could not bring the account up to date:', error)
  }
  if (k !== had) await unsea.saveKeys(alias, k, password).catch(() => {})
  signIn(record?.alias || alias, k)
}

export async function logOut(): Promise<void> {
  if (IN_LOFT) return // Loft signs in and out.
  account.value = null
  signAs(null)
  try { localStorage.removeItem('jot:username') } catch { /* nothing kept */ }
  await idb('readwrite', (s) => s.delete('session')).catch(() => {})
}

export function useIdentity() {
  return { account, browser, keys, signer, ready }
}
