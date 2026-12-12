<script setup lang="ts">
definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Filtering & sorting', 'Filtrado y ordenación'),
  tr(
    'Filter operators and sort syntax for QuiroFlow API list endpoints.',
    'Operadores de filtro y sintaxis de ordenación para los endpoints de listado de la API de QuiroFlow.',
  ),
  'filtering',
)

const OPERATORS = computed(() => [
  {
    op: 'eq',
    meaning: '=',
    example: 'status=eq:booked',
    note: tr(
      'The default — a bare <code>status=booked</code> means the same thing.',
      'Es el operador por defecto: <code>status=booked</code> sin operador significa lo mismo.',
    ),
  },
  { op: 'ne', meaning: '!=', example: 'status=ne:cancelled', note: '' },
  { op: 'gt', meaning: '>', example: 'total_cents=gt:5000', note: '' },
  { op: 'gte', meaning: '>=', example: 'starts_at=gte:2026-03-01T00:00:00Z', note: '' },
  { op: 'lt', meaning: '<', example: 'starts_at=lt:2026-04-01T00:00:00Z', note: '' },
  { op: 'lte', meaning: '<=', example: 'date_of_birth=lte:2008-01-01', note: '' },
  {
    op: 'like',
    meaning: tr('contains', 'contiene'),
    example: 'last_name=like:ferrer',
    note: tr(
      'Case-insensitive, matches anywhere in the value. Text fields only.',
      'No distingue mayúsculas de minúsculas y busca en cualquier parte del valor. Solo para campos de texto.',
    ),
  },
  { op: 'in', meaning: 'IN (…)', example: 'status=in:booked,completed', note: tr('Comma-separated.', 'Valores separados por comas.') },
  { op: 'not-in', meaning: 'NOT IN (…)', example: 'status=not-in:cancelled,no_show', note: '' },
  {
    op: 'between',
    meaning: 'BETWEEN',
    example: 'starts_at=between:2026-03-01T00:00:00Z,2026-03-31T23:59:59Z',
    note: tr(
      'Inclusive at both ends. A bare date means midnight, so give the end as a full timestamp or most of the last day is left out.',
      'Incluye los dos extremos. Una fecha sin hora equivale a la medianoche, así que da el final con fecha y hora completas o te dejarás fuera casi todo el último día.',
    ),
  },
  { op: 'null', meaning: 'IS NULL', example: 'practitioner_id=null:', note: tr('The value after the colon is ignored.', 'Lo que va después de los dos puntos se ignora.') },
  { op: 'not-null', meaning: 'IS NOT NULL', example: 'external_reference=not-null:', note: '' },
])

const combined = `GET /api/public/v1/appointments
  ?starts_at=gte:2026-03-01T00:00:00Z
  &starts_at=lt:2026-04-01T00:00:00Z   ← see the note below
  &status=in:booked,completed
  &practitioner_id=eq:9b1f...c2
  &order=starts_at.asc`

const ranged = `GET /api/public/v1/appointments
  ?starts_at=between:2026-03-01T00:00:00Z,2026-03-31T23:59:59Z
  &status=in:booked,completed
  &order=starts_at.asc`

const error = `{
  "error": {
    "status": 400,
    "code": "invalid_request",
    "message": "Unknown filter \\"patient\\". Filterable fields: id, patient_id, clinic_id, practitioner_id, ...",
    "field": "patient",
    "request_id": "d41a7c02-8b39-4e15-a6f2-0c7e5b91d834"
  }
}`
</script>

