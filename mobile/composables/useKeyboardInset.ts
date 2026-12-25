import { Keyboard } from '@capacitor/keyboard'
import { Capacitor } from '@capacitor/core'

// Paired with capacitor.config.ts's Keyboard.resize: 'none' -- the WebView
// no longer resizes itself when the keyboard opens, so nothing moves until
// we say so. Only these two events move anything, and only by exactly the
// keyboard's height: no per-keystroke or scroll-driven repositioning, which
// is what made the old resize:'body' setup feel like it was fighting the
// user while they typed.
const keyboardHeight = ref(0)
// Whether the keyboard is up at all, on both platforms.
const keyboardOpen = ref(false)
// How tall this phone's keyboard was the last time it opened: the panel that
// takes its place (InboxAttachPanel) is drawn exactly as tall, so the message
// box does not move when one gives way to the other.
const STORED_HEIGHT = 'qf_keyboard_height'
const DEFAULT_HEIGHT = 300
// With a hardware keyboard iOS reports only the thin bar above it.
const REAL_KEYBOARD_PX = 180
const lastKeyboardHeight = ref(DEFAULT_HEIGHT)
let registered = false

function remember(height: number) {
  if (height < REAL_KEYBOARD_PX || height === lastKeyboardHeight.value) return
  lastKeyboardHeight.value = height
  try {
    localStorage.setItem(STORED_HEIGHT, String(height))
  } catch {
    // Private mode or a full disk: the default does until the next opening.
  }
}

export function useKeyboardInset() {
  if (!registered) {
    registered = true
    try {
      remember(Number(localStorage.getItem(STORED_HEIGHT)) || 0)
    } catch {
      // As above.
    }
    const platform = Capacitor.getPlatform()
    if (platform !== 'web') {
      // The height moves the layout on iOS only. Keyboard.resize is an iOS
      // setting: on Android the WebView already shrinks for the keyboard (the
      // manifest's adjustResize up to Android 14,
      // MainActivity.makeRoomForKeyboard from 15), and adding its height again
      // left a keyboard-sized gap above the composer.
      Keyboard.addListener('keyboardWillShow', (info) => {
        remember(info.keyboardHeight)
        keyboardOpen.value = true
        if (platform === 'ios') keyboardHeight.value = info.keyboardHeight
      })
      Keyboard.addListener('keyboardWillHide', () => {
        keyboardOpen.value = false
        keyboardHeight.value = 0
      })
    }
  }
  return { keyboardHeight, keyboardOpen, lastKeyboardHeight }
}
