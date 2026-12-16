<template>
  <div class="app">
    <header class="topbar" :class="{ 'in-loft': IN_LOFT }">
      <button
        v-if="page === 'app'" class="menu-toggle" :aria-expanded="listShown" :aria-label="toggleLabel" :title="wide ? toggleLabel : undefined"
        @click="toggleList"
      >
        <Icon :name="!wide && showList ? 'close' : 'sidebar'" />
      </button>
      <!-- In Loft: no name, status, account or theme switch here (Loft has them). -->
      <a v-if="!IN_LOFT" href="/" class="brand" aria-label="Jot" @click.prevent="goApp">
        <img src="/jot-mark.svg" alt="" class="brand-mark" />
        <span class="wordmark">Jot</span>
      </a>

      <p v-if="!IN_LOFT" class="net" :class="statusClass" role="status">
        <span class="net-dot" aria-hidden="true" :title="statusText"></span>
        <span class="net-text">{{ statusText }}</span>
      </p>

      <SearchBox v-if="page === 'app'" class="topsearch" @pick="openCard" />

      <nav v-if="page === 'welcome'" class="nav" aria-label="Jot">
        <button class="nav-link nav-login" @click="login">Log in</button>
        <button class="btn btn-go nav-start" @click="start">Start writing</button>
      </nav>
      <nav v-if="page === 'app'" class="nav" aria-label="Jot">
        <button class="nav-link" :disabled="!current" @click="sheet = 'share'"><Icon name="share" /><span>Share</span></button>
        <button class="nav-link" title="Export and import" aria-label="Export and import" @click="sheet = 'data'"><Icon name="data" /><span class="wide-only">Export</span></button>
        <button class="nav-link" title="How jot works" aria-label="How jot works" @click="sheet = 'help'"><Icon name="help" /></button>
        <button v-if="!IN_LOFT" class="nav-link nav-login" @click="sheet = 'account'">{{ account ? account.alias : 'Log in' }}</button>
      </nav>
      <button
        v-if="!IN_LOFT"
        type="button" class="theme-switch"
        :aria-label="theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'" :title="theme === 'dark' ? 'Light mode' : 'Dark mode'"
        @click="setTheme(theme === 'dark' ? 'light' : 'dark')"
      >
        <svg v-if="theme === 'dark'" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5" /><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" /></svg>
        <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /></svg>
      </button>
    </header>

    <main v-if="deciding" class="main" />
    <main v-else-if="page === 'welcome'" class="main legal-main">
      <LandingPage @start="start" @login="login" @go="go" />
    </main>
    <main v-else-if="page === 'app'" class="main">
      <WorkspaceList :open="showList" :collapsed="wide && collapsed" @picked="showList = false">
        <!-- Not in Loft: no build line or site pages there (as Chess has no footer in Loft). -->
        <p v-if="!IN_LOFT" class="build" :title="buildTitle">Jot {{ shortBuild }}</p>
        <p class="phone-only"><a href="#" @click.prevent="sheet = 'data'; showList = false">Export and import</a> · <a href="#" @click.prevent="sheet = 'help'; showList = false">How jot works</a></p>
        <p v-if="!IN_LOFT"><a href="/welcome" @click.prevent="go('welcome')">About jot</a> · <a href="/privacy" @click.prevent="go('privacy')">Privacy</a> · <a href="/terms" @click.prevent="go('terms')">Terms</a></p>
      </WorkspaceList>
      <div v-if="showList" class="scrim" @click="showList = false" />
      <Canvas v-if="current" ref="canvas" :key="current.id" />
      <p v-else-if="loaded" class="hint center">Pick a workspace, or make a new one.</p>
      <p v-if="notice" class="notice" role="status">{{ notice }} <button class="btn btn-quiet" @click="notice = null">OK</button></p>
    </main>
    <main v-else class="main legal-main">
      <LegalPage :page="page" @back="goApp" />
    </main>

    <ShareSheet v-if="sheet === 'share' && current" :ws="current" @close="sheet = null" />
    <AccountSheet v-if="sheet === 'account'" @close="sheet = null" />
    <DataSheet v-if="sheet === 'data'" @close="sheet = null" />
    <HelpSheet v-if="sheet === 'help'" @close="sheet = null" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import AccountSheet from './components/AccountSheet.vue'
import Canvas from './components/Canvas.vue'
import DataSheet from './components/DataSheet.vue'
import HelpSheet from './components/HelpSheet.vue'
import Icon from './components/Icon.vue'
import LandingPage from './components/LandingPage.vue'
import LegalPage from './components/LegalPage.vue'
import SearchBox from './components/SearchBox.vue'
import ShareSheet from './components/ShareSheet.vue'
import WorkspaceList from './components/WorkspaceList.vue'
import { hasServers, startMesh, useMesh } from './composables/useMesh'
import { initIdentity, useIdentity } from './composables/useIdentity'
import { loadJot, openInvite, select, startSync, useJot } from './composables/useJot'
import { parseInvite } from './lib/links'
import { sendWaitingImages } from './lib/images'
import { local } from './lib/local'
import { IN_LOFT, loft } from './lib/loft'

