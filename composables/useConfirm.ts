// The app's own confirm, alert and prompt, in place of the browser's
// confirm(), alert() and prompt(). Those cannot be translated or styled, and
// inside the mobile app's WebView they show a dialog titled "localhost".
//
// One question at a time, held here at module scope and drawn by whichever
// host the app mounts: UiConfirmHost on the web (app.vue), AppConfirmHost in
// the mobile app (mobile/app.vue). Both apps auto-import this file, so a
// shared composable can ask without knowing which app it runs in -- the
// patient's cancel in usePatientAppointments is reached from both. The state
// is only ever set by a click, so it never holds anything during a server
// render.
//
// ask() resolves true or false. notify() resolves once dismissed. prompt()
// resolves the text typed, or null when cancelled; only the web host draws
// its input.
export interface ConfirmRequest {
  title: string
  body?: string
  confirmLabel: string
  cancelLabel?: string
  danger?: boolean
  input?: { label?: string; placeholder?: string; value?: string; type?: 'text' | 'url' }
  resolve: (ok: boolean, value?: string) => void
}

const current = ref<ConfirmRequest | null>(null)

export function useConfirm() {
  function ask(opts: Omit<ConfirmRequest, 'resolve' | 'input'>): Promise<boolean> {
    current.value?.resolve(false)
    return new Promise((resolve) => {
      current.value = { ...opts, resolve: (ok) => resolve(ok) }
    })
  }
  function notify(title: string, body?: string) {
    return ask({ title, body, confirmLabel: 'OK' }).then(() => undefined)
  }
  function prompt(opts: Omit<ConfirmRequest, 'resolve'> & { input: NonNullable<ConfirmRequest['input']> }): Promise<string | null> {
    current.value?.resolve(false)
    return new Promise((resolve) => {
      current.value = { ...opts, resolve: (ok, value) => resolve(ok ? (value ?? '') : null) }
    })
  }
  function answer(ok: boolean, value?: string) {
    const req = current.value
    current.value = null
    req?.resolve(ok, value)
  }
  return { current, ask, notify, prompt, answer }
}
