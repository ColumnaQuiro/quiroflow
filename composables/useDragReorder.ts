// Putting a list in order by dragging a handle on each row: Settings › Origen
// (the order of the dropdown), Settings › Fields (the order on the record)
// and a single-choice field's options. The same mechanics as the appointment
// types list: a row is only draggable while the mouse is down on its handle,
// so selecting a name or dragging a link never picks the row up, and a line
// shows where it will land. The handle is a button, so the keyboard moves a
// row with ↑ and ↓ -- the only way to reorder without a pointer, now that the
// up/down arrows are gone from these rows.
//
// The list itself is the caller's: `onMove(from, to)` is told what moved and
// saves the new order however that list is stored. `canMove(from, to)` can
// refuse a move (a field dragged into the other section).
export function useDragReorder(opts: { onMove: (from: number, to: number) => void; canMove?: (from: number, to: number) => boolean }) {
  const armedKey = ref<string | null>(null)
  const dragIndex = ref<number | null>(null)
  const overIndex = ref<number | null>(null)

  function disarm() {
    armedKey.value = null
  }
  // A press on the handle released anywhere without a drag puts it down again.
  onMounted(() => window.addEventListener('mouseup', disarm))
  onBeforeUnmount(() => window.removeEventListener('mouseup', disarm))

  const allowed = (from: number, to: number) => from !== to && (opts.canMove ? opts.canMove(from, to) : true)

  function reset() {
    dragIndex.value = null
    overIndex.value = null
    armedKey.value = null
  }

  /** v-bind on the row. */
  function rowBindings(key: string, index: number) {
    return {
      draggable: armedKey.value === key,
      onDragstart: (e: DragEvent) => {
        if (armedKey.value !== key) {
          e.preventDefault()
          return
        }
        dragIndex.value = index
        e.dataTransfer?.setData('text/plain', String(index))
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
      },
      onDragover: (e: DragEvent) => {
        if (dragIndex.value === null || !allowed(dragIndex.value, index)) return
        e.preventDefault()
        overIndex.value = index
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault()
        const from = dragIndex.value
        reset()
        if (from !== null && allowed(from, index)) opts.onMove(from, index)
      },
      onDragend: reset,
    }
  }

  /** v-bind on the handle. */
  function handleBindings(key: string, index: number, count: number) {
    return {
      onMousedown: () => (armedKey.value = key),
      onKeydown: (e: KeyboardEvent) => {
        const to = e.key === 'ArrowUp' ? index - 1 : e.key === 'ArrowDown' ? index + 1 : null
        if (to === null) return
        e.preventDefault()
        if (to < 0 || to >= count || !allowed(index, to)) return
        opts.onMove(index, to)
      },
    }
  }

  /** Where the line goes on row `index` while something is dragged over it, or null. */
  function dropLine(index: number): 'above' | 'below' | null {
    if (overIndex.value !== index || dragIndex.value === null || dragIndex.value === index) return null
    return dragIndex.value < index ? 'below' : 'above'
  }

  return { dragIndex, rowBindings, handleBindings, dropLine }
}
