<script setup lang="ts">
import type { ReceptionistChannel, ReceptionistConfig } from '~/composables/useGrowthReceptionist'

// Whether the receptionist touches real conversations, and how far it goes
// when it does -- one choice, read back as one sentence.
//
// It used to be a Turn on/off button and two checkboxes under it, which
// stored the same three columns but left the owner to work out what the
// combination meant. The three columns stay (enabled, after_hours,
// answer_during_hours); only the way in changes:
//
//   off     enabled = false
//   draft   enabled = true, neither hours switch on: it writes a draft for
//           a person to approve, and nothing else
//   auto    enabled = true and at least one hours switch on: it sends on its
//           own in those hours, and drafts in the others
//
// Still off until somebody turns it on. A receptionist that began answering
// patients because someone opened the settings screen would be the worst
// failure this feature could have.
const props = defineProps<{
  config: ReceptionistConfig
  channels: ReceptionistChannel[]
  saving: boolean
  save: (patch: Partial<ReceptionistConfig>) => Promise<boolean>
}>()

const t = useT()

type Mode = 'off' | 'draft' | 'auto'
const mode = computed<Mode>(() => (!props.config.enabled ? 'off' : props.config.afterHours || props.config.answerDuringHours ? 'auto' : 'draft'))

function choose(next: Mode) {
  if (next === mode.value || props.saving) return
  if (next === 'off') return void props.save({ enabled: false })
  if (next === 'draft') return void props.save({ enabled: true, afterHours: false, answerDuringHours: false })
  // Outside clinic hours first: in hours the front desk is there, so that is
  // the switch a clinic turns on second, deliberately.
  void props.save({ enabled: true, afterHours: true })
}

const MODES: { key: Mode; label: string; detail: string; test: string }[] = [
  { key: 'off', label: t('Off', 'Desactivada'), detail: t('It reads nothing and writes nothing.', 'No lee ni escribe nada.'), test: 'mode-off' },
  {
    key: 'draft',
    label: t('Drafts for you to approve', 'Redacta y tú apruebas'),
    detail: t('It writes a reply to every enquiry and patient message; a person reads it in the Inbox and sends it, edits it, or discards it. Nothing goes out on its own.', 'Escribe una respuesta a cada consulta y mensaje de paciente; una persona la lee en la Bandeja y la envía, la edita o la descarta. Nada sale solo.'),
    test: 'mode-draft',
  },
  {
    key: 'auto',
    label: t('Answers on its own', 'Contesta sola'),
    // Instagram is left out of sending on its own (AUTO_SEND_CHANNELS in
    // server/utils/receptionistDraft.ts), so the sentence says so.
    detail: t('It sends its replies itself in the hours you choose below, and books or moves visits when a patient accepts a time. In the other hours it drafts, and on Instagram it always drafts for now.', 'Envía sus respuestas ella misma en las horas que elijas abajo, y reserva o mueve citas cuando el paciente acepta una hora. En las demás horas redacta, y en Instagram por ahora siempre redacta.'),
    test: 'mode-auto',
  },
]

// Where a channel is connected: every connection is made in Integraciones
// (canvas 3); the web chat has its own page.
const CHANNEL_LINK: Record<string, string> = { whatsapp: '/settings/integrations', instagram: '/settings/integrations', messenger: '/settings/integrations', 'web-chat': '/settings/webchat' }

// The server sends statusLabel in English; the status is what the pill says,
// so it is worded here in the reader's language.
function statusLabel(channel: ReceptionistChannel) {
  if (channel.status === 'connected') return t('Connected', 'Conectado')
  if (channel.status === 'not_set_up') return t('Not set up', 'Sin configurar')
  if (channel.status === 'not_built') return t('Not available yet', 'Aún no disponible')
  return channel.statusLabel
}

