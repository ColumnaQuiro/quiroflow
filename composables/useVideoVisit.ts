// Whether a visit is a videoconsulta, for the screens that offer to start it
// (the calendar's visit window, Mi día). Read on its own, after the screen
// is up, so a visit at the clinic -- nearly all of them -- costs nothing
// visible: the button simply never appears. Read with everything else the
// visit's window reads (useAppointmentOpen), so it costs no request of its own.
export function useVideoVisit(appointmentId: () => string | null | undefined) {
  const open = useAppointmentOpen()
  const online = ref(false)
  watch(
    appointmentId,
    async (id) => {
      online.value = false
      if (!id) return
      const data = await open.load(id).catch(() => null)
      if (appointmentId() === id) online.value = data?.appointment?.visit_mode === 'online'
    },
    { immediate: true },
  )
  return { online, href: computed(() => (appointmentId() ? `/videoconsulta/${appointmentId()}` : '')) }
}
