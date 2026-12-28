<script setup lang="ts">
import { fetchAllRows } from '~/composables/useFetchAllRows'
import type { OwnClaim } from '~/composables/useOwnPatient'

// Pacientes / Propios: the patients a practitioner says they brought. Owners
// only (routePermissions, and decide_own_patient refuses anybody else).
type Row = OwnClaim & { patients: { first_name: string; last_name: string | null } | null; visits: number }
const t = useT()
const supabase = useSupabaseClient()
const { showToast } = useToast()
const { formatLongDate } = useDates()
const { all, ensureLoaded } = useTeamDirectory()
const { set } = useOwnPatient()

const rows = ref<Row[]>([])
const loading = ref(true)
const failed = ref(false)
async function load() {
  failed.value = false
  try {
    const [claims] = await Promise.all([
      fetchAllRows<Omit<Row, 'visits'>>((f, tt) => supabase.from('patient_own_claims').select('patient_id, team_member_id, status, note, requested_at, decided_at, patients(first_name, last_name)').in('status', ['pending', 'approved']).order('requested_at', { ascending: false }).order('patient_id').range(f, tt) as never),
      ensureLoaded(),
    ])
    const seen = new Map<string, number>()
    // Their visits with that practitioner: the ones the answer changes. In
    // small groups, so a group's visits stay under one request's 1,000 rows.
    const visits = (await Promise.all(claims.map((c) => c.patient_id).reduce<string[][]>((g, id, i) => (i % 50 ? g[g.length - 1]!.push(id) : g.push([id]), g), []).map((ids) =>
      fetchAllRows<{ patient_id: string; practitioner_id: string | null }>((f, tt) => supabase.from('appointments').select('patient_id, practitioner_id').eq('status', 'completed').is('deleted_at', null).in('patient_id', ids).order('id').range(f, tt) as never),
    ))).flat()
    const whose = new Map(claims.map((c) => [c.patient_id, c.team_member_id]))
    for (const v of visits) if (whose.get(v.patient_id) === v.practitioner_id) seen.set(v.patient_id, (seen.get(v.patient_id) ?? 0) + 1)
    rows.value = claims.map((c) => ({ ...c, visits: seen.get(c.patient_id) ?? 0 }))
  } catch {
    failed.value = true
  }
  loading.value = false
}
onMounted(load)

const pending = computed(() => rows.value.filter((r) => r.status === 'pending'))
const approved = computed(() => rows.value.filter((r) => r.status === 'approved').sort((a, b) => (b.decided_at ?? '').localeCompare(a.decided_at ?? '')))
const showAll = ref(false)
const shown = computed(() => (showAll.value ? approved.value : approved.value.slice(0, 5)))
const memberName = (id: string) => all.value.find((m) => m.id === id)?.full_name ?? ''

const changing = ref<Row | null>(null)
const busy = ref(false)
async function backToClinic() {
  if (!changing.value || busy.value) return
  busy.value = true
  const error = await set(changing.value.patient_id, null)
  busy.value = false
  if (error) {
    showToast(t('Could not save. Try again.', 'No se ha podido guardar. Inténtalo de nuevo.'), 'error')
    return
  }
  changing.value = null
  load()
}
const th = 'py-2.5 pr-4 text-left text-[13px] font-normal text-ink-muted'
const td = 'py-3 pr-4 align-top text-[14px] text-ink-900'
</script>

