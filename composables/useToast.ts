export interface ToastItem {
  id: number
  type: 'success' | 'error' | 'info'
  message: string
  /** A place the toast points to ("Ver paciente"), shown as a link after the message. */
  link?: { label: string; to: string }
}

// Module-scoped, not useState -- toasts are ephemeral client-only UI state
// triggered by user actions after mount, so every caller sharing one plain
// ref is simpler than wiring this through Nuxt's SSR-safe state store.
const toasts = ref<ToastItem[]>([])
let nextId = 0
// When the last error toast went up: the layout's "that was not saved"
// notice stays quiet when the screen has already said why.
let lastErrorAt = 0

export function useToast() {
  function showToast(message: string, type: ToastItem['type'] = 'success', durationMs = 4000, link?: ToastItem['link']) {
    const id = ++nextId
    if (type === 'error') lastErrorAt = Date.now()
    toasts.value.push({ id, type, message, ...(link ? { link } : {}) })
    setTimeout(() => dismissToast(id), durationMs)
  }
  function dismissToast(id: number) {
    toasts.value = toasts.value.filter((t) => t.id !== id)
  }
  return { toasts, showToast, dismissToast, lastErrorToastAt: () => lastErrorAt }
}
