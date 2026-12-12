<script setup lang="ts">
import { RATE_LIMIT_REQUESTS, RATE_LIMIT_WINDOW_SECONDS } from '~/utils/apiContract'

definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Security', 'Seguridad'),
  tr(
    'What QuiroFlow guarantees about clinic data and API tokens, what an integration must do itself, and a checklist before going live.',
    'Lo que QuiroFlow garantiza sobre los datos de la clínica y los tokens de la API, lo que tiene que hacer tu integración y una lista de comprobación antes de salir a producción.',
  ),
  'security',
)

const CHECKLIST = computed(() => [
  tr(
    'The token lives on your server, in a secret store or an environment variable, and never in a browser, a mobile app or a repository.',
    'El token vive en tu servidor, en un almacén de secretos o en una variable de entorno, y nunca en un navegador, una app móvil ni un repositorio.',
  ),
  tr('The token carries only the scopes the integration uses.', 'El token solo tiene los permisos que usa la integración.'),
  tr(
    'The token has an app name and a contact email, so the clinic knows whose it is.',
    'El token tiene un nombre de app y un email de contacto, para que la clínica sepa de quién es.',
  ),
  tr(
    'Authorization headers and webhook secrets are kept out of your logs.',
    'Las cabeceras Authorization y los secretos de los webhooks no aparecen en tus logs.',
  ),
  tr(
    'Every webhook delivery is verified against its signature before anything is done with it.',
    'Cada entrega de un webhook se verifica con su firma antes de hacer nada con ella.',
  ),
  tr('A 401 stops the integration and alerts someone; it is not retried.', 'Un 401 detiene la integración y avisa a alguien; no se reintenta.'),
  tr('A 429 waits for Retry-After; a 409 is handled, not retried.', 'Un 429 espera lo que indique Retry-After; un 409 se gestiona, no se reintenta.'),
  tr('Every POST sends an Idempotency-Key.', 'Cada POST envía un Idempotency-Key.'),
  tr(
    'Patients marked do_not_contact are never messaged, and marketing goes only to those who agreed to it.',
    'Nunca se escribe a los pacientes marcados con do_not_contact, y el marketing solo llega a quienes lo han aceptado.',
  ),
  tr(
    'No clinical detail is stored in metadata or anywhere you do not need it.',
    'No se guarda ningún dato clínico en metadata ni en ningún sitio donde no lo necesites.',
  ),
  tr(
    'The clinic has agreed in writing how you process its patients’ data.',
    'La clínica ha aceptado por escrito cómo tratas los datos de sus pacientes.',
  ),
  tr('You know how to rotate the token, and who at the clinic can do it.', 'Sabes cómo rotar el token y quién puede hacerlo en la clínica.'),
  tr(
    'The integration was tried end to end against a test clinic. See Testing your integration.',
    'La integración se ha probado de principio a fin con una clínica de prueba. Mira Probar tu integración.',
  ),
])
</script>