<template>
  <DevportalPage
    :title="tr('Filtering & sorting', 'Filtrado y ordenación')"
    :lead="tr(
      'Narrow a list endpoint with field=operator:value, and sort it with order.',
      'Acota un endpoint de listado con campo=operador:valor y ordénalo con order.',
    )"
  >
    <template v-if="lang === 'es'">
      <h2>Sintaxis</h2>
      <p>
        Puedes filtrar por cualquier campo filtrable de un recurso escribiendo el operador y el valor juntos, separados por dos puntos. Los
        campos de cada endpoint están en <NuxtLink :to="link('reference')">Endpoints</NuxtLink>.
      </p>
    </template>
    <template v-else>
      <h2>Syntax</h2>
      <p>
        Any filterable field on a resource can be filtered by writing the operator and the value together, separated by a colon. The
        per-endpoint field lists are in <NuxtLink :to="link('reference')">Endpoints</NuxtLink>.
      </p>
    </template>
    <DevportalCode code="?field=operator:value" />

    <div class="my-4 overflow-x-auto rounded-card border border-line">
      <table class="w-full min-w-[520px] text-[12.5px]">
        <thead class="border-b border-line-row">
          <tr class="text-left text-[12px] text-ink-faint">
            <th class="px-3 py-2 font-normal">{{ tr('Operator', 'Operador') }}</th>
            <th class="px-3 py-2 font-normal">{{ tr('Means', 'Significa') }}</th>
            <th class="px-3 py-2 font-normal">{{ tr('Example', 'Ejemplo') }}</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-line-row">
          <tr v-for="row in OPERATORS" :key="row.op" class="align-top">
            <td class="px-3 py-2"><code class="font-mono text-[12px] text-ink-900">{{ row.op }}</code></td>
            <td class="px-3 py-2 tabular-nums text-[11.5px] text-ink-muted2">{{ row.meaning }}</td>
            <td class="px-3 py-2 text-ink-muted2">
              <code class="font-mono text-[11.5px] text-ink-900">{{ row.example }}</code>
              <!-- eslint-disable-next-line vue/no-v-html -- authored copy, not user input -->
              <p v-if="row.note" class="mt-0.5 text-[11.5px] text-ink-faint" v-html="row.note" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <template v-if="lang === 'es'">
      <h2>Combinar filtros</h2>
      <p>Varios filtros se combinan con AND. Cada campo puede aparecer una sola vez: si lo repites, gana la última aparición.</p>
    </template>
    <template v-else>
      <h2>Combining filters</h2>
      <p>Multiple filters are combined with AND. Each field may appear once — if you repeat one, the last occurrence wins:</p>
    </template>
    <DevportalCode :code="combined" language="http" />
    <p v-if="lang === 'es'">
      Así que el rango de arriba no hace lo que parece. Para un rango sobre un mismo campo, usa <code>between</code>:
    </p>
    <p v-else>
      So the range above doesn't do what it looks like. Use <code>between</code> for a range on a single field:
    </p>
    <DevportalCode :code="ranged" language="http" />

    <template v-if="lang === 'es'">
      <h2>Ordenación</h2>
      <p>
        Ordena con <code>order=campo.asc</code> u <code>order=campo.desc</code>. Solo se aceptan los campos que figuran como ordenables en
        ese endpoint, y cada uno tiene un orden por defecto razonable (las citas por <code>starts_at</code> descendente, los pacientes por
        <code>created_at</code> descendente).
      </p>
    </template>
    <template v-else>
      <h2>Sorting</h2>
      <p>
        Sort with <code>order=field.asc</code> or <code>order=field.desc</code>. Only fields listed as sortable for that endpoint are
        accepted; each endpoint has a sensible default (appointments by <code>starts_at</code> descending, patients by
        <code>created_at</code> descending).
      </p>
    </template>
    <DevportalCode code="?order=starts_at.asc" />
    <p v-if="lang === 'es'">
      Los resultados siempre llevan además un orden secundario estable por <code>id</code>. Así, los registros que empatan en tu campo de
      ordenación mantienen el mismo orden de una página a otra y ninguno se repite ni se salta.
    </p>
    <p v-else>
      Results are always given a stable secondary sort by <code>id</code>, so records that tie on your sort field keep a consistent order
      between pages rather than shuffling and causing a page to repeat or skip one.
    </p>

    <template v-if="lang === 'es'">
      <h2>Un filtro no válido se rechaza, no se ignora</h2>
      <p>
        Un campo desconocido, un operador desconocido o un valor del tipo equivocado devuelven <code>400</code> indicando el problema. Hay
        APIs que descartan sin avisar los filtros que no reconocen; esta no lo hace, y es a propósito.
      </p>
    </template>
    <template v-else>
      <h2>Invalid filters are rejected, not ignored</h2>
      <p>
        An unknown field, an unknown operator or a badly-typed value returns <code>400</code> naming the problem. Some APIs quietly drop
        filters they don't recognise; this one doesn't, deliberately.
      </p>
    </template>
    <DevportalCode :code="error" language="json" />
    <DevportalCallout v-if="lang === 'es'" tone="warning">
      El motivo es que un filtro ignorado en silencio devuelve <strong>más</strong> registros de los que pediste. En una API sobre fichas de
      pacientes, una integración que cree haber traído las citas de un paciente y en realidad ha traído las de toda la clínica tiene un
      problema de protección de datos, no una errata. Es más seguro que la petición falle: así un nombre de campo mal escrito lo descubres
      mientras desarrollas.
    </DevportalCallout>
    <DevportalCallout v-else tone="warning">
      The reason is that a silently-ignored filter returns <strong>more</strong> records than you asked for. On an API over patient records,
      an integration that believes it fetched one patient's appointments but actually fetched the whole clinic's is a data-protection
      problem, not a typo. Failing the request is the safer behaviour, so a mistyped field name is something you find in development.
    </DevportalCallout>

    <template v-if="lang === 'es'">
      <h2>Consultar cambios de forma eficiente</h2>
      <p>
        Para recoger los cambios sin volver a leerlo todo, filtra por <code>created_at</code> y guarda la fecha de tu última ejecución
        correcta. Ten en cuenta que así encuentras registros nuevos, no modificaciones de los que ya existen. Para las modificaciones, usa
        los <NuxtLink :to="link('webhooks')">webhooks</NuxtLink>, que te llegan en el momento en que ocurren.
      </p>
    </template>
    <template v-else>
      <h2>Efficient polling</h2>
      <p>
        To pick up changes without re-reading everything, filter on <code>created_at</code> and keep the timestamp of your last successful
        run. Bear in mind that this finds new records, not edits to existing ones — for edits, use
        <NuxtLink :to="link('webhooks')">webhooks</NuxtLink>, which are pushed as they happen.
      </p>
    </template>
    <DevportalCode code="?created_at=gte:2026-03-14T08:00:00Z&order=created_at.asc" />
  </DevportalPage>
</template>
