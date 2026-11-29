<template>
  <div
    class="note-card" :data-card-id="card.id"
    :class="{ selected, editing, linking, ink: ink === 'light', colored: !!card.color, grow: !!card.grow }"
    :style="{ left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${shownH}px`, background: card.color || undefined, '--card-bg': card.color || 'var(--surface)' }"
    @pointerdown="$emit('press', $event)"
  >
    <header ref="head" class="card-head" @pointerdown="startMove">
      <!-- The box is as wide as what is in it: a hidden copy of the text sizes it. -->
      <span v-if="naming" class="title-fit" :data-text="title">
        <input
          ref="titleInput" v-model="title" class="title-input" size="1" :maxlength="MAX_TITLE" aria-label="Card title"
          @keydown.enter.prevent="saveTitle" @keydown.esc.prevent="naming = false" @blur="saveTitle" @pointerdown.stop
        />
      </span>
      <h3 v-else class="title" :class="{ renamable: canEdit }" :title="canEdit ? 'Click to rename' : undefined" @pointerdown="titlePress = [$event.clientX, $event.clientY]" @pointerup="onTitleClick" @dblclick.stop>{{ card.title || 'Untitled' }}</h3>
      <div v-if="canEdit" class="head-tools" @pointerdown.stop>
        <label class="grow-toggle" title="Auto height: the card grows with what is in it">
          <input type="checkbox" :checked="!!card.grow" data-testid="auto-height" @change="setGrow(($event.target as HTMLInputElement).checked)" />
          <span>Auto height</span>
        </label>
        <button class="tool" title="Card colour" aria-label="Card colour" :aria-expanded="picking" @click="picking = !picking"><Icon name="palette" /></button>
        <button class="tool" title="Delete card" aria-label="Delete card" @click="$emit('delete')"><Icon name="trash" /></button>
      </div>
      <div v-if="picking" class="swatches" role="dialog" aria-label="Card colour" @pointerdown.stop>
        <button class="swatch none" :class="{ on: !card.color }" title="No colour" aria-label="No colour" @click="setColor(undefined)" />
        <button v-for="c in COLORS" :key="c" class="swatch" :class="{ on: card.color === c }" :style="{ background: c }" :title="c" :aria-label="c" @click="setColor(c)" />
        <label class="swatch custom" title="Any colour" aria-label="Any colour">
          <input type="color" :value="card.color || '#ffffff'" @change="setColor(($event.target as HTMLInputElement).value)" />
        </label>
      </div>
    </header>

    <div v-if="editing && editor" ref="formatBar" class="format" role="toolbar" aria-label="Formatting" @pointerdown.stop @mousedown.prevent>
      <button v-for="b in buttons" :key="b.label" class="fmt" :class="{ on: b.on?.() }" :title="b.label" :aria-label="b.label" :aria-pressed="b.on ? !!b.on() : undefined" @click="b.run()" v-html="b.face" />
      <span v-if="uploading" class="fmt-note">Adding picture…</span>
      <template v-if="inTable">
        <span class="fmt-sep" aria-hidden="true" />
        <button v-for="b in tableButtons" :key="b.label" class="fmt" :title="b.label" :aria-label="b.label" @click="b.run()" v-html="b.face" />
      </template>
    </div>

    <p v-if="editing && published" class="pub-note" role="note">⚠️ Published: anyone with the read-only link sees your changes.</p>

    <div ref="body" class="card-body note" @pointerdown.stop="onBodyPress" @dblclick.stop>
      <EditorContent :editor="editor" />
    </div>
    <p v-if="error" class="card-error" role="alert">{{ error }}</p>

    <span v-if="canEdit" class="resize" title="Drag to resize" aria-hidden="true" @pointerdown.stop="startResize" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { EditorContent, useEditor } from '@tiptap/vue-3'
