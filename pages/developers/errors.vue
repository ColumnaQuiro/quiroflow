<script setup lang="ts">
definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Errors', 'Errores'),
  tr(
    'Error response shape and every status code the QuiroFlow API returns.',
    'La forma de una respuesta de error y todos los códigos de estado que devuelve la API de QuiroFlow.',
  ),
  'errors',
)

const shape = `{
  "error": {
    "status": 400,
    "code": "invalid_request",
    "message": "\\"starts_at\\" must be an ISO 8601 datetime, e.g. 2026-03-14T09:30:00Z. Got \\"14/03/2026\\".",
    "field": "starts_at",
    "request_id": "d41a7c02-8b39-4e15-a6f2-0c7e5b91d834"
  }
}`

const CODES = computed(() => [
  {
    status: '400',
    code: 'invalid_request',
    when: tr(
      'A malformed body, an unknown field, an unknown filter, or a value of the wrong type. <code>field</code> names the culprit.',
      'Un cuerpo mal formado, un campo desconocido, un filtro desconocido o un valor del tipo equivocado. <code>field</code> indica cuál es el culpable.',
    ),
  },
  {
    status: '401',
    code: 'unauthorized',
    when: tr('No token, or one that is invalid, revoked or expired.', 'Falta el token, o no es válido, está revocado o ha caducado.'),
  },
  {
    status: '403',
    code: 'forbidden',
    when: tr(
      'Valid token, but it lacks the scope this endpoint needs. The message names the scope.',
      'El token es válido, pero no tiene el permiso que necesita este endpoint. El mensaje dice cuál.',
    ),
  },
  {
    status: '403',
    code: 'trial_account',
    when: tr(
      'The clinic is on its free trial. The API — like exports — turns on as soon as it subscribes; no new token is needed.',
      'La clínica está en su prueba gratuita. La API, como las exportaciones, se activa en cuanto se suscribe; no hace falta un token nuevo.',
    ),
  },
  {
    status: '404',
    code: 'not_found',
    when: tr(
      'No record with that id <em>in this account</em>. An id from another account looks identical to one that doesn’t exist.',
      'No hay ningún registro con ese id <em>en esta cuenta</em>. Un id de otra cuenta se ve exactamente igual que uno que no existe.',
    ),
  },
  {
    status: '409',
    code: 'conflict',
    when: tr(
      'The write clashes with existing data — a double-booked practitioner, or a duplicate <code>external_reference</code>. With <code>field: "Idempotency-Key"</code>: the key was used for another request, or its first request is still running.',
      'La escritura choca con datos que ya existen: un profesional con doble reserva o un <code>external_reference</code> duplicado. Con <code>field: "Idempotency-Key"</code>: la clave se usó para otra petición, o su primera petición todavía se está ejecutando.',
    ),
  },
  {
    status: '429',
    code: 'rate_limited',
    when: tr('Too many requests. See <em>Rate limits</em>.', 'Demasiadas peticiones. Consulta <em>Límites de uso</em>.'),
  },
  {
    status: '502',
    code: 'bad_gateway',
    when: tr(
      'A service we depend on refused — today only WhatsApp. Meta’s own message is passed through.',
      'Un servicio del que dependemos ha rechazado la petición (hoy, solo WhatsApp). Te pasamos el mensaje de Meta tal cual.',
    ),
  },
  {
    status: '500',
    code: 'server_error',
    when: tr(
      'Something broke on our side. Quote the <code>request_id</code>.',
      'Algo ha fallado por nuestra parte. Indícanos el <code>request_id</code>.',
    ),
  },
])

const retry = `async function callWithRetry(url, options, attempt = 0) {
  const res = await fetch(url, options)
  if (res.ok) return res.json()

  const body = await res.json()

  // 429 tells you exactly how long to wait — no guessing needed.
  if (res.status === 429 && attempt < 5) {
    const waitSeconds = Number(res.headers.get("Retry-After") ?? 1)
    await new Promise((r) => setTimeout(r, waitSeconds * 1000))
    return callWithRetry(url, options, attempt + 1)
  }

  // 5xx is worth retrying with backoff. 4xx is not: the same request will
  // fail the same way, so retrying just burns your rate limit.
  if (res.status >= 500 && attempt < 3) {
    await new Promise((r) => setTimeout(r, 2 ** attempt * 1000))
    return callWithRetry(url, options, attempt + 1)
  }

  throw new Error(\`\${body.error.code}: \${body.error.message} (request \${body.error.request_id})\`)
}`
</script>

