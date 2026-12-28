// Who a task can be for: a person of the team, or a role ("Recepción"), which
// is everybody in it. Values are "member:<id>" and "role:<id>".
export function useTaskAssignees() {
  const supabase = useSupabaseClient()
  const store = useAccountStore()
  const { active, ensureLoaded } = useTeamDirectory()
  const t = useT()
  const roles = ref<{ id: string; name: string }[]>([])

  async function loadAssignees() {
    const [{ data }] = await Promise.all([supabase.from('account_roles').select('id, name').eq('account_id', store.accountId ?? '').order('name'), ensureLoaded().catch(() => undefined)])
    roles.value = data ?? []
  }
  const people = computed(() => {
    const me = store.teamMember?.id
    const list = active.value.map((m) => ({ value: `member:${m.id}`, label: m.id === me ? t(`${m.full_name} (you)`, `${m.full_name} (tú)`) : m.full_name }))
    return me ? [...list.filter((o) => o.value === `member:${me}`), ...list.filter((o) => o.value !== `member:${me}`)] : list
  })
  const roleOptions = computed(() => roles.value.map((r) => ({ value: `role:${r.id}`, label: displayRoleName(r.name, t) })))
  return { people, roleOptions, loadAssignees }
}