import StarterKit from '@tiptap/starter-kit'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Placeholder } from '@tiptap/extensions'
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'
import { TableKit } from '@tiptap/extension-table'
import { common, createLowlight } from 'lowlight'
import { AllSelection, Selection, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import Icon from './Icon.vue'
import { JotImage } from '@/lib/jot-image'
import { addImage } from '@/lib/images'
import { MAX_CONTENT, MAX_TITLE, MIN_H, inkOn, type Card } from '@/lib/model'

const props = defineProps<{
  card: Card
  /** Where it is drawn now (moved or resized while dragging). */
  x: number; y: number; w: number; h: number
  selected: boolean
  linking: boolean
  canEdit: boolean
  zoom: number
  /** Its workspace is published: anyone with the read-only link sees what is written here. */
  published?: boolean
}>()
const emit = defineEmits<{
  press: [PointerEvent]
  move: [PointerEvent]
  resize: [PointerEvent]
  delete: []
  change: [Partial<Card>]
  editing: [boolean]
}>()

const COLORS = ['#fff4b8', '#ffd9b3', '#ffc9c9', '#f3d1f0', '#d6d8ff', '#c9e6ff', '#c8f0e1', '#dff3c4', '#2a3747', '#5a7187']
const lowlight = createLowlight(common)

const ink = computed(() => (props.card.color ? inkOn(props.card.color) : 'dark'))
const editing = ref(false)
const naming = ref(false)
const picking = ref(false)
const title = ref(props.card.title)
const titleInput = ref<HTMLInputElement | null>(null)
const error = ref('')
const uploading = ref(false)

const startMove = (e: PointerEvent) => { if (!naming.value) emit('move', e) }
const startResize = (e: PointerEvent) => emit('resize', e)

// A click on the title renames the card; a drag on it (the title bar) moves the card instead. Taken from
// the press and release, not the click: Safari sends no click after a press the canvas has taken (to drag).
const titlePress = ref<[number, number] | null>(null)
const onTitleClick = (e: PointerEvent) => {
  const p = titlePress.value
  titlePress.value = null
  if (p && Math.hypot(e.clientX - p[0], e.clientY - p[1]) < 4 && !props.linking) void startNaming()
}

const startNaming = async () => {
  if (!props.canEdit) return
  title.value = props.card.title
  naming.value = true
  await nextTick()
  titleInput.value?.select()
}
const saveTitle = () => {
  if (!naming.value) return
  naming.value = false
  const t = title.value.trim().slice(0, MAX_TITLE)
  if (t !== props.card.title) emit('change', { title: t })
}
const setColor = (c: string | undefined) => { picking.value = false; emit('change', { color: c?.toLowerCase() }) }

// ---------- auto height

const head = ref<HTMLElement | null>(null)
const formatBar = ref<HTMLElement | null>(null)
const body = ref<HTMLElement | null>(null)
/** The card's height with everything in it showing (its title bar, the formatting bar while open, the note). */
const natural = ref(0)
const measure = () => {
  const b = body.value
  const note = b?.querySelector('.ProseMirror') as HTMLElement | null
  if (!b || !note) return
  const pad = parseFloat(getComputedStyle(b).paddingTop) + parseFloat(getComputedStyle(b).paddingBottom)
  // Unscaled (the canvas zooms with a transform; offsetHeight is in the card's own pixels).
  const warn = (b.parentElement?.querySelector('.pub-note') as HTMLElement | null)?.offsetHeight ?? 0
  natural.value = Math.ceil((head.value?.offsetHeight ?? 0) + (formatBar.value?.offsetHeight ?? 0) + warn + note.scrollHeight + pad + 2)
}
/** The height it is drawn at: its own, or (auto height) what fits what is in it. */
const shownH = computed(() => (props.card.grow && natural.value ? Math.max(MIN_H, natural.value) : props.h))
/** The height to keep with the card (auto height: what fits), saved with its note so other views lay it out too. */
const fitted = (): Partial<Card> => {
  if (!props.card.grow || !natural.value) return {}
  const h = Math.max(MIN_H, natural.value)
  return Math.abs(h - props.card.h) > 2 ? { h } : {}
}
const setGrow = (on: boolean) => {
  measure()
  emit('change', on ? { grow: true, ...(natural.value ? { h: Math.max(MIN_H, natural.value) } : {}) } : { grow: undefined })
}
// Measured again whenever the note, the title bar or the formatting bar changes size: no timer.
let sizes: ResizeObserver | null = null
const watchSizes = () => {
  sizes?.disconnect()
  if (!props.card.grow || typeof ResizeObserver === 'undefined') return
  sizes = new ResizeObserver(() => measure())
  const note = body.value?.querySelector('.ProseMirror')
  for (const el of [head.value, formatBar.value, note]) if (el) sizes.observe(el)
  measure()
}


// ---------- the note

let saveTimer: ReturnType<typeof setTimeout> | null = null
let written: string | null = null
/** Typed here and not yet saved: a change from elsewhere waits (what is typed here is newer). */
let typed = false
const saveNow = (): boolean => {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
  typed = false
  // The note as last written (the editor may be gone by now: a card closing as it is deleted).
  const html = written ?? props.card.content
  const content = html === '<p></p>' ? '' : html
  if (content === props.card.content) return false
  if (content.length > MAX_CONTENT) { error.value = 'This note is too long to keep: make it shorter, or split it into another card.'; return false }
  error.value = ''
  // Auto height: the height that fits goes with the note (one change, one undo step).
  emit('change', { content, ...fitted() })
  return true
}
// Written as it is typed (a moment after each pause), so the people it is shared with see it.
const saveSoon = () => { if (saveTimer) clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 350) }