<template>
  <DevportalPage
    :title="tr('Security', 'Seguridad')"
    :lead="tr(
      'A clinic\'s API token reaches health data. This page says what QuiroFlow does to protect it, what your integration has to do, and what to check before you go live.',
      'El token de API de una clínica da acceso a datos de salud. Esta página explica qué hace QuiroFlow para protegerlo, qué tiene que hacer tu integración y qué revisar antes de salir a producción.',
    )"
  >
    <template v-if="lang === 'es'">
      <h2>Lo que garantiza QuiroFlow</h2>

      <h3>Tokens</h3>
      <ul>
        <li>
          Un token se genera en el navegador y se muestra una sola vez. QuiroFlow solo guarda su hash SHA-256, así que nadie en QuiroFlow puede
          volver a leerlo, y una copia de nuestra base de datos no lo revelaría.
        </li>
        <li>
          Sus permisos se fijan al crearlo: un token nunca gana uno después. Puedes hacer que caduque a los 30 o a los 90 días.
        </li>
        <li>
          Solo los miembros del equipo con acceso a Ajustes → Desarrolladores pueden crear, rotar o revocar tokens. Revocar tiene efecto en la
          siguiente petición. Rotar crea un token nuevo y mantiene el antiguo funcionando durante un periodo de gracia que elige la clínica, desde
          ninguno hasta una semana. Mira <NuxtLink :to="link('authentication')">Autenticación</NuxtLink>.
        </li>
      </ul>

      <h3>Los datos de una clínica, y nada más</h3>
      <p>
        Cada petición a la API se limita a la cuenta a la que pertenece el token. No hay ningún parámetro que la amplíe, y un id de otra cuenta
        responde <code>404</code>, igual que uno que no existe, así que la API no sirve para averiguar qué tienen otras clínicas. Dentro de
        QuiroFlow, la base de datos impone la misma separación: la seguridad a nivel de fila de cada tabla limita a cada persona a las filas de
        su propia clínica, y a los pacientes, a sus propios datos.
      </p>

      <h3>Verificación en dos pasos, impuesta por la base de datos</h3>
      <p>
        Una clínica puede exigir a su equipo un código de una app de autenticación además de la contraseña. Lo impone una política en cada
        tabla, no solo una pantalla: una sesión iniciada solo con contraseña no lee nada. Un token de API no es un inicio de sesión y no se le
        pide un segundo factor. Por eso hay que guardarlo como una contraseña.
      </p>

      <h3>Un registro de cada cambio y de cada petición</h3>
      <ul>
        <li>
          Los cambios en pacientes, citas, recibos, pagos, los ajustes de la clínica y sus tokens de API quedan en el registro de actividad de la
          clínica, con los valores de antes y de después. Los cambios hechos a través de la API también aparecen, marcados como automáticos.
        </li>
        <li>
          Cada petición a la API queda en el registro de la clínica, en Ajustes → Desarrolladores → Solicitudes recientes: método, ruta, estado, hora,
          token e id de la petición. La clínica puede ver exactamente qué ha hecho una integración.
        </li>
      </ul>

      <h3>Límites y lo demás</h3>
      <ul>
        <li>
          Cada token puede hacer {{ RATE_LIMIT_REQUESTS }} peticiones cada {{ RATE_LIMIT_WINDOW_SECONDS }} segundos, así que un token filtrado
          o descontrolado no puede sacar todos los datos de una clínica de golpe. Mira <NuxtLink :to="link('rate-limits')">Límites de uso</NuxtLink>.
        </li>
        <li>La API solo funciona por HTTPS.</li>
        <li>
          Las notas clínicas, los documentos y los archivos subidos no están en la API ni en los webhooks. Los payloads de los webhooks solo
          llevan los campos que publica la API, y cada entrega va firmada con HMAC-SHA256 y el secreto propio del endpoint.
        </li>
        <li>
          A un paciente marcado como <em>no contactar</em> no se le puede reservar una cita ni enviar un WhatsApp a través de la API.
        </li>
      </ul>

      <h2>Lo que tiene que hacer tu integración</h2>
      <ul>
        <li>
          <strong>Guarda el token en tu servidor.</strong> Nunca en una página web, una app móvil, una extensión del navegador ni un repositorio:
          todo lo que se envía a un dispositivo se puede leer desde él. Un widget de reservas para pacientes llama a tu servidor, y tu servidor
          llama a QuiroFlow.
        </li>
        <li>
          <strong>Pide los permisos mínimos.</strong> Una integración de reservas no necesita <code>billing:read</code>, y un token que no puede
          leer recibos no puede filtrarlos. Usa un token por integración y por clínica, para poder revocar uno sin parar los demás.
        </li>
        <li>
          <strong>Deja los secretos fuera de los logs.</strong> Oculta la cabecera <code>Authorization</code> y los secretos de los webhooks en
          los logs de peticiones, las herramientas de seguimiento de errores y los tickets de soporte.
        </li>
        <li>
          <strong>Verifica cada webhook.</strong> Calcula la firma sobre el cuerpo sin procesar y compárala en tiempo constante antes de hacer
          nada. Mira <NuxtLink :to="link('webhooks')">Webhooks</NuxtLink>.
        </li>
        <li>
          <strong>Trata lo que lees como datos de salud.</strong> Según el RGPD, el simple hecho de que alguien sea paciente de una clínica es un
          dato de salud. Guarda solo lo que necesites, durante el tiempo que lo necesites y cifrado en reposo, y acuerda por escrito con la
          clínica cómo lo tratas en su nombre.
        </li>
        <li>
          <strong>Respeta el consentimiento.</strong> No escribas a un paciente marcado con <code>do_not_contact</code>, y envía marketing solo
          por los canales de su <code>marketing_channels</code>.
        </li>
        <li>
          <strong>Trata cada fallo como lo que es.</strong> Un <code>401</code> significa que el token ya no funciona: para y avisa a alguien, no
          reintentes. Un <code>403</code> indica el permiso que te falta. Mira <NuxtLink :to="link('errors')">Errores</NuxtLink>.
        </li>
        <li>
          <strong>Prepárate para rotarlo.</strong> Haz que el token sea un ajuste que puedas cambiar sin publicar una versión nueva, para que
          rotarlo sea cosa de cinco minutos.
        </li>
      </ul>

      <h2>Si algo sale mal</h2>
      <p>
        Si un token puede haberse filtrado, la clínica lo revoca, o lo rota sin periodo de gracia, y el antiguo deja de funcionar en la siguiente
        petición. Después, revisa el registro de peticiones de ese token para ver qué hizo. Avisa a la clínica en cuanto lo sepas: puede que
        tenga que notificar una brecha de datos de pacientes. Si encuentras algo en el propio QuiroFlow, escribe a
        <a href="mailto:hola@quiroflow.com">hola@quiroflow.com</a>.
      </p>

      <h2>Lista de comprobación antes de salir a producción</h2>
    </template>
    <template v-else>
      <h2>What QuiroFlow guarantees</h2>

      <h3>Tokens</h3>
      <ul>
        <li>
          A token is generated in the browser and shown once. QuiroFlow keeps only its SHA-256 hash, so nobody at QuiroFlow can read it back,
          and a copy of our database would not reveal it.
        </li>
        <li>
          Its scopes are fixed when it is created; a token never gains one later. It can be made to expire after 30 or 90 days.
        </li>
        <li>
          Only staff with access to Settings → Developers can create, rotate or revoke tokens. Revoking takes effect on the very next request.
          Rotating makes a new token and keeps the old one working for a grace period the clinic chooses, from none to a week. See
          <NuxtLink :to="link('authentication')">Authentication</NuxtLink>.
        </li>
      </ul>

      <h3>One clinic's data, and nothing else</h3>
      <p>
        Every API request is limited to the account the token belongs to. There is no parameter that widens it, and an id from another account
        answers <code>404</code>, exactly like one that does not exist, so the API cannot be used to find out what other clinics hold. Inside
        QuiroFlow itself, the same separation is enforced by the database: row-level security on every table limits each person to their own
        clinic's rows, and patients to their own records.
      </p>

      <h3>Two-factor sign-in, enforced by the database</h3>
      <p>
        A clinic can require an authenticator code from its staff on top of their password. That is enforced by a policy on every table, not
        only by a screen: a session signed in with a password alone reads nothing. An API token is not a sign-in and is not asked for a second
        factor, which is why it has to be kept like a password.
      </p>

      <h3>A record of every change and every request</h3>
      <ul>
        <li>
          Changes to patients, appointments, receipts, payments, the clinic's settings and its API tokens go into the clinic's activity log, with
          the values before and after. Changes made through the API are there too, marked as automatic.
        </li>
        <li>
          Every API request goes into the clinic's request log in Settings → Developers: method, path, status, time, token and request id. The
          clinic can see exactly what an integration has done.
        </li>
      </ul>

      <h3>Limits and the rest</h3>
      <ul>
        <li>
          Each token may make {{ RATE_LIMIT_REQUESTS }} requests every {{ RATE_LIMIT_WINDOW_SECONDS }} seconds, so a leaked or runaway token
          cannot read a clinic out in one go. See <NuxtLink :to="link('rate-limits')">Rate limits</NuxtLink>.
        </li>
        <li>The API is HTTPS only.</li>
        <li>
          Clinical notes, documents and uploaded files are not in the API or in webhooks. Webhook payloads carry only the fields the API
          publishes, and every delivery is signed with HMAC-SHA256 and the endpoint's own secret.
        </li>
        <li>
          A patient marked <em>do not contact</em> cannot be booked or sent a WhatsApp message through the API.
        </li>
      </ul>

      <h2>What your integration must do</h2>
      <ul>
        <li>
          <strong>Keep the token on your server.</strong> Never in a web page, a mobile app, a browser extension or a repository: anything sent
          to a device can be read off it. A patient-facing booking widget calls your server, and your server calls QuiroFlow.
        </li>
        <li>
          <strong>Ask for the narrowest scopes.</strong> A booking integration has no use for <code>billing:read</code>, and a token that cannot
          read invoices cannot leak them. Use one token per integration and per clinic, so one can be revoked without stopping the others.
        </li>
        <li>
          <strong>Keep secrets out of logs.</strong> Redact the <code>Authorization</code> header and webhook secrets in request logging, error
          trackers and support tickets.
        </li>
        <li>
          <strong>Verify every webhook.</strong> Compute the signature over the raw body and compare it in constant time before acting on
          anything. See <NuxtLink :to="link('webhooks')">Webhooks</NuxtLink>.
        </li>
        <li>
          <strong>Treat what you read as health data.</strong> Under the GDPR, the fact that someone is a clinic's patient is health data. Keep
          only what you need, for as long as you need it, encrypted at rest, and agree with the clinic in writing how you process it on its
          behalf.
        </li>
        <li>
          <strong>Respect consent.</strong> Do not message a patient marked <code>do_not_contact</code>, and send marketing only through the
          channels in their <code>marketing_channels</code>.
        </li>
        <li>
          <strong>Handle failures as they are meant.</strong> A <code>401</code> means the token no longer works: stop and tell someone, do not
          retry. A <code>403</code> names the scope you are missing. See <NuxtLink :to="link('errors')">Errors</NuxtLink>.
        </li>
        <li>
          <strong>Plan for rotation.</strong> Make the token a setting you can change without a release, so a rotation is a five-minute job.
        </li>
      </ul>

      <h2>If something goes wrong</h2>
      <p>
        If a token may have leaked, the clinic revokes it, or rotates it with no grace period, and the old one stops on the next request. Then
        read the request log for that token to see what it did. Tell the clinic as soon as you know: they may have to report a breach of
        patient data. For anything you find in QuiroFlow itself, write to <a href="mailto:hola@quiroflow.com">hola@quiroflow.com</a>.
      </p>

      <h2>Launch checklist</h2>
    </template>
    <ol>
      <li v-for="item in CHECKLIST" :key="item">{{ item }}</li>
    </ol>
  </DevportalPage>
</template>
