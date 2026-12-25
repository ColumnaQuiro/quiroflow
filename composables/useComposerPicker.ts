import type { Ref } from 'vue'
import { mentionQueryAt } from '../utils/inboxNotes'
import { normalizeSearchTerm } from '../utils/searchText'

// The list the Inbox's message box opens while something is typed in it
// (InboxPickList): the saved replies after a "/" that starts the message, or
// from the + menu; a colleague after an "@" in an internal note. The box
// keeps the cursor and hands its keys over here.
interface Pick { id: string; title: string; text?: string }

export function useComposerPicker(opts: {
  text: Ref<string>
  box: Ref<HTMLTextAreaElement | undefined>
  noteMode: () => boolean
  team: () => { id: string; full_name: string }[]
}) {
  const supabase = useSupabaseClient()
  const replies = ref<{ id: string; title: string; body: string }[] | null>(null)
  /** Opened from the menu, whatever is in the box: the reply goes at the cursor. */
  const saved = ref(false)
  const mention = ref<{ start: number; query: string } | null>(null)
  /** Closed with Escape while its "/" is still there. */
  const dismissed = ref(false)
  const active = ref(0)

  const slash = computed(() => (opts.noteMode() ? null : /^\/(\S*)$/.exec(opts.text.value)?.[1] ?? null))
  watch(slash, (now) => {
    if (now === null) dismissed.value = false
  })
  const kind = computed<'replies' | 'people' | null>(() => {
    if (opts.noteMode()) return mention.value ? 'people' : null
    return saved.value || (slash.value !== null && !dismissed.value) ? 'replies' : null
  })
  // Read again each time it opens: one just added in Settings is there.
  watch(kind, async (now) => {
    if (now !== 'replies') return
    const { data } = await supabase.from('saved_replies').select('id, title, body').order('title')
    if (data) replies.value = data
  })
  const items = computed<Pick[]>(() => {
    if (kind.value === 'people') {
      const q = normalizeSearchTerm(mention.value!.query)
      return opts.team().filter((m) => normalizeSearchTerm(m.full_name).includes(q)).slice(0, 6).map((m) => ({ id: m.id, title: m.full_name }))
    }
    if (kind.value !== 'replies') return []
    const q = normalizeSearchTerm(saved.value ? '' : slash.value ?? '')
    return (replies.value ?? []).filter((r) => normalizeSearchTerm(`${r.title} ${r.body}`).includes(q)).map((r) => ({ id: r.id, title: r.title, text: r.body }))
  })
  // Nobody of that name: the "@" is just an "@".
  const open = computed(() => (kind.value === 'people' ? items.value.length > 0 : kind.value === 'replies' && replies.value !== null))
  watch([kind, () => items.value.map((i) => i.id).join()], () => (active.value = 0))

  function close() {
    saved.value = false
    mention.value = null
    dismissed.value = true
  }
  /** Typed in, or the cursor moved. */
  function onInput(e: Event) {
    saved.value = false
    if (e.type === 'input') dismissed.value = false
    const el = opts.box.value
    mention.value = opts.noteMode() && el ? mentionQueryAt(opts.text.value, el.selectionStart ?? opts.text.value.length) : null
  }
  /** Puts `words` over the text from `from` to `to`, and leaves the cursor after them. */
  function replace(words: string, from: number, to: number) {
    opts.text.value = opts.text.value.slice(0, from) + words + opts.text.value.slice(to)
    nextTick(() => {
      opts.box.value?.focus()
      opts.box.value?.setSelectionRange(from + words.length, from + words.length)
    })
  }
  function insert(words: string) {
    const el = opts.box.value
    const end = opts.text.value.length
    replace(words, el?.selectionStart ?? end, el?.selectionEnd ?? end)
  }
  function pick(item: Pick) {
    if (kind.value === 'people') replace(`@${item.title} `, mention.value!.start, opts.box.value?.selectionStart ?? opts.text.value.length)
    else if (saved.value) insert(item.text ?? '')
    else replace(item.text ?? '', 0, opts.text.value.length)
    close()
  }
  /** True when the key was the list's. */
  function onKey(e: KeyboardEvent): boolean {
    if (!open.value) return false
    const n = items.value.length
    if (e.key === 'Escape') close()
    else if (n && e.key === 'ArrowDown') active.value = (active.value + 1) % n
    else if (n && e.key === 'ArrowUp') active.value = (active.value - 1 + n) % n
    else if (n && (e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) pick(items.value[active.value]!)
    else return false
    e.preventDefault()
    return true
  }
  function openSaved() {
    saved.value = true
    nextTick(() => opts.box.value?.focus())
  }
  return { kind, open, items, active, close, onInput, onKey, pick, insert, openSaved }
}