const insertFiles = (files: File[]): boolean => {
  const pictures = files.filter((f) => f.type.startsWith('image/'))
  if (!pictures.length || !props.canEdit) return false
  void (async () => {
    uploading.value = true
    error.value = ''
    try {
      for (const f of pictures) {
        const ref = await addImage(f)
        editor.value?.chain().focus().insertJotImage(JSON.stringify(ref)).run()
      }
    } catch (e) { error.value = (e as Error).message } finally { uploading.value = false }
  })()
  return true
}

/** A box ticked in a closed note: the tick put in the note (its item found from the box's own place). */
function tickClosed(view: EditorView, box: HTMLInputElement): void {
  if (!props.canEdit || view.editable) return
  const item = box.closest('li')
  const content = item?.querySelector(':scope > div')
  if (!item || !content) return
  const $at = view.state.doc.resolve(view.posAtDOM(content, 0))
  for (let d = $at.depth; d > 0; d--) {
    const node = $at.node(d)
    if (node.type.name !== 'taskItem') continue
    if (node.attrs.checked !== box.checked) view.dispatch(view.state.tr.setNodeMarkup($at.before(d), undefined, { ...node.attrs, checked: box.checked }))
    return
  }
}

/** Where the caret was before ⌘A selected all of the note (a second ⌘A puts it back). */
let caretBeforeAll: { anchor: number; head: number } | null = null

