<script setup lang="ts">
import { messageStepsInOrder } from '~/utils/automationTree'
import { serverMessage } from '~/utils/serverMessage'
import { VARIABLE_SOURCES, say } from '~/utils/automationCatalog'
import { ANSWER_PREFIX } from '~/utils/automationFields'
import { CHECK, HINT, LABEL, SECTION } from '~/utils/automationUi'
import { asTyped, exampleTestValues, testFieldsUsed, type TestSendWho } from '~/utils/testSendValues'

// "Enviar una prueba": the messages on screen -- saved or not -- sent to the
// signed-in team member (/api/automations/send-test), one after another.
// Waits, conditions and every other kind of step are skipped. Whose details
// fill them is chosen here: the example patient, a real one, or typed by hand.

const emit = defineEmits<{ close: [] }>()
const b = useBuilder()
const t = useT()
const { preference } = useLang()
const logAccess = useAccessLog()

const steps = computed(() => messageStepsInOrder(b.draft.value.steps).filter((s) => s.action_type !== 'webhook'))
const hasWhatsApp = computed(() => steps.value.some((s) => s.action_type === 'whatsapp_template'))
const hasEmail = computed(() => steps.value.some((s) => s.action_type === 'email'))
// A test is nobody's, so a document's link opens an example.
const hasDoc = computed(() => steps.value.some((s) => s.action_type === 'whatsapp_template' && (s.config.doc_template_ids ?? []).some(Boolean)))
const intro = computed(() =>
  steps.value.length === 1
    ? t('You get the message in this flow.', 'Te llega el mensaje del flujo.')
    : t(`You get the ${steps.value.length} messages in this flow, one after another. Waits and conditions are skipped.`, `Te llegan los ${steps.value.length} mensajes del flujo, uno detrás de otro. Las esperas y las condiciones se saltan.`),
)

// ---- whose details

const who = ref<TestSendWho>('example')
const name = useId()
const WHO = computed<{ value: TestSendWho; label: string; hint: string }[]>(() => [
  { value: 'example', label: t('An example patient', 'Un paciente de ejemplo'), hint: t('Lucía, with a visit next Monday at 10:30.', 'Lucía, con una cita el próximo lunes a las 10:30.') },
  ...(b.isLead.value ? [] : [{ value: 'real' as const, label: t('A real patient', 'Un paciente real'), hint: t('Find them by name. The message goes to you, not to them.', 'Lo buscas por nombre. El mensaje te llega a ti, no a él.') }]),
  ...(fields.value.length ? [{ value: 'manual' as const, label: t('Typed by hand', 'Escritos a mano'), hint: t('Only the details this flow’s messages use.', 'Solo los datos que usan los mensajes de este flujo.') }] : []),
])

const query = ref('')
const patient = ref<{ id: string; name: string } | null>(null)
const { results } = usePatientSearch(query, { activeOnly: true, limit: 6 })
function pick(p: { id: string; first_name: string; last_name: string | null }) {
  patient.value = { id: p.id, name: fullNameOf(p) }
  query.value = ''
  results.value = []
}

const example = exampleTestValues(new Date())
const fields = computed(() =>
  testFieldsUsed(steps.value).map((key) => {
    const source = VARIABLE_SOURCES.find((v) => v.value === key)
    return { key, label: source ? say(t, source.label) : (b.leadQuestions.value.find((q) => q.key === key)?.question ?? key) }
  }),
)
const typed = reactive<Record<string, string>>({})
watch(
  fields,
  (now) => {
    for (const f of now) typed[f.key] ??= asTyped(example[f.key] ?? (f.key.startsWith(ANSWER_PREFIX) ? '' : mergeFieldSample(f.key, preference.value, moneyCurrency())))
  },
  { immediate: true },
)

// ---- sending

const number = ref('')
const busy = ref(false)
const result = ref('')
const failed = ref(false)
function refuse(message: string) {
  result.value = message
  failed.value = true
}

