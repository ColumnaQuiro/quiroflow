<script setup lang="ts">
import { IDEMPOTENCY_KEY_MAX_LENGTH, IDEMPOTENCY_KEY_TTL_HOURS } from '~/utils/apiContract'

definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Safe retries', 'Reintentos seguros'),
  tr(
    'Send an Idempotency-Key with a POST to the QuiroFlow API and retry it without creating anything twice.',
    'Envía una Idempotency-Key con cada POST a la API de QuiroFlow y reinténtalo sin crear nada dos veces.',
  ),
  'idempotency',
)

const request = `curl -X POST https://app.quiroflow.com/api/public/v1/patients \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: 4f9d2c1e-8b7a-4e3f-9a51-2d6c0b8e7f14" \\
  -d '{"first_name": "Lucía", "last_name": "Ferrer", "email": "lucia@example.com"}'`

const replay = `HTTP/1.1 201 Created
Idempotent-Replayed: true

{ "data": { "id": "0b4e9f3a-…", "first_name": "Lucía", … } }`

const helper = `import { randomUUID } from "node:crypto";

// One key per thing you mean to create, made BEFORE the first attempt
// and reused for every retry of it.
async function createPatient(patient) {
  const key = randomUUID();
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch("https://app.quiroflow.com/api/public/v1/patients", {
        method: "POST",
        headers: {
          Authorization: \`Bearer \${process.env.QUIROFLOW_TOKEN}\`,
          "Content-Type": "application/json",
          "Idempotency-Key": key,
        },
        body: JSON.stringify(patient),
      });
      const body = await res.json();
      // Retry only "still running" (a 409 about the key) and our own errors.
      const stillRunning = res.status === 409 && body.error?.field === "Idempotency-Key";
      if (!stillRunning && res.status < 500) return body;
    } catch {
      // Timeout or dropped connection: the first try may have worked.
      // Retrying with the same key is safe either way.
    }
    await new Promise((r) => setTimeout(r, 2 ** attempt * 1000));
  }
  throw new Error("QuiroFlow did not answer");
}`
</script>

