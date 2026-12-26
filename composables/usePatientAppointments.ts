import { formatMoney } from '../utils/money'
import { visitWasAttended } from '../utils/attendanceCertificate'

// A patient's own appointments, plus the two things they may do to one.
//
// Extracted from components/patient/AppointmentsCard.vue when the web
// portal grew its own appointments page: the query, the notice-window rule
// and the cancel call are identical on both, and a second copy of the
// notice rule is exactly the kind of drift that lets a button appear for
// something the RPC will refuse.
//
// Every rule here is a courtesy. cancel_patient_appointment (0162)
// re-checks the clinic's switches and the notice window server-side, so
// hiding a button never *is* the enforcement.
export interface PatientAppointmentRow {
  id: string
  starts_at: string
  ends_at: string
  status: string
  appointment_types: { name: string; visit_mode?: string; video_opens_minutes_before?: number } | null
  /** An online visit's link code (video_visits); one-to-one, embedded as an object or a list. */
  video_visits?: { join_code: string } | { join_code: string }[] | null
  team_members: { full_name: string } | null
  clinic_id?: string | null
  /** 'confirmed' once the patient said they are coming (WhatsApp reply, or the app). */
  confirmation_status?: string | null
  /** Set on arrival -- by the desk, or by the patient's own "Ya estoy aquí". */
  checked_in_at?: string | null
  /** The later steps of the day's flow: either one means they came (visitWasAttended). */
  flow_with_practitioner_at?: string | null
  flow_checkout_at?: string | null
}

// clinic_id so the screens can show a visit at its clinic's hour
// (usePatientAppInfo().zoneOf), not the phone's.
const SELECT = 'id, clinic_id, starts_at, ends_at, status, confirmation_status, checked_in_at, flow_with_practitioner_at, flow_checkout_at, appointment_types(name, visit_mode, video_opens_minutes_before), video_visits(join_code), team_members(full_name)'

