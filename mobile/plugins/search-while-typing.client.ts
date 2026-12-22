// Search boxes that search while you type, on Android too.
//
// Android keyboards treat every word as a composition: from its first letter
// until a space, a suggestion or leaving the box. Vue's v-model waits for the
// composition to end before it updates (it is made for Japanese or Chinese,
// where the letters in between are not text yet), so a search box stayed
// blank under a fully typed name -- "Nueva cita" showed no patients, and
// then, as the word was committed, only "Paciente nuevo" until the read came
// back (22 Dec 2026).
//
// v-model learns of the composition from a compositionstart listener on the
// input itself. Stopping the event on its way down, for search boxes only,
// leaves v-model updating on every letter. Other fields keep Vue's behaviour.
export default defineNuxtPlugin(() => {
  document.addEventListener(
    'compositionstart',
    (e) => {
      if (e.target instanceof HTMLInputElement && e.target.type === 'search') e.stopPropagation()
    },
    { capture: true },
  )
})
