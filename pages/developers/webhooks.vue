<script setup lang="ts">
definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()
useDocHead(
  'Webhooks',
  tr(
    'Receive signed HTTP callbacks when patients, appointments and invoices change.',
    'Recibe llamadas HTTP firmadas cuando cambian pacientes, citas y recibos.',
  ),
  'webhooks',
)

const EVENTS = computed(() => [
  {
    event: 'patient.created',
    fires: tr(
      'A patient record is created — in the app, through the API, or by an online booking.',
      'Se crea la ficha de un paciente: en la app, por la API o con una reserva online.',
    ),
  },
  {
    event: 'patient.updated',
    fires: tr(
      'A field the API publishes changes on a patient. Saves that change none of them — a clinical note, say — are not delivered.',
      'Cambia en un paciente alguno de los campos que publica la API. Un guardado que no cambia ninguno de ellos (una nota clínica, por ejemplo) no se envía.',
    ),
  },
  {
    event: 'patient.deleted',
    fires: tr(
      'A patient is deleted, including the duplicate removed when two records of the same person are merged (its appointments and invoices move to the record that stays). <code>data</code> holds the record as it was.',
      'Se elimina un paciente, también el duplicado que se borra al fusionar dos fichas de la misma persona (sus citas y recibos pasan a la ficha que se queda). <code>data</code> lleva la ficha tal como estaba.',
    ),
  },
  {
    event: 'appointment.created',
    fires: tr('An appointment is booked, from any source.', 'Se reserva una cita, venga de donde venga.'),
  },
  {
    event: 'appointment.updated',
    fires: tr(
      'An appointment is rescheduled, reassigned, or has its status changed — including cancellation, and including the API’s <code>DELETE</code>, which cancels rather than removes.',
      'Una cita cambia de hora, de profesional o de estado. Eso incluye cancelarla, también con el <code>DELETE</code> de la API, que cancela la cita en lugar de borrarla.',
    ),
  },
  {
    event: 'appointment.deleted',
    fires: tr(
      'An appointment is deleted from the calendar. Deletion is reversible in QuiroFlow, so you’ll also receive an <code>appointment.updated</code> if you subscribe to both — treat <code>appointment.deleted</code> as the authoritative one.',
      'Se elimina una cita de la agenda. En QuiroFlow una eliminación se puede deshacer, así que, si te suscribes a los dos eventos, también recibirás un <code>appointment.updated</code>. El que cuenta es <code>appointment.deleted</code>.',
    ),
  },
  {
    event: 'appointment.checked_in',
    fires: tr('A patient is checked in for their appointment.', 'Se registra la llegada de un paciente a su cita.'),
  },
  {
    event: 'invoice.paid',
    fires: tr(
      'An invoice moves into <code>paid</code>. Only on that transition, not on every edit of a paid invoice.',
      'Un recibo pasa a <code>paid</code> (pagado). Solo en ese momento, no cada vez que se edita un recibo ya pagado.',
    ),
  },
])

const payload = `POST /your-endpoint HTTP/1.1
Content-Type: application/json
X-QuiroFlow-Event: appointment.created
X-QuiroFlow-Signature: 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08

{
  "event": "appointment.created",
  "created_at": "2026-03-14T09:31:02.481+00:00",
  "data": {
    "id": "c3a91f52-...",
    "account_id": "0b7e2d18-...",
    "patient_id": "6f2b1e2a-...",
    "starts_at": "2026-03-20T10:00:00+00:00",
    "ends_at": "2026-03-20T10:30:00+00:00",
    "status": "booked"
  }
}`