<template>
  <div class="flex h-full flex-col">
    <UiPageHeader :title="t('Patients / Own', 'Pacientes / Propios')" />
    <div class="flex-1 overflow-y-auto bg-surface px-4 pb-16 pt-5 sm:px-8" data-cy="own-patients" :data-ready="loading ? undefined : 'true'">
      <div class="max-w-[980px]">
        <h2 class="flex items-center gap-1 text-[18px] font-semibold tracking-tightTitle text-ink-900">
          {{ t('Own patients', 'Pacientes propios') }}
          <UiInfoTip :text="t('Once you approve a patient, their practitioner is paid the “own” percentage on all their visits. The visits they already have this month count too, if the month is not closed.', 'Al aprobar un paciente, su profesional cobra el porcentaje de «propio» en todas sus visitas. También cuentan las visitas que ya tenga este mes, si el mes no está cerrado.')" />
        </h2>
        <div v-if="loading" class="mt-6 space-y-3" aria-busy="true"><UiSkeleton v-for="i in 4" :key="i" class="h-10 w-full rounded-ctl" /></div>
        <p v-else-if="failed" class="mt-6 text-[13.5px] text-danger-text" role="alert">
          {{ t('Could not load the patients.', 'No se han podido cargar los pacientes.') }}
          <UiBtn variant="link" tone="inherit" class="ml-1" @click="load">{{ t('Try again', 'Reintentar') }}</UiBtn>
        </p>
        <template v-else>
          <h3 class="mt-7 text-[15px] font-semibold text-ink-900" data-cy="own-pending-title">{{ t(`To approve, ${pending.length}`, `Por aprobar, ${pending.length}`) }}</h3>
          <p v-if="!pending.length" class="mt-2 text-[13.5px] text-ink-muted">{{ t('Nothing to approve.', 'No hay ninguno por aprobar.') }}</p>
          <div v-else class="overflow-x-auto">
            <table class="mt-1 w-full min-w-[720px]">
              <thead><tr class="border-b border-line">
                <th scope="col" :class="th">{{ t('Patient', 'Paciente') }}</th><th scope="col" :class="th">{{ t('Practitioner', 'Profesional') }}</th><th scope="col" :class="th">{{ t('Marked', 'Marcado') }}</th><th scope="col" :class="th">{{ t('Visits', 'Visitas') }}</th><th><span class="sr-only">{{ t('Answer', 'Respuesta') }}</span></th>
              </tr></thead>
              <tbody>
                <tr v-for="r in pending" :key="r.patient_id" class="border-b border-line-row" data-cy="own-pending-row">
                  <td :class="td"><NuxtLink :to="`/patients/${r.patient_id}`" class="hover:underline">{{ fullNameOf(r.patients) }}</NuxtLink><span class="block text-[13px] text-ink-muted">{{ r.note ? `«${r.note}»` : t('No note', 'Sin nota') }}</span></td>
                  <td :class="td">{{ memberName(r.team_member_id) }}</td>
                  <td :class="td">{{ formatLongDate(r.requested_at) }}</td>
                  <td :class="[td, 'tabular-nums']">{{ r.visits }}</td>
                  <td class="py-2.5 text-right"><PatientsOwnClaimActions :patient-id="r.patient_id" @decided="load" /></td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="mt-9 flex items-baseline justify-between gap-4">
            <h3 class="text-[15px] font-semibold text-ink-900">{{ t('Approved', 'Aprobados') }}</h3>
            <UiBtn v-if="approved.length > 5" variant="link" @click="showAll = !showAll">{{ showAll ? t('Show fewer', 'Ver menos') : t(`Show all ${approved.length}`, `Ver los ${approved.length}`) }}</UiBtn>
          </div>
          <p v-if="!approved.length" class="mt-2 text-[13.5px] text-ink-muted">{{ t('None yet.', 'Todavía no hay ninguno.') }}</p>
          <div v-else class="overflow-x-auto">
            <table class="mt-1 w-full min-w-[720px]">
              <thead><tr class="border-b border-line">
                <th scope="col" :class="th">{{ t('Patient', 'Paciente') }}</th><th scope="col" :class="th">{{ t('Practitioner', 'Profesional') }}</th><th scope="col" :class="th">{{ t('Approved on', 'Aprobado') }}</th><th scope="col" :class="th">{{ t('Visits', 'Visitas') }}</th><th><span class="sr-only">{{ t('Change', 'Cambiar') }}</span></th>
              </tr></thead>
              <tbody>
                <tr v-for="r in shown" :key="r.patient_id" class="border-b border-line-row" data-cy="own-approved-row">
                  <td :class="td"><NuxtLink :to="`/patients/${r.patient_id}`" class="hover:underline">{{ fullNameOf(r.patients) }}</NuxtLink></td>
                  <td :class="td">{{ memberName(r.team_member_id) }}</td>
                  <td :class="td">{{ r.decided_at ? formatLongDate(r.decided_at) : '' }}</td>
                  <td :class="[td, 'tabular-nums']">{{ r.visits }}</td>
                  <td class="py-3 text-right"><UiBtn variant="link" data-cy="own-change" @click="changing = r">{{ t('Change', 'Cambiar') }}</UiBtn></td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </div>
    </div>
    <UiConfirmDialog v-if="changing" :title="t('Make them the clinic’s patient?', '¿Pasarlo a paciente del centro?')" :confirm-label="t('They are the clinic’s', 'Es del centro')" :cancel-label="t('Cancel', 'Cancelar')" :busy="busy" @confirm="backToClinic" @cancel="changing = null">
      <p class="text-[14px] leading-relaxed text-ink-500">{{ t(`${fullNameOf(changing.patients)}’s visits will be paid to ${memberName(changing.team_member_id)} at the clinic’s percentage in every month that is not closed.`, `Las visitas de ${fullNameOf(changing.patients)} se pagarán a ${memberName(changing.team_member_id)} con el porcentaje del centro en todos los meses sin cerrar.`) }}</p>
    </UiConfirmDialog>
  </div>
</template>
