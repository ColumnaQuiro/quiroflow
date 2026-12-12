// Whether a visit is a videoconsulta, for the screens that offer to start it
// (the calendar's visit window, Mi día). Read on its own, after the screen
// is up, so a visit at the clinic -- nearly all of them -- costs nothing
// visible: the button simply never appears.
export function useVideoVisit(appointmentId: () => string | null | undefined) {
  const supabase = useSupabaseClient()
  const online = ref(false)
  watch(
    appointmentId,
    async (id) => {
      online.value = false
      if (!id) return
      const { data } = await supabase.from('appointments').select('appointment_types(visit_mode)').eq('id', id).maybeSingle()
      const type = (data as { appointment_types: { visit_mode: string } | null } | null)?.appointment_types
      if (appointmentId() === id) online.value = type?.visit_mode === 'online'
    },
    { immediate: true },
  )
  return { online, href: computed(() => (appointmentId() ? `/videoconsulta/${appointmentId()}` : '')) }
}
