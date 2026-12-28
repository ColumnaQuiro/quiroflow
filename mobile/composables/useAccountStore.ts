import { NO_COLLABORATORS } from '../../utils/collaboratorSettings'

// The app's stand-in for the web's account store (stores/account.ts), which
// this bundle cannot use: it does not register Pinia (see
// usePractitionerContext.ts). Shared staff components read a handful of the
// store's fields -- who is signed in, for created_by/updated_by; the account;
// whether they are an owner; the clinic open on this device -- and those are
// answered here from the practitioner context, so the web's components work
// unchanged in the app (Personal: contracts, documents, absences, pay plans).
//
// Only the fields below exist. A shared component that reads any other field
// gets undefined here, so before rendering a new one in the app, check what
// it reads (grep "store\." in it and its children) and add the field.
export function useAccountStore() {
  const { context } = usePractitionerContext()
  const region = useMoneyRegion()
  return reactive({
    accountId: computed(() => context.value?.accountId ?? null),
    // The name the kept logins go by (composables/useSavedLogins.ts).
    accountName: computed(() => context.value?.accountName ?? ''),
    teamMember: computed(() => (context.value ? { id: context.value.teamMemberId, full_name: context.value.fullName } : null)),
    isOwner: computed(() => context.value?.isOwner ?? false),
    currentClinicId: computed(() => context.value?.clinicId ?? null),
    hasStaffSection: computed(() => context.value?.hasStaffSection ?? false),
    // permissions: what usePermission() reads (with isOwner). hasBlindSpot:
    // the Blind Spot tab and test (components/blindspot/).
    permissions: computed(() => context.value?.permissions ?? {}),
    hasBlindSpot: computed(() => context.value?.hasBlindSpot ?? false),
    // The clinic's kind and the modules it switched off: useClinicType().
    clinicTypes: computed(() => context.value?.clinicTypes ?? null),
    hiddenModules: computed(() => context.value?.hiddenModules ?? []),
    // Practitioners paid a commission: the pay plan editor, «Paciente propio», proofs of payment.
    collaborators: computed(() => context.value?.collaborators ?? NO_COLLABORATORS),
    // Which clinics issue facturas (utils/facturaRegion.ts): the patient's money.
    region,
    // No exports on a trial that never paid: useExportsBlocked().
    exportsBlocked: computed(() => context.value?.exportsBlocked ?? false),
  })
}
