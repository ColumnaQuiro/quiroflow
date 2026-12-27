<script setup lang="ts">
import { insertPhrase, matchPhrases, phrasesForType, slashQuery, type NotePhrase } from '../../utils/notePhrases'

// Quick text over one visit note (Settings › Quick text, utils/notePhrases):
//
// - the bar: a button per phrase for this kind of visit ("EXAM", "ROF"). A
//   tap writes the phrase where the cursor is -- in the box last focused,
//   at its caret -- or, if no box has had the cursor yet, at the end of the
//   phrase's own section (data-phrase-section on that box's wrapper), else of
//   the first box;
// - "/": typed at the start of a box or after a space in any textarea under
//   `root`, it opens a list of phrases matching what follows it; ↑ ↓ choose,
//   Enter or Tab write it in place of "/…", Esc closes.
//
// It writes through the textarea itself (value, then an `input` event), so
// whatever v-model and autosave the note already has sees an ordinary edit.
// The note owns its boxes; this only needs the element that holds them.
//
// In the app the keyboard covers the bottom of the screen without making the
// window shorter: `keyboardInset` is how much of it, so the list opens above
// the keyboard, and the line about arrow keys is left out.
const props = withDefaults(defineProps<{ root: HTMLElement | null; accountId: string | null; appointmentTypeId?: string | null; editable: boolean; bar?: boolean; manageTo?: string | null; keyboardInset?: number | null }>(), {
  appointmentTypeId: null,
  bar: true,
  manageTo: null,
  keyboardInset: null,
})

const t = useT()
const { phrases } = useNotePhrases(() => props.accountId)
const buttons = computed(() => phrasesForType(phrases.value, props.appointmentTypeId))

// ---- where a phrase goes
let lastBox: HTMLTextAreaElement | null = null
function boxes(): HTMLTextAreaElement[] {
  return props.root ? Array.from(props.root.querySelectorAll<HTMLTextAreaElement>('textarea:not([disabled]):not([readonly])')) : []
}
function write(el: HTMLTextAreaElement, from: number, to: number, body: string) {
  const next = insertPhrase(el.value, from, to, body)
  el.value = next.text
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.focus()
  el.setSelectionRange(next.caret, next.caret)
}
function tap(p: NotePhrase) {
  if (!props.editable) return
  const all = boxes()
  if (lastBox && all.includes(lastBox)) {
    write(lastBox, lastBox.selectionStart, lastBox.selectionEnd, p.body)
    return
  }
  const own = p.section ? props.root?.querySelector<HTMLTextAreaElement>(`[data-phrase-section="${p.section}"] textarea`) : null
  const el = own ?? all[0]
  if (el) write(el, el.value.length, el.value.length, p.body)
}

// ---- "/" and the list
const menu = ref<{ el: HTMLTextAreaElement; start: number; items: NotePhrase[]; active: number } | null>(null)
const menuStyle = ref<Record<string, string>>({})
const listId = useId()
const optionId = (i: number) => `${listId}-${i}`

function open(el: HTMLTextAreaElement, start: number, items: NotePhrase[]) {
  const keep = menu.value?.el === el ? Math.min(menu.value.active, items.length - 1) : 0
  menu.value = { el, start, items, active: Math.max(0, keep) }
  place(el, start)
  el.setAttribute('aria-controls', listId)
  el.setAttribute('aria-expanded', 'true')
  el.setAttribute('aria-autocomplete', 'list')
  el.setAttribute('aria-activedescendant', optionId(menu.value.active))
}
function close() {
  const el = menu.value?.el
  if (el) {
    el.removeAttribute('aria-controls')
    el.removeAttribute('aria-expanded')
    el.removeAttribute('aria-autocomplete')
    el.removeAttribute('aria-activedescendant')
  }
  menu.value = null
}
function move(by: number) {
  const m = menu.value
  if (!m) return
  m.active = (m.active + by + m.items.length) % m.items.length
  m.el.setAttribute('aria-activedescendant', optionId(m.active))
}
function pick(i: number) {
  const m = menu.value
  const p = m?.items[i]
  if (!m || !p) return
  close()
  write(m.el, m.start, m.el.selectionStart, p.body)
}

