<script setup lang="ts">
import { workdayClock, workEntryLabel } from '../../utils/workday'

// Clocking corrections waiting: for an owner (`mine` off), what the team
// asked for, to decide, and what an owner proposed, which waits for the
// person and can be taken back; for the person (`mine`), what an owner
// proposed about their own record. The bell lists the ones to decide too.
// Shared by the web's Registro de jornada and the app's Mi jornada.
const props = defineProps<{ accountId: string; timeZone: string; memberId?: string; mine?: boolean }>()
const emit = defineEmits<{ decided: [] }>()
const t = useT()
const { preference: lang } = useLang()
const supabase = useSupabaseClient()
const { decideCorrection } = useBell()

interface Pending { id: string; work_date: string; kind: string; at: string; reason: string; proposed_by: string | null; person: { full_name: string } | null; proposer: { full_name: string } | null; replaced: { at: string } | null }
const pending = ref<Pending[]>([])
const busy = ref<string | null>(null)

async function load() {
  let q = supabase
    .from('time_corrections')
    .select('id, work_date, kind, at, reason, proposed_by, person:team_members!time_corrections_team_member_id_fkey(full_name), proposer:team_members!time_corrections_proposed_by_fkey(full_name), replaced:time_entries!time_corrections_replaces_entry_id_fkey(at)')
    .eq('account_id', props.accountId)
    .eq('status', 'pending')
  if (props.memberId) q = q.eq('team_member_id', props.memberId)
  if (props.mine) q = q.not('proposed_by', 'is', null)
  const { data } = await q.order('requested_at')
  pending.value = (data as unknown as Pending[] | null) ?? []
}
watch(() => [props.accountId, props.memberId], load, { immediate: true })
defineExpose({ load })

const toDecide = computed(() => pending.value.filter((c) => props.mine || !c.proposed_by))
const waiting = computed(() => pending.value.filter((c) => !props.mine && c.proposed_by))

const dayLabel = (date: string) => {
  const s = new Date(`${date}T12:00:00Z`).toLocaleDateString(uiLocaleTag(lang.value), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  return s.charAt(0).toUpperCase() + s.slice(1)
}
const clock = (at: string) => clockLabel(workdayClock(at, props.timeZone))
// "Salida 18:00" or "Salida (sin fichar)": built here because the template
// lost the space before the bracket.
const from = (c: Pending) => `${workEntryLabel(c.kind, t)} ${c.replaced ? clock(c.replaced.at) : t('(missing)', '(sin fichar)')}`

async function decide(c: Pending, approve: boolean) {
  busy.value = c.id
  await decideCorrection(c.id, approve)
  busy.value = null
  await load()
  emit('decided')
}
</script>

<template>
  <section v-if="pending.length" class="rounded-card border border-line bg-surface px-4 py-3" data-cy="pending-corrections">
    <template v-if="toDecide.length">
      <h2 class="text-[14.5px] font-semibold text-ink-900">{{ mine ? t('Corrections proposed to you', 'Correcciones que te proponen') : t('Corrections waiting', 'Correcciones pendientes') }} · {{ toDecide.length }}</h2>
      <div v-for="c in toDecide" :key="c.id" class="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2" data-cy="pending-correction">
        <span class="text-[13.5px] font-normal text-ink-900">{{ (mine ? c.proposer : c.person)?.full_name }}</span>
        <span class="min-w-[14rem] flex-1 text-[12.5px] text-ink-muted">
          {{ dayLabel(c.work_date) }} · {{ from(c) }}
          → <strong class="tabular-nums text-ink-900">{{ clock(c.at) }}</strong> · «{{ c.reason }}»
        </span>
        <!-- One group, so they wrap together: apart, Approve fell to a line
        of its own under Reject. -->
        <span class="flex gap-2">
          <UiBtn size="sm" :disabled="busy === c.id" data-cy="reject-correction" @click="decide(c, false)">{{ t('Reject', 'Rechazar') }}</UiBtn>
          <UiBtn size="sm" variant="primary" :disabled="busy === c.id" data-cy="approve-correction" @click="decide(c, true)">{{ mine ? t('Accept', 'Aceptar') : t('Approve', 'Aprobar') }}</UiBtn>
        </span>
      </div>
    </template>
    <template v-if="waiting.length">
      <h2 class="text-[14.5px] font-semibold text-ink-900" :class="toDecide.length ? 'mt-4' : ''">{{ t('Waiting for them to accept', 'Esperando a que la acepten') }} · {{ waiting.length }}</h2>
      <div v-for="c in waiting" :key="c.id" class="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2" data-cy="proposed-correction">
        <span class="text-[13.5px] font-normal text-ink-900">{{ c.person?.full_name }}</span>
        <span class="min-w-[14rem] flex-1 text-[12.5px] text-ink-muted">
          {{ dayLabel(c.work_date) }} · {{ from(c) }}
          → <strong class="tabular-nums text-ink-900">{{ clock(c.at) }}</strong> · «{{ c.reason }}»
        </span>
        <UiBtn size="sm" :disabled="busy === c.id" data-cy="withdraw-correction" @click="decide(c, false)">{{ t('Take back', 'Retirar') }}</UiBtn>
      </div>
    </template>
  </section>
</template>