<template>
  <DevportalPage
    :title="tr('Errors', 'Errores')"
    :lead="tr(
      'Every failure returns the same JSON shape, an HTTP status that matches, and an id you can quote.',
      'Todo fallo devuelve el mismo JSON, un estado HTTP acorde y un id que puedes darnos.',
    )"
  >
    <DevportalCode :code="shape" language="json" />

    <DevportalParams
      :params="[
        { name: 'error.status', type: 'integer', description: tr('Mirrors the HTTP status code.', 'Repite el código de estado HTTP.') },
        {
          name: 'error.code',
          type: 'string',
          description: tr(
            'A stable machine-readable code. Branch on this, not on the message.',
            'Un código estable, pensado para máquinas. Decide en función de él, no del mensaje.',
          ),
        },
        {
          name: 'error.message',
          type: 'string',
          description: tr(
            'Written for a human debugging the call. It may change wording; don’t parse it.',
            'Está escrito para la persona que depura la llamada. Su redacción puede cambiar, así que no lo analices.',
          ),
        },
        {
          name: 'error.field',
          type: 'string',
          description: tr(
            'Only on validation errors — the request field that failed.',
            'Solo en errores de validación: el campo de la petición que ha fallado.',
          ),
        },
        {
          name: 'error.request_id',
          type: 'uuid',
          description: tr(
            'Also returned as the <code>X-QuiroFlow-Request-Id</code> header. Appears in the clinic’s usage log.',
            'También llega en la cabecera <code>X-QuiroFlow-Request-Id</code>. Aparece en el registro de uso de la clínica.',
          ),
        },
      ]"
    />

    <h2>{{ tr('Codes', 'Códigos') }}</h2>
    <div class="my-4 overflow-x-auto rounded-card border border-line">
      <table class="w-full min-w-[520px] text-[12.5px]">
        <thead>
          <tr class="border-b border-line-row text-left text-[12px] text-ink-faint">
            <th class="px-3 py-2 font-normal">{{ tr('Status', 'Estado') }}</th>
            <th class="px-3 py-2 font-normal">{{ tr('Code', 'Código') }}</th>
            <th class="px-3 py-2 font-normal">{{ tr('When', 'Cuándo') }}</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-line-row">
          <tr v-for="row in CODES" :key="row.code" class="align-top">
            <td class="w-[64px] px-3 py-2 tabular-nums text-[12px] text-ink-900">{{ row.status }}</td>
            <td class="w-[150px] px-3 py-2"><code class="font-mono text-[12px] text-ink-900">{{ row.code }}</code></td>
            <!-- eslint-disable-next-line vue/no-v-html -- authored copy, not user input -->
            <td class="px-3 py-2 leading-relaxed text-ink-muted2" v-html="row.when" />
          </tr>
        </tbody>
      </table>
    </div>

    <template v-if="lang === 'es'">
      <h2>Reintentos</h2>
      <p>
        Reintenta un <code>429</code> cuando haya pasado el tiempo que indica la cabecera <code>Retry-After</code>, y un <code>5xx</code> con
        espera exponencial. No reintentes un <code>4xx</code> que no sea 429: la petición está mal, así que repetirla tal cual falla igual y
        solo gasta tu límite de uso.
      </p>
    </template>
    <template v-else>
      <h2>Retrying</h2>
      <p>
        Retry <code>429</code> after the delay in the <code>Retry-After</code> header, and <code>5xx</code> with exponential backoff. Do not
        retry a <code>4xx</code> other than 429 — the request is wrong, so an identical retry fails identically and only consumes your rate
        limit.
      </p>
    </template>
    <DevportalCode :code="retry" language="javascript" />

    <DevportalCallout v-if="lang === 'es'">
      Registra el <code>request_id</code> cada vez que falle una llamada. Es lo único que nos permite encontrar tu petición exacta, y convierte
      un «ayer la API devolvió un error» en una respuesta en lugar de una investigación.
    </DevportalCallout>
    <DevportalCallout v-else>
      Log <code>request_id</code> whenever a call fails. It's the one thing that lets us find your exact request, and it turns "the API
      returned an error yesterday" into an answer instead of an investigation.
    </DevportalCallout>

    <template v-if="lang === 'es'">
      <h2>Escrituras y fallos parciales</h2>
      <p>
        Cada endpoint de escritura actúa sobre un único registro, y una petición rechazada con un <code>4xx</code> no cambia nada. La única
        excepción a tener en cuenta es <code>POST /patients</code> con <code>phone</code>: el número se guarda justo después del paciente, y si
        ese segundo paso falla recibes un <code>500</code> cuyo mensaje incluye el id del paciente que sí se creó. Lo que
        <em>no</em> está garantizado es que una petición que agota el tiempo en tu lado no haya funcionado en el nuestro. Envía una
        <code>Idempotency-Key</code> con cada <code>POST</code> y reintenta con la misma clave: el reintento recibe la primera respuesta en
        lugar de hacerlo todo dos veces (<NuxtLink :to="link('idempotency')">Reintentos seguros</NuxtLink>). En pacientes y citas,
        <code>external_reference</code> también rechaza un segundo registro con tu propio identificador, y en leads <code>external_id</code>
        devuelve el lead que ya se había creado.
      </p>
      <p>
        Cancelar una cita es idempotente: cancelar una que ya está cancelada devuelve <code>200</code>, no un error. Consulta
        <NuxtLink :to="link('reference')">Endpoints</NuxtLink>.
      </p>
    </template>
    <template v-else>
      <h2>Writes and partial failure</h2>
      <p>
        Each write endpoint acts on a single record, and a request refused with a <code>4xx</code> changes nothing. The one exception to
        watch for is <code>POST /patients</code> with a <code>phone</code>: the number is saved just after the patient, and if that second
        step fails you get a <code>500</code> whose message gives the id of the patient that was created. What
        is <em>not</em> guaranteed is that a request which times out on your side didn't succeed on ours. Send an
        <code>Idempotency-Key</code> with every <code>POST</code> and retry with the same key: the retry gets the first answer back instead of
        doing it twice (<NuxtLink :to="link('idempotency')">Safe retries</NuxtLink>). For patients and appointments,
        <code>external_reference</code> also refuses a second record with your own identifier, and for leads <code>external_id</code> returns
        the lead already created.
      </p>
      <p>
        Cancelling an appointment is idempotent — cancelling one that's already cancelled returns <code>200</code>, not an error. See
        <NuxtLink :to="link('reference')">Endpoints</NuxtLink>.
      </p>
    </template>
  </DevportalPage>
</template>
