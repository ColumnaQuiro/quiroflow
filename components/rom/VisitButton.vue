<script setup lang="ts">
import { ROM_REGIONS, cleanRecord, isEmptyRecord, romNoteLine, type RomRecord, type RomRegion } from '../../utils/rangeOfMotion'

// "Movilidad" beside the visit note (My Day, the staff app's visit screen):
// what was marked on this visit, a line per zone, and the button that opens
// the cross (RomVisitPanel) in a panel beside the note -- the whole screen on
// a phone. Changes are passed on (`change`) so the note keeps its line.
// `lines`: show what was marked here, for a note with no Objective to carry
// it (a note on one of the clinic's templates).
const props = withDefaults(defineProps<{ appointmentId: string; accountId: string; teamMemberId: string | null; editable: boolean; lines?: boolean }>(), { lines: false })
const emit = defineEmits<{ change: [region: RomRegion, record: RomRecord] }>()

const t = useT()
const supabase = useSupabaseClient()
const open = ref(false)
const records = ref<Partial<Record<RomRegion, RomRecord>>>({})

async function load() {
  const { data } = await supabase.from('visit_range_of_motion').select('region, ranges, painful').eq('appointment_id', props.appointmentId)
  const out: Partial<Record<RomRegion, RomRecord>> = {}
  for (const r of (data as { region: RomRegion; ranges: unknown; painful: unknown }[] | null) ?? []) out[r.region] = cleanRecord(r)
  records.value = out
}
watch(() => props.appointmentId, load, { immediate: true })

function onChange(region: RomRegion, record: RomRecord) {
  records.value = { ...records.value, [region]: record }
  emit('change', region, record)
}
const summaries = computed(() => ROM_REGIONS.map((r) => romNoteLine(r, records.value[r], t)).filter(Boolean))
const anyMarked = computed(() => ROM_REGIONS.some((r) => !isEmptyRecord(records.value[r])))
</script>

<template>
  <div class="flex flex-col gap-1.5" data-cy="rom-visit">
    <div class="flex items-center gap-3">
      <span class="text-[12.5px] font-medium text-ink-700">{{ t('Range of motion', 'Movilidad') }}</span>
      <button
        v-if="editable || anyMarked"
        type="button"
        class="ml-auto text-[12.5px] text-ink-700 underline decoration-line-control underline-offset-[3px] hover:decoration-ink-900 touch:min-h-9"
        data-cy="rom-open"
        @click="open = true"
      >{{ !editable ? t('See the cross', 'Ver la cruz') : anyMarked ? t('Change', 'Cambiar') : t('Mark the cross', 'Marcar la cruz') }}</button>
    </div>
    <p v-for="s in lines ? summaries : []" :key="s" class="text-[13.5px] text-ink-700" data-cy="rom-line">{{ s }}</p>
    <UiSheet v-if="open" :title="t('Range of motion', 'Movilidad')" width="md" cy="rom-sheet" @close="open = false">
      <RomVisitPanel :appointment-id="appointmentId" :account-id="accountId" :team-member-id="teamMemberId" :editable="editable" @change="onChange" />
    </UiSheet>
  </div>
</template>
