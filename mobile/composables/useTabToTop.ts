// A tab tapped while its own screen is already up goes back to the top of its
// list, as in every native app. The bars say it was tapped (tapped); the
// screen that is up does the scrolling (onTabTapped).
const taps = ref({ to: '', n: 0 })

export function useTabToTop() {
  const router = useRouter()
  /** From a tab's @click, before its link navigates. */
  function tapped(to: string) {
    if (router.currentRoute.value.path === to) taps.value = { to, n: taps.value.n + 1 }
  }
  function onTabTapped(to: string, run: () => void) {
    watch(taps, (tap) => {
      if (tap.to === to) run()
    })
  }
  return { tapped, onTabTapped }
}
