<script setup lang="ts">
import { fetchAllRows } from '~/composables/useFetchAllRows'

// Referrals: who brought whom (patients.referred_by_patient_id -- set by a
// referral link at online booking, or by hand on the record), whether the
// friend has come to their first visit, and whether the clinic has given the
// referrer what it promised (referral_rewarded_at, on the friend's row).
//
// What patients a role may see is what RLS gives it, as on every report.
const t = useT()
const supabase = useSupabaseClient()

interface Referred {
  id: string
  first_name: string | null
  last_name: string | null
  created_at: string
  referred_by_patient_id: string
  referral_rewarded_at: string | null
  referrer: { id: string; first_name: string | null; last_name: string | null } | null
}

const rows = ref<Referred[]>([])
const firstVisit = ref<Map<string, string>>(new Map())
const loading = ref(true)
const savingId = ref<string | null>(null)
const error = ref('')

async function load() {
  loading.value = true
  error.value = ''
  try {
    await read()
  } catch {
    error.value = t("Couldn't load the referrals. Try again.", 'No se han podido cargar las recomendaciones. Inténtalo de nuevo.')
  }
  loading.value = false
}
async function read() {
  const list = await fetchAllRows<Referred>((f, tt) =>
    supabase
      .from('patients')
      .select('id, first_name, last_name, created_at, referred_by_patient_id, referral_rewarded_at, referrer:referred_by_patient_id(id, first_name, last_name)')
      .not('referred_by_patient_id', 'is', null)
      .order('created_at', { ascending: false })
      .order('id')
      .range(f, tt) as never,
  )
  // Their first attended visit, if they have had one.
  const seen = new Map<string, string>()
  const ids = list.map((r) => r.id)
  for (let i = 0; i < ids.length; i += 150) {
    const chunk = ids.slice(i, i + 150)
    // Every page: 150 friends have well over the 1,000 visits one read
    // returns, and those cut off read as "has not come yet". Throws when it
    // cannot be read, for the same reason.
    const visits = await fetchAllRows<{ patient_id: string; starts_at: string }>((f, tt) =>
      supabase.from('appointments').select('patient_id, starts_at').eq('status', 'completed').is('deleted_at', null).in('patient_id', chunk).order('starts_at').order('id').range(f, tt),
    )
    for (const a of visits) if (!seen.has(a.patient_id)) seen.set(a.patient_id, a.starts_at)
  }
  rows.value = list
  firstVisit.value = seen
}
onMounted(load)

const name = (p: { first_name: string | null; last_name: string | null } | null) => (p ? fullNameOf(p) : '')
const when = (iso: string) => new Date(iso).toLocaleDateString(regionalLocale(t('en-GB', 'es-ES')), { day: 'numeric', month: 'short', year: 'numeric' })
const came = computed(() => rows.value.filter((r) => firstVisit.value.has(r.id)).length)
const owed = computed(() => rows.value.filter((r) => firstVisit.value.has(r.id) && !r.referral_rewarded_at).length)
// Who has brought the most people.
const top = computed(() => {
  const by = new Map<string, { name: string; count: number }>()
  for (const r of rows.value) {
    const k = r.referred_by_patient_id
    by.set(k, { name: name(r.referrer), count: (by.get(k)?.count ?? 0) + 1 })
  }
  return [...by.values()].sort((a, b) => b.count - a.count).slice(0, 5)
})

