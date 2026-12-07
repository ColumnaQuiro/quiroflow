<script setup lang="ts">
// "Quiere adelantar su primera visita": patients with a first visit days
// away whom the clinic will offer an earlier time by WhatsApp when one frees
// up (earlier_visit_offers; server/utils/earlierVisitOffers.ts). Shown only
// at a clinic that has it switched on (accounts.earlier_first_visit_offers),
// which is done by hand -- there is no setting for it.
//
// Nobody is added here: the database enrols every first visit booked two or
// more days ahead. The desk can take someone off, which is what the patient's
// own "No, me quedo con la mía" does.
import { EARLIER_VISIT_MAX_OFFERS } from '~/utils/earlierVisitOffer'

interface Row {
  id: string
  status: 'waiting' | 'offered'
  offers_made: number
  offered_starts_at: string | null
  offer_expires_at: string | null
  appointments: {
    starts_at: string
    patients: { id: string; first_name: string; last_name: string | null } | null
    appointment_types: { name: string } | null
    team_members: { full_name: string } | null
  } | null
}

const store = useAccountStore()
const supabase = useSupabaseClient()
const t = useT()
const { showToast } = useToast()

const enabled = ref(false)
const rows = ref<Row[]>([])
const loading = ref(true)
const loadError = ref(false)

async function load() {
  loading.value = true
  const { data, error } = await supabase
    .from('earlier_visit_offers')
    .select('id, status, offers_made, offered_starts_at, offer_expires_at, appointments(starts_at, patients(id, first_name, last_name), appointment_types(name), team_members(full_name))')
    .in('status', ['waiting', 'offered'])
  loadError.value = !!error
  if (error) console.error('[waitlist] earlier first visits load error', error)
  // Soonest visit first: the ones an earlier time matters least for are last.
  else rows.value = ((data as unknown as Row[]) ?? []).sort((a, b) => (a.appointments?.starts_at ?? '').localeCompare(b.appointments?.starts_at ?? ''))
  loading.value = false
}

onMounted(async () => {
  const { data: account } = await supabase.from('accounts').select('earlier_first_visit_offers').eq('id', store.accountId!).maybeSingle()
  enabled.value = Boolean((account as { earlier_first_visit_offers?: boolean } | null)?.earlier_first_visit_offers)
  if (enabled.value) await load()
})

function patientName(row: Row) {
  const p = row.appointments?.patients
  return p ? `${p.first_name} ${p.last_name ?? ''}`.trim() : t('Unknown patient', 'Paciente desconocido')
}
function formatDate(iso: string | null | undefined) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString(t('en-GB', 'es-ES'), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}
function formatTime(iso: string | null) {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString(t('en-GB', 'es-ES'), { hour: '2-digit', minute: '2-digit' })
}

const removing = ref<Row | null>(null)
const removeBusy = ref(false)
async function remove() {
  const row = removing.value
  if (!row) return
  removeBusy.value = true
  const { data, error } = await supabase
    .from('earlier_visit_offers')
    .update({ status: 'declined', closed_reason: 'removed_by_staff', offered_starts_at: null, offered_ends_at: null, offer_expires_at: null, updated_at: new Date().toISOString() } as never)
    .eq('id', row.id)
    .in('status', ['waiting', 'offered'])
    .select('id')
  removeBusy.value = false
  removing.value = null
  if (error) showToast(error.message, 'error')
  else if (!data?.length) showToast(t('Not removed: their visit has just changed.', 'No se ha quitado: su cita acaba de cambiar.'), 'error')
  await load()
}
</script>