const node = `import crypto from "node:crypto"
import express from "express"

const app = express()

// The signature covers the RAW bytes. Parse the JSON only after verifying —
// re-serialising a parsed object changes whitespace and key order, and the
// digest will never match.
app.post("/webhooks/quiroflow", express.raw({ type: "application/json" }), (req, res) => {
  const expected = crypto.createHmac("sha256", process.env.QUIROFLOW_WEBHOOK_SECRET)
    .update(req.body)
    .digest("hex")

  const received = req.get("X-QuiroFlow-Signature") ?? ""

  // Constant-time compare: a plain === leaks how much of the signature was
  // right through its timing, which is enough to forge one byte at a time.
  const ok =
    received.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(received), Buffer.from(expected))

  if (!ok) return res.status(401).end()

  const { event, data } = JSON.parse(req.body.toString("utf8"))
  handle(event, data)          // queue it — don't do the work here
  res.status(200).end()        // acknowledge fast
})`

const python = `import hmac, hashlib, os
from flask import Flask, request, abort

app = Flask(__name__)
SECRET = os.environ["QUIROFLOW_WEBHOOK_SECRET"].encode()

@app.post("/webhooks/quiroflow")
def quiroflow_webhook():
    # request.get_data() is the raw body — request.json would re-serialise.
    expected = hmac.new(SECRET, request.get_data(), hashlib.sha256).hexdigest()
    received = request.headers.get("X-QuiroFlow-Signature", "")

    if not hmac.compare_digest(expected, received):
        abort(401)

    payload = request.get_json()
    handle(payload["event"], payload["data"])
    return "", 200`

const php = `<?php
$secret   = getenv('QUIROFLOW_WEBHOOK_SECRET');
$raw      = file_get_contents('php://input');
$received = $_SERVER['HTTP_X_QUIROFLOW_SIGNATURE'] ?? '';

$expected = hash_hmac('sha256', $raw, $secret);

if (!hash_equals($expected, $received)) {
    http_response_code(401);
    exit;
}

$payload = json_decode($raw, true);
handle($payload['event'], $payload['data']);
http_response_code(200);`
</script>