declare const __BUILD__: string
const build = __BUILD__
// The footer shows the commit and when it was built; the rest (the packages' commits) on hover.
const shortBuild = build.replace(/\s*\([^)]*\)/, '')
const buildTitle = computed(() => `Jot ${build}\nPeer to peer on PeerPigeon${relay.value ? ` · ${/relay/.test(relay.value) ? relay.value : `relay ${relay.value}`}` : ''}`)

const { connected, starting, error: meshError, relay } = useMesh()
const { account } = useIdentity()
const { current, loaded, notice, workspaces, cards } = useJot()
// Logged in (on this device before): not new.
watch(account, (a) => { if (a) { markStarted(); if (page.value === 'welcome' && location.pathname === '/') page.value = 'app' } })

type Page = 'app' | 'welcome' | 'privacy' | 'terms'
const pageOf = (path: string): Page => (path === '/privacy' ? 'privacy' : path === '/terms' ? 'terms' : path === '/welcome' ? 'welcome' : 'app')
// In Loft: Jot itself first, and its other pages without changing the address (Loft's own).
const page = ref<Page>(IN_LOFT ? 'app' : pageOf(location.pathname))
const go = (p: Page) => { if (!IN_LOFT) history.pushState(null, '', p === 'app' ? '/' : `/${p}`); page.value = p; window.scrollTo(0, 0) }
const goApp = () => go('app')

