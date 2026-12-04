/**
 * Jot as a Loft app (built with `vite build --mode loft`, published to the mesh as "jot").
 *
 *  - Who you are: Loft's PigeonIdP name. Loft never gives an app the account's keys; it gives Jot a key of
 *    Jot's own for the person, the same on all their devices (permission: keys). That key keeps their list
 *    of workspaces and signs what they write, as an account's keys do on jot.ooo.
 *  - Light and dark: Loft's.
 *  - Nothing is kept in the frame (it has no storage of its own): workspaces come from the person's list on
 *    the storage servers each time Jot opens.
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