const WIDTH = 360
/** Under the caret: a copy of the box with the text up to it, measured. */
function place(el: HTMLTextAreaElement, at: number) {
  const rect = el.getBoundingClientRect()
  const cs = getComputedStyle(el)
  const mirror = document.createElement('div')
  for (const k of ['fontFamily', 'fontSize', 'fontWeight', 'letterSpacing', 'lineHeight', 'paddingTop', 'paddingLeft', 'paddingRight', 'borderTopWidth', 'borderLeftWidth', 'boxSizing', 'wordSpacing', 'tabSize'] as const) mirror.style[k] = cs[k]
  Object.assign(mirror.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', width: `${el.clientWidth}px`, top: '0', left: '-9999px' })
  mirror.textContent = el.value.slice(0, at)
  const mark = document.createElement('span')
  mark.textContent = '\u200b'
  mirror.appendChild(mark)
  document.body.appendChild(mirror)
  const lineHeight = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5
  const caretTop = rect.top + mark.offsetTop - el.scrollTop
  const caretLeft = rect.left + mark.offsetLeft
  mirror.remove()
  const below = caretTop + lineHeight + 6
  const height = 300
  const width = Math.min(WIDTH, window.innerWidth - 16)
  const left = Math.max(8, Math.min(caretLeft - 8, window.innerWidth - width - 8))
  const sides = { left: `${Math.round(left)}px`, width: `${width}px` }
  if (props.keyboardInset !== null) {
    // Whichever side of the line has more room, and no taller than that room.
    const roomBelow = window.innerHeight - props.keyboardInset - below - 8
    const roomAbove = caretTop - 6 - 60
    menuStyle.value = roomBelow >= Math.min(roomAbove, height)
      ? { ...sides, top: `${Math.round(below)}px`, maxHeight: `${Math.round(Math.min(height, roomBelow))}px` }
      : { ...sides, bottom: `${Math.round(window.innerHeight - caretTop + 6)}px`, maxHeight: `${Math.round(Math.min(height, roomAbove))}px` }
    return
  }
  const top = below + height > window.innerHeight && caretTop - height > 8 ? caretTop - height - 6 : below
  menuStyle.value = { ...sides, top: `${Math.round(top)}px` }
}

function isBox(target: EventTarget | null): target is HTMLTextAreaElement {
  return target instanceof HTMLTextAreaElement && !target.readOnly && !target.disabled
}
function onFocusIn(e: FocusEvent) {
  if (isBox(e.target)) lastBox = e.target
}
function onInput(e: Event) {
  if (!props.editable || !isBox(e.target)) return
  const el = e.target
  const q = slashQuery(el.value, el.selectionStart)
  if (!q || el.selectionStart !== el.selectionEnd) return close()
  const items = matchPhrases(phrases.value, q.query)
  if (!items.length) return close()
  open(el, q.start, items)
}
function onKeydown(e: KeyboardEvent) {
  const m = menu.value
  if (!m || e.target !== m.el) return
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') move(e.key === 'ArrowDown' ? 1 : -1)
  else if (e.key === 'Enter' || e.key === 'Tab') pick(m.active)
  else if (e.key === 'Escape') close()
  else return
  e.preventDefault()
  e.stopPropagation()
}
function onFocusOut(e: FocusEvent) {
  if (menu.value && e.target === menu.value.el) close()
}
function onClick(e: MouseEvent) {
  // The caret moved away from the "/…" being typed.
  const m = menu.value
  if (m && e.target === m.el && !slashQuery(m.el.value, m.el.selectionStart)) close()
}

watch(
  () => props.root,
  (el, _old, onCleanup) => {
    if (!el) return
    el.addEventListener('focusin', onFocusIn)
    el.addEventListener('input', onInput)
    el.addEventListener('keydown', onKeydown, true)
    el.addEventListener('focusout', onFocusOut)
    el.addEventListener('click', onClick)
    onCleanup(() => {
      close()
      lastBox = null
      el.removeEventListener('focusin', onFocusIn)
      el.removeEventListener('input', onInput)
      el.removeEventListener('keydown', onKeydown, true)
      el.removeEventListener('focusout', onFocusOut)
      el.removeEventListener('click', onClick)
    })
  },
  { immediate: true },
)
// A scrolled page leaves the list behind: close it rather than chase the caret.
// In the app the note scrolls under the keyboard as it grows, so the list
// follows the line there instead (and may be scrolled itself).
function onScroll(e: Event) {
  if (!menu.value) return
  if (props.keyboardInset === null) return close()
  if (!(e.target instanceof HTMLElement && e.target.id === listId)) place(menu.value.el, menu.value.start)
}
onMounted(() => window.addEventListener('scroll', onScroll, true))
onBeforeUnmount(() => {
  window.removeEventListener('scroll', onScroll, true)
  close()
})

</script>

<template>
  <div v-if="bar && editable && buttons.length" class="flex flex-wrap items-center gap-1.5" data-cy="note-phrases">
    <span class="mr-1.5 text-[12.5px] text-ink-muted2">{{ t('Quick text', 'Frases rápidas') }}</span>
    <UiBtn
      v-for="p in buttons"
      :key="p.id"
      size="sm"
      :title="p.body"
      data-cy="note-phrase"
      @mousedown.prevent
      @click="tap(p)"
    >{{ p.name }}</UiBtn>
    <NuxtLink v-if="manageTo" :to="manageTo" class="ml-1.5 text-[12.5px] text-ink-muted2 underline decoration-line-control underline-offset-[3px] hover:text-ink-900 hover:decoration-ink-900" data-cy="note-phrases-manage">{{ t('Edit', 'Editar') }}</NuxtLink>
  </div>
  <Teleport to="body">
    <div
      v-if="menu"
      :id="listId"
      role="listbox"
      :aria-label="t('Quick text', 'Frases rápidas')"
      class="fixed z-[70] rounded-[10px] border border-line bg-surface shadow-popover"
      :class="keyboardInset === null ? 'overflow-hidden' : 'overflow-y-auto'"
      :style="menuStyle"
      data-cy="note-phrase-menu"
    >
      <div
        v-for="(p, i) in menu.items"
        :id="optionId(i)"
        :key="p.id"
        role="option"
        :aria-selected="i === menu.active"
        class="flex cursor-pointer flex-col gap-0.5 border-t border-line-row px-3.5 py-2.5 first:border-t-0"
        :class="i === menu.active ? 'bg-surface-subtle' : 'hover:bg-surface-subtle'"
        data-cy="note-phrase-option"
        @mousedown.prevent
        @click="pick(i)"
      >
        <span class="text-[12.5px] font-semibold text-ink-900">{{ p.name }}</span>
        <span class="truncate text-[12.5px] text-ink-muted2">{{ p.body }}</span>
      </div>
      <div v-if="keyboardInset === null" class="border-t border-line-row px-3.5 py-2 text-[11.5px] text-ink-muted2">{{ t('↑ ↓ to choose · Enter to add · Esc to close', '↑ ↓ para elegir · Intro para añadir · Esc para cerrar') }}</div>
    </div>
  </Teleport>
</template>
