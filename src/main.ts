import './lib/frame-storage'
import { createApp } from 'vue'
import App from './App.vue'
import '@fontsource-variable/archivo/wdth.css'
import './style.css'

createApp(App).mount('#app')

// A page left open keeps running the build it loaded with. It asks for
// version.json, never from a cache, when it starts, when it comes back into
// view and every minute, and reloads itself when a newer build is out, unless
// someone is in the middle of something (busy, below).
declare const __BUILD__: string
let newerBuild: string | null = null
// Busy: a note is open (the canvas marks the page), the cursor is in anything
// that takes typing, a sheet or other dialog is open, a name field (new
// workspace, rename, card title) is showing, or the search box holds a query.
const busy = (): boolean => {
  if (document.documentElement.dataset.writing === '1') return true
  const focused = document.activeElement as HTMLElement | null
  if (focused?.isContentEditable) return true
  if (focused instanceof HTMLTextAreaElement && !focused.readOnly) return true
  if (focused instanceof HTMLInputElement && !focused.readOnly && !['button', 'checkbox', 'radio', 'submit', 'reset', 'file', 'range', 'color', 'hidden'].includes(focused.type)) return true
  if (document.querySelector('[role="dialog"]')) return true
  for (const field of document.querySelectorAll<HTMLInputElement>('input[type="text"], input:not([type]), input[type="search"], input[type="password"], textarea')) {
    if (field.readOnly || field.disabled) continue
    if (field.type === 'search' ? field.value.trim() !== '' : true) return true
  }
  return false
}
const reloadWhenIdle = () => {
  if (!newerBuild || busy()) return
  const version = newerBuild.split(' ')[0]
  const url = new URL(location.href)
  if (url.searchParams.get('v') === version) return
  url.searchParams.set('v', version)
  location.replace(url.toString())
}
const checkBuild = async () => {
  try {
    const response = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' })
    if (!response.ok) return
    const { build } = await response.json()
    if (build && build !== __BUILD__) newerBuild = build
  } catch { /* offline: next check */ }
  if (newerBuild) reloadWhenIdle()
}
// (In Loft, Loft keeps the app up to date itself.)
if (import.meta.env.PROD && import.meta.env.MODE !== 'loft') {
  void checkBuild()
  setInterval(checkBuild, 60_000)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void checkBuild() })
  setInterval(() => { if (newerBuild) reloadWhenIdle() }, 5_000)
}
