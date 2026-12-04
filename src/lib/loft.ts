/**
 * Jot as a Loft app (built with `vite build --mode loft`, published to the mesh as "jot").
 *
 *  - Who you are: Loft's PigeonIdP name. Loft never gives an app the account's keys; it gives Jot a key of
 *    Jot's own for the person, the same on all their devices (permission: keys). That key keeps their list
 *    of workspaces and signs what they write, as an account's keys do on jot.ooo.
 *  - Light and dark: Loft's.
 *  - What Jot keeps (IndexedDB) Loft keeps on the device, so Jot opens with it at once and catches up from
 *    the person's list on the storage servers (lib/frame-storage.ts).
 */
export const IN_LOFT = import.meta.env?.MODE === 'loft'

export interface Loft {
  permissions: string[]
  theme: 'light' | 'dark'
  onTheme(f: (t: 'light' | 'dark') => void): void
  identity(): Promise<{ alias: string; pub: string }>
  appKey(): Promise<{ keys: Record<string, string>; voucher: unknown }>
}

let connecting: Promise<Loft | null> | null = null
/** Loft, when Jot runs in it (null on the site, or if Loft doesn't answer). */
export function loft(): Promise<Loft | null> {
  if (!IN_LOFT) return Promise.resolve(null)
  connecting ??= (async () => {
    // Given by Loft at run time (its spa/sdk.mjs), so not bundled; the path stays as written.
    // @ts-expect-error: no types for a file that only exists in Loft
    const mod = (await import('/loft-sdk.js').catch(() => null)) as { connectLoft(): Promise<unknown> } | null
    return ((await mod?.connectLoft().catch(() => null)) as Loft | null) ?? null
  })()
  return connecting
}

/** Jot's app ID in Loft (its publisher key and the name "jot"). */
export const JOT_LOFT_APP = '3svkib5y7rztbtlz26fksxwp4ye56sel'

const b64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/**
 * The key Loft gives Jot for the account with this private key (as Loft's lib/appkey.ts makes it): a page
 * signed in to the account on jot.ooo makes the same key, so it can keep the account's workspaces and Jot
 * in Loft's in step (composables/useJot.ts).
 */
export async function loftKeysFor(priv: string): Promise<{ pub: string; priv: string; [k: string]: string }> {
  const { derivePair, getSubtle } = await import('unsea')
  const digest = new Uint8Array(await getSubtle().digest('SHA-256', new TextEncoder().encode(`loft-app-key-v1:${JOT_LOFT_APP}:${priv}`)))
  return await derivePair(b64url(digest).slice(0, 43), `loft-app-key-v1|${JOT_LOFT_APP}`) as never
}
