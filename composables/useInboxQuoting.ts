import type { Ref } from 'vue'
import type { InboxQuote, QuotableMessage } from '../utils/inboxMessageActions'

// Answering one message in particular: quoted above the reply, here and on
// their phone, and a click on a quote going to what it quotes. A patient's
// thread and a lead's hold their messages differently; both are handed over
// as QuotableMessage.
export function useInboxQuoting(opts: { key: () => unknown; messages: () => QuotableMessage[]; scroller: Ref<HTMLElement | null> }) {
  const t = useT()
  const quoted = ref<QuotableMessage | null>(null)
  watch(opts.key, () => (quoted.value = null))

  const byWamid = computed(() => new Map(opts.messages().filter((m) => m.wamid).map((m) => [m.wamid!, m])))
  /** What a message quotes, or null. One no longer in the thread is still said to be a reply. */
  function quoteOf(replyTo: string | null | undefined): InboxQuote | null {
    if (!replyTo) return null
    const q = byWamid.value.get(replyTo)
    return q ? { author: q.author, text: q.text } : { author: t('In reply to', 'En respuesta a'), text: t('an earlier message', 'un mensaje anterior') }
  }
  function quote(id: string) {
    const m = opts.messages().find((x) => x.id === id)
    if (m?.wamid) quoted.value = m
  }

  const lit = ref<string | null>(null)
  let timer: ReturnType<typeof setTimeout> | undefined
  function goToQuoted(replyTo: string | null | undefined) {
    const q = replyTo ? byWamid.value.get(replyTo) : null
    const el = q && opts.scroller.value?.querySelector<HTMLElement>(`[data-message="${CSS.escape(q.id)}"]`)
    if (!q || !el) return
    el.scrollIntoView({ block: 'center', behavior: smoothScroll() })
    lit.value = q.id
    clearTimeout(timer)
    timer = setTimeout(() => (lit.value = null), 1400)
  }
  onBeforeUnmount(() => clearTimeout(timer))

  return { quoted, quote, quoteOf, goToQuoted, lit }
}