/** onCancelled: the changes they have left are one fewer (usePatientAppInfo). */
export function usePatientAppointments(patientId: () => string, settings: () => PatientAppSettings, onCancelled?: () => void) {
  const supabase = useSupabaseClient()
  const t = useT()
  const { ask } = useConfirm()
  const { showToast } = useToast()
  const authedFetch = useAuthedFetch()

  const upcoming = ref<PatientAppointmentRow[]>([])
  const past = ref<PatientAppointmentRow[]>([])
  const loading = ref(true)
  // A failed read keeps what was shown and says so, rather than reading as
  // "no appointments".
  const loadError = ref(false)
  const busyId = ref<string | null>(null)

  async function load() {
    const id = patientId()
    if (!id) return
    loading.value = true
    const nowIso = new Date().toISOString()
    // deleted_at: "Eliminar cita" leaves status 'booked', and the patients'
    // RLS policy does not hide deleted rows, so an appointment the clinic
    // deleted still showed here as upcoming -- with a cancel button the RPC
    // then refused.
    const [{ data: next, error: nextError }, { data: history, error: historyError }] = await Promise.all([
      supabase.from('appointments').select(SELECT).eq('patient_id', id).is('deleted_at', null).gte('starts_at', nowIso).neq('status', 'cancelled').order('starts_at'),
      supabase.from('appointments').select(SELECT).eq('patient_id', id).is('deleted_at', null).lt('starts_at', nowIso).order('starts_at', { ascending: false }).limit(20),
    ])
    loading.value = false
    loadError.value = !!(nextError || historyError)
    if (loadError.value) return
    upcoming.value = (next as unknown as PatientAppointmentRow[]) ?? []
    past.value = (history as unknown as PatientAppointmentRow[]) ?? []
  }

  function withinNotice(appt: PatientAppointmentRow): boolean {
    return new Date(appt.starts_at).getTime() < Date.now() + settings().changeNoticeHours * 3600_000
  }
  function canChange(appt: PatientAppointmentRow): boolean {
    return appt.status === 'booked' && !withinNotice(appt)
  }

  async function cancel(appt: PatientAppointmentRow, whenLabel: string) {
    const sure = await ask({
      title: t(`Cancel your appointment on ${whenLabel}?`, `¿Cancelar tu cita del ${whenLabel}?`),
      body: settings().cancelClosesBooking
        ? t('You have used your changes: to book another one afterwards you will have to write to the clinic.', 'Ya has hecho los cambios que puedes hacer por tu cuenta: para pedir otra después tendrás que escribir a la clínica.')
        : t("If you change your mind, you'll need to book again.", 'Si cambias de idea, tendrás que reservarla de nuevo.'),
      confirmLabel: t('Cancel appointment', 'Cancelar cita'),
      cancelLabel: t('Keep it', 'Mantenerla'),
      danger: true,
    })
    if (!sure) return
    busyId.value = appt.id
    // Through the server, which cancels as the patient (the same RPC) and
    // then tells the clinic: the practitioner's push, the clinic's
    // automations and the freed slot offered to the waitlist.
    let refundedCents = 0
    try {
      refundedCents = (await authedFetch<{ refundedCents?: number }>('/api/portal/appointments/cancel', { method: 'POST', body: { appointmentId: appt.id } }))?.refundedCents ?? 0
    } catch (err: unknown) {
      busyId.value = null
      showToast(cancelFailure((err as { data?: { statusMessage?: string } })?.data?.statusMessage), 'error')
      return
    }
    busyId.value = null
    // Paid ahead from the app: the money went back to their card with it.
    showToast(
      refundedCents > 0
        ? t(`Appointment cancelled. ${formatMoney(refundedCents)} is on its way back to your card; it can take a few days to show.`, `Cita cancelada. Te devolvemos ${formatMoney(refundedCents)} a tu tarjeta; puede tardar unos días en aparecer.`)
        : t('Appointment cancelled.', 'Cita cancelada.'),
    )
    onCancelled?.()
    await load()
  }

  // cancel_patient_appointment raises in English, for logs
  // (20261106053857_family_accounts.sql); the patient gets a sentence in their
  // own language that says what to do instead.
  function cancelFailure(raw: string | undefined): string {
    if (raw?.startsWith('Too close to the appointment')) {
      return t('It is too late to cancel this one online. Call or message the clinic.', 'Ya no se puede cancelar desde aquí. Llama o escribe a la clínica.')
    }
    if (raw === 'Cancelling from the app is not enabled for this clinic') {
      return t("Your clinic doesn't take cancellations online. Call or message them.", 'Tu clínica no acepta cancelaciones en línea. Llama o escríbeles.')
    }
    if (raw === 'This appointment can no longer be changed') {
      return t('This appointment can no longer be cancelled online. Call or message the clinic.', 'Esta cita ya no se puede cancelar desde aquí. Llama o escribe a la clínica.')
    }
    return t("Couldn't cancel the appointment. Try again, or call the clinic.", 'No se ha podido cancelar la cita. Inténtalo de nuevo o llama a la clínica.')
  }

  watch(patientId, load, { immediate: true })

  // "Confirmar asistencia": the patient's own say-so, as a WhatsApp reply to
  // the reminder records it (confirm_my_appointment). Kept on the row so the
  // button turns into "Confirmada" without a reload.
  const confirmingId = ref<string | null>(null)
  // Not named confirm: that would shadow window.confirm, which cancel() asks with.
  async function confirmAttendance(appt: PatientAppointmentRow): Promise<boolean> {
    confirmingId.value = appt.id
    const { data, error } = await supabase.rpc('confirm_my_appointment' as never, { p_appointment_id: appt.id } as never)
    confirmingId.value = null
    if (error || data !== true) {
      showToast(t('Could not confirm it. Try again.', 'No se ha podido confirmar. Inténtalo de nuevo.'), 'error')
      return false
    }
    const row = upcoming.value.find((a) => a.id === appt.id)
    if (row) row.confirmation_status = 'confirmed'
    return true
  }

  // The justificante de asistencia, for a visit that took place: the paper
  // asked for at the desk most days, to show work or school they were here.
  // The same rule as the desk's button, and the server's
  // (/api/portal/appointments/attendance-certificate-link), so a button is
  // never offered for one it would refuse. Opened as a link for the reason
  // invoices are (usePatientInvoices).
  function hasCertificate(appt: PatientAppointmentRow): boolean {
    return visitWasAttended({
      status: appt.status,
      checked_in_at: appt.checked_in_at ?? null,
      flow_with_practitioner_at: appt.flow_with_practitioner_at ?? null,
      flow_checkout_at: appt.flow_checkout_at ?? null,
      deleted_at: null,
    })
  }
  const certificateBusyId = ref<string | null>(null)
  async function openCertificate(appt: PatientAppointmentRow) {
    certificateBusyId.value = appt.id
    try {
      await openWhenReady(async () => {
        const { url } = await authedFetch<{ url: string }>('/api/portal/appointments/attendance-certificate-link', {
          method: 'POST',
          body: { appointmentId: appt.id },
        })
        return url
      })
    } catch {
      showToast(t('Could not prepare the certificate.', 'No se pudo preparar el justificante.'), 'error')
    } finally {
      certificateBusyId.value = null
    }
  }

  return { upcoming, past, loading, loadError, confirmAttendance, confirmingId, busyId, canChange, cancel, reload: load, hasCertificate, openCertificate, certificateBusyId }
}

export const PATIENT_APPOINTMENT_STATUS: Record<string, [string, string]> = {
  booked: ['Booked', 'Reservada'],
  completed: ['Attended', 'Asistida'],
  cancelled: ['Cancelled', 'Cancelada'],
  no_show: ['Missed', 'No asistida'],
}