// Who it answers: everyone, or leads only (answers_patients). A clinic coming
// from an agency receptionist is used to one that talks to new enquiries and
// leaves its patients to the front desk.
type Audience = 'all' | 'leads' | 'ads'
const AUDIENCES: { key: Audience; label: string; detail: string; test: string }[] = [
  { key: 'all', label: t('Leads and patients', 'Leads y pacientes'), detail: t('It answers new enquiries and the messages of your patients.', 'Contesta a las consultas nuevas y a los mensajes de tus pacientes.'), test: 'audience-all' },
  {
    key: 'leads',
    label: t('Leads only', 'Solo leads'),
    detail: t('It answers only people who are not patients yet. Messages from patients are left to the team; you can still ask it for a draft in the Inbox.', 'Solo contesta a quien aún no es paciente. Los mensajes de pacientes quedan para el equipo; en la Bandeja puedes seguir pidiéndole un borrador.'),
    test: 'audience-leads',
  },
  {
    key: 'ads',
    label: t('Leads from ads only', 'Solo leads de anuncios'),
    detail: t('It answers only people who came from a Facebook or Instagram ad. Anyone else who writes, patient or not, is left to the team.', 'Solo contesta a quien llega de un anuncio de Facebook o Instagram. Cualquier otra persona que escriba, paciente o no, queda para el equipo.'),
    test: 'audience-ads',
  },
]
const audience = computed<Audience>(() => (props.config.adLeadsOnly ? 'ads' : props.config.answersPatients === false ? 'leads' : 'all'))
function chooseAudience(next: Audience) {
  if (next === audience.value || props.saving) return
  void props.save({ answersPatients: next === 'all', adLeadsOnly: next === 'ads' })
}

const noLiveChannel = computed(() => props.config.enabled && !props.channels.some((c) => c.status === 'connected'))
</script>

