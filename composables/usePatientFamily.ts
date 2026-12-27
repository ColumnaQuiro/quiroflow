import { inverseRelation, type FamilyRelation } from '../utils/familyRelations'

// The family links of one patient and the app access under them: what is
// read, and the four writes (link, unlink, give access, take it away). One
// copy for the web's Familia card (components/patients/FamilyCard.vue and
// FamilyAppAccess.vue) and the app's (StaffPatientFamily.vue), because two
// details here are easy to lose in a second one:
//
// - `created_by` on a new link is what makes the database give a parent
//   guardian access to a child under 16 at once
//   (20261111191740_family_access_minors_automatic.sql). A link saved
//   without it grants nothing.
// - Removing a link removes the access between the two first: the access is
//   only shown, and only taken away, under the link.
export interface RelatedPatient {
  id: string
  first_name: string
  last_name: string | null
  gender?: string | null
  date_of_birth: string | null
  is_minor?: boolean | null
  user_id?: string | null
}
export interface FamilyManagerLink {
  id: string
  manager_patient_id: string
  patient_id: string
  basis: 'guardian' | 'consent'
  access: 'full' | 'admin'
  note: string | null
}
export interface FamilyLink {
  id: string
  related_patient_id: string
  relation: FamilyRelation
  related: RelatedPatient | null
}

export function usePatientFamily(patient: () => { id: string; account_id: string }) {
  const supabase = useSupabaseClient()
  const store = useAccountStore()

  const links = ref<FamilyLink[]>([])
  const managerLinks = ref<FamilyManagerLink[]>([])
  const loading = ref(true)
  const failed = ref(false)

  async function load() {
    const { id } = patient()
    const [{ data, error }, { data: managed, error: managedError }] = await Promise.all([
      supabase
        .from('patient_relations')
        .select('id, related_patient_id, relation, related:patients!patient_relations_related_patient_id_fkey(id, first_name, last_name, gender, date_of_birth, is_minor, user_id)')
        .eq('patient_id', id)
        .order('created_at'),
      supabase
        .from('patient_managers')
        .select('id, manager_patient_id, patient_id, basis, access, note')
        .or(`patient_id.eq.${id},manager_patient_id.eq.${id}`),
    ])
    if (id !== patient().id) return
    failed.value = !!(error || managedError)
    links.value = (data as unknown as FamilyLink[] | null) ?? []
    managerLinks.value = (managed as FamilyManagerLink[] | null) ?? []
    loading.value = false
  }

  /** Links the other person, both ways. False when it was not saved. */
  async function link(otherId: string, relation: FamilyRelation): Promise<boolean> {
    const { id, account_id } = patient()
    const createdBy = store.teamMember?.id ?? null
    const { error } = await supabase.from('patient_relations').insert([
      { account_id, patient_id: id, related_patient_id: otherId, relation, created_by: createdBy },
      { account_id, patient_id: otherId, related_patient_id: id, relation: inverseRelation(relation), created_by: createdBy },
    ])
    return !error
  }

  /** Removes any app access between the two, then the link, both ways. */
  async function unlink(family: FamilyLink): Promise<boolean> {
    const { id } = patient()
    const other = family.related_patient_id
    const { error: accessError } = await supabase
      .from('patient_managers')
      .delete()
      .or(`and(manager_patient_id.eq.${id},patient_id.eq.${other}),and(manager_patient_id.eq.${other},patient_id.eq.${id})`)
    if (accessError) return false
    managerLinks.value = managerLinks.value.filter((m) => !(m.manager_patient_id === other || m.patient_id === other))
    const { error } = await supabase
      .from('patient_relations')
      .delete()
      .or(`and(patient_id.eq.${id},related_patient_id.eq.${other}),and(patient_id.eq.${other},related_patient_id.eq.${id})`)
    if (error) return false
    links.value = links.value.filter((l) => l.id !== family.id)
    return true
  }

  return { links, managerLinks, loading, failed, load, link, unlink }
}

/** Giving one of two family members the other's account, and taking it back. */
export function useFamilyAppAccess() {
  const supabase = useSupabaseClient()
  const store = useAccountStore()

  async function grant(access: { accountId: string; managerId: string; managedId: string; basis: 'guardian' | 'consent'; access: 'full' | 'admin'; note: string }): Promise<{ ok: true } | { ok: false; reason: string | null }> {
    const { error } = await supabase.from('patient_managers').insert({
      account_id: access.accountId,
      manager_patient_id: access.managerId,
      patient_id: access.managedId,
      basis: access.basis,
      access: access.access,
      note: access.note.trim() || null,
      granted_by: store.teamMember?.id ?? null,
    })
    if (!error) return { ok: true }
    // The trigger's own words are Spanish and meant for the desk.
    return { ok: false, reason: error.message.includes('16') || error.message.includes('mayor') ? error.message : null }
  }

  async function revoke(id: string): Promise<boolean> {
    const { error } = await supabase.from('patient_managers').delete().eq('id', id)
    return !error
  }

  return { grant, revoke }
}
