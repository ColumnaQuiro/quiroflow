// Privacy mode for the whole staff app: the eye in the top bar (canvas
// 4RvjrkfM…, Dec 2026). A waiting room sees the desk's screen, and turning
// names off on the calendar only left them on the next page. It used to be
// one switch on the calendar and another on Mi Día.
//
// On: patients' names, phones and emails are blurred. A component that draws
// a name marks it `.private` (assets/css/theme.css blurs those while <html>
// carries data-privacy); the calendar's blocks and Mi Día take it as a prop,
// because they also leave the name out of labels and tooltips.
//
// Per device and kept: the desk's screen stays private across a reload.
// (The phone app has its own, usePrivacyMode in mobile/, which shows initials.)
const STORAGE_KEY = 'quiroflow-privacy'
/** Where the calendar kept its own switch: whoever had it on keeps it on. */
const CALENDAR_DISPLAY_KEY = 'quiroflow-calendar-display'

function applyPrivacy(on: boolean) {
  if (on) document.documentElement.setAttribute('data-privacy', 'on')
  else document.documentElement.removeAttribute('data-privacy')
}

export function useAppPrivacy() {
  const on = useState<boolean>('app-privacy', () => false)
  /** Called once, by plugins/privacy.client.ts, before anything is on screen. */
  function initPrivacy() {
    let stored = false
    try {
      const own = localStorage.getItem(STORAGE_KEY)
      if (own !== null) stored = own === '1'
      else if (JSON.parse(localStorage.getItem(CALENDAR_DISPLAY_KEY) ?? '{}')?.privacyMode === true) {
        stored = true
        localStorage.setItem(STORAGE_KEY, '1') // the calendar drops its own on the next save
      }
    } catch {
      // Storage blocked or unreadable: names are shown.
    }
    // The blur at once; the state after mount, so hydration matches the server.
    applyPrivacy(stored)
    return stored
  }
  function setPrivacy(value: boolean) {
    on.value = value
    applyPrivacy(value)
    try {
      localStorage.setItem(STORAGE_KEY, value ? '1' : '0')
    } catch {
      // Storage blocked: for this visit only.
    }
  }
  return { privacy: on, initPrivacy, setPrivacy, togglePrivacy: () => setPrivacy(!on.value) }
}