<template>
  <GrowthSettingCard :title="t('Answering', 'Respuestas')">
    <div role="radiogroup" :aria-label="t('How it answers', 'Cómo responde')" class="flex flex-col" data-test="answering-mode">
      <label
        v-for="m in MODES"
        :key="m.key"
        class="flex cursor-pointer items-start gap-2.5 border-b border-line-row py-3 last:border-b-0"
        :data-test="m.test"
      >
        <input type="radio" name="answering-mode" :value="m.key" :checked="mode === m.key" :disabled="saving" class="mt-0.5 accent-ink-900" @change="choose(m.key)">
        <span class="flex min-w-0 flex-col gap-0.5">
          <span class="text-[13.5px] text-ink-900" :class="mode === m.key ? 'font-medium' : 'font-normal'">{{ m.label }}</span>
          <span class="text-[12.5px] leading-[1.45] text-ink-muted">{{ m.detail }}</span>
        </span>
      </label>
    </div>

    <!-- When it sends on its own (utils/receptionistAutoReply.ts). Shown
    for the choice above so the hours are read as part of it; the switches
    themselves are the two columns the tick reads. -->
    <div v-if="mode === 'auto'" class="flex flex-col gap-2 border-t border-line-divider pt-3" data-test="auto-reply">
      <span class="text-[11px] font-medium uppercase tracking-[.07em] text-ink-faint">{{ t('When it sends on its own', 'Cuándo envía sola') }}</span>
      <label class="flex items-start gap-2 text-[11.5px] text-ink-700 touch:min-h-11 touch:items-center">
        <input
          type="checkbox"
          class="mt-0.5 h-3.5 w-3.5 accent-brand"
          :checked="config.afterHours"
          :disabled="saving"
          data-test="toggle-after-hours"
          @change="save({ afterHours: ($event.target as HTMLInputElement).checked })"
        >
        <span>{{ t('Outside clinic hours (nights, weekends)', 'Fuera del horario de la clínica (noches, fines de semana)') }}</span>
      </label>
      <label class="flex items-start gap-2 text-[11.5px] text-ink-700 touch:min-h-11 touch:items-center">
        <input
          type="checkbox"
          class="mt-0.5 h-3.5 w-3.5 accent-brand"
          :checked="config.answerDuringHours"
          :disabled="saving"
          data-test="toggle-during-hours"
          @change="save({ answerDuringHours: ($event.target as HTMLInputElement).checked })"
        >
        <span>{{ t('During clinic hours too', 'También en horario de clínica') }}</span>
      </label>
      <p class="max-w-[52ch] text-[11px] leading-[1.5] text-ink-muted">
        {{ t(
          'Even then it stays quiet in a conversation someone from the clinic replied to in the last hour, sends at most 8 messages a day in one conversation, and hands anything an escalation rule covers to a person with a note in the conversation.',
          'Aun así, se calla en una conversación en la que alguien de la clínica ha escrito en la última hora, envía como mucho 8 mensajes al día por conversación y pasa a una persona lo que cubre una regla de escalado, con una nota en la conversación.',
        ) }}
      </p>
    </div>

    <div v-if="mode !== 'off'" role="radiogroup" :aria-label="t('Who it answers', 'A quién contesta')" class="flex flex-col border-t border-line-divider pt-3" data-test="answering-audience">
      <span class="mb-1 text-[13px] font-semibold text-ink-900">{{ t('Who it answers', 'A quién contesta') }}</span>
      <label
        v-for="a in AUDIENCES"
        :key="a.key"
        class="flex cursor-pointer items-start gap-2.5 border-b border-line-row py-2.5 last:border-b-0"
        :data-test="a.test"
      >
        <input type="radio" name="answering-audience" :value="a.key" :checked="audience === a.key" :disabled="saving" class="mt-0.5 accent-ink-900" @change="chooseAudience(a.key)">
        <span class="flex min-w-0 flex-col gap-0.5">
          <span class="text-[13.5px] text-ink-900" :class="audience === a.key ? 'font-medium' : 'font-normal'">{{ a.label }}</span>
          <span class="text-[12.5px] leading-[1.45] text-ink-muted">{{ a.detail }}</span>
        </span>
      </label>
    </div>

    <div class="flex flex-col pt-3">
      <span class="mb-1 text-[13px] font-semibold text-ink-900">{{ t('Channels', 'Canales') }}</span>
      <div v-for="channel in channels" :key="channel.key" :data-test="`channel-${channel.key}`" class="flex min-h-[42px] items-center justify-between gap-3 border-b border-line-row py-2 last:border-b-0">
        <span class="text-[13px] text-ink-900">{{ channel.key === 'web-chat' ? t('Web chat', 'Chat web') : channel.name }}</span>
        <span class="flex shrink-0 items-center gap-2">
          <NuxtLink
            v-if="channel.status === 'not_set_up' && CHANNEL_LINK[channel.key]"
            :to="CHANNEL_LINK[channel.key]!"
            class="text-[13px] font-normal text-ink-900 underline decoration-line-control underline-offset-[3px]"
            :data-test="`channel-${channel.key}-setup`"
          >{{ t('Set up', 'Configurar') }}</NuxtLink>
          <!-- Dot and word: filled ink when it is live, hollow grey otherwise. -->
          <span class="flex items-center gap-2 text-[13px]" :class="channel.status === 'connected' ? 'text-ink-900' : 'text-ink-muted'">
            <span aria-hidden="true" class="h-[7px] w-[7px] shrink-0 rounded-full border-[1.5px]" :class="channel.status === 'connected' ? 'border-ink-900 bg-ink-900' : 'border-ink-faint bg-transparent'" />
            {{ statusLabel(channel) }}
          </span>
        </span>
      </div>
      <!-- "On" with nothing connected is on paper only: said here, beside
      the channels, rather than left for the owner to infer. -->
      <p v-if="noLiveChannel" class="mt-1 flex gap-2 text-[13px] leading-[1.45] text-ink-900" data-test="no-channel-warning">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" class="mt-px shrink-0"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 4.8v3.6M8 10.9v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
        <span>{{ t('No channel is connected, so no message reaches it yet. Connect one of the channels above and it starts with the next message.', 'No hay ningún canal conectado, así que todavía no le llega ningún mensaje. Conecta uno de los canales de arriba y empezará con el siguiente mensaje.') }}
      </span>
      </p>
    </div>
  </GrowthSettingCard>
</template>
