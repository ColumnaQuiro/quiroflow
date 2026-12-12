<script setup lang="ts">
import { RATE_LIMIT_REQUESTS, RATE_LIMIT_WINDOW_SECONDS } from '~/utils/apiContract'

definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Rate limits', 'Límites de uso'),
  tr(
    `The QuiroFlow API allows ${RATE_LIMIT_REQUESTS} requests per ${RATE_LIMIT_WINDOW_SECONDS} seconds per token.`,
    `La API de QuiroFlow permite ${RATE_LIMIT_REQUESTS} peticiones cada ${RATE_LIMIT_WINDOW_SECONDS} segundos por token.`,
  ),
  'rate-limits',
)

const headers = `HTTP/1.1 200 OK
X-RateLimit-Limit: ${RATE_LIMIT_REQUESTS}
X-RateLimit-Remaining: 94
X-RateLimit-Reset: 38`

const limited = `HTTP/1.1 429 Too Many Requests
Retry-After: 12

{
  "error": {
    "status": 429,
    "code": "rate_limited",
    "message": "Rate limit of ${RATE_LIMIT_REQUESTS} requests per ${RATE_LIMIT_WINDOW_SECONDS}s exceeded. Retry in 12s.",
    "request_id": "5e8c3a71-2f4d-4b90-8a16-7d2c0e9f5b43"
  }
}`
</script>

<template>
  <DevportalPage
    :title="tr('Rate limits', 'Límites de uso')"
    :lead="tr(
      `${RATE_LIMIT_REQUESTS} requests per ${RATE_LIMIT_WINDOW_SECONDS} seconds, counted per token.`,
      `${RATE_LIMIT_REQUESTS} peticiones cada ${RATE_LIMIT_WINDOW_SECONDS} segundos, contadas por token.`,
    )"
  >
    <template v-if="lang === 'es'">
      <p>
        El límite es por token, no por IP ni por clínica. Dos integraciones de la misma clínica tienen cada una su propio cupo, y un script
        que se porte mal no puede dejar sin peticiones al otro.
      </p>

      <h2>Cabeceras</h2>
      <p>Cada respuesta te dice cómo vas, para que puedas dosificarte en lugar de descubrir el límite al chocar con él:</p>
    </template>
    <template v-else>
      <p>
        The limit is per token, not per IP and not per clinic — two integrations at the same clinic each get their own budget, and one
        misbehaving script can't starve the other.
      </p>

      <h2>Headers</h2>
      <p>Every response tells you where you stand, so you can pace yourself instead of discovering the limit by hitting it:</p>
    </template>
    <DevportalCode :code="headers" language="http" />

    <DevportalParams
      :params="[
        { name: 'X-RateLimit-Limit', type: 'integer', description: tr('Requests allowed per window.', 'Peticiones permitidas en cada ventana.') },
        { name: 'X-RateLimit-Remaining', type: 'integer', description: tr('Requests left in the current window.', 'Peticiones que te quedan en la ventana actual.') },
        {
          name: 'X-RateLimit-Reset',
          type: 'integer',
          description: tr(
            'Seconds until the window resets and the allowance returns to full.',
            'Segundos que faltan para que la ventana se reinicie y vuelvas a tener el cupo completo.',
          ),
        },
      ]"
    />

    <h2>{{ tr('When you exceed it', 'Si lo superas') }}</h2>
    <DevportalCode :code="limited" language="http" />
    <p v-if="lang === 'es'">
      <code>Retry-After</code> es el número de segundos que debes esperar. Respétalo en lugar de reintentar enseguida: un bucle de
      reintentos sin pausa contra un límite de uso solo te mantiene pegado al límite. En la página de
      <NuxtLink :to="link('errors')">Errores</NuxtLink> tienes una función de reintento completa.
    </p>
    <p v-else>
      <code>Retry-After</code> is the number of seconds to wait. Honour it rather than retrying immediately — a tight retry loop against a
      rate limit just keeps you at the limit. There's a worked retry helper on the
      <NuxtLink :to="link('errors')">Errors</NuxtLink> page.
    </p>

    <template v-if="lang === 'es'">
      <h2>Cómo no llegar al límite</h2>
      <ul>
        <li>
          <strong>Pide más en cada petición.</strong> Con <code>page_size=100</code> traes cien registros en una sola petición. Traerlos de
          uno en uno por id te cuesta cien.
        </li>
        <li>
          <strong>Filtra en el servidor.</strong> Acotar con <NuxtLink :to="link('filtering')">filtros</NuxtLink> no cuesta nada; descargarlo
          todo y filtrarlo en tu código, sí.
        </li>
        <li>
          <strong>Usa webhooks en lugar de consultar periódicamente.</strong> Un proceso que consulta cada 10 segundos gasta casi todo su cupo
          en confirmar que no ha cambiado nada. Consulta <NuxtLink :to="link('webhooks')">Webhooks</NuxtLink>.
        </li>
        <li>
          <strong>Reparte el trabajo masivo.</strong> Una sincronización nocturna de una clínica grande debería repartirse a lo largo de la
          ventana en lugar de lanzarlo todo de golpe.
        </li>
      </ul>

      <DevportalCallout>
        ¿Estás construyendo algo que de verdad necesita un límite más alto? Escribe a
        <a href="mailto:hola@quiroflow.com">hola@quiroflow.com</a> contándonos qué haces y cómo es tu tráfico. El límite es un valor por
        defecto, no un techo fijo.
      </DevportalCallout>
    </template>
    <template v-else>
      <h2>Staying under it</h2>
      <ul>
        <li>
          <strong>Ask for more per request.</strong> <code>page_size=100</code> fetches a hundred records for one request. Fetching them one
          id at a time costs a hundred.
        </li>
        <li>
          <strong>Filter server-side.</strong> Narrowing with <NuxtLink :to="link('filtering')">filters</NuxtLink> is free; downloading
          everything and filtering in your own code is not.
        </li>
        <li>
          <strong>Use webhooks instead of polling.</strong> A job polling every 10 seconds spends most of its budget confirming nothing
          changed. See <NuxtLink :to="link('webhooks')">Webhooks</NuxtLink>.
        </li>
        <li>
          <strong>Spread bulk work.</strong> A nightly sync of a large clinic should pace itself across the window rather than firing
          everything at once.
        </li>
      </ul>

      <DevportalCallout>
        Building something that genuinely needs a higher limit? Email <a href="mailto:hola@quiroflow.com">hola@quiroflow.com</a> with
        what you're doing and the shape of the traffic. The limit is a default, not a hard ceiling.
      </DevportalCallout>
    </template>
  </DevportalPage>
</template>
