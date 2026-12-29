<script setup lang="ts">
// "Buscar paciente" and "Cobrar" in the «+»: the search, and before anything
// is typed whoever is at the clinic about now, who it nearly always is.
const props = defineProps<{ title: string; cy: string }>()
const emit = defineEmits<{ pick: [patientId: string]; close: [] }>()

const t = useT()
const supabase = useSupabaseClient()
const { context } = usePractitionerContext()
const { shown } = usePrivacyMode()
const tz = computed(() => context.value?.timeZone || DEFAULT_CLINIC_TIMEZONE)

interface Here { id: string; patient_id: string; starts_at: string; patients: { first_name: string; last_name: string | null } | null; appointment_types: { name: string } | null }
const here = ref<Here[]>([])
watch(
  () => context.value?.clinicId,
  async (clinicId) => {
    if (!clinicId) return
    const { start } = localDay(new Date(), tz.value)
    const { data } = await supabase
      .from('appointments')
      .select('id, patient_id, starts_at, patients(first_name, last_name), appointment_types(name)')
      .eq('clinic_id', clinicId)
      .in('status', ['booked', 'completed'])
      .is('deleted_at', null)
      .gte('starts_at', start.toISOString())
      .lt('starts_at', new Date(Date.now() + 30 * 60_000).toISOString())
      .order('starts_at', { ascending: false })
      .limit(20)
    const seen = new Set<string>()
    here.value = ((data ?? []) as unknown as Here[]).filter((a) => a.patients && !seen.has(a.patient_id) && seen.add(a.patient_id)).slice(0, 8)
  },
  { immediate: true },
)
const box = ref<HTMLElement | null>(null)
onMounted(() => nextTick(() => box.value?.querySelector('input')?.focus()))
</script>

<template>
  <!-- Tall, with the box at the top: the keyboard comes up under it. -->
  <AppSheet :label="props.title" :cy="`${cy}-sheet`" class="h-[86%] md:h-[70%]" @close="emit('close')">
    <h2 class="text-[18px] font-semibold text-ink-900">{{ props.title }}</h2>
    <div ref="box">
      <StaffPatientPicker select="id, first_name, last_name, date_of_birth" :exclude="() => []" :label="t('Find a patient', 'Buscar paciente')" :cy="cy" @pick="(p: { id: string }) => emit('pick', p.id)">
        <template v-if="here.length">
          <p class="pb-1 pt-4 text-[13.5px] text-ink-muted">{{ t('Today at the clinic', 'Hoy en la clínica') }}</p>
          <button v-for="a in here" :key="a.id" type="button" class="flex min-h-14 w-full items-center border-b border-line-row py-2 text-left active:bg-surface-subtle" :data-cy="`${cy}-today`" @click="emit('pick', a.patient_id)">
            <span class="min-w-0">
              <span class="block truncate text-[16px] text-ink-900">{{ shown(fullNameOf(a.patients)) }}</span>
              <span class="block truncate text-[13px] tabular-nums text-ink-muted">{{ [clockLabel(clinicTimeLabel(new Date(a.starts_at), tz)), a.appointment_types?.name].filter(Boolean).join(' · ') }}</span>
            </span>
          </button>
        </template>
      </StaffPatientPicker>
    </div>
  </AppSheet>
</template>