const editor = useEditor({
  content: props.card.content,
  editable: false,
  extensions: [
    StarterKit.configure({ codeBlock: false, link: { openOnClick: false, autolink: true, HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer nofollow' } } }),
    CodeBlockLowlight.configure({ lowlight }),
    TaskList,
    // A box can be ticked without opening the note (and in a workspace that can't be edited, not at all).
    // TipTap only flips the box on screen then: the tick is put in the note (handleDOMEvents.change), so
    // it is kept, synced, and crossed out like any other.
    TaskItem.configure({ nested: true, onReadOnlyChecked: () => props.canEdit }),
    // Shown on an empty note whether or not it is open: added only on opening, it redraws the line the
    // caret has just gone to, and the caret is lost.
    Placeholder.configure({ placeholder: 'Write your note…', showOnlyWhenEditable: false, showOnlyCurrent: false }),
    JotImage,
    // Tables: a header row, then rows; Tab goes to the next cell (and adds a row at the end).
    TableKit.configure({ table: { resizable: false } }),
  ],
  editorProps: {
    // ⌘A or Ctrl+A: all of the note, and again, none (the caret back where it was).
    handleKeyDown: (view, event) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'a') return false
      const { state } = view
      const { from, to } = state.selection
      const all = state.selection instanceof AllSelection || (from <= Selection.atStart(state.doc).from && to >= Selection.atEnd(state.doc).to)
      if (all) {
        const end = state.doc.content.size
        const back = caretBeforeAll
        view.dispatch(state.tr.setSelection(back ? TextSelection.between(state.doc.resolve(Math.min(back.anchor, end)), state.doc.resolve(Math.min(back.head, end))) : Selection.atEnd(state.doc)))
      } else {
        caretBeforeAll = { anchor: state.selection.anchor, head: state.selection.head }
        view.dispatch(state.tr.setSelection(new AllSelection(state.doc)))
      }
      return true
    },
    handleDOMEvents: {
      change: (view, event) => {
        const box = event.target as HTMLElement
        if (box instanceof HTMLInputElement && box.type === 'checkbox') tickClosed(view, box)
        return false
      },
    },
    handlePaste: (_view, event) => insertFiles([...(event.clipboardData?.files ?? [])]),
    handleDrop: (_view, event) => insertFiles([...((event as DragEvent).dataTransfer?.files ?? [])]),
  },
  onUpdate: ({ editor: e }) => { written = e.getHTML(); if (editing.value) { typed = true; saveSoon() } else saveNow() },
})

// A change made elsewhere (another device, someone it is shared with): shown at once, also in a note open
// here, unless something typed here is waiting to be saved (then it is newer, and stands).
function showArrived(content: string): void {
  const e = editor.value
  if (!e || e.isDestroyed || typed) return
  if (e.getHTML() === content || (content === '' && e.isEmpty)) return
  const { from, to } = e.state.selection
  e.commands.setContent(content, { emitUpdate: false })
  written = null
  if (editing.value) {
    // The caret where it was, as near as the new note allows.
    const end = e.state.doc.content.size
    e.commands.setTextSelection({ from: Math.min(from, end), to: Math.min(to, end) })
  }
}
watch(() => props.card.content, showArrived)
watch(() => props.card.title, (t) => { if (!naming.value) title.value = t })

const onBodyPress = (e: PointerEvent) => {
  emit('press', e)
  // A link or a box in a note does its own thing.
  if ((e.target as HTMLElement).closest('a, input[type="checkbox"]')) return
  if (props.canEdit && !props.linking && !editing.value) startEditing(e)
}

/**
 * Writing in the note: it can be edited from the press on (so the click that follows puts the caret
 * where it lands, and nothing typed right after is lost).
 */
function startEditing(press?: PointerEvent): void {
  const e = editor.value
  if (!e) return
  // Where the press was, in the note (before the formatting bar opens and moves it down): the caret goes
  // there, or at the end when it was below the words.
  const at = press ? e.view.posAtCoords({ left: press.clientX, top: press.clientY }) : null
  const inWords = !!at && !!(press!.target as HTMLElement).closest('.ProseMirror p, .ProseMirror li, .ProseMirror h1, .ProseMirror h2, .ProseMirror h3, .ProseMirror pre, .ProseMirror blockquote')
  // At once (the editor's own focus command waits a frame, and what is typed in that frame is lost).
  const place = () => {
    const { state } = e.view
    e.view.dispatch(state.tr.setSelection(inWords ? TextSelection.near(state.doc.resolve(Math.min(at!.pos, state.doc.content.size))) : Selection.atEnd(state.doc)))
    e.view.focus()
  }
  editing.value = true
  emit('editing', true)
  e.setEditable(true, false)
  place()
  // The browser's own handling of the press (its target may be redrawn as the note opens) can take the
  // focus away again: given back when the press ends.
  if (press) window.addEventListener('pointerup', () => { if (editing.value && !e.isFocused) place() }, { once: true })
}

/** Done writing (a click elsewhere, Escape): what was written is kept. */
function stopEditing(): void {
  if (!editing.value) return
  const saved = saveNow()
  editing.value = false
  editor.value?.setEditable(false, false)
  emit('editing', false)
  // What arrived from elsewhere while this was open, if nothing typed here replaced it.
  if (!saved) showArrived(props.card.content)
}
/** ⌘A or Ctrl+A on a picked card: all of its note (opened for writing, where it can be edited). */
function selectNote(): void {
  const e = editor.value
  if (!e || e.isDestroyed) return
  if (props.canEdit && !props.linking) {
    if (!editing.value) startEditing()
    caretBeforeAll = { anchor: e.state.selection.anchor, head: e.state.selection.head }
    e.view.dispatch(e.state.tr.setSelection(new AllSelection(e.state.doc)))
    e.view.focus()
    return
  }
  // Read only: the words selected on the page, to copy.
  const range = document.createRange()
  range.selectNodeContents(e.view.dom)
  const sel = window.getSelection()
  sel?.removeAllRanges()
  sel?.addRange(range)
}

watch(() => props.selected, (on) => { if (!on) { stopEditing(); picking.value = false } })
watch(() => props.canEdit, (can) => { if (!can) stopEditing() })
defineExpose({ stopEditing, startEditing, selectNote })

// After the editor exists (the watcher looks at it at once).
watch([() => props.card.grow, formatBar, () => editor.value], () => nextTick(watchSizes), { immediate: true })
onBeforeUnmount(() => sizes?.disconnect())

// What was being written is kept (useEditor destroys the editor itself).
onBeforeUnmount(() => { if (editing.value) saveNow() })

// ---------- the formatting buttons

/** The caret is in a table: its own buttons show (rows, columns, the table itself). */
const inTable = computed(() => !!editor.value?.isActive('table'))
const tableButtons = computed(() => {
  const e = editor.value
  if (!e) return []
  const grid = (extra: string) => `<svg viewBox="0 0 24 24"><path d="M4 5h16v14H4z${extra}"/></svg>`
  return [
    { label: 'Add a row below', face: grid('M4 12h16M12 15v4M10 17h4'), run: () => chain().addRowAfter().run() },
    { label: 'Add a column to the right', face: grid('M12 5v14M15 12h4M17 10v4'), run: () => chain().addColumnAfter().run() },
    { label: 'Delete this row', face: grid('M4 12h16M9 17h6'), run: () => chain().deleteRow().run() },
    { label: 'Delete this column', face: grid('M12 5v14M17 9v6'), run: () => chain().deleteColumn().run() },
    { label: 'Delete the table', face: '<svg viewBox="0 0 24 24"><path d="M4 5h16v14H4zM9 9l6 6M15 9l-6 6"/></svg>', run: () => chain().deleteTable().run() },
  ]
})

const pickImage = () => {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/*'
  input.multiple = true
  input.onchange = () => insertFiles([...(input.files ?? [])])
  input.click()
}

const chain = () => editor.value!.chain().focus()
const buttons = computed(() => {
  const e = editor.value
  if (!e) return []
  return [
    { label: 'Bold', face: '<b>B</b>', on: () => e.isActive('bold'), run: () => chain().toggleBold().run() },
    { label: 'Italic', face: '<i>I</i>', on: () => e.isActive('italic'), run: () => chain().toggleItalic().run() },
    { label: 'Strikethrough', face: '<s>S</s>', on: () => e.isActive('strike'), run: () => chain().toggleStrike().run() },
    { label: 'Heading', face: 'H', on: () => e.isActive('heading'), run: () => chain().toggleHeading({ level: 2 }).run() },
    { label: 'Inline code', face: '<code>&lt;/&gt;</code>', on: () => e.isActive('code'), run: () => chain().toggleCode().run() },
    { label: 'Code block', face: '<code>{ }</code>', on: () => e.isActive('codeBlock'), run: () => chain().toggleCodeBlock().run() },
    { label: 'Bullet list', face: '•&#8202;—', on: () => e.isActive('bulletList'), run: () => chain().toggleBulletList().run() },
    { label: 'Numbered list', face: '1.', on: () => e.isActive('orderedList'), run: () => chain().toggleOrderedList().run() },
    { label: 'Checklist', face: '☑', on: () => e.isActive('taskList'), run: () => chain().toggleTaskList().run() },
    { label: 'Quote', face: '❝', on: () => e.isActive('blockquote'), run: () => chain().toggleBlockquote().run() },
    { label: 'Table', face: '<svg viewBox="0 0 24 24"><path d="M4 5h16v14H4zM4 10h16M4 14.5h16M10 5v14"/></svg>', on: () => e.isActive('table'), run: () => (e.isActive('table') ? undefined : chain().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run()) },
    { label: 'Picture', face: '<svg viewBox="0 0 24 24"><path d="M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15 9h.01"/></svg>', run: pickImage },
    { label: 'Undo', face: '↶', run: () => chain().undo().run() },
    { label: 'Redo', face: '↷', run: () => chain().redo().run() },
  ]
})
</script>

<style scoped>
.note-card {
  position: absolute; display: flex; flex-direction: column;
  background: var(--surface); color: var(--ink);
  border: 1px solid var(--line-strong); border-radius: 10px;
  box-shadow: 0 1px 2px rgba(28, 33, 38, 0.08), 0 4px 14px rgba(28, 33, 38, 0.06);
}
.note-card.colored { color: #1e2a37; border-color: rgba(0, 0, 0, 0.18); }
.note-card.colored.ink { color: #f5fbfc; }
.note-card.selected { border-color: var(--sheen); box-shadow: 0 0 0 2px var(--sheen), 0 6px 20px rgba(28, 33, 38, 0.14); z-index: 2; }
.note-card.editing { z-index: 3; }
.note-card.linking { cursor: crosshair; }
.note-card.linking:hover { box-shadow: 0 0 0 3px var(--sheen-wash), 0 0 0 4px var(--sheen); }

.card-head { position: relative; display: flex; align-items: center; gap: 0.4rem; padding: 0.45rem 0.5rem 0.45rem 0.85rem; border-bottom: 1px solid rgba(127, 127, 127, 0.22); cursor: grab; touch-action: none; }
.note-card.linking .card-head { cursor: crosshair; }
.title.renamable { cursor: text; }
.title { flex: 0 1 auto; min-width: 0; line-height: 1.4; padding: 1px 5px; border: 1px solid transparent; margin-left: -6px; font-size: 0.95rem; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.title-fit { flex: 0 1 auto; min-width: 0; max-width: calc(100% + 6px); display: inline-grid; margin-left: -6px; }
.title-fit::after { content: attr(data-text) ' '; visibility: hidden; white-space: pre; overflow: hidden; }
.title-fit::after, .title-input { grid-area: 1 / 1; font: inherit; font-size: 0.95rem; font-weight: 700; line-height: 1.4; padding: 1px 5px; border: 1px solid transparent; border-radius: 4px; min-width: 2ch; }
.title-input { width: 100%; border-color: var(--sheen); }
.head-tools { margin-left: auto; display: flex; gap: 0.1rem; opacity: 0; transition: opacity 0.12s; }
.note-card:hover .head-tools, .note-card.selected .head-tools, .head-tools:focus-within { opacity: 1; }
.grow-toggle { display: inline-flex; align-items: center; gap: 0.3rem; font-size: 0.75rem; font-weight: 600; white-space: nowrap; padding: 0 0.35rem; opacity: 0.8; cursor: pointer; }
.grow-toggle:hover { opacity: 1; }
.grow-toggle input { margin: 0; accent-color: var(--sheen); }
.tool { display: grid; place-items: center; width: 28px; height: 28px; border-radius: var(--radius); color: inherit; opacity: 0.75; }
.tool:hover { opacity: 1; background: rgba(127, 127, 127, 0.16); }

.swatches { position: absolute; top: calc(100% + 4px); right: 0.4rem; z-index: 5; display: grid; grid-template-columns: repeat(6, 26px); gap: 6px; padding: 8px; background: var(--surface); border: 1px solid var(--line-strong); border-radius: 8px; box-shadow: 0 8px 24px rgba(28, 33, 38, 0.18); }
.swatch { width: 26px; height: 26px; border-radius: 50%; border: 1px solid rgba(0, 0, 0, 0.18); position: relative; overflow: hidden; }
.swatch.on { box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--sheen); }
.swatch.none { background: linear-gradient(135deg, var(--surface) 45%, var(--stop) 46%, var(--stop) 54%, var(--surface) 55%); }
.swatch.custom { background: conic-gradient(#f29b91, #f2c879, #7fd8a6, #9cc3f5, #c9a4f0, #f29b91); cursor: pointer; }
.swatch.custom input { position: absolute; inset: 0; opacity: 0; cursor: pointer; width: 100%; height: 100%; padding: 0; border: 0; }

.format { display: flex; flex-wrap: wrap; gap: 2px; padding: 4px 6px; border-bottom: 1px solid rgba(127, 127, 127, 0.22); }
.fmt { min-width: 28px; height: 28px; padding: 0 6px; border-radius: 5px; font-size: 0.85rem; display: grid; place-items: center; color: inherit; }
.fmt:hover { background: rgba(127, 127, 127, 0.16); }
.fmt.on { background: rgba(127, 127, 127, 0.28); }
.fmt :deep(svg) { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.fmt :deep(code) { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.75rem; font-weight: 700; }
.pub-note { margin: 0; padding: 0.3rem 0.85rem; font-size: 0.75rem; border-bottom: 1px solid rgba(127, 127, 127, 0.22); opacity: 0.85; }
.fmt-sep { width: 1px; align-self: stretch; margin: 4px 3px; background: rgba(127, 127, 127, 0.3); }
.fmt-note { font-size: 0.75rem; align-self: center; padding: 0 0.4rem; opacity: 0.8; }

.card-body { flex: 1; min-height: 0; overflow: auto; padding: 0.7rem 0.9rem 1rem; cursor: text; }
.note-card.linking .card-body { cursor: crosshair; }
.card-body :deep(.ProseMirror) { min-height: 100%; }
/* Auto height: the note is as tall as what is in it, so the card can shrink back as well as grow. */
.note-card.grow .card-body :deep(.ProseMirror) { min-height: 1.5em; }
.card-body :deep(.ProseMirror[contenteditable='false']) { cursor: default; }
.card-error { font-size: 0.78rem; color: var(--stop); padding: 0.3rem 0.8rem; background: var(--stop-wash); }

.resize { position: absolute; right: 0; bottom: 0; width: 18px; height: 18px; cursor: nwse-resize; touch-action: none; background: linear-gradient(135deg, transparent 55%, currentColor 56%, currentColor 62%, transparent 63%, transparent 72%, currentColor 73%, currentColor 79%, transparent 80%); opacity: 0.35; border-bottom-right-radius: 10px; }
.resize:hover { opacity: 0.7; }

/* Tables: as wide as the card, a long cell wrapping rather than widening it; the header row darker, and the
   rows striped (every other one a little darker), in a grey that suits any card colour, light or dark. */
.card-body :deep(.tableWrapper) { overflow-x: auto; }
.card-body :deep(table) { border-collapse: collapse; width: 100%; margin: 0.4rem 0; table-layout: auto; }
.card-body :deep(th), .card-body :deep(td) { border: 1px solid rgba(127, 127, 127, 0.22); padding: 0.25rem 0.45rem; vertical-align: top; text-align: left; overflow-wrap: anywhere; position: relative; }
.card-body :deep(th) { font-weight: 700; background: rgba(127, 127, 127, 0.2); border-bottom: 0.5rem solid var(--card-bg, var(--surface)); }
/* Gaps in the card's colour, not taller rows: below a heading (like Name or Date), and more below a
   section's heading (a header cell across a whole row). */
.card-body :deep(th[colspan]:only-child) { border-bottom-width: 0.75rem; }
.card-body :deep(tr:nth-child(even) td) { background: rgba(127, 127, 127, 0.09); }
/* A section: a header cell across the whole row, after the first row; a gap above it, in the card's colour. */
.card-body :deep(tr:not(:first-child) > th[colspan]:only-child) { border-top: 0.75rem solid var(--card-bg, var(--surface)); }
.card-body :deep(th p), .card-body :deep(td p) { margin: 0; }
.card-body :deep(.selectedCell)::after { content: ''; position: absolute; inset: 0; background: rgba(127, 127, 127, 0.18); pointer-events: none; }
.card-body :deep(.jot-image) { position: relative; display: inline-block; max-width: 100%; }
.card-body :deep(.jot-image img) { min-height: 24px; background: rgba(127, 127, 127, 0.12); }
.card-body :deep(.jot-image-note) { position: absolute; left: 0.5rem; top: 0.4rem; font-size: 0.75rem; opacity: 0.75; }
.card-body :deep(.jot-image-handle) { display: none; position: absolute; right: -4px; bottom: -4px; width: 12px; height: 12px; border-radius: 3px; background: var(--sheen); border: 2px solid var(--surface); cursor: nwse-resize; }
.note-card.editing .card-body :deep(.jot-image:hover .jot-image-handle), .note-card.editing .card-body :deep(.ProseMirror-selectednode .jot-image-handle) { display: block; }
.card-body :deep(.ProseMirror-selectednode img) { outline: 2px solid var(--sheen); }
</style>
