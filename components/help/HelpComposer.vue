<script setup lang="ts">
import { helpImageFrom, type HelpImageDraft } from '../../composables/useHelp'
import { HELP_MAX_QUESTION } from '../../utils/helpAnswer'

// The box at the foot: a question, a screenshot of the problem, or saying it
// out loud (which is written down here, to be read before it is sent).
const props = defineProps<{ app?: boolean }>()
const help = useHelp()
const { chat, busy, forTeam } = help
const { showToast } = useToast()
const authedFetch = useAuthedFetch()
const t = useT()

const text = ref('')
const image = ref<HelpImageDraft | null>(null)
const box = ref<HTMLTextAreaElement | null>(null)
const picker = ref<HTMLInputElement | null>(null)

const placeholder = computed(() => (chat.value.threadId || forTeam.value ? t('Write to the QuiroFlow team', 'Escribe al equipo de QuiroFlow') : t('Ask anything', 'Pregunta lo que quieras')))

watch(text, async () => {
  await nextTick()
  const el = box.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, 160)}px`
})
defineExpose({ focus: () => box.value?.focus() })
onMounted(() => { if (!props.app) box.value?.focus() })

async function send() {
  const said = text.value.trim()
  if ((!said && !image.value) || busy.value || recorder.recording.value || writing.value) return
  const sent = { text: text.value, image: image.value }
  text.value = ''
  image.value = null
  const ok = await help.ask(said || t('What does this mean?', '¿Qué significa esto?'), sent.image)
  if (!ok && !text.value) {
    text.value = sent.text
    image.value = sent.image
  }
}
function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return
  e.preventDefault()
  void send()
}

async function attach(file: File | null | undefined) {
  if (!file) return
  const read = await helpImageFrom(file)
  if (read) image.value = read
  else showToast(t('That image cannot be used.', 'Esa imagen no se puede usar.'), 'error')
}
function onPick() {
  const file = picker.value?.files?.[0]
  if (picker.value) picker.value.value = ''
  void attach(file)
}
function onPaste(e: ClipboardEvent) {
  const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'))
  if (!file) return
  e.preventDefault()
  void attach(file)
}

// ----------------------------------------------------------------- dictation
const recorder = useAudioRecorder()
/** The recording is being written down. */
const writing = ref(false)
// Longer than this is a voice note, not a question.
const MAX_SECONDS = 120
watch(recorder.seconds, (s) => { if (s >= MAX_SECONDS && recorder.recording.value) void dictate() })
async function dictate() {
  if (!recorder.recording.value) {
    try {
      await recorder.start()
    } catch {
      showToast(t('The microphone is not available. Allow it in your browser and try again.', 'El micrófono no está disponible. Permítelo en el navegador y vuelve a intentarlo.'), 'error')
    }
    return
  }
  const said = await recorder.stop()
  if (!said) return
  writing.value = true
  try {
    const audio = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(said.blob)
    })
    const r = await authedFetch<{ text: string }>('/api/help/transcribe', { method: 'POST', body: { audio, mimeType: said.mimeType } })
    if (r.text) text.value = [text.value.trim(), r.text].filter(Boolean).join(' ').slice(0, HELP_MAX_QUESTION)
    else showToast(t('Nothing was heard.', 'No se ha oído nada.'), 'error')
  } catch {
    showToast(t('That could not be written down. Try again.', 'No se ha podido escribir lo que has dicho. Vuelve a intentarlo.'), 'error')
  } finally {
    writing.value = false
    if (!props.app) box.value?.focus()
  }
}
onBeforeUnmount(() => { if (recorder.recording.value) void recorder.stop() })
const clock = computed(() => `${Math.floor(recorder.seconds.value / 60)}:${String(recorder.seconds.value % 60).padStart(2, '0')}`)
const icon = computed(() => (props.app ? 20 : 17))
</script>

<template>
  <form class="shrink-0 px-4 pb-4 pt-3" data-cy="help-composer" @submit.prevent="send">
    <div class="rounded-[14px] border border-line-control bg-surface p-2 focus-within:border-ink-muted">
      <div v-if="image" class="relative mb-1 ml-1.5 mt-1 inline-block">
        <img :src="image.url" :alt="t('Attached screenshot', 'Captura adjunta')" class="max-h-20 rounded-ctl border border-line" data-cy="help-image">
        <UiIconBtn icon="close" :label="t('Remove the screenshot', 'Quitar la captura')" class="absolute -right-2 -top-2 rounded-full border border-line bg-surface" @click="image = null" />
      </div>
      <textarea
        ref="box"
        v-model="text"
        rows="1"
        enterkeyhint="send"
        :maxlength="HELP_MAX_QUESTION"
        class="block w-full resize-none bg-transparent px-1.5 pt-1 leading-[1.5] text-ink-900 outline-none placeholder:text-ink-muted"
        :class="app ? 'text-[16px]' : 'text-[14px] touch:text-[16px]'"
        :placeholder="placeholder"
        :aria-label="placeholder"
        data-cy="help-input"
        @keydown="onKeydown"
        @paste="onPaste"
      />
      <div class="mt-1 flex items-center gap-0.5">
        <input ref="picker" type="file" accept="image/*" class="hidden" data-cy="help-file" @change="onPick">
        <UiIconBtn :label="t('Add a screenshot', 'Añadir una captura')" :size="app ? 'lg' : 'sm'" :disabled="!!busy" data-cy="help-attach" @click="picker?.click()"><HelpIcon name="image" :size="icon" /></UiIconBtn>
        <UiIconBtn :label="recorder.recording.value ? t('Stop', 'Parar') : t('Dictate', 'Dictar')" :size="app ? 'lg' : 'sm'" :active="recorder.recording.value" :loading="writing" :disabled="!!busy" data-cy="help-dictate" @click="dictate"><HelpIcon :name="recorder.recording.value ? 'stop' : 'mic'" :size="icon" /></UiIconBtn>
        <span class="ml-1.5 flex-1 text-[13px] tabular-nums text-ink-muted" role="status">{{ recorder.recording.value ? `${t('Listening', 'Escuchando')} ${clock}` : '' }}</span>
        <!-- ui-primitives-ok: the round send of a message box -->
        <button type="submit" class="flex shrink-0 items-center justify-center rounded-full bg-brand text-brand-on hover:bg-brand-hover disabled:opacity-40" :class="app ? 'h-11 w-11' : 'h-8 w-8 touch:h-11 touch:w-11'" :disabled="(!text.trim() && !image) || !!busy || writing || recorder.recording.value" :aria-label="t('Send', 'Enviar')" data-cy="help-send">
          <HelpIcon name="send" :size="app ? 20 : 16" />
        </button>
      </div>
    </div>
  </form>
</template>
