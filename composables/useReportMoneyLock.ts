// Whether this person's reports can show money at all.
//
// There is no separate "see money" permission: Reports shows the money a
// role is scoped to. "Only their own figures" (reports_own_only) pins every
// report to the viewer as a practitioner (useOwnScope), and money is
// attributed to the practitioner of the visit (utils/incomeAttribution.ts).
// For a practitioner that is their own takings. For someone who sees no
// patients -- a front desk with the switch on -- it is nothing, and the
// reports drew 0 € everywhere, which read as a bug or as an empty month.
// Those reports now say so instead (components/reports/NoPermission.vue).
//
// is_practitioner is not in the bootstrap, so it is read once, and only for
// a viewer who is pinned: nobody else can be locked out this way.
export function useReportMoneyLock() {
  const supabase = useSupabaseClient()
  const t = useT()
  const { reportsPractitionerId } = useOwnScope()
  const known = useState<Record<string, boolean>>('report-viewer-is-practitioner', () => ({}))

  watch(
    reportsPractitionerId,
    async (id) => {
      if (!id || id in known.value) return
      const { data, error } = await supabase.from('team_members').select('is_practitioner').eq('id', id).maybeSingle()
      // Unreadable fails open: the pinned report then shows what it always did.
      known.value = { ...known.value, [id]: error ? true : data?.is_practitioner !== false }
    },
    { immediate: true },
  )

  /** Not yet known whether the pinned viewer is a practitioner. */
  const pending = computed(() => !!reportsPractitionerId.value && !(reportsPractitionerId.value in known.value))
  const locked = computed(() => !!reportsPractitionerId.value && known.value[reportsPractitionerId.value] === false)
  const reason = computed(() =>
    t(
      'Your role only shows your own figures (“Only their own figures”), and you have no visits of your own as a practitioner.',
      'Tu rol solo muestra tus propias cifras («Solo sus propios datos») y no tienes visitas propias como profesional.',
    ),
  )
  return { locked, pending, reason }
}
