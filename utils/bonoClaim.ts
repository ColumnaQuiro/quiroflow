// Why a session could not be drawn from a bono, in words that are true.
//
// Drawing a session is a compare-and-set on package_purchases.sessions_used
// (usePackageSession in composables/useVisitCharging, logSession in the
// patient's Billing tab). When it updates nothing, two different things look
// identical from the client:
//
// - a relative drew on the same shared bono a moment earlier, so the count
//   moved and the guard rightly lost -- "try again" is the answer;
// - RLS refused the write. "staff manage package_purchases" lets only
//   packages_edit or billing_config update a bono, and a refused UPDATE
//   matches no rows and raises nothing.
//
// The second used to be reported as the first. A practitioner whose role had
// neither permission was told "someone just used a session from this bono"
// about a bono nobody had touched, and no retry could ever succeed.

type T = (en: string, es: string) => string

/** What RLS on package_purchases asks of whoever draws a session. */
export function canDrawOnBono(can: (perm: string) => boolean): boolean {
  return can('packages_edit') || can('billing_config')
}

export function noBonoPermissionMessage(t: T): string {
  return t(
    'Your role cannot use bono sessions. An admin can turn on “Sell and edit bonos” for it in Settings › Roles & Permissions.',
    'Tu rol no puede usar sesiones de bonos. Un administrador puede activarle «Vender y editar bonos» en Ajustes › Roles y permisos.',
  )
}

/**
 * The compare-and-set matched nothing: read the count again to tell a real
 * race (it moved) from a write that was refused (it did not).
 */
export async function bonoClaimMissedMessage(supabase: any, bonoId: string, usedBefore: number, t: T): Promise<string> {
  const { data } = await supabase.from('package_purchases').select('sessions_used').eq('id', bonoId).maybeSingle()
  if (data && data.sessions_used !== usedBefore) {
    return t('Someone just used a session from this bono. Try again.', 'Alguien acaba de usar una sesión de este bono. Inténtalo de nuevo.')
  }
  return t(
    'The session could not be saved and the bono is unchanged. If it happens again, check your role can use bonos (Settings › Roles & Permissions).',
    'No se ha podido guardar la sesión y el bono no ha cambiado. Si vuelve a pasar, comprueba que tu rol puede usar bonos (Ajustes › Roles y permisos).',
  )
}
