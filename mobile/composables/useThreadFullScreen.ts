// An open conversation takes the whole phone, as in WhatsApp: the tab bar is
// not drawn under it (layouts/practitioner.vue). The bar used to come and go
// with the keyboard, which moved the message box twice on every opening --
// once for the keyboard and once for the bar.
const threadOpen = ref(false)

export function useThreadFullScreen() {
  return { threadOpen }
}
