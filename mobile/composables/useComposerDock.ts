import { Capacitor } from '@capacitor/core'

// What sits under the message box: nothing, the keyboard, or the + panel in
// the keyboard's place (WhatsApp's way). One height for all three, so going
// from the keyboard to the panel and back moves nothing: the panel is already
// drawn behind the keyboard as it slides away.
//
// `dockStyle` is the space under the box. It grows and shrinks on iOS's own
// keyboard curve, so the box travels with the keyboard instead of jumping to
// where it will end. On Android the WebView itself shrinks for the keyboard
// at once, so while the keyboard is involved the space changes at once too.
export function useComposerDock(focusBox: () => void, blurBox: () => void) {
  const { keyboardHeight, keyboardOpen, lastKeyboardHeight } = useKeyboardInset()
  const panelOpen = ref(false)
  const android = Capacitor.getPlatform() === 'android'
  const instant = ref(false)

  const height = computed(() => (panelOpen.value ? Math.max(lastKeyboardHeight.value, keyboardHeight.value) : keyboardHeight.value))
  /** Anything under the box: it then needs no room of its own for the home indicator. */
  const raised = computed(() => height.value > 0 || keyboardOpen.value)
  const dockStyle = computed(() => ({ height: `${height.value}px`, transition: instant.value ? 'none' : undefined }))

  // Drawn a little longer than it is open: it is still in sight while the
  // keyboard comes up over it, or while the box goes back down.
  const panelDrawn = ref(false)
  let undraw: ReturnType<typeof setTimeout> | undefined
  watch(panelOpen, (open) => {
    clearTimeout(undraw)
    if (open) panelDrawn.value = true
    else undraw = setTimeout(() => (panelDrawn.value = false), instant.value ? 0 : 560)
  }, { flush: 'sync' })

  let settle: ReturnType<typeof setTimeout> | undefined
  function openPanel() {
    clearTimeout(settle)
    instant.value = android && keyboardOpen.value
    panelOpen.value = true
    blurBox()
  }
  function closePanel() {
    clearTimeout(settle)
    instant.value = false
    panelOpen.value = false
  }
  // Back to the keyboard: the panel stays until the keyboard covers it. With
  // a hardware keyboard nothing ever does, so it goes on its own.
  function toKeyboard() {
    focusBox()
    onBoxFocus()
  }
  function onBoxFocus() {
    if (!panelOpen.value) return
    clearTimeout(settle)
    settle = setTimeout(closePanel, 500)
  }
  watch(keyboardOpen, (open) => {
    if (!open || !panelOpen.value) return
    clearTimeout(settle)
    instant.value = android
    panelOpen.value = false
  }, { flush: 'sync' })
  onBeforeUnmount(() => {
    clearTimeout(settle)
    clearTimeout(undraw)
  })

  function togglePanel() {
    if (panelOpen.value) toKeyboard()
    else openPanel()
  }
  return { panelOpen, panelDrawn, raised, dockStyle, panelHeight: lastKeyboardHeight, togglePanel, closePanel, onBoxFocus }
}