<template>
  <DevportalPage
    title="Webhooks"
    :lead="tr(
      'Register an endpoint and QuiroFlow POSTs to it when something changes — instead of you polling to find out.',
      'Registra un endpoint y QuiroFlow le enviará un POST cada vez que algo cambie, sin que tengas que consultar la API para enterarte.',
    )"
  >
    <template v-if="lang === 'es'">
      <p>
        Se configuran en QuiroFlow, en <strong>Ajustes → Desarrolladores → Webhooks</strong>: indica una URL <code>https://</code>, marca los
        eventos que quieres recibir y obtendrás un secreto de firma. Cada endpoint guarda ahí un registro de entregas, que es lo primero que
        debes mirar cuando algo no llega.
      </p>
    </template>
    <template v-else>
      <p>
        Set them up in QuiroFlow under <strong>Settings → Developers → Webhooks</strong> (<em>Ajustes → Desarrolladores → Webhooks</em>): give an <code>https://</code> URL, tick the events you want, and you'll be given a
        signing secret. Each endpoint keeps a delivery log there, which is the first place to look when something isn't arriving.
      </p>
    </template>

    <h2>{{ tr('Events', 'Eventos') }}</h2>
    <div class="my-4 overflow-x-auto rounded-card border border-line">
      <table class="w-full min-w-[520px] text-[12.5px]">
        <thead>
          <tr class="border-b border-line-row text-left text-[12px] text-ink-faint">
            <th class="px-3 py-2 font-normal">{{ tr('Event', 'Evento') }}</th>
            <th class="px-3 py-2 font-normal">{{ tr('Sent when', 'Se envía cuando') }}</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-line-row">
          <tr v-for="row in EVENTS" :key="row.event" class="align-top">
            <td class="w-[38%] px-3 py-2"><code class="font-mono text-[12px] text-ink-900">{{ row.event }}</code></td>
            <!-- eslint-disable-next-line vue/no-v-html -- authored copy, not user input -->
            <td class="px-3 py-2 leading-relaxed text-ink-muted2" v-html="row.fires" />
          </tr>
        </tbody>
      </table>
    </div>

    <h2>{{ tr('What a delivery looks like', 'Cómo es una entrega') }}</h2>
    <DevportalCode :code="payload" language="http" />

    <DevportalParams
      :title="tr('Headers and body', 'Cabeceras y cuerpo')"
      :params="[
        { name: 'X-QuiroFlow-Event', type: 'string', description: tr('The event name, also repeated in the body.', 'El nombre del evento, que también va en el cuerpo.') },
        { name: 'X-QuiroFlow-Signature', type: 'string', description: tr('Hex-encoded HMAC-SHA256 of the raw request body, keyed with your endpoint’s secret.', 'HMAC-SHA256 en hexadecimal del cuerpo de la petición tal cual llega, con el secreto de tu endpoint como clave.') },
        { name: 'event', type: 'string', description: tr('Which event this is.', 'Qué evento es.') },
        { name: 'created_at', type: 'timestamp', description: tr('When it happened.', 'Cuándo ocurrió.') },
        { name: 'data', type: 'object', description: tr('The affected record, with the fields the REST resource of the same name publishes, plus <code>account_id</code> (and <code>deleted_at</code> on appointments). Address fields arrive flat — <code>address</code>, <code>city</code>, <code>postal_code</code>, <code>country</code> — rather than nested. Clinical notes and other internal fields are never sent.', 'El registro afectado, con los campos que publica el recurso REST del mismo nombre, más <code>account_id</code> (y <code>deleted_at</code> en las citas). Los campos de dirección llegan planos, sin anidar: <code>address</code>, <code>city</code>, <code>postal_code</code>, <code>country</code>. Nunca se envían notas clínicas ni otros campos internos.') },
      ]"
    />

    <template v-if="lang === 'es'">
      <DevportalCallout tone="warning">
        Cualquiera que conozca la URL de tu endpoint puede enviarle un POST. Verificar la firma es lo que distingue una entrega real de una
        falsificada: si te lo saltas, cualquiera en internet puede crear citas en tu sistema. No actúes nunca sobre un payload sin verificar.
      </DevportalCallout>

      <h2>Verificar la firma</h2>
      <p>
        Calcula el HMAC-SHA256 del <strong>cuerpo de la petición tal cual llega</strong> con el secreto de tu endpoint, pásalo a hexadecimal y
        compáralo con la cabecera en tiempo constante.
      </p>
    </template>
    <template v-else>
      <DevportalCallout tone="warning">
        Anyone who learns your endpoint URL can POST to it. Verifying the signature is what separates a real delivery from a forged one — if
        you skip it, anything on the internet can create appointments in your system. Never act on an unverified payload.
      </DevportalCallout>

      <h2>Verifying the signature</h2>
      <p>
        Compute HMAC-SHA256 over the <strong>raw request body</strong> using your endpoint's secret, hex-encode it, and compare it to the
        header in constant time.
      </p>
    </template>

    <h3>Node.js</h3>
    <DevportalCode :code="node" language="javascript" />

    <h3>Python</h3>
    <DevportalCode :code="python" language="python" />

    <h3>PHP</h3>
    <DevportalCode :code="php" language="php" />

    <template v-if="lang === 'es'">
      <h2>Cómo escribir un buen receptor</h2>
      <ul>
        <li>
          <strong>Verifica antes de parsear.</strong> Estos dos errores dan una firma que nunca coincide: parsear el JSON primero y volver a
          serializarlo, o dejar que un middleware de parseo del cuerpo consuma los bytes originales.
        </li>
        <li>
          <strong>Responde 200 enseguida.</strong> Confirma la recepción y haz el trabajo en una cola. Un handler que se pasa diez segundos
          llamando a otra API antes de responder acabará agotando el tiempo de espera.
        </li>
        <li>
          <strong>Hazlo idempotente.</strong> Da por hecho que una entrega puede llegar más de una vez y usa <code>data.id</code> junto con
          <code>created_at</code> como clave de tu procesamiento.
        </li>
        <li>
          <strong>No tomes el payload como el estado actual.</strong> Es una foto de un momento concreto. Si necesitas el estado actual exacto,
          vuelve a leer el registro por la API.
        </li>
      </ul>

      <h2>Garantías de entrega</h2>
      <DevportalCallout>
        Ten en cuenta los límites actuales antes de diseñar en torno a los webhooks. La entrega es <strong>como máximo una vez</strong>
        (at-most-once): el POST se intenta cuando ocurre el evento y <strong>no se reintenta</strong> si tu endpoint está caído o devuelve un
        error. El registro de entregas de Ajustes → Desarrolladores → Webhooks guarda lo que se envió, no si llegó. Para cambiar el secreto,
        elimina el endpoint y vuelve a añadirlo.
      </DevportalCallout>
      <p>
        Así que, para todo aquello en lo que perder un evento salga caro, combina los webhooks con una conciliación periódica por la API: los
        webhooks para enterarte rápido y un barrido para no dejarte nada. Los reintentos con espera progresiva están previstos; hasta que
        lleguen, no uses un webhook como única vía para datos críticos.
      </p>

      <h2>¿Webhooks o polling?</h2>
      <p>
        Usa <strong>webhooks</strong> cuando necesites reaccionar rápido y el trabajo dependa de un evento: enviar un mensaje cuando se reserva
        una cita o actualizar un CRM cuando cambian los datos de un paciente.
      </p>
      <p>
        Usa <strong>polling</strong> (consultas periódicas) cuando necesites tenerlo todo, estés detrás de un cortafuegos que no acepta
        peticiones entrantes o hagas trabajo masivo, como una exportación nocturna. En
        <NuxtLink :to="link('filtering')">Filtrado y ordenación</NuxtLink> verás cómo filtrar por <code>created_at</code>, y ten en cuenta el
        <NuxtLink :to="link('rate-limits')">límite de uso</NuxtLink>.
      </p>
      <p>Las integraciones más sólidas usan las dos cosas.</p>
    </template>

    <template v-else>
      <h2>Writing a good receiver</h2>
      <ul>
        <li>
          <strong>Verify before parsing.</strong> Both mistakes below produce a signature that never matches: parsing the JSON first and
          re-serialising it, or letting a body-parser middleware consume the raw bytes.
        </li>
        <li>
          <strong>Return 200 immediately.</strong> Acknowledge, then do the work on a queue. A handler that spends ten seconds calling
          another API before responding will eventually time out.
        </li>
        <li>
          <strong>Be idempotent.</strong> Assume a delivery can arrive more than once and key your processing on
          <code>data.id</code> plus <code>created_at</code>.
        </li>
        <li>
          <strong>Don't trust the payload as the current state.</strong> It's a snapshot of one moment. If exact current state matters, read
          the record back through the API.
        </li>
      </ul>

      <h2>Delivery guarantees</h2>
      <DevportalCallout>
        Be aware of the current limits before you design around webhooks. Delivery is <strong>at-most-once</strong>: a POST is attempted when
        the event happens and <strong>is not retried</strong> if your endpoint is down or returns an error. The delivery log in Settings →
        Developers → Webhooks records what was sent, not whether it arrived. To change the secret, delete the endpoint and add it again.
      </DevportalCallout>
      <p>
        So for anything where a missed event would be costly, pair webhooks with a periodic reconciliation pass over the API — webhooks for
        latency, a sweep for completeness. Retries with backoff are planned; until they ship, don't treat a webhook as the only path for
        critical data.
      </p>

      <h2>Webhooks or polling?</h2>
      <p>
        Use <strong>webhooks</strong> when you need to react quickly and the work is event-shaped — sending a message when an appointment is
        booked, updating a CRM when a patient's details change.
      </p>
      <p>
        Use <strong>polling</strong> when you need completeness, are behind a firewall that can't accept inbound requests, or are doing bulk
        work like a nightly export. See <NuxtLink :to="link('filtering')">Filtering &amp; sorting</NuxtLink> for filtering by
        <code>created_at</code>, and mind the <NuxtLink :to="link('rate-limits')">rate limit</NuxtLink>.
      </p>
      <p>Most solid integrations use both.</p>
    </template>
  </DevportalPage>
</template>
