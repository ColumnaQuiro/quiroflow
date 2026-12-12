<script setup lang="ts">
definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Testing your integration', 'Probar tu integración'),
  tr(
    'Get a test clinic, tag test records with metadata, and start a real clinic with ten records before the rest.',
    'Consigue una clínica de prueba, marca los registros de prueba con metadatos y, con una clínica real, empieza por diez registros antes que por el resto.',
  ),
  'testing',
)

const tagged = `curl -X POST https://app.quiroflow.com/api/public/v1/patients \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "first_name": "Prueba",
    "last_name": "Uno",
    "email": "you+qf-test-1@yourcompany.com",
    "external_reference": "test-0001",
    "metadata": { "test": "true", "run": "2027-03-01" }
  }'`

const findTagged = `GET /api/public/v1/patients?metadata[test]=true
GET /api/public/v1/patients?external_reference=like:test-`

const tidy = `# ${tr('Cancel a test appointment (it stays in the calendar as cancelled)', 'Cancela una cita de prueba (se queda en la agenda como cancelada)')}
curl -X DELETE https://app.quiroflow.com/api/public/v1/appointments/c41e… \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN"

# ${tr('Mark a test patient inactive', 'Marca como inactivo un paciente de prueba')}
curl -X PATCH https://app.quiroflow.com/api/public/v1/patients/0b4e9f3a-… \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{ "status": "inactive" }'`

const firstTen = `GET /api/public/v1/patients?page_size=10&order=created_at.asc`
</script>

