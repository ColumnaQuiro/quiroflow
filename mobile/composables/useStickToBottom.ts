import type { Ref } from 'vue'

// Keeps a chat on its newest message while the reader is down there, and
// leaves them alone once they have scrolled up to read.
//
// The Inbox thread used to scroll to the bottom on every change to its
// message list. That list is recomputed by the minute poll, by a realtime
// refresh, by a sent bubble settling into its row, even by another chat's
// messages being prefetched -- so someone who had scrolled up to reread a
// message was pulled back down while they read. And it only scrolled at
// those moments: the keyboard opening, the composer growing a line, Android
// shrinking the WebView, an image or a note arriving after the text all
// change the box's size without changing the list, and each one left the
// last message hidden under the composer.
//
// So "follow the bottom" is a state, read from where the reader actually is
// (the scroll event), and every size change of the box or of what is in it
// keeps them there if they were there. ResizeObserver runs after layout and
// before paint, so the box never draws a frame scrolled short.
const NEAR_BOTTOM_PX = 48

export function useStickToBottom(scroller: Ref<HTMLElement | null | undefined>, content: Ref<HTMLElement | null | undefined>) {
  let following = true

  function onScroll() {
    const el = scroller.value
    // A kept-alive page is taken out of the document between tabs, and a box
    // out of the document measures 0: that is not the reader leaving the bottom.
    if (!el || !el.isConnected || el.clientHeight === 0) return
    following = el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX
  }
  function pin() {
    const el = scroller.value
    if (el && el.clientHeight > 0) el.scrollTop = el.scrollHeight
  }

  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
    if (following) pin()
  })

  watch(
    [scroller, content],
    ([el, inner], previous) => {
      const [prevEl, prevInner] = previous ?? []
      if (prevEl && prevEl !== el) {
        prevEl.removeEventListener('scroll', onScroll)
        observer?.unobserve(prevEl)
      }
      if (prevInner && prevInner !== inner) observer?.unobserve(prevInner)
      if (el && el !== prevEl) {
        el.addEventListener('scroll', onScroll, { passive: true })
        observer?.observe(el)
      }
      if (inner && inner !== prevInner) observer?.observe(inner)
    },
    { immediate: true, flush: 'post' },
  )
  onBeforeUnmount(() => {
    observer?.disconnect()
    scroller.value?.removeEventListener('scroll', onScroll)
  })

  /** Goes to the newest message and follows it from here on (opening a chat, sending, focusing the composer). */
  function scrollToBottom() {
    following = true
    pin()
  }
  return { scrollToBottom }
}
