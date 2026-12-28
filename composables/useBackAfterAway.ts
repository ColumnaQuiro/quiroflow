// Runs `refresh` when this tab is looked at again after a minute or more in
// the background: what is on it is what the clinic looked like back then.
export function useBackAfterAway(refresh: () => void, awayMs = 60_000) {
  let hiddenAt = 0
  function onChange() {
    if (document.visibilityState !== 'visible') {
      hiddenAt = Date.now()
      return
    }
    const away = hiddenAt ? Date.now() - hiddenAt : 0
    hiddenAt = 0
    if (away >= awayMs) refresh()
  }
  onMounted(() => document.addEventListener('visibilitychange', onChange))
  onBeforeUnmount(() => document.removeEventListener('visibilitychange', onChange))
}
