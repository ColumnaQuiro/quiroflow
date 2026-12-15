// The names of the "Reserva una cita" automations a visit being booked would
// start (server/api/automations/booked-preview.post.ts), for the line under
// "Enviar confirmación por WhatsApp": unticking that box stops them as well
// as the confirmation, so the desk sees what it is stopping. Re-asked, after
// a short pause, whenever the patient, type, practitioner, location or time
// changes; an answer overtaken by a newer question is dropped. Empty while
// unknown or on any error: the line simply does not show.
export interface BookedPreviewInput {
  patientId?: string | null
  appointmentTypeId?: string | null
  practitionerId?: string | null
  clinicId?: string | null
  startsAt: Date | null
}

export function useBookedAutomationsPreview(input: () => BookedPreviewInput | null) {
  const names = ref<string[]>([])
  let seq = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const key = computed(() => {
    const v = input()
    if (!v?.startsAt || Number.isNaN(v.startsAt.getTime())) return ''
    return JSON.stringify({
      patientId: v.patientId || null,
      appointmentTypeId: v.appointmentTypeId || null,
      practitionerId: v.practitionerId || null,
      clinicId: v.clinicId || null,
      startsAt: v.startsAt.toISOString(),
    })
  })

  watch(
    key,
    (k) => {
      if (timer) clearTimeout(timer)
      const mine = ++seq
      if (!k) {
        names.value = []
        return
      }
      timer = setTimeout(async () => {
        try {
          const res = await useStaffFetch<{ rules: { name: string }[] }>('/api/automations/booked-preview', { method: 'POST', body: JSON.parse(k) })
          if (mine === seq) names.value = (res?.rules ?? []).map((r) => r.name)
        } catch {
          if (mine === seq) names.value = []
        }
      }, 300)
    },
    { immediate: true },
  )
  onScopeDispose(() => {
    if (timer) clearTimeout(timer)
  })

  return names
}
