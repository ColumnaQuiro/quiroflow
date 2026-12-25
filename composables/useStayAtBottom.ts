import type { Ref } from 'vue'

// A thread that shows its newest message goes on showing it when the message
// box below grows (a line at the top of it, a longer text): the list gets
// shorter, and the last message would slip under the box. Somebody who has
// scrolled up to read is left where they are.
export function useStayAtBottom(scroller: Ref<HTMLElement | null>) {
  let atBottom = true
  const onScroll = (e: Event) => {
    const el = e.target as HTMLElement
    atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40
  }
  watch(scroller, (el, _old, onCleanup) => {
    if (!el) return
    atBottom = true
    el.addEventListener('scroll', onScroll, { passive: true })
    const observer = new ResizeObserver(() => {
      if (atBottom) el.scrollTop = el.scrollHeight
    })
    observer.observe(el)
    onCleanup(() => {
      observer.disconnect()
      el.removeEventListener('scroll', onScroll)
    })
  }, { flush: 'post' })
}
