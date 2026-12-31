import { serverMessage } from './serverMessage'

/**
 * What to show when an import route refuses or fails, in the reader's
 * language.
 *
 * The import routes (server/api/import/*, server/utils/quirocitas.ts,
 * server/utils/practicehubV3.ts) answer in English only, and Settings › Import
 * used to put that text straight into a toast or an error line, so a clinic
 * working in Spanish was told "Quirocitas did not accept that username and
 * password." The messages a person can act on are restated here in both
 * languages. Anything else -- a database error, an unexpected status -- gets
 * the caller's plain sentence, with the raw text after it in brackets so it
 * can still be quoted to support.
 *
 * Keyed by the start of the server's text, so a message that carries a
 * detail at the end ("Quirocitas did not answer (timeout)") still matches.
 */
type Translate = (en: string, es: string) => string

const KNOWN: { starts: string; en: string; es: string }[] = [
  {
    starts: 'The PracticeHub API key starts with phk_',
    en: 'The PracticeHub API key starts with phk_. Create one in PracticeHub under Developers → API Keys.',
    es: 'La clave de la PracticeHub API empieza por phk_. Créala en PracticeHub, en Developers → API Keys.',
  },
  {
    starts: 'That is a PracticeHub API key',
    en: 'That is a PracticeHub API key (it starts with phk_), so it goes in the "PracticeHub API key" field. The "Legacy API key" field takes the Legacy API key, which does not start with phk_.',
    es: 'Esa es una clave de la PracticeHub API (empieza por phk_), así que va en el campo "Clave de la PracticeHub API". El campo "Clave de la Legacy API" lleva la clave de la Legacy API, que no empieza por phk_.',
  },
  {
    starts: 'The PracticeHub address is',
    en: 'The PracticeHub URL is the https:// address of your PracticeHub, for example https://your-clinic.practicehub.io',
    es: 'La URL de PracticeHub es la dirección https:// de tu PracticeHub, por ejemplo https://your-clinic.practicehub.io',
  },
  {
    starts: 'No PracticeHub connection is saved',
    en: 'No PracticeHub connection is saved. Save it in the Connection step first.',
    es: 'No hay ninguna conexión de PracticeHub guardada. Guárdala antes en el paso Conexión.',
  },
  // server/utils/practicehubClassic.ts, which puts PracticeHub's own refusals
  // into words: a 403 is a wrong key, a 404 or no answer is a wrong address.
  {
    starts: 'PracticeHub refused the API key',
    en: 'PracticeHub refused the API key. Check it under Developers → API Keys in PracticeHub and save it again in the Connection step.',
    es: 'PracticeHub rechazó la clave API. Compruébala en Developers → API Keys de PracticeHub y guárdala otra vez en el paso Conexión.',
  },
  {
    starts: 'Nothing answers at',
    en: 'Nothing answers at that address. Check the PracticeHub URL in the Connection step.',
    es: 'Nada responde en esa dirección. Comprueba la URL de PracticeHub en el paso Conexión.',
  },
  {
    starts: 'PracticeHub did not answer',
    en: 'PracticeHub did not answer. Check the address in the Connection step, or try again in a minute.',
    es: 'PracticeHub no respondió. Comprueba la dirección en el paso Conexión o vuelve a intentarlo en un minuto.',
  },
  {
    starts: 'PracticeHub is rate-limiting',
    en: 'PracticeHub is limiting how fast it answers. Wait a minute and try again.',
    es: 'PracticeHub está limitando la velocidad a la que responde. Espera un minuto y vuelve a intentarlo.',
  },
  {
    starts: 'No PracticeHub API key is saved',
    en: 'No PracticeHub API key is saved. Add the phk_ key in the Connection step first.',
    es: 'No hay ninguna clave de la PracticeHub API guardada. Añade la clave phk_ en el paso Conexión.',
  },
  {
    starts: 'The Quirocitas address is',
    en: 'The Quirocitas address is the https:// address you sign in at, for example https://quirocitas-yourclinic.es/chiro',
    es: 'La dirección de Quirocitas es la dirección https:// en la que inicias sesión, por ejemplo https://quirocitas-yourclinic.es/chiro',
  },
  { starts: 'Enter the Quirocitas username', en: 'Enter the Quirocitas username.', es: 'Escribe el usuario de Quirocitas.' },
  { starts: 'Save the Quirocitas connection first', en: 'Save the Quirocitas connection first.', es: 'Guarda antes la conexión con Quirocitas.' },
  {
    starts: 'Quirocitas did not accept that username and password',
    en: 'Quirocitas did not accept that username and password. Check them by signing in to Quirocitas yourself.',
    es: 'Quirocitas no aceptó ese usuario y contraseña. Compruébalos iniciando sesión tú en Quirocitas.',
  },
  {
    starts: 'Quirocitas did not answer',
    en: 'Quirocitas did not answer. Check the address, or try again in a minute.',
    es: 'Quirocitas no respondió. Comprueba la dirección o vuelve a intentarlo en un minuto.',
  },
  {
    starts: 'Quirocitas keeps asking to sign in again',
    en: 'Quirocitas keeps asking to sign in again. Someone may be using the same login elsewhere; try again in a minute.',
    es: 'Quirocitas pide iniciar sesión una y otra vez. Puede que alguien esté usando el mismo usuario en otro sitio; vuelve a intentarlo en un minuto.',
  },
  {
    starts: 'Quirocitas showed no patient list',
    en: 'Quirocitas showed no patient list. Check the address ends in /chiro and that this user can search patients.',
    es: 'Quirocitas no mostró ninguna lista de pacientes. Comprueba que la dirección termina en /chiro y que este usuario puede buscar pacientes.',
  },
  // server/api/import/quirohiro-connection.put.ts, and refusal() in
  // server/utils/quirohiro.ts, which puts QuiroHiro's own 401/403/404 into words.
  {
    starts: 'Paste the address of any QuiroHiro page',
    en: 'Paste the address of any QuiroHiro page while signed in: it looks like https://app.quirohiro.io/v2/location/... and the part after /location/ is what identifies your clinic.',
    es: 'Pega la dirección de cualquier página de QuiroHiro con la sesión iniciada: se parece a https://app.quirohiro.io/v2/location/... y lo que va después de /location/ es lo que identifica a tu clínica.',
  },
  {
    starts: 'That is GoHighLevel\'s old API key',
    en: 'That is the old QuiroHiro API key, not a Private Integration token. In QuiroHiro, open Settings → Private Integrations, create one and paste the token it shows, which starts with "pit-".',
    es: 'Esa es la antigua clave API de QuiroHiro, no el token de una integración privada. En QuiroHiro, abre Configuración → Integraciones Privado, crea una y pega el token que aparece, que empieza por «pit-».',
  },
  {
    starts: 'That is not a Private Integration token',
    en: 'That is not a Private Integration token: QuiroHiro shows one starting with "pit-" when you create the integration, under Settings → Private Integrations.',
    es: 'Eso no es el token de una integración privada: QuiroHiro muestra uno que empieza por «pit-» al crear la integración, en Configuración → Integraciones Privado.',
  },
  {
    starts: 'Paste the Private Integration token',
    en: 'Paste the Private Integration token as well.',
    es: 'Pega también el token de la integración privada.',
  },
  {
    starts: 'QuiroHiro refused the token',
    en: 'QuiroHiro refused the token: it may have been deleted or rotated. Create a new Private Integration in QuiroHiro and save its token again.',
    es: 'QuiroHiro rechazó el token: puede que se haya borrado o renovado. Crea una nueva integración privada en QuiroHiro y guarda otra vez su token.',
  },
  {
    starts: 'The QuiroHiro token is missing a permission',
    en: 'The QuiroHiro token is missing a permission this needs. Edit the Private Integration in QuiroHiro and tick the six read-only scopes listed above.',
    es: 'Al token de QuiroHiro le falta un permiso que hace falta. Edita la integración privada en QuiroHiro y marca los seis ámbitos de solo lectura que aparecen arriba.',
  },
  {
    starts: 'That token does not belong to this QuiroHiro location',
    en: 'That token does not belong to this QuiroHiro location. Check the address you saved, and that the token was created inside that clinic\'s QuiroHiro.',
    es: 'Ese token no pertenece a esta ubicación de QuiroHiro. Comprueba la dirección que has guardado y que el token se creó dentro del QuiroHiro de esa clínica.',
  },
  {
    starts: 'QuiroHiro has no ',
    en: 'QuiroHiro found nothing at that address for this location. Check the address you saved.',
    es: 'QuiroHiro no encontró nada en esa dirección para esta ubicación. Comprueba la dirección que has guardado.',
  },
  {
    starts: 'QuiroHiro did not answer',
    en: 'QuiroHiro did not answer. Try again in a minute.',
    es: 'QuiroHiro no respondió. Vuelve a intentarlo en un minuto.',
  },
  // server/api/import/mindbody-connection.put.ts, and mindbodyRefusal() in
  // server/utils/mindbody.ts, which puts Mindbody's own refusals into words.
  {
    starts: 'That is not a Mindbody site id',
    en: 'That is not a Mindbody site id. It is a number: in Mindbody, open Manager Tools → Business Information, or look at the "studioid=" in the address of your online booking page.',
    es: 'Eso no es un id de centro de Mindbody. Es un número: en Mindbody, abre Manager Tools → Business Information, o mira el «studioid=» en la dirección de tu página de reservas online.',
  },
  {
    starts: 'Mindbody has not yet approved QuiroFlow for live sites',
    en: 'Mindbody has not yet approved QuiroFlow for live sites, so only its test site can be read for now. QuiroFlow will tell you when it is approved; nothing needs doing on your side.',
    es: 'Mindbody aún no ha aprobado a QuiroFlow para centros reales, así que por ahora solo se puede leer su centro de pruebas. QuiroFlow te avisará cuando esté aprobado; no tienes que hacer nada.',
  },
  {
    starts: 'Mindbody has not let QuiroFlow into site',
    en: 'Mindbody has not let QuiroFlow into this site yet: the site\'s owner has to open Mindbody\'s activation link, sign in and approve QuiroFlow. Then save the connection again.',
    es: 'Mindbody aún no deja entrar a QuiroFlow en este centro: el propietario del centro tiene que abrir el enlace de activación de Mindbody, iniciar sesión y aprobar a QuiroFlow. Después guarda otra vez la conexión.',
  },
  {
    starts: 'Mindbody refused the staff login',
    en: 'Mindbody refused the staff login: check the username and password of a staff member of this site, the ones they sign in to Mindbody with.',
    es: 'Mindbody rechazó el usuario del equipo: comprueba el usuario y la contraseña de alguien del equipo de este centro, los que usa para entrar en Mindbody.',
  },
  {
    starts: 'That staff login sees no clients in Mindbody',
    en: 'That staff login sees no clients in Mindbody. Use the login of the owner or a manager, who can view and edit clients.',
    es: 'Ese usuario no ve ningún cliente en Mindbody. Usa el del propietario o de un responsable, que pueda ver y editar clientes.',
  },
  {
    starts: 'Mindbody is not set up on this QuiroFlow server',
    en: 'Mindbody is not set up on this QuiroFlow server yet. Contact QuiroFlow.',
    es: 'Mindbody aún no está configurado en este servidor de QuiroFlow. Contacta con QuiroFlow.',
  },
  {
    starts: 'QuiroFlow\'s Mindbody developer key was refused',
    en: 'Mindbody refused QuiroFlow\'s developer key. This is on QuiroFlow\'s side, not yours: contact QuiroFlow.',
    es: 'Mindbody rechazó la clave de desarrollador de QuiroFlow. Es cosa de QuiroFlow, no tuya: contacta con QuiroFlow.',
  },
  {
    starts: 'Mindbody answered for site',
    en: 'Mindbody answered for a different site than the one saved: QuiroFlow cannot read that site yet. Check the site id.',
    es: 'Mindbody respondió con otro centro distinto del guardado: QuiroFlow aún no puede leer ese centro. Comprueba el id del centro.',
  },
  {
    starts: 'Mindbody did not answer',
    en: 'Mindbody did not answer. Try again in a minute.',
    es: 'Mindbody no respondió. Vuelve a intentarlo en un minuto.',
  },
  // server/utils/organizate.ts.
  {
    starts: 'Organízate did not accept that',
    en: 'Organízate did not accept that centre code, username and password. Check that you can sign in to organizate.biz with them.',
    es: 'Organízate no aceptó ese código de centro, usuario y contraseña. Comprueba que puedes entrar en organizate.biz con ellos.',
  },
  {
    starts: 'Organízate is asking to wait',
    en: 'Organízate is refusing pages for a while because it was asked for too many. Wait about half an hour and try again.',
    es: 'Organízate no deja abrir páginas durante un rato porque se le han pedido demasiadas. Espera una media hora y vuelve a intentarlo.',
  },
  {
    starts: 'Organízate did not answer',
    en: 'Organízate did not answer. Try again in a minute.',
    es: 'Organízate no respondió. Vuelve a intentarlo en un minuto.',
  },
]

/** The server's own text, from the response body (see utils/serverMessage.ts). */
function rawMessage(err: unknown): string | null {
  const fromBody = serverMessage(err)
  if (fromBody) return fromBody
  const message = (err as { message?: string } | null)?.message
  return message && message.trim() ? message : null
}

export function importErrorText(err: unknown, t: Translate, fallback: { en: string; es: string }): string {
  const raw = rawMessage(err)
  if (raw) {
    const known = KNOWN.find((k) => raw.startsWith(k.starts))
    if (known) return t(known.en, known.es)
  }
  const plain = t(fallback.en, fallback.es)
  return raw ? `${plain} (${raw})` : plain
}
