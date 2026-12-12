<script setup lang="ts">
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '~/utils/apiContract'

definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Pagination', 'Paginación'),
  tr('How to page through list endpoints on the QuiroFlow API.', 'Cómo recorrer por páginas los endpoints de listado de la API de QuiroFlow.'),
  'pagination',
)

const response = `{
  "total_entries": 412,
  "data": [
    { "id": "6f2b1e2a-...", "first_name": "María", "last_name": "Ferrer", ... },
    { "id": "b81c7d40-...", "first_name": "Andrés", "last_name": "Gil", ... }
  ],
  "links": {
    "previous": null,
    "self": "https://app.quiroflow.com/api/public/v1/patients?page=1",
    "next": "https://app.quiroflow.com/api/public/v1/patients?page=2"
  }
}`

const loop = `let url = "https://app.quiroflow.com/api/public/v1/patients?page_size=100"
const patients = []

while (url) {
  const res = await fetch(url, { headers: { Authorization: \`Bearer \${TOKEN}\` } })
  if (!res.ok) throw new Error(\`\${res.status} \${res.headers.get("X-QuiroFlow-Request-Id")}\`)

  const page = await res.json()
  patients.push(...page.data)

  // Follow the link rather than incrementing a counter: it already carries
  // every filter and sort you sent.
  url = page.links.next
}`

const ENVELOPE = computed(() => [
  {
    name: 'total_entries',
    type: 'integer',
    description: tr(
      'Total records matching your filters across <em>all</em> pages — not the number in this one.',
      'Total de registros que cumplen tus filtros en <em>todas</em> las páginas, no solo los de esta.',
    ),
  },
  { name: 'data', type: 'array', description: tr('The records on this page.', 'Los registros de esta página.') },
  { name: 'links.self', type: 'string', description: tr('This page.', 'Esta página.') },
  {
    name: 'links.next',
    type: 'string | null',
    description: tr(
      '<code>null</code> on the last page. This is your loop condition.',
      '<code>null</code> en la última página. Es la condición de tu bucle.',
    ),
  },
  {
    name: 'links.previous',
    type: 'string | null',
    description: tr('<code>null</code> on the first page.', '<code>null</code> en la primera página.'),
  },
])

const PARAMETERS = computed(() => [
  {
    name: 'page',
    type: 'integer',
    description: tr('Page number, 1-based. Defaults to <code>1</code>.', 'Número de página, empezando en 1. Por defecto, <code>1</code>.'),
  },
  {
    name: 'page_size',
    type: 'integer',
    description: tr(
      `Records per page. Defaults to <code>${DEFAULT_PAGE_SIZE}</code>, maximum <code>${MAX_PAGE_SIZE}</code>. A larger value is clamped rather than rejected, so asking for 500 gets you ${MAX_PAGE_SIZE}.`,
      `Registros por página. Por defecto, <code>${DEFAULT_PAGE_SIZE}</code>; como máximo, <code>${MAX_PAGE_SIZE}</code>. Un valor mayor no se rechaza, se recorta: si pides 500, recibes ${MAX_PAGE_SIZE}.`,
    ),
  },
])
</script>

<template>
  <DevportalPage
    :title="tr('Pagination', 'Paginación')"
    :lead="tr(
      'Every list endpoint is paginated, and every page tells you how to get the next one.',
      'Todos los endpoints de listado van paginados, y cada página te dice cómo pedir la siguiente.',
    )"
  >
    <template v-if="lang === 'es'">
      <p>
        Las peticiones que devuelven varios registros llegan dentro de un sobre con el total, los registros y unos enlaces. El tamaño de página
        por defecto es <code>{{ DEFAULT_PAGE_SIZE }}</code>.
      </p>
    </template>
    <template v-else>
      <p>
        Requests that return multiple records come back wrapped in an envelope with the total count, the records, and links. The default page
        size is <code>{{ DEFAULT_PAGE_SIZE }}</code>.
      </p>
    </template>

    <DevportalCode :code="response" language="json" />

    <DevportalParams :title="tr('Response envelope', 'Sobre de la respuesta')" :params="ENVELOPE" />

    <h2>{{ tr('Parameters', 'Parámetros') }}</h2>
    <DevportalParams :params="PARAMETERS" />

    <template v-if="lang === 'es'">
      <h2>Sigue los enlaces</h2>
      <p>
        Usa <code>links.next</code> en lugar de montar tú las URLs con <code>?page=</code>. Los enlaces conservan tus filtros y tu orden, así
        que al seguirlos la consulta es idéntica en todas las páginas. Con URLs hechas a mano es fácil olvidar un filtro y que, sin avisar, la
        consulta se amplíe en la página dos.
      </p>
    </template>
    <template v-else>
      <h2>Follow the links</h2>
      <p>
        Use <code>links.next</code> rather than building your own <code>?page=</code> URLs. The links carry your filters and sort order
        forward, so following them keeps the query identical across pages — hand-built URLs are where a forgotten filter silently widens a
        query on page two.
      </p>
    </template>

    <DevportalCode :code="loop" language="javascript" />

    <template v-if="lang === 'es'">
      <DevportalCallout tone="warning">
        Si la colección cambia mientras la recorres, puedes ver un registro dos veces o saltarte otro, porque cada página es una consulta
        nueva. Para los datos que importan, ordena por algo estable y acota con un filtro: por ejemplo, recorre las citas por tramos de
        <code>starts_at</code> en lugar de toda la tabla de una vez. Lo tienes en
        <NuxtLink :to="link('filtering')">Filtrado y ordenación</NuxtLink>.
      </DevportalCallout>

      <h2>Contar sin descargar</h2>
      <p>
        Para contar los registros que cumplen unos filtros sin traerlos, envía esos filtros con <code>page_size=1</code> y lee
        <code>total_entries</code>. Es una sola petición pequeña, en lugar de recorrer todas las páginas para llamar a <code>.length</code>.
      </p>
    </template>
    <template v-else>
      <DevportalCallout tone="warning">
        Paging through a collection that's changing underneath you can repeat or skip a record, because each page is a fresh query. For a
        dataset that matters, sort by something stable and narrow with a filter — for example page through appointments
        <code>starts_at</code> at a time rather than walking the whole table. See
        <NuxtLink :to="link('filtering')">Filtering &amp; sorting</NuxtLink>.
      </DevportalCallout>

      <h2>Counting without fetching</h2>
      <p>
        To count matching records without pulling them, send your filters with <code>page_size=1</code> and read
        <code>total_entries</code>. That's one small request rather than paging through everything to call <code>.length</code>.
      </p>
    </template>
  </DevportalPage>
</template>
