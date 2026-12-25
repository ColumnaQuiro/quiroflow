import type { Ref } from 'vue'

// The receptionist's draft, waiting in the message box itself: to be sent as
// it is, changed first, or thrown away. It used to wait in a card above the
// box, with a second box of its own to change it in.
//
// It never writes over what somebody has already typed. Then the draft is
// only offered, and putting it in the box is a tap of theirs.
//
// The web Inbox's and the staff app's alike (which auto-imports this
// directory too).
export function useInboxDraftBox(opts: {
  key: () => string | null
  /** The open conversation's draft; null for none, undefined while not known yet. */
  draft: () => string | null | undefined
  /** The open conversation's unsent text. */
  text: Ref<string>
}) {
  const placed = ref<Record<string, string>>({})
  /** Drafts on their way out: the row keeps them until the send is through. */
  const sending = ref<Record<string, string>>({})

  function place(key: string, body: string) {
    opts.text.value = body
    placed.value = { ...placed.value, [key]: body }
  }
  function forget(key: string) {
    const { [key]: _gone, ...rest } = placed.value
    placed.value = rest
  }
  watch(
    [opts.key, opts.draft],
    ([key, body]) => {
      if (!key || body === undefined) return
      const before = placed.value[key]
      const untouched = before !== undefined && opts.text.value === before
      if (!body) {
        // Dealt with somewhere else: it does not stay behind as if typed here.
        if (untouched) opts.text.value = ''
        if (before !== undefined) forget(key)
        askedAgain()
        return
      }
      if (body === before || body === sending.value[key]) return
      if (untouched || !opts.text.value.trim()) place(key, body)
    },
    { immediate: true },
  )

  /** 'placed': it is in the box. 'offered': something else is, and it waits. */
  const state = computed<'placed' | 'offered' | null>(() => {
    const key = opts.key()
    const body = opts.draft()
    if (!key || !body || body === sending.value[key]) return null
    return placed.value[key] === body && opts.text.value.trim() ? 'placed' : 'offered'
  })
  function use() {
    const key = opts.key()
    const body = opts.draft()
    if (key && body) place(key, body)
  }
  /** What is in the box is being sent: the draft is not offered again meanwhile. */
  function sent() {
    const key = opts.key()
    const body = opts.draft()
    if (key && body) sending.value = { ...sending.value, [key]: body }
    if (key) forget(key)
  }
  /** Asked for again: the same words may come back, and are wanted. */
  function askedAgain() {
    const key = opts.key()
    if (!key) return
    const { [key]: _gone, ...rest } = sending.value
    sending.value = rest
  }
  /** The text waiting there is the draft as it came: nobody has written anything. */
  const isDraft = (key: string, text: string) => placed.value[key] === text
  return { state, use, sent, askedAgain, isDraft }
}