<template>
  <section v-if="enabled" aria-labelledby="h-earlier-first-visits" class="mt-10" data-cy="earlier-first-visits">
    <h2 id="h-earlier-first-visits" class="text-[14px] font-semibold text-ink-900">{{ t('Want to come in sooner for their first visit', 'Quieren adelantar su primera visita') }}</h2>
    <p class="mb-3 mt-1 max-w-[70ch] text-[12.5px] leading-snug text-ink-muted">
      {{
        t(
          'First visits booked two or more days ahead. When an earlier time frees up with the same practitioner, they are offered it by WhatsApp, one at a time, at most once a day. Tapping "Yes" moves their visit.',
          'Primeras visitas reservadas a dos días vista o más. Cuando se libera un hueco antes con el mismo quiropráctico, se les ofrece por WhatsApp, de uno en uno y como mucho una vez al día. Si pulsan «Sí», su cita se mueve sola.',
        )
      }}
    </p>

    <p v-if="!loading && loadError" role="alert" class="flex items-center gap-2 py-3 text-[13px] text-ink-900" data-cy="earlier-first-visits-error">
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" class="shrink-0"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 4.8v3.6M8 10.9v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
      {{ t(`Couldn't load this list. Nothing has been changed.`, 'No se ha podido cargar esta lista. No se ha cambiado nada.') }}
    </p>
    <p v-else-if="!loading && rows.length === 0" class="py-3 text-[13px] text-ink-muted" data-cy="earlier-first-visits-empty">
      {{ t('No first visits far enough ahead right now.', 'Ahora mismo no hay primeras visitas lo bastante lejanas.') }}
    </p>
    <div v-else class="overflow-x-auto">
      <table class="w-full min-w-[640px] text-[13px]">
        <thead class="text-left text-[11px] font-medium uppercase tracking-[.08em] text-ink-muted">
          <tr class="border-b border-line">
            <th class="px-3 pb-2.5 font-medium">{{ t('Patient', 'Paciente') }}</th>
            <th class="px-3 pb-2.5 font-medium">{{ t('Their first visit', 'Su primera visita') }}</th>
            <th class="px-3 pb-2.5 font-medium">{{ t('Status', 'Estado') }}</th>
            <th class="px-3 pb-2.5 font-medium">{{ t('Offers sent', 'Ofertas enviadas') }}</th>
            <th class="w-[60px] px-3 pb-2.5"><span class="sr-only">{{ t('Actions', 'Acciones') }}</span></th>
          </tr>
        </thead>
        <tbody>
          <template v-if="loading">
            <tr v-for="i in 2" :key="i" class="border-b border-line-row">
              <td class="px-3 py-3"><UiSkeleton class="h-3.5 w-28 rounded-ctlSm" /></td>
              <td class="px-3 py-3"><UiSkeleton class="h-3.5 w-32 rounded-ctlSm" /></td>
              <td class="px-3 py-3"><UiSkeleton class="h-3.5 w-20 rounded-ctlSm" /></td>
              <td class="px-3 py-3"><UiSkeleton class="h-3.5 w-6 rounded-ctlSm" /></td>
              <td class="px-3 py-3" />
            </tr>
          </template>
          <tr v-for="row in loading ? [] : rows" :key="row.id" class="border-b border-line-row align-top" data-cy="earlier-first-visit-row">
            <td class="px-3 py-3">
              <NuxtLink v-if="row.appointments?.patients" :to="`/patients/${row.appointments.patients.id}`" class="whitespace-nowrap text-[13.5px] text-ink-900 hover:underline">{{ patientName(row) }}</NuxtLink>
              <span v-else class="whitespace-nowrap text-[13.5px] text-ink-900">{{ patientName(row) }}</span>
            </td>
            <td class="px-3 py-3 text-ink-700">
              <span class="whitespace-nowrap">{{ formatDate(row.appointments?.starts_at) }}</span>
              <span class="block text-[12px] text-ink-muted">{{ [row.appointments?.appointment_types?.name, row.appointments?.team_members?.full_name].filter(Boolean).join(' · ') }}</span>
            </td>
            <td class="px-3 py-3">
              <span class="inline-flex items-start gap-2" :class="row.status === 'offered' ? 'text-ink-900' : 'text-ink-muted'">
                <span aria-hidden="true" class="mt-[5px] h-[7px] w-[7px] shrink-0 rounded-full" :class="row.status === 'offered' ? 'bg-ink-900' : 'border-[1.5px] border-ink-faint'" />
                <span>
                  <template v-if="row.status === 'offered'">{{ t('Offer sent', 'Oferta enviada') }}</template>
                  <template v-else-if="row.offers_made >= EARLIER_VISIT_MAX_OFFERS">{{ t('Already offered', 'Ya se le ofreció') }}</template>
                  <template v-else>{{ t('Waiting', 'Esperando') }}</template>
                  <span v-if="row.status === 'offered'" class="block whitespace-nowrap text-[12px] text-ink-muted">
                    {{ formatDate(row.offered_starts_at) }} · {{ t('until', 'hasta las') }} {{ formatTime(row.offer_expires_at) }}
                  </span>
                </span>
              </span>
            </td>
            <td class="px-3 py-3 tabular-nums text-ink-700">{{ row.offers_made }}</td>
            <td class="px-3 py-2.5 text-right">
              <UiIconBtn icon="trash" tone="danger" :label="t('Stop offering earlier times', 'No ofrecerle más huecos')" @click="removing = row" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <UiConfirmDialog
      v-if="removing"
      :title="t(`Stop offering ${patientName(removing)} earlier times?`, `¿Dejar de ofrecer huecos antes a ${patientName(removing)}?`)"
      :confirm-label="t('Stop', 'Dejar de ofrecer')"
      :cancel-label="t('Cancel', 'Cancelar')"
      :busy="removeBusy"
      @confirm="remove"
      @cancel="removing = null"
    />
  </section>
</template>