<template>
  <DevportalPage
    :title="tr('Safe retries', 'Reintentos seguros')"
    :lead="tr(
      'Send an Idempotency-Key with a POST, and a retry of it can never create a second patient, a second booking or a second message.',
      'Envía una Idempotency-Key con un POST y, al reintentarlo, nunca se creará un segundo paciente, una segunda reserva ni un segundo mensaje.',
    )"
  >
    <template v-if="lang === 'es'">
      <p>
        Una petición puede fallar después de que QuiroFlow haya hecho el trabajo: la conexión se corta a la vuelta, tu proceso agota el tiempo
        de espera o un proxy se rinde. Si entonces reintentas a ciegas, creas el paciente dos veces o reservas el hueco dos veces. Con la
        cabecera <code>Idempotency-Key</code> el reintento es seguro: la primera petición con una clave hace el trabajo, y cualquier petición
        posterior con la misma clave recibe la primera respuesta.
      </p>

      <h2>Enviar una clave</h2>
    </template>
    <template v-else>
      <p>
        A request can fail after QuiroFlow has done the work: the connection drops on the way back, your worker times out, a proxy gives up.
        Retrying blindly then creates the patient twice or books the slot twice. Sending an <code>Idempotency-Key</code> header makes the
        retry safe: the first request with a key does the work, and any later request with the same key gets the first answer back.
      </p>

      <h2>Sending a key</h2>
    </template>
    <DevportalCode :code="request" language="curl" />
    <template v-if="lang === 'es'">
      <p>
        Vale cualquier cadena de hasta {{ IDEMPOTENCY_KEY_MAX_LENGTH }} caracteres imprimibles; lo habitual es un UUID. Genera la clave cuando
        decidas crear algo, antes del primer intento, y envía la misma en cada reintento de esa petición. Las claves pertenecen al token que
        las envía, así que dos integraciones no pueden pisarse.
      </p>
      <p>
        Funciona en todos los <code>POST</code>: pacientes, citas, leads, mensajes de WhatsApp y el
        <NuxtLink :to="link('migrating-history')">historial</NuxtLink>, incluida la subida de archivos multipart, cuyo reintento se reconoce por
        sus partes y no por su boundary. <code>PATCH</code> y <code>DELETE</code> ya se pueden repetir sin riesgo.
      </p>

      <h2>Qué recibe un reintento</h2>
    </template>
    <template v-else>
      <p>
        Any string of up to {{ IDEMPOTENCY_KEY_MAX_LENGTH }} printable characters works; a UUID is the usual choice. Make the key when you
        decide to create something, before the first attempt, and send the same one on every retry of that request. Keys belong to the token
        that sent them, so two integrations cannot collide.
      </p>
      <p>
        It works on every <code>POST</code>: patients, appointments, leads, WhatsApp messages and
        <NuxtLink :to="link('migrating-history')">history</NuxtLink>, the multipart file upload included, whose retry is matched on its parts
        rather than its boundary. <code>PATCH</code> and <code>DELETE</code> are safe to repeat already.
      </p>

      <h2>What a retry gets back</h2>
    </template>
    <DevportalCode :code="replay" language="http" />
    <DevportalParams
      :params="[
        {
          name: tr('Same key, same request', 'Misma clave, misma petición'),
          type: tr('replayed', 'repetida'),
          description: tr(
            'The first answer, with its status, and the header Idempotent-Replayed: true. Nothing is done again.',
            'La primera respuesta, con su estado, y la cabecera Idempotent-Replayed: true. No se vuelve a hacer nada.',
          ),
        },
        {
          name: tr('Same key, other body or path', 'Misma clave, otro cuerpo u otra ruta'),
          type: '409 conflict',
          description: tr(
            'The key was used for something else. Make a new key for a new request.',
            'La clave se usó para otra cosa. Genera una clave nueva para cada petición nueva.',
          ),
        },
        {
          name: tr('First request still running', 'La primera petición aún se está ejecutando'),
          type: '409 conflict',
          description: tr('Wait a few seconds and retry with the same key.', 'Espera unos segundos y reintenta con la misma clave.'),
        },
        {
          name: tr('First request failed', 'La primera petición falló'),
          type: tr('runs again', 'se ejecuta de nuevo'),
          description: tr(
            'A request that got an error does not keep its key, so a retry runs it again: fix the body if it was a 400, or simply retry if the error was ours.',
            'Una petición que recibió un error no conserva su clave, así que el reintento la ejecuta de nuevo: corrige el cuerpo si fue un 400, o simplemente reintenta si el error fue nuestro.',
          ),
        },
      ]"
    />
    <template v-if="lang === 'es'">
      <p>
        Los dos 409 llevan <code>"field": "Idempotency-Key"</code>, y eso los distingue de un 409 sobre la propia petición, como una doble
        reserva. El cuerpo se compara como JSON, así que los mismos campos en otro orden o con otros espacios cuentan como la misma petición.
        Las claves se guardan durante {{ IDEMPOTENCY_KEY_TTL_HOURS }} horas; pasado ese tiempo, la misma clave vuelve a empezar de cero.
      </p>

      <h2>Una función de reintento</h2>
    </template>
    <template v-else>
      <p>
        Both 409s carry <code>"field": "Idempotency-Key"</code>, which tells them apart from a 409 about the request itself, such as a double
        booking. The body is compared as JSON, so the same fields in another order or with other spacing count as the same request. Keys are
        kept for {{ IDEMPOTENCY_KEY_TTL_HOURS }} hours; after that, the same key starts afresh.
      </p>

      <h2>A retry helper</h2>
    </template>
    <DevportalCode :code="helper" language="javascript" />
    <template v-if="lang === 'es'">
      <p>
        El resto de códigos de error, y cuáles merece la pena reintentar, están en la página de
        <NuxtLink :to="link('errors')">Errores</NuxtLink>.
      </p>

      <DevportalCallout>
        <code>external_reference</code> en pacientes y <code>external_id</code> en leads siguen protegiendo también contra duplicados, sin
        límite de tiempo: un segundo paciente con el mismo <code>external_reference</code> se rechaza lo envíes cuando lo envíes. Usa la
        clave para los reintentos, y esos campos para decir «este registro ya existe en mi sistema».
      </DevportalCallout>
    </template>
    <template v-else>
      <p>
        The rest of the error codes, and which of them are worth retrying, are on the <NuxtLink :to="link('errors')">Errors</NuxtLink> page.
      </p>

      <DevportalCallout>
        <code>external_reference</code> on patients and <code>external_id</code> on leads still protect against duplicates as well, for any
        length of time: a second patient with the same <code>external_reference</code> is refused whenever it is sent. Use the key for retries,
        and those fields for "this record already exists on my side".
      </DevportalCallout>
    </template>
  </DevportalPage>
</template>
