// Brings the section named in the address into view once the page is up:
// Settings › Integrations links to /settings/payments#h-gocardless and
// /settings/leads#h-meta-ads, each the third card or so down its page.
//
// The router's own hash scrolling cannot do it here. It scrolls the window,
// and a settings page scrolls inside its own overflow container, so the
// window has nowhere to go.
export function useScrollToHash() {
  const route = useRoute()
  onMounted(() => {
    const id = route.hash.replace(/^#/, '')
    if (!id) return
    nextTick(() => document.getElementById(id)?.scrollIntoView({ behavior: smoothScroll(), block: 'start' }))
  })
}