async function setRewarded(r: Referred, rewarded: boolean) {
  savingId.value = r.id
  error.value = ''
  const at = rewarded ? new Date().toISOString() : null
  const { data, error: failed } = await supabase.from('patients').update({ referral_rewarded_at: at }).eq('id', r.id).select('id')
  savingId.value = null
  if (failed || !data?.length) {
    error.value = t("Couldn't save. Try again.", 'No se ha podido guardar. Inténtalo de nuevo.')
    return
  }
  r.referral_rewarded_at = at
}
const th = 'px-3 py-2 text-left text-[12.5px] font-normal text-ink-muted'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Referrals', 'Recomendaciones')">
      <div class="flex items-center gap-3">
        <ReportsBackLink />
        <NuxtLink to="/settings/online-booking#referrals" class="text-[13px] font-normal text-brand-text">{{ t('Programme settings', 'Ajustes del programa') }}</NuxtLink>
      </div>
    </UiPageHeader>

    <div data-figures-region class="flex-1 overflow-y-auto bg-surface px-4 pb-10 pt-[18px] sm:px-8" data-cy="referrals" :data-ready="loading ? undefined : 'true'">
      <div class="grid grid-cols-1 gap-y-5 border-b border-line-divider pb-6 sm:grid-cols-3">
        <ReportsStat :label="t('Referred', 'Recomendados')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="referrals-count">{{ rows.length }}</p>
        </ReportsStat>
        <ReportsStat :label="t('Came to a visit', 'Vinieron a consulta')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold text-ink-900" data-cy="referrals-came">{{ came }}</p>
        </ReportsStat>
        <ReportsStat :label="t('Reward to give', 'Detalle pendiente')" :loading="loading">
          <p class="mt-1.5 tabular-nums text-[23px] font-semibold" :class="owed ? 'text-warning-text' : 'text-ink-900'" data-cy="referrals-owed">{{ owed }}</p>
        </ReportsStat>
      </div>

      <p v-if="!loading && top.length" class="mt-4 text-[13px] text-ink-700" data-cy="referrals-top">
        <span class="font-normal">{{ t('Top referrers:', 'Quién más recomienda:') }}</span>
        <template v-for="(x, i) in top" :key="i"> {{ x.name }} (<span class="tabular-nums">{{ x.count }}</span>)<template v-if="i < top.length - 1">,</template></template>
      </p>
      <p v-if="error" role="alert" class="mt-3 text-[12.5px] text-danger-text">{{ error }}</p>

      <UiEmptyState
        v-if="!loading && !rows.length"
        class="mt-4"
        :title="t('No referrals yet', 'Aún no hay recomendaciones')"
        :description="t('Switch the programme on in Settings › Online Booking, or set “Referred by” on a patient.', 'Activa el programa en Ajustes › Reserva online, o indica «Recomendado por» en un paciente.')"
        data-cy="referrals-empty"
      >
        <template #actions>
          <UiBtn to="/settings/online-booking#referrals">{{ t('Programme settings', 'Ajustes del programa') }}</UiBtn>
        </template>
      </UiEmptyState>
      <div v-else class="mt-4 overflow-x-auto border-t border-line-divider">
        <div v-if="loading" class="space-y-2 p-4"><UiSkeleton v-for="i in 4" :key="i" class="h-10 w-full rounded-ctl" /></div>
        <table v-else class="w-full min-w-[640px]">
          <thead class="border-b border-line bg-surface-subtle">
            <tr>
              <th :class="th">{{ t('Referred by', 'Recomendado por') }}</th>
              <th :class="th">{{ t('Friend', 'Amigo') }}</th>
              <th :class="th">{{ t('Since', 'Desde') }}</th>
              <th :class="th">{{ t('First visit', 'Primera visita') }}</th>
              <th :class="th">{{ t('Reward', 'Detalle') }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-line-divider">
            <tr v-for="r in rows" :key="r.id" data-cy="referrals-row">
              <td class="px-3 py-2.5 text-[13.5px]"><NuxtLink :to="`/patients/${r.referred_by_patient_id}`" class="font-normal text-ink-900 hover:text-brand-text"><span class="pii">{{ name(r.referrer) }}</span></NuxtLink></td>
              <td class="px-3 py-2.5 text-[13.5px]"><NuxtLink :to="`/patients/${r.id}`" class="text-ink-700 hover:text-brand-text"><span class="pii">{{ name(r) }}</span></NuxtLink></td>
              <td class="px-3 py-2.5 text-[13px] text-ink-muted">{{ when(r.created_at) }}</td>
              <td class="px-3 py-2.5 text-[13px]" :class="firstVisit.get(r.id) ? 'text-success-text' : 'text-ink-faint'">{{ firstVisit.get(r.id) ? when(firstVisit.get(r.id)!) : t('Not yet', 'Aún no') }}</td>
              <td class="px-3 py-2.5 text-[13px]">
                <span v-if="r.referral_rewarded_at" class="text-ink-700">
                  {{ t(`Given ${when(r.referral_rewarded_at)}`, `Dado el ${when(r.referral_rewarded_at)}`) }}
                  <UiBtn variant="ghost" size="sm" class="ml-1" :disabled="savingId === r.id" @click="setRewarded(r, false)">{{ t('Undo', 'Deshacer') }}</UiBtn>
                </span>
                <UiBtn v-else-if="firstVisit.get(r.id)" size="sm" :disabled="savingId === r.id" data-cy="referrals-mark" @click="setRewarded(r, true)">{{ t('Mark given', 'Marcar como dado') }}</UiBtn>
                <span v-else class="text-ink-faint">{{ t('After their first visit', 'Tras su primera visita') }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
