<script setup lang="ts">
import type { AutoSaveOutcome } from '~/composables/useAutoSave'

// How a slot freed on the calendar reaches the waitlist (accounts.
// waitlist_auto_offer, waitlist_offer_mode -- see the migration that added
// them). Above the list itself, where the question comes up. Changing it is
// a clinic setting (clinic_config, enforced by accounts_guard_settings);
// everyone else reads it. Saved as it is changed (useAutoSave): there is no
// Save button, and «Guardado» says when it is written.
//
// It also says when an offer would reach nobody: the message is an
// automation (trigger waitlist.slot_offered), and with none switched on a
// slot is "offered" without anyone being told.
const store = useAccountStore()
const supabase = useSupabaseClient()
const t = useT()

const auto = ref(false)
const mode = ref<'one_by_one' | 'all_at_once'>('one_by_one')
const saved = ref<{ auto: boolean; mode: string } | null>(null)
const messageRules = ref<number | null>(null)
// The status line shows once something has been changed here.
const touched = ref(false)
const canEdit = computed(() => store.isOwner || (store.permissions.settings_access === true && store.permissions.clinic_config === true))
const dirty = () => !!saved.value && (saved.value.auto !== auto.value || saved.value.mode !== mode.value)

onMounted(async () => {
  const [{ data: account }, { count }] = await Promise.all([
    supabase.from('accounts').select('waitlist_auto_offer, waitlist_offer_mode').eq('id', store.accountId!).maybeSingle(),
    supabase.from('automation_rules').select('id', { count: 'exact', head: true }).eq('trigger->>subject', 'waitlist').eq('trigger->>moment', 'slot_offered').eq('enabled', true),
  ])
  auto.value = !!account?.waitlist_auto_offer
  mode.value = account?.waitlist_offer_mode === 'all_at_once' ? 'all_at_once' : 'one_by_one'
  saved.value = { auto: auto.value, mode: mode.value }
  messageRules.value = count ?? 0
})

async function save(): Promise<AutoSaveOutcome> {
  const next = { auto: auto.value, mode: mode.value }
  const { error } = await supabase.from('accounts').update({ waitlist_auto_offer: next.auto, waitlist_offer_mode: next.mode } as never).eq('id', store.accountId!)
  if (error) return { ok: false, state: 'error', message: error.message, retry: false }
  saved.value = next
  return { ok: true }
}

const autosave = useAutoSave({
  source: () => [auto.value, mode.value],
  ready: () => !!saved.value && canEdit.value,
  dirty,
  save,
  delay: () => 300,
})

function setAuto(on: boolean) {
  if (!canEdit.value) return
  touched.value = true
  auto.value = on
}
function setMode(next: 'one_by_one' | 'all_at_once') {
  if (!canEdit.value) return
  touched.value = true
  mode.value = next
}
const MODES = computed(() => [
  { key: 'one_by_one' as const, cy: 'waitlist-mode-one', label: t('One by one, in order', 'Uno a uno, por orden'), tip: t('The first in line gets it, with a deadline; if they do not accept, the next.', 'El primero de la lista, con un plazo; si no acepta, el siguiente.') },
  { key: 'all_at_once' as const, cy: 'waitlist-mode-all', label: t('Everyone at once', 'A todos a la vez'), tip: t('Everyone who fits is told together and the first to accept books it; the rest stay on the list.', 'Se avisa a todos los que encajan y el primero que acepta se lo queda; los demás siguen en la lista.') },
])
</script>

<template>
  <section aria-labelledby="h-waitlist-offers" class="flex max-w-[860px] flex-col" data-cy="waitlist-offer-settings" :data-ready="saved ? 'true' : undefined">
    <div class="mb-1 flex min-h-6 items-center gap-3">
      <h2 id="h-waitlist-offers" class="text-[14px] font-semibold text-ink-900">{{ t('When a slot frees up', 'Cuando se libera un hueco') }}</h2>
      <UiAutoSaveStatus v-if="touched" class="ml-auto" data-cy="waitlist-offer-status" :state="autosave.state.value" :message="autosave.message.value" @retry="autosave.flush()" />
    </div>

    <div class="flex items-start gap-4 border-b border-line-row py-3.5">
      <div class="flex-1">
        <p id="waitlist-auto-title" class="text-[13.5px] text-ink-900">{{ t('Offer it to the waitlist automatically', 'Ofrecerlo a la lista de espera automáticamente') }}</p>
        <p id="waitlist-auto-desc" class="mt-0.5 text-[12.5px] leading-snug text-ink-muted">
          {{ t('Whenever a visit is cancelled or moved — by the desk, by the patient on WhatsApp or from an integration — without anyone having to remember. When a patient cancels from their app or portal it is always offered.', 'Siempre que se cancele o mueva una cita — desde recepción, por el paciente en WhatsApp o desde una integración — sin que nadie tenga que acordarse. Cuando un paciente cancela desde su app o portal se ofrece siempre.') }}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        :aria-checked="auto"
        aria-labelledby="waitlist-auto-title"
        aria-describedby="waitlist-auto-desc"
        :disabled="!canEdit"
        data-cy="waitlist-auto-offer"
        class="relative mt-0.5 h-5 w-[34px] shrink-0 rounded-full transition-colors focus-visible:shadow-focus disabled:cursor-not-allowed disabled:opacity-50"
        :class="auto ? 'bg-ink-900' : 'bg-toggle-off'"
        @click="setAuto(!auto)"
      >
        <span class="absolute left-[3px] top-[3px] h-[14px] w-[14px] rounded-full transition-transform" :class="auto ? 'translate-x-[14px] bg-surface' : 'translate-x-0 bg-white'" />
      </button>
    </div>

    <div class="flex flex-wrap items-center gap-3 border-b border-line-row py-3">
      <p class="flex-1 text-[13.5px] text-ink-900">{{ t('Who gets the offer', 'A quién se ofrece') }}</p>
      <div role="radiogroup" :aria-label="t('Who gets the offer', 'A quién se ofrece')" class="flex gap-0.5">
        <button
          v-for="m in MODES"
          :key="m.key"
          type="button"
          role="radio"
          :aria-checked="mode === m.key"
          :disabled="!canEdit"
          :data-cy="m.cy"
          :data-tip="m.tip"
          class="h-[30px] rounded-full px-3 text-[13px] disabled:cursor-default touch:h-11"
          :class="mode === m.key ? 'bg-surface-subtle font-medium text-ink-900' : 'text-ink-700 hover:bg-surface-subtle'"
          @click="setMode(m.key)"
        >{{ m.label }}</button>
      </div>
    </div>

    <p v-if="messageRules === 0" class="flex items-start gap-2 pt-3.5 text-[13px] leading-snug text-ink-900" data-cy="waitlist-no-message">
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" class="mt-px shrink-0"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 4.8v3.6M8 10.9v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
      <span>
        {{ t('No automation sends the offer, so nobody will be told', 'Ninguna automatización envía la oferta, así que nadie recibirá el aviso') }} ·
        <NuxtLink to="/automations" class="underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900">{{ t('Switch one on', 'Activarla') }}</NuxtLink>
      </span>
    </p>
  </section>
</template>