async function send() {
  if (steps.value.length === 0) return refuse(t('There is nothing to send: add a WhatsApp or an email.', 'No hay nada que enviar: añade un WhatsApp o un email.'))
  if (hasWhatsApp.value && !number.value.trim()) return refuse(t('Enter a WhatsApp number to test with.', 'Introduce un número de WhatsApp para probar.'))
  if (who.value === 'real' && !patient.value) return refuse(t('Choose the patient.', 'Elige el paciente.'))
  // A WhatsApp step with no template chosen cannot be sent; say so here
  // rather than round-tripping to a server that would refuse it.
  if (steps.value.some((s) => s.action_type === 'whatsapp_template' && !s.config.template_name)) {
    return refuse(t('Choose a WhatsApp template for every WhatsApp step first.', 'Elige primero una plantilla de WhatsApp en cada paso de WhatsApp.'))
  }
  busy.value = true
  result.value = ''
  try {
    const res = await useStaffFetch<{ email: string | null; whatsappNumber: string | null }>('/api/automations/send-test', {
      method: 'POST',
      body: {
        actions: steps.value.map((s) => ({ action_type: s.action_type, config: s.config })),
        whatsappNumber: hasWhatsApp.value ? number.value : undefined,
        patientId: who.value === 'real' ? patient.value!.id : undefined,
        values: who.value === 'manual' ? Object.fromEntries(fields.value.map((f) => [f.key, typed[f.key] ?? ''])) : undefined,
      },
    })
    if (who.value === 'real') logAccess('record_opened', patient.value!.id, { via: 'automation_test_send' })
    const parts: string[] = []
    if (res.whatsappNumber) parts.push(`${t('WhatsApp to', 'WhatsApp a')} +${res.whatsappNumber}`)
    if (res.email) parts.push(`${t('email to', 'email a')} ${res.email}`)
    result.value = `${t('Sent', 'Enviado')}: ${parts.join(', ')}`
    failed.value = false
  } catch (e) {
    // The server says exactly why -- no email on file, an unverified sending
    // domain, a consent gate. A flat "failed" left nobody able to fix it.
    refuse(serverMessage(e) ?? t('Failed to send the test.', 'No se ha podido enviar la prueba.'))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UiModal :title="t('Send a test', 'Enviar una prueba')" :busy="busy" data-test="send-test-dialog" @close="emit('close')">
    <form id="send-test-form" class="flex flex-col gap-5" @submit.prevent="send">
      <p class="-mt-2 text-[14px] leading-normal text-ink-muted">{{ intro }}</p>
      <label v-if="hasWhatsApp" :class="LABEL">
        {{ t('To your WhatsApp', 'A tu WhatsApp') }}
        <UiInput v-model="number" type="tel" autocomplete="tel" class="w-full min-w-0" placeholder="+34 600 00 00 00" data-test="test-whatsapp-number" />
      </label>
      <p v-if="hasEmail" :class="HINT">{{ t('The emails go to the address you sign in with.', 'Los emails te llegan al correo con el que entras.') }}</p>

      <div role="radiogroup" :aria-label="t('With the details of', 'Con los datos de')" class="flex flex-col gap-4">
        <span :class="SECTION">{{ t('With the details of', 'Con los datos de') }}</span>
        <div v-for="o in WHO" :key="o.value" class="flex flex-col gap-3">
          <label class="flex cursor-pointer items-start gap-3">
            <input v-model="who" type="radio" :name="name" :value="o.value" :class="CHECK" :data-test="`test-who-${o.value}`" />
            <span class="flex flex-col gap-0.5">
              <span class="text-[14.5px] leading-snug text-ink-900">{{ o.label }}</span>
              <span :class="HINT">{{ o.hint }}</span>
            </span>
          </label>
          <div v-if="o.value === 'real' && who === 'real'" class="relative pl-7">
            <div v-if="patient" class="flex items-center justify-between gap-3 text-[14.5px] text-ink-900">
              <span class="pii min-w-0 truncate" data-test="test-patient">{{ patient.name }}</span>
              <UiBtn variant="link" tone="ink" @click="patient = null">{{ t('Change', 'Cambiar') }}</UiBtn>
            </div>
            <template v-else>
              <UiInput v-model="query" type="search" autocomplete="off" name="search" data-1p-ignore data-lpignore="true" class="w-full min-w-0" :placeholder="t('Search patient', 'Buscar paciente')" :aria-label="t('Search patient', 'Buscar paciente')" data-test="test-patient-search" />
              <ul v-if="results.length" class="mt-1 flex flex-col">
                <li v-for="p in results" :key="p.id" class="border-b border-line-divider last:border-0">
                  <button type="button" class="w-full px-1 py-2 text-left text-[14px] text-ink-900 hover:bg-surface-subtle touch:min-h-11" data-test="test-patient-result" @click="pick(p)"><span class="pii">{{ fullNameOf(p) }}</span></button> <!-- ui-primitives-ok: a row of the search's results -->
                </li>
              </ul>
            </template>
          </div>
          <div v-if="o.value === 'manual' && who === 'manual'" class="grid gap-x-3 gap-y-4 pl-7 sm:grid-cols-2">
            <label v-for="f in fields" :key="f.key" :class="LABEL">
              <span class="truncate">{{ f.label }}</span>
              <UiInput v-model="typed[f.key]" class="w-full min-w-0" :maxlength="200" :data-test="`test-value-${f.key}`" />
            </label>
          </div>
        </div>
      </div>

      <p v-if="hasDoc" :class="HINT">{{ t('Document links open an example.', 'Los enlaces a documentos abren un ejemplo.') }}</p>
      <p v-if="result" class="text-[13px]" :class="failed ? 'text-danger-text' : 'text-ink-900'" role="status" data-test="test-result">{{ result }}</p>
    </form>
    <template #footer>
      <UiBtn variant="ghost" :disabled="busy" @click="emit('close')">{{ result && !failed ? t('Close', 'Cerrar') : t('Cancel', 'Cancelar') }}</UiBtn>
      <UiBtn variant="primary" :loading="busy" data-cy="confirm-dialog-confirm" data-test="test-send" @click="send">{{ t('Send', 'Enviar') }}</UiBtn>
    </template>
  </UiModal>
</template>