// Someone new (no notes in this browser, no link to a workspace, not logged in) first sees what jot is, at
// "/"; after they start, or for anyone with notes, "/" is jot itself. The page about it stays at /welcome.
const STARTED = 'jot:started'
const started = (() => { try { return localStorage.getItem(STARTED) === '1' } catch { return true } })()
const markStarted = () => { try { localStorage.setItem(STARTED, '1') } catch { /* not kept */ } }
const deciding = ref(!IN_LOFT && !started && page.value === 'app' && !/^#\/(join|view)\//.test(location.hash))
const start = () => { markStarted(); go('app') }
const login = () => { markStarted(); go('app'); sheet.value = 'account' }
if (!IN_LOFT) window.addEventListener('popstate', () => { page.value = pageOf(location.pathname) })

const sheet = ref<'share' | 'account' | 'data' | 'help' | null>(null)
const showList = ref(false)
// The workspaces sidebar folds away on a wide screen too (Dan, Dec 16), remembered on this device; on a
// narrow one it stays a drawer, opened and closed with the same button.
const SIDEBAR_KEY = 'jot:sidebar-collapsed'
const collapsed = ref((() => { try { return localStorage.getItem(SIDEBAR_KEY) === '1' } catch { return false } })())
const wideQuery = typeof matchMedia === 'function' ? matchMedia('(min-width: 861px)') : null
const wide = ref(wideQuery?.matches ?? true)
wideQuery?.addEventListener?.('change', (e) => { wide.value = e.matches; showList.value = false })
const listShown = computed(() => (wide.value ? !collapsed.value : showList.value))
const toggleLabel = computed(() => (listShown.value ? (wide.value ? 'Hide workspaces' : 'Close workspaces') : (wide.value ? 'Show workspaces' : 'Workspaces')))
function toggleList(): void {
  if (!wide.value) { showList.value = !showList.value; return }
  collapsed.value = !collapsed.value
  try { localStorage.setItem(SIDEBAR_KEY, collapsed.value ? '1' : '0') } catch { /* private mode: not remembered */ }
}
const canvas = ref<InstanceType<typeof Canvas> | null>(null)

const statusClass = computed(() => (connected.value ? 'status-connected' : starting.value ? 'status-connecting' : 'status-off'))
const statusText = computed(() => (connected.value ? 'Connected' : starting.value ? 'Connecting' : meshError.value ? 'Offline' : 'Reconnecting'))

async function openCard(ws: string, card: string): Promise<void> {
  await select(ws)
  await nextTick()
  requestAnimationFrame(() => canvas.value?.focusCard(card))
}

/** A link to a workspace (#/join/… or #/view/…): opened, then taken out of the address. */
async function takeInvite(): Promise<void> {
  const invite = parseInvite(location.hash)
  if (!invite) {
    if (/^#\/(join|view)\//.test(location.hash)) notice.value = 'That link to a workspace isn’t complete: ask for it again.'
    return
  }
  history.replaceState(null, '', location.pathname + location.search)
  if (page.value !== 'app') page.value = 'app'
  await openInvite(invite)
}
window.addEventListener('hashchange', () => { void takeInvite() })

onMounted(async () => {
  const hadNotes = deciding.value ? (await local.workspaces()).length > 0 : true
  await loadJot()
  if (deciding.value) {
    // Notes from the first jot came over (or were here): not new.
    const fresh = !hadNotes && workspaces.value.length <= 1 && !cards.value.length
    if (fresh) page.value = 'welcome'
    else markStarted()
    deciding.value = false
  }
  await takeInvite()
  // Not connected at first (offline): jot works from this browser, and the mesh is tried again (useMesh).
  try { await startMesh() } catch (error) { console.warn('jot: not connected yet:', error) }
  await initIdentity()
  await startSync()
  if (await hasServers()) void sendWaitingImages()
})

// The theme switch (the page starts in the kept theme, or the system's: index.html).
const THEME_KEY = 'jot:theme'
const theme = ref<'light' | 'dark'>(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')
const setTheme = (next: 'light' | 'dark') => {
  theme.value = next
  document.documentElement.dataset.theme = next
  document.documentElement.style.colorScheme = next
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', next === 'dark' ? '#1b2430' : '#e8f6f9')
  try { localStorage.setItem(THEME_KEY, next) } catch { /* private mode: not remembered */ }
}
// In Loft: Loft's light or dark (it has the switch).
if (IN_LOFT) void loft().then((l) => { if (!l) return; setTheme(l.theme); l.onTheme((t) => setTheme(t)) })
</script>

<style scoped>
.app { height: 100dvh; display: flex; flex-direction: column; }

/* ---------- top bar (as PigeonFeed and PigeonChess) ---------- */
.topbar { height: var(--topbar); flex: none; display: flex; align-items: center; gap: 1.25rem; padding: 0 16px 0 20px; border-bottom: 1px solid var(--line); background: var(--paper); position: relative; z-index: 40; }
/* In Loft: no line under the top bar. */
.topbar.in-loft { border-bottom: 0; }
.brand { display: flex; align-items: center; gap: 0.5rem; padding: 0.25rem 0.35rem; margin-left: -0.35rem; border-radius: var(--radius); color: var(--ink); text-decoration: none; }
.brand:hover .wordmark { color: var(--sheen); }
.brand-mark { width: 26px; height: 26px; }
.wordmark { font-stretch: 125%; font-weight: 800; font-size: 1.2rem; letter-spacing: -0.02em; }
.net { display: flex; align-items: center; gap: 0.5rem; color: var(--ink-2); font-size: 0.875rem; white-space: nowrap; }
.net-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--line-strong); }
.status-connected .net-dot { background: var(--sheen); }
.status-connecting .net-dot { background: var(--slate); animation: blink 1.4s ease-in-out infinite; }
@keyframes blink { 50% { opacity: 0.3; } }
.topsearch { margin-left: auto; }
.nav { display: flex; align-items: center; gap: 0.15rem; margin-left: auto; }
.topsearch + .nav { margin-left: 0; }
.nav-link { display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.4rem 0.65rem; border-radius: var(--radius); font-weight: 500; color: var(--ink); }
.nav-link:hover:not(:disabled) { background: var(--wing); }
.nav-link:disabled { opacity: 0.4; }
.nav-start { margin-left: 0.5rem; }
.nav-login { border: 1px solid var(--line-strong); margin-left: 0.4rem; max-width: 12rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: block; }
.theme-switch { display: grid; place-items: center; width: 36px; height: 36px; flex: none; border-radius: var(--radius); color: var(--ink-2); }
.theme-switch:hover { color: var(--ink); }
.theme-switch svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.menu-toggle { display: grid; width: 40px; height: 40px; flex: none; place-items: center; border-radius: var(--radius); color: var(--ink); }

/* ---------- the page ---------- */
.main { flex: 1; min-height: 0; display: flex; position: relative; }
.legal-main { overflow: auto; display: block; }
.side-foot p, :deep(.side-foot p) { line-height: 1.6; }
:deep(.side-foot a) { color: inherit; }
.center { margin: auto; }
.scrim { display: none; }
.phone-only { display: none; }
.build { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: default; }
.notice { position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%); z-index: 20; background: var(--ink); color: var(--paper); padding: 0.45rem 0.5rem 0.45rem 0.9rem; border-radius: var(--radius); display: flex; align-items: center; gap: 0.6rem; box-shadow: 0 8px 24px rgba(28, 33, 38, 0.25); }
.notice .btn-quiet { color: var(--paper); }

@media (max-width: 1100px) {
  .wide-only { display: none; }
}
@media (max-width: 860px) {
  .topbar { padding: 0 8px; gap: 0.5rem; }
  .net-text { display: none; }
  .nav-link span { display: none; }
  .nav-login { max-width: 7rem; }
  .scrim { display: block; position: absolute; inset: 0; z-index: 25; background: rgba(28, 33, 38, 0.3); }
}
@media (max-width: 560px) {
  .wordmark { display: none; }
  .nav-link:not(.nav-login):nth-child(2), .nav-link:not(.nav-login):nth-child(3) { display: none; }
  :deep(.phone-only) { display: block; }
}
</style>
