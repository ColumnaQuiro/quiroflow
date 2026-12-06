import { dischargeRecallDate, MAINTENANCE_COLUMNS, maintenanceConfig, maintenancePreset, previousCadence, renewalDue, type MaintenanceConfig, type MaintenanceRow, type PlanShape, type RenewalKind } from '../utils/planRenewal'
import { readInstallmentOptions } from '../utils/bonoInstallments'
import { CARE_PLAN_TEMPLATE_COLUMNS, readCarePlanTemplate, sortCarePlanTemplates, type CarePlanTemplate } from '../utils/carePlanTemplates'

// What comes after a care plan, read and done in one place: the review card
// on the staff app's visit (AppointmentsPlanRenewal) and "Qué sigue" in the
// visit's window (CalendarCheckoutDialog) both use it, so keeping coming,
// starting the plan again or discharging do the same thing from either.
//
//   - "Keep coming" is prefilled with the clinic's maintenance (Settings >
//     Care plans): its cadence and its length, no end by default. "volver a
//     eso" puts back the cadence the patient had.
//   - The window's "Nuevo plan" is one of the clinic's other templates
//     (`templates`, `templateId`): its name, cadence, length, phases and
//     re-exams. A clinic with none gets the plan just ending again.
//   - A new plan starts the day after the current plan's last booked visit
//     (or today).
//   - The clinic's membership, when it has one, can pay the plan: the patient
//     is enrolled (or their active one reused).
//   - A bono can be opened for the patient with it, owed in full.
//   - The habits pack, when the clinic has one for this choice, is sent
//     through api/learn/send, leaving out readings the patient already has.
//   - Discharge starts no plan and brings them back into Recalls after the
//     clinic's months (recall_snoozed_until).
//
// Shared by web and app (mobile/ imports the root composables), so the
// account and the permissions come in as getters.

export interface PlanRenewalPlan { id: string; name: string; frequency_value: number; frequency_unit: string; visits_per_period: number | null; total_visits: number | null; started_at: string; next_phases?: unknown }
export interface PlanRenewalMembership { id: string; name: string; price_cents: number; billing_interval: string | null; billing_interval_count: number | null }

/** What the visit's window offers when the plan ends: the clinic's maintenance, a new plan (one of its templates, else the same plan again), or discharge. */
export type PlanNextChoice = 'maintenance' | 'new_plan' | 'discharge'