<template>
  <DevportalPage
    :title="tr('Testing your integration', 'Probar tu integración')"
    :lead="tr(
      'Build against a test clinic, mark everything you create as a test, and when a real clinic goes live, start with ten records.',
      'Desarrolla contra una clínica de prueba, marca como prueba todo lo que crees y, cuando una clínica real se ponga en marcha, empieza por diez registros.',
    )"
  >
    <template v-if="lang === 'es'">
      <p>
        QuiroFlow no tiene un sandbox aparte: cada token pertenece a una cuenta de clínica real, y una cita reservada con él es una reserva
        real que envía mensajes reales. Por eso, la forma de probar es tener una cuenta propia, llena de personas inventadas.
      </p>

      <h2>Conseguir una clínica de prueba</h2>
      <ul>
        <li>
          <strong>Una prueba gratuita.</strong> Regístrate en <a href="https://app.quiroflow.com/signup">app.quiroflow.com/signup</a>. La
          prueba es el producto completo, API incluida, en una cuenta que es solo tuya. Crea allí un token en Ajustes → Desarrolladores.
        </li>
        <li>
          <strong>Una clínica de demostración.</strong> Escribe a <a href="mailto:hola@quiroflow.com">hola@quiroflow.com</a> y cuéntanos qué
          estás construyendo. Podemos darte una clínica ya llena de pacientes y profesionales inventados, con una semana de citas. Es más
          rápido cuando necesitas datos que leer.
        </li>
      </ul>
      <p>
        No desarrolles nunca contra la cuenta real de una clínica, aunque te haya dado un token: sus pacientes recibirían las confirmaciones
        y los recordatorios que disparen tus pruebas.
      </p>

      <h2>Prepararla</h2>
      <p>Una cuenta de prueba nueva está vacía. Para que <code>GET /availability</code> tenga algo que ofrecer, necesita, en Ajustes:</p>
      <ol>
        <li>una clínica, con su horario de apertura;</li>
        <li>un profesional que trabaje en esa clínica, con su horario semanal;</li>
        <li>un tipo de cita, con su duración.</li>
      </ol>
      <p>
        Da a los pacientes inventados un email y un teléfono que te lleguen a ti, como <code>you+qf-test-1@yourcompany.com</code>. Una cita
        reservada envía su confirmación al paciente, y quieres verla tú, no mandársela a un desconocido.
      </p>

      <h2>Marcar los registros de prueba</h2>
      <p>
        Marca todo lo que crees, para poder encontrarlo y limpiarlo después, y para que nadie lo confunda con una persona real. Se hace con
        dos campos: <code>metadata</code> para tus propias etiquetas, y <code>external_reference</code> con un prefijo que puedas buscar.
      </p>
      <DevportalCode :code="tagged" language="curl" />
      <p>
        Los <NuxtLink :to="link('metadata')">metadatos</NuxtLink> vuelven en cada respuesta y en cada webhook, así que tu código puede saltarse
        los registros de prueba. Los dos se pueden buscar: <code>GET /patients</code> y <code>GET /appointments</code> filtran por un valor de
        los metadatos y por un prefijo de <code>external_reference</code>:
      </p>
      <DevportalCode :code="findTagged" language="http" />
      <p>
        La API nunca borra. Cancela las citas de prueba y marca como inactivos los pacientes de prueba. Si alguien de la clínica quiere que
        desaparezcan, puede borrarlos en QuiroFlow.
      </p>
      <DevportalCode :code="tidy" language="curl" />

      <h2>Con una clínica real, empieza por diez registros</h2>
      <p>
        Cuando una clínica esté lista para empezar, no apuntes la integración a toda su base de datos de golpe. Haga lo que haga la
        integración, hazlo primero con diez registros y revísalos en QuiroFlow con alguien de la clínica:
      </p>
      <ul>
        <li>
          <strong>Lectura:</strong> pide una página de diez y compara cada registro con lo que la clínica ve en pantalla.
          <DevportalCode :code="firstTen" language="http" />
        </li>
        <li>
          <strong>Escritura:</strong> crea o actualiza diez pacientes, o reserva diez citas, y después abre con la clínica la ficha de cada
          paciente y la agenda. Comprueba los nombres, los teléfonos, las horas en la zona horaria de la clínica y el profesional.
        </li>
      </ul>
      <p>
        Solo entonces envía cien, y después el resto. Un error en diez registros se arregla en unos minutos. En dos mil, le cuesta la semana a
        la clínica, y hay mensajes que ya no se pueden deshacer.
      </p>

      <h2>Lo que llega a personas reales</h2>
      <p>A través de la API, estas acciones envían mensajes o ponen en marcha trabajo en la clínica:</p>
      <ul>
        <li>Reservar una cita con estado <code>booked</code>: la confirmación al paciente y, más adelante, los recordatorios de la clínica.</li>
        <li>
          Cancelar: se avisa al profesional, se ejecutan las automatizaciones de cancelación de la clínica y el hueco puede ofrecerse a la
          lista de espera.
        </li>
        <li>Mover una cita: se avisa al profesional.</li>
        <li><code>POST /whatsapp/send</code>: un mensaje de WhatsApp, en el momento.</li>
        <li><code>POST /leads</code>: un lead nuevo en el embudo de la clínica, y el seguimiento que la clínica tenga configurado para los leads.</li>
      </ul>
      <p>
        Las citas que se escriben ya como <code>completed</code> o <code>cancelled</code> no envían nada. Es lo que tienes que usar al copiar
        el historial.
      </p>

      <h2>Ver qué ha pasado</h2>
      <ul>
        <li>
          El registro de peticiones de <strong>Ajustes → Desarrolladores</strong> lista cada llamada, de la más reciente a la más antigua, y se
          puede filtrar por un token o por los errores.
        </li>
        <li>
          Cada respuesta lleva una cabecera <code>X-QuiroFlow-Request-Id</code>. Guárdala en tus logs junto a tus propios registros, y
          menciónala cuando nos escribas.
        </li>
        <li>
          Cada endpoint de webhook guarda un registro de entregas en <strong>Ajustes → Desarrolladores → Webhooks</strong>. Un webhook necesita
          una URL <code>https://</code>, así que mientras desarrollas, recíbelo en una dirección HTTPS pública que lo reenvíe a tu máquina.
        </li>
      </ul>
    </template>
    <template v-else>
      <p>
        QuiroFlow has no separate sandbox: every token belongs to a real clinic account, and a booking made with it is a real booking that
        sends real messages. So the way to test is an account of your own, filled with invented people.
      </p>

      <h2>Getting a test clinic</h2>
      <ul>
        <li>
          <strong>A free trial.</strong> Sign up at <a href="https://app.quiroflow.com/signup">app.quiroflow.com/signup</a>. A trial is the whole
          product, API included, in an account that is yours alone. Create a token there under Settings → Developers.
        </li>
        <li>
          <strong>A demo clinic.</strong> Write to <a href="mailto:hola@quiroflow.com">hola@quiroflow.com</a> and say what you are building. We
          can give you a clinic already filled with invented patients, practitioners and a week of appointments, which is quicker when you need
          data to read.
        </li>
      </ul>
      <p>
        Never develop against a clinic's live account, even one that has given you a token: its patients get the confirmations and reminders
        your tests set off.
      </p>

      <h2>Setting it up</h2>
      <p>A new trial account is empty. Before <code>GET /availability</code> has anything to offer, it needs, in Settings:</p>
      <ol>
        <li>a clinic, with its opening hours;</li>
        <li>a practitioner who works at that clinic, with their weekly hours;</li>
        <li>an appointment type, with its length.</li>
      </ol>
      <p>
        Give invented patients an email address and phone number that reach you, such as <code>you+qf-test-1@yourcompany.com</code>. A booked
        appointment sends its confirmation to the patient, and you want to see it, not send it to a stranger.
      </p>

      <h2>Tagging test records</h2>
      <p>
        Mark everything you create, so it can be found and tidied away later, and so nobody mistakes it for a real person. Two fields do it:
        <code>metadata</code> for your own labels, and <code>external_reference</code> with a prefix you can search for.
      </p>
      <DevportalCode :code="tagged" language="curl" />
      <p>
        <NuxtLink :to="link('metadata')">Metadata</NuxtLink> comes back on every response and webhook, so your code can skip test records.
        Both can be searched for: <code>GET /patients</code> and <code>GET /appointments</code> filter on a metadata value, and on a prefix of
        <code>external_reference</code>:
      </p>
      <DevportalCode :code="findTagged" language="http" />
      <p>
        The API never deletes. Cancel test appointments and mark test patients inactive; a person at the clinic can delete them in QuiroFlow if
        they want them gone.
      </p>
      <DevportalCode :code="tidy" language="curl" />

      <h2>Start a real clinic with ten records</h2>
      <p>
        When a clinic is ready to go live, do not point the integration at its whole database at once. Whatever the integration does, do it to
        ten records first, and look at them in QuiroFlow with someone from the clinic:
      </p>
      <ul>
        <li>
          <strong>Reading:</strong> fetch one page of ten, and check each one against what the clinic sees on screen.
          <DevportalCode :code="firstTen" language="http" />
        </li>
        <li>
          <strong>Writing:</strong> create or update ten patients, or book ten appointments, then open each patient's record and the calendar
          with the clinic. Check names, phone numbers, times in the clinic's own timezone, and the practitioner.
        </li>
      </ul>
      <p>
        Only then send a hundred, and then the rest. A mistake in ten records is a few minutes of tidying; in two thousand, it is the clinic's
        week, and messages that cannot be unsent.
      </p>

      <h2>What reaches real people</h2>
      <p>Through the API, these send messages or start work at the clinic:</p>
      <ul>
        <li>Booking an appointment with status <code>booked</code>: the patient's confirmation, and later the clinic's reminders.</li>
        <li>Cancelling: the practitioner is told, the clinic's cancellation automations run, and the time may be offered to the waiting list.</li>
        <li>Moving an appointment: the practitioner is told.</li>
        <li><code>POST /whatsapp/send</code>: a WhatsApp message, at once.</li>
        <li><code>POST /leads</code>: a new lead in the clinic's pipeline, and whatever follow-up the clinic has set up for leads.</li>
      </ul>
      <p>
        Appointments written as already <code>completed</code> or <code>cancelled</code> send nothing, which is what to use when copying in
        history.
      </p>

      <h2>Seeing what happened</h2>
      <ul>
        <li>
          The request log in <strong>Settings → Developers</strong> lists every call, newest first, and can be narrowed to one token or to
          errors.
        </li>
        <li>
          Every response carries an <code>X-QuiroFlow-Request-Id</code>. Log it with your own records; quote it when you write to us.
        </li>
        <li>
          Each webhook endpoint keeps a delivery log in <strong>Settings → Developers → Webhooks</strong>. A webhook needs an
          <code>https://</code> URL, so while developing, receive it on a public HTTPS address that forwards to your machine.
        </li>
      </ul>
    </template>
  </DevportalPage>
</template>
