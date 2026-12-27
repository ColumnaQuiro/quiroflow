<script setup lang="ts">
// The pregnancy on the record's summary: weeks, trimester, due date and note,
// counted from the due date as on the web. Nothing when there is none:
// recording one is in the record's "···".
import { pregnancyProgress, pregnancyWeeksLabel } from '../../utils/pregnancy'

const props = defineProps<{ patient: { id: string; pregnancy_due_date: string | null; pregnancy_multiples: number | null; pregnancy_notes: string | null }; today: string }>()
const emit = defineEmits<{ changed: [] }>()
const t = useT()
const { can } = usePermission()
const { formatLongDate } = useDates()
const editing = ref(false)

const progress = computed(() => (props.patient.pregnancy_due_date ? pregnancyProgress(props.patient.pregnancy_due_date, props.today) : null))
const detail = computed(() => {
  const n = props.patient.pregnancy_multiples
  const trimester = progress.value ? { 1: t('1st trimester', '1.er trimestre'), 2: t('2nd trimester', '2.º trimestre'), 3: t('3rd trimester', '3.er trimestre') }[progress.value.trimester] : null
  return [trimester, n ? (n === 2 ? t('Twins', 'Gemelos') : n === 3 ? t('Triplets', 'Trillizos') : t(`${n} babies`, `${n} bebés`)) : null].filter(Boolean).join(' · ')
})
const due = computed(() => {
  const p = progress.value
  if (!p) return ''
  return p.daysToDue > 0 ? t(`in ${p.daysToDue} days`, `en ${p.daysToDue} días`) : p.daysToDue === 0 ? t('today', 'hoy') : t(`${-p.daysToDue} days past`, `hace ${-p.daysToDue} días`)
})
</script>

<template>
  <RecordSection v-if="progress" :title="t('Pregnancy', 'Embarazo')" :action="can('patients_edit') ? t('Edit', 'Editar') : undefined" action-cy="pregnancy-edit" data-cy="pregnancy-card" @action="editing = true">
    <p class="mt-1 text-[15px] text-ink-900">
      <span class="tabular-nums" data-cy="pregnancy-weeks">{{ pregnancyWeeksLabel(progress, t) }}</span><span class="text-ink-muted"> · {{ detail }}</span>
    </p>
    <p class="mt-0.5 text-[13px] text-ink-muted" data-cy="pregnancy-due">{{ t('Due', 'Fecha prevista') }} {{ formatLongDate(patient.pregnancy_due_date!) }} · {{ due }}</p>
    <p v-if="patient.pregnancy_notes" class="mt-1.5 whitespace-pre-line text-[14px] leading-snug text-ink-900">{{ patient.pregnancy_notes }}</p>
    <StaffPregnancySheet v-if="editing" :patient="patient" @saved="emit('changed')" @close="editing = false" />
  </RecordSection>
</template>