export function usePlanRenewal(o: {
  patientId: () => string
  accountId: () => string
  teamMemberId: () => string | null
  editable: () => boolean
  canSellBono: () => boolean
}) {
  const t = useT()
  const supabase = useSupabaseClient()
  const authedFetch = useAuthedFetch()
  const { fire } = useAutomations()

  const plan = ref<PlanRenewalPlan | null>(null)
  const done = ref(0)
  const missed = ref(0)
  const lastBooked = ref<string | null>(null)
  const pain = ref<{ first: number | null; latest: number | null }>({ first: null, latest: null })
  const packages = ref<{ id: string; name: string; price_cents: number; session_count: number; installment_options: unknown }[]>([])
  const config = ref<MaintenanceConfig>(maintenanceConfig(null))
  const membership = ref<PlanRenewalMembership | null>(null)
  const activeMembershipId = ref<string | null>(null)
  const habitArticles = ref<{ id: string; title: string; video_url: string | null; had: boolean }[]>([])
  /** The clinic's templates other than the maintenance, in its order: what "Nuevo plan" chooses from. */
  const templates = ref<CarePlanTemplate[]>([])
  const templateId = ref('')
  const kind = ref<RenewalKind>('continue')
  const shape = ref<PlanShape>(maintenancePreset(config.value))
  const name = ref('')
  const startOn = ref('')
  const packageId = ref('')
  const installments = ref(1)
  const withMembership = ref(true)
  const withHabits = ref(true)
  const packageOptions = computed(() => readInstallmentOptions(packages.value.find((x) => x.id === packageId.value)?.installment_options))
  watch(packageId, () => {
    installments.value = 1
  })
  const busy = ref(false)
  const error = ref('')
  const finished = ref('')
  const loaded = ref(false)

  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

  /**
   * Reads the patient's latest plan and, when it is ending, everything the
   * choice needs. `always` reads it whatever the count of attended visits
   * says: the visit's window decides by this visit's place on the plan, and a
   * past visit nobody processed yet would otherwise keep the plan "not ending".
   */
  async function load(opts: { always?: boolean } = {}) {
    loaded.value = false
    finished.value = ''
    error.value = ''
    const { data: p } = await supabase.from('care_plans').select('id, name, frequency_value, frequency_unit, visits_per_period, total_visits, started_at, next_phases').eq('patient_id', o.patientId()).order('started_at', { ascending: false }).limit(1).maybeSingle()
    plan.value = (p as PlanRenewalPlan | null) ?? null
    if (plan.value) {
      const { data: appts } = await supabase.from('appointments').select('id, starts_at, status').eq('patient_id', o.patientId()).is('deleted_at', null).gte('starts_at', plan.value.started_at).order('starts_at')
      const list = (appts as { id: string; starts_at: string; status: string }[] | null) ?? []
      done.value = list.filter((a) => a.status === 'completed').length
      missed.value = list.filter((a) => a.status === 'no_show').length
      const booked = list.filter((a) => a.status === 'booked' || a.status === 'completed')
      lastBooked.value = booked.length ? booked[booked.length - 1]!.starts_at : null
      // Nothing more to read for a plan that is not ending.
      if (!opts.always && !renewalDue(plan.value, done.value)) {
        loaded.value = true
        return
      }
      const ids = list.map((a) => a.id)
      const [{ data: scores }, { data: account }, { data: tpls }] = await Promise.all([
        ids.length ? supabase.from('visit_pain_scores').select('appointment_id, practitioner_score, patient_score').in('appointment_id', ids) : Promise.resolve({ data: [] }),
        supabase.from('accounts').select(MAINTENANCE_COLUMNS).eq('id', o.accountId()).maybeSingle(),
        // The clinic's templates (Settings > Care plans): its maintenance, if
        // it has one, and the rest for "Nuevo plan".
        supabase.from('care_plan_templates').select(CARE_PLAN_TEMPLATE_COLUMNS).eq('account_id', o.accountId()),
      ])
      const allTemplates = ((tpls as Record<string, unknown>[] | null) ?? []).map(readCarePlanTemplate)
      const tpl = allTemplates.find((x) => x.is_maintenance) ?? null
      const byAppt = new Map(((scores as { appointment_id: string; practitioner_score: number | null; patient_score: number | null }[] | null) ?? []).map((s) => [s.appointment_id, s.practitioner_score ?? s.patient_score]))
      const scored = list.map((a) => byAppt.get(a.id)).filter((v): v is number => v !== null && v !== undefined)
      pain.value = { first: scored[0] ?? null, latest: scored[scored.length - 1] ?? null }
      config.value = maintenanceConfig(account as MaintenanceRow | null, tpl)
      templates.value = sortCarePlanTemplates(allTemplates.filter((x) => !x.is_maintenance))
      // The template the ending plan was started from, when its name says so;
      // else the clinic's first.
      const ending = plan.value.name.trim().toLowerCase()
      templateId.value = (templates.value.find((x) => x.name.trim().toLowerCase() === ending) ?? templates.value[0])?.id ?? ''
      const habitIds = config.value.habitsArticleIds
      const canSell = o.canSellBono()
      const [pk, mem, active, arts, sentBefore] = await Promise.all([
        canSell ? supabase.from('packages').select('id, name, price_cents, session_count, installment_options').order('name') : Promise.resolve({ data: [] }),
        canSell && config.value.membershipId ? supabase.from('memberships').select('id, name, price_cents, billing_interval, billing_interval_count').eq('id', config.value.membershipId).maybeSingle() : Promise.resolve({ data: null }),
        canSell && config.value.membershipId ? supabase.from('patient_memberships').select('id').eq('patient_id', o.patientId()).eq('membership_id', config.value.membershipId).eq('status', 'active').limit(1) : Promise.resolve({ data: [] }),
        habitIds.length ? supabase.from('learn_articles').select('id, title, video_url').in('id', habitIds).is('archived_at', null) : Promise.resolve({ data: [] }),
        habitIds.length ? supabase.from('learn_sends').select('article_id').eq('patient_id', o.patientId()).in('article_id', habitIds) : Promise.resolve({ data: [] }),
      ])
      packages.value = (pk.data as typeof packages.value | null) ?? []
      // A membership deleted since it was chosen in Settings is simply not offered.
      membership.value = (mem.data as PlanRenewalMembership | null) ?? null
      activeMembershipId.value = ((active.data as { id: string }[] | null) ?? [])[0]?.id ?? null
      const had = new Set(((sentBefore.data as { article_id: string }[] | null) ?? []).map((s) => s.article_id))
      const found = (arts.data as { id: string; title: string; video_url: string | null }[] | null) ?? []
      habitArticles.value = habitIds.map((id) => found.find((a) => a.id === id)).filter((a): a is NonNullable<typeof a> => !!a).map((a) => ({ ...a, had: had.has(a.id) }))
      const after = lastBooked.value ? new Date(lastBooked.value) : new Date()
      after.setDate(after.getDate() + 1)
      startOn.value = iso(after < new Date() ? new Date() : after)
      reset('continue')
      // Nothing is chosen until someone chooses (the visit's window preselects
      // maintenance itself where it should).
      nextChoice.value = null
    }
    loaded.value = true
  }

  const due = computed(() => !!plan.value && renewalDue(plan.value, done.value))
  const remaining = computed(() => (plan.value?.total_visits ? Math.max(0, plan.value.total_visits - done.value) : 0))
  const maintenanceName = computed(() => config.value.name ?? t('Maintenance', 'Mantenimiento'))
  function reset(k: RenewalKind) {
    kind.value = k
    shape.value = maintenancePreset(config.value)
    name.value = maintenanceName.value
    packageId.value = ''
  }
  // Choosing again what is already chosen keeps what was edited in it.
  function choose(k: RenewalKind) {
    if (k !== kind.value) reset(k)
  }

  // "volver a eso": the cadence the patient had, at the length now chosen; and
  // back again to the clinic's maintenance.
  const previous = computed(() => (plan.value ? previousCadence(plan.value, shape.value.total_visits) : null))
  const sameCadence = (a: PlanShape, b: PlanShape) => a.frequency_value === b.frequency_value && a.frequency_unit === b.frequency_unit && a.visits_per_period === b.visits_per_period
  const sameShape = (a: PlanShape, b: PlanShape) => sameCadence(a, b) && a.total_visits === b.total_visits
  const onPrevious = computed(() => !!previous.value && sameCadence(shape.value, previous.value))
  const onMaintenance = computed(() => sameCadence(shape.value, maintenancePreset(config.value)))
  function usePrevious() {
    if (!previous.value || !plan.value) return
    shape.value = previous.value
    if (name.value === maintenanceName.value) name.value = plan.value.name
  }
  function useMaintenance() {
    shape.value = { ...maintenancePreset(config.value), total_visits: shape.value.total_visits }
    if (plan.value && name.value === plan.value.name) name.value = maintenanceName.value
  }

  /**
   * The window's three choices on top of the two kinds: maintenance is "keep
   * coming" as the clinic set it; a new plan is the template chosen
   * (`templateId`) -- its name, cadence and length -- or, for a clinic with no
   * templates but its maintenance, the plan just ending again. Null: nothing
   * chosen, and the plan is left as it is.
   */
  const nextChoice = ref<PlanNextChoice | null>(null)
  const chosenTemplate = computed(() => templates.value.find((x) => x.id === templateId.value) ?? null)
  const templateShape = (x: CarePlanTemplate): PlanShape => ({ frequency_value: x.frequency_value, frequency_unit: x.frequency_unit, visits_per_period: x.visits_per_period, total_visits: x.total_visits })
  function applyNewPlan() {
    reset('continue')
    const x = chosenTemplate.value
    if (x) {
      shape.value = templateShape(x)
      name.value = x.name
    } else if (plan.value) {
      shape.value = previousCadence(plan.value, plan.value.total_visits)
      name.value = plan.value.name
    }
  }
  function chooseNext(c: PlanNextChoice | null) {
    if (c === nextChoice.value) return
    nextChoice.value = c
    if (c === null) return
    if (c === 'discharge') return choose('discharge')
    if (c === 'new_plan') return applyNewPlan()
    reset('continue')
  }
  /** Another template for "Nuevo plan": it replaces what was filled in. */
  function chooseTemplate(id: string) {
    templateId.value = id
    if (nextChoice.value === 'new_plan') applyNewPlan()
  }

  const recallOn = computed(() => dischargeRecallDate(config.value.dischargeRecallMonths, new Date()))
  const months = computed(() => config.value.dischargeRecallMonths)
  const describeDischarge = computed(() => t(`Close the plan. Back in Recalls in ${months.value} ${months.value === 1 ? 'month' : 'months'}.`, `Cerrar el plan. Vuelve a Recordatorios a los ${months.value} ${months.value === 1 ? 'mes' : 'meses'}.`))
  const membershipPeriod = computed(() => {
    const m = membership.value
    if (!m) return ''
    const n = m.billing_interval_count ?? 1
    if (m.billing_interval === 'year') return n === 1 ? t('/year', '/año') : t(` every ${n} years`, ` cada ${n} años`)
    if (m.billing_interval === 'week') return n === 1 ? t('/week', '/semana') : t(` every ${n} weeks`, ` cada ${n} semanas`)
    return n === 1 ? t('/month', '/mes') : t(` every ${n} months`, ` cada ${n} meses`)
  })
  const offerMembership = computed(() => kind.value === 'continue' && !!membership.value)
  const membershipChosen = computed(() => offerMembership.value && withMembership.value)
  // The pack is offered for the choice the clinic asked for, and only with something new in it.
  const offerHabits = computed(() => habitArticles.value.length > 0 && (kind.value === 'continue' ? config.value.habitsOnStart : config.value.habitsOnDischarge))
  const newHabits = computed(() => habitArticles.value.filter((a) => !a.had))

  // Sends the pack, if it is ticked. Returns a sentence about it for the result, never throws.
  async function sendHabits(): Promise<string> {
    if (!offerHabits.value || !withHabits.value || !newHabits.value.length) return ''
    try {
      const r = await authedFetch<{ sends: unknown[]; channel: string | null }>('/api/learn/send', { method: 'POST', body: { patientId: o.patientId(), articleIds: newHabits.value.map((a) => a.id) } })
      const n = r.sends.length
      if (!n) return ''
      const how = r.channel === 'app' ? t('to their app', 'a su app') : r.channel === 'email' ? t('by email', 'por email') : t('as a link on their record', 'como enlace en su ficha')
      return t(` Habits pack sent ${how} (${n}).`, ` Paquete de hábitos enviado ${how} (${n}).`)
    } catch {
      return t(" The habits pack couldn't be sent; send it from their record.", ' No se ha podido enviar el paquete de hábitos; envíalo desde su ficha.')
    }
  }

  /** Does the choice. True when it was done; `error` says why not, `finished` what was done. */
  async function renew(withBono: boolean): Promise<boolean> {
    if (!plan.value || !o.editable()) return false
    busy.value = true
    error.value = ''
    try {
      if (kind.value === 'discharge') {
        const until = recallOn.value
        const { data, error: e } = await supabase.from('patients').update({ recall_snoozed_until: iso(until), recall_status: 'active' } as never).eq('id', o.patientId()).select('id')
        if (e || !data?.length) {
          error.value = t("Couldn't save. Try again.", 'No se ha podido guardar. Inténtalo de nuevo.')
          return false
        }
        const habits = await sendHabits()
        finished.value =
          t(`Discharged: back in Recalls from ${until.toLocaleDateString(t('en-GB', 'es-ES'), { day: 'numeric', month: 'long' })}.`, `Alta: vuelve a Recordatorios el ${until.toLocaleDateString('es-ES', { day: 'numeric', month: 'long' })}.`) + habits
        return true
      }
      const label = name.value.trim() || maintenanceName.value
      let purchaseId: string | null = null
      let patientMembershipId: string | null = null
      const pkg = packages.value.find((x) => x.id === packageId.value)
      if (membershipChosen.value && membership.value) {
        patientMembershipId = activeMembershipId.value
        if (!patientMembershipId) {
          const { data: created, error: e } = await supabase
            .from('patient_memberships')
            .insert({ account_id: o.accountId(), patient_id: o.patientId(), membership_id: membership.value.id, membership_name: membership.value.name, price_cents: membership.value.price_cents, created_by: o.teamMemberId() } as never)
            .select('id')
            .single()
          if (e || !created) {
            error.value = t("Couldn't add the membership. The plan was not created.", 'No se ha podido añadir la membresía. No se ha creado el plan.')
            return false
          }
          patientMembershipId = (created as { id: string }).id
          fire('membership.new_member', { patientId: o.patientId(), membershipId: patientMembershipId })
        }
      } else if (withBono && pkg) {
        const option = installments.value > 1 ? (readInstallmentOptions(pkg.installment_options).find((x) => x.installments === installments.value) ?? null) : null
        const priceCents = option ? option.installments * option.installmentCents : pkg.price_cents
        const { data: purchase, error: e } = await supabase
          .from('package_purchases')
          .insert({
            account_id: o.accountId(),
            patient_id: o.patientId(),
            package_id: pkg.id,
            package_name: pkg.name,
            sessions_total: pkg.session_count,
            price_cents: priceCents,
            installments: option?.installments ?? null,
            installment_cents: option?.installmentCents ?? null,
            invoice_id: null,
            owed_cents: priceCents,
            created_by: o.teamMemberId(),
          } as never)
          .select('id')
          .single()
        if (e || !purchase) {
          error.value = t("Couldn't add the bono. The plan was not created.", 'No se ha podido añadir el bono. No se ha creado el plan.')
          return false
        }
        purchaseId = (purchase as { id: string }).id
      }
      // The template's phases and re-exams -- the maintenance's, or the one
      // chosen for "Nuevo plan" -- go with it only while the plan is still the
      // template's: once the cadence or length is changed here, they would
      // describe a different plan. The same plan again carries none.
      const fromTemplate = nextChoice.value === 'new_plan' ? chosenTemplate.value : null
      const source = fromTemplate ? { shape: templateShape(fromTemplate), next_phases: fromTemplate.next_phases, visit_markers: fromTemplate.visit_markers } : nextChoice.value === 'new_plan' ? null : { shape: maintenancePreset(config.value), next_phases: config.value.next_phases, visit_markers: config.value.visit_markers }
      const asTemplate = !!source && sameShape(shape.value, source.shape)
      const { error: e } = await supabase.from('care_plans').insert({
        account_id: o.accountId(),
        patient_id: o.patientId(),
        name: label,
        frequency_value: shape.value.frequency_value,
        frequency_unit: shape.value.frequency_unit,
        visits_per_period: shape.value.visits_per_period,
        total_visits: shape.value.total_visits,
        started_at: startOn.value,
        payment_kind: patientMembershipId ? 'membership' : purchaseId ? 'bono' : 'per_visit',
        package_purchase_id: purchaseId,
        patient_membership_id: patientMembershipId,
        next_phases: asTemplate && source && shape.value.total_visits !== null ? source.next_phases : [],
        visit_markers: asTemplate && source ? source.visit_markers : [],
        created_by: o.teamMemberId(),
      } as never)
      if (e) {
        error.value = t("Couldn't create the plan. Try again.", 'No se ha podido crear el plan. Inténtalo de nuevo.')
        return false
      }
      const habits = await sendHabits()
      const base = patientMembershipId
        ? t(`${label} created, paid by ${membership.value!.name}.`, `${label} creado, con ${membership.value!.name}.`)
        : purchaseId
          ? t(`${label} created, with ${pkg!.name} to collect at the desk.`, `${label} creado, con ${pkg!.name} pendiente de cobro en recepción.`)
          : t(`${label} created.`, `${label} creado.`)
      finished.value = base + habits
      return true
    } finally {
      busy.value = false
    }
  }

  return {
    plan,
    done,
    missed,
    lastBooked,
    pain,
    packages,
    config,
    membership,
    activeMembershipId,
    habitArticles,
    kind,
    shape,
    name,
    startOn,
    packageId,
    installments,
    withMembership,
    withHabits,
    packageOptions,
    busy,
    error,
    finished,
    loaded,
    load,
    due,
    remaining,
    maintenanceName,
    choose,
    previous,
    onPrevious,
    onMaintenance,
    usePrevious,
    useMaintenance,
    nextChoice,
    chooseNext,
    templates,
    templateId,
    chosenTemplate,
    chooseTemplate,
    recallOn,
    months,
    describeDischarge,
    membershipPeriod,
    offerMembership,
    membershipChosen,
    offerHabits,
    newHabits,
    renew,
  }
}
