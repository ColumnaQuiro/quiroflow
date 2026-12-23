import { expandFrom } from '~/utils/motion'

/** One video open at a time in a list, its player growing out of the thumbnail that was pressed. */
export function useExpandingPlayer() {
  const playingId = ref<string | null>(null)
  // Bound inside a v-for, so Vue hands it over as a list; only one is ever open.
  const player = ref<{ $el: HTMLElement }[]>([])

  async function togglePlayer(id: string, event: MouseEvent) {
    const thumb = (event.currentTarget as HTMLElement).getBoundingClientRect()
    playingId.value = playingId.value === id ? null : id
    if (!playingId.value) return
    await nextTick()
    expandFrom(thumb, player.value[0]?.$el.firstElementChild as HTMLElement | null)
  }

  return { playingId, player, togglePlayer }
}
