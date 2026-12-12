<script setup lang="ts">
definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Keeping a copy in sync', 'Mantener una copia sincronizada'),
  tr(
    'Keep a copy of QuiroFlow patients and appointments current: what changed, what was deleted, and finding records by your own keys.',
    'Mantén al día una copia de los pacientes y las citas de QuiroFlow: qué ha cambiado, qué se ha borrado y cómo encontrar registros por tus propias claves.',
  ),
  'sync',
)

const deleted = `curl -G https://app.quiroflow.com/api/public/v1/deleted \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN" \\
  --data-urlencode "since=2026-12-01T00:00:00Z" \\
  --data-urlencode "type=appointment"`

const response = `{
  "total_entries": 2,
  "data": [
    { "id": "6c1f0e2a-…", "type": "appointment", "deleted_at": "2026-12-03T10:14:52.000Z" },
    { "id": "a93b7d41-…", "type": "appointment", "deleted_at": "2026-12-05T17:02:08.000Z" }
  ],
  "links": { "previous": null, "self": "…", "next": null }
}`

const loop = `// ${tr('Run every few minutes. lastDeletedAt is kept between runs.', 'Ejecútalo cada pocos minutos. lastDeletedAt se guarda entre ejecuciones.')}
let url = \`https://app.quiroflow.com/api/public/v1/deleted?since=\${encodeURIComponent(lastDeletedAt)}\`;
while (url) {
  const res = await fetch(url, { headers: { Authorization: \`Bearer \${process.env.QUIROFLOW_TOKEN}\` } });
  const page = await res.json();
  for (const record of page.data) {
    await removeLocalCopy(record.type, record.id); // ${tr('must be safe to run twice', 'tiene que poder ejecutarse dos veces sin problema')}
    lastDeletedAt = record.deleted_at;
  }
  url = page.links.next;
}`

const params = [
  {
    name: 'since',
    type: tr('datetime, required', 'datetime, obligatorio'),
    description: tr(
      'Records deleted at or after this time (ISO 8601). Inclusive.',
      'Registros borrados en este momento o después (ISO 8601). Incluye ese momento.',
    ),
  },
  {
    name: 'type',
    type: 'patient | appointment',
    description: tr('Only this type. Without it, every type the token may read.', 'Solo este tipo. Sin él, todos los tipos que el token puede leer.'),
  },
  { name: 'page, page_size', type: 'integer', description: tr('As on every list.', 'Como en cualquier lista.') },
]
</script>

<template>
  <DevportalPage
    :title="tr('Keeping a copy in sync', 'Mantener una copia sincronizada')"
    :lead="tr(
      'An integration that keeps its own copy of a clinic\'s patients and appointments needs three things: what is new or changed, what was deleted, and a way to find records by its own keys.',
      'Una integración que guarda su propia copia de los pacientes y las citas de una clínica necesita tres cosas: saber qué es nuevo o ha cambiado, qué se ha borrado y cómo encontrar registros por sus propias claves.',
    )"
  >
    <template v-if="lang === 'es'">
      <h2>Registros nuevos y cambiados</h2>
      <p>
        Los <NuxtLink :to="link('webhooks')">webhooks</NuxtLink> te avisan en el momento. Para ponerte al día después de una caída, o para una
        primera importación, recorre las listas página a página con un filtro por <code>created_at</code> o <code>starts_at</code> (mira
        <NuxtLink :to="link('filtering')">Filtrado y ordenación</NuxtLink>).
      </p>

      <h2>Registros borrados</h2>
      <p>
        <code>GET /deleted</code> lista los pacientes y las citas borrados en el momento <code>since</code> o después, de más antiguo a más
        reciente. Cada entrada trae el id que tenía el registro, su tipo y cuándo se borró: una vez borrado, no se guarda nada más.
      </p>
      <DevportalCode :code="deleted" language="curl" />
      <DevportalCode :code="response" language="json" />
      <DevportalParams :params="params" />
      <p>
        Guarda el último <code>deleted_at</code> que hayas procesado y pásalo como <code>since</code> la próxima vez. Como <code>since</code>
        incluye ese momento, el registro de esa hora exacta vuelve una vez más: haz que eliminar un registro se pueda repetir sin problema.
      </p>
      <DevportalCode :code="loop" language="javascript" />

      <h3>Qué cuenta como borrado</h3>
      <ul>
        <li>Un paciente borrado en QuiroFlow, y todas las citas que se borraron con él.</li>
        <li>
          Un paciente <strong>fusionado</strong> con otro. El duplicado aparece como borrado; sus citas pasan al paciente que se conserva y
          mantienen sus ids, así que vuelve a leerlas (su <code>patient_id</code> ha cambiado).
        </li>
        <li>
          Una cita borrada desde la agenda. Si la clínica lo deshace, desaparece de esta lista y vuelve a estar en
          <code>GET /appointments</code>.
        </li>
      </ul>
      <DevportalCallout tone="info">
        Una cita <strong>cancelada</strong> no está borrada. Sigue en <code>GET /appointments</code> con <code>status: "cancelled"</code>, que
        es también lo que hace <code>DELETE /appointments/{id}</code>.
      </DevportalCallout>
      <p>
        Cada tipo necesita el permiso que lee esos mismos registros: <code>patients:read</code> para pacientes y
        <code>appointments:read</code> para citas. Pedir un tipo que el token no puede leer da un <code>403</code>.
      </p>

      <h2>Encontrar registros por tus propias claves</h2>
      <p>
        <code>external_reference</code> es tu id para un registro, único en cada clínica:
        <code>GET /patients?external_reference=C-1042</code>. Para cualquier otra cosa que guardes en un registro, también puedes filtrar por
        <NuxtLink :to="link('metadata')">metadatos</NuxtLink>: <code>GET /appointments?metadata[campaign]=spring-2027</code>.
      </p>
    </template>
    <template v-else>
      <h2>New and changed records</h2>
      <p>
        <NuxtLink :to="link('webhooks')">Webhooks</NuxtLink> tell you as it happens. To catch up after downtime, or for a first import, page
        through the lists with a <code>created_at</code> or <code>starts_at</code> filter (see
        <NuxtLink :to="link('filtering')">Filtering</NuxtLink>).
      </p>

      <h2>Deleted records</h2>
      <p>
        <code>GET /deleted</code> lists the patients and appointments deleted at or after <code>since</code>, oldest first. Each entry is the
        id the record had, its type and when it was deleted: nothing else is kept once a record is gone.
      </p>
      <DevportalCode :code="deleted" language="curl" />
      <DevportalCode :code="response" language="json" />
      <DevportalParams :params="params" />
      <p>
        Store the last <code>deleted_at</code> you processed and pass it as <code>since</code> next time. Because <code>since</code> is
        inclusive, the record at that exact time comes back once more: make removing a record safe to repeat.
      </p>
      <DevportalCode :code="loop" language="javascript" />

      <h3>What counts as deleted</h3>
      <ul>
        <li>A patient deleted in QuiroFlow, and every appointment deleted with them.</li>
        <li>
          A patient <strong>merged</strong> into another. The duplicate is listed as deleted; its appointments move to the surviving patient and
          keep their ids, so re-read them (their <code>patient_id</code> changed).
        </li>
        <li>An appointment deleted from the calendar. If the clinic undoes that, it disappears from this list and is back in <code>GET /appointments</code>.</li>
      </ul>
      <DevportalCallout tone="info">
        A <strong>cancelled</strong> appointment is not deleted. It stays in <code>GET /appointments</code> with
        <code>status: "cancelled"</code>, which is also what <code>DELETE /appointments/{id}</code> does.
      </DevportalCallout>
      <p>
        Each type needs the scope that reads the records themselves: <code>patients:read</code> for patients, <code>appointments:read</code>
        for appointments. Asking for a type the token cannot read is a <code>403</code>.
      </p>

      <h2>Finding records by your own keys</h2>
      <p>
        <code>external_reference</code> is your id for a record, unique per clinic: <code>GET /patients?external_reference=C-1042</code>.
        For anything else you keep on a record, <NuxtLink :to="link('metadata')">metadata</NuxtLink> is filterable too:
        <code>GET /appointments?metadata[campaign]=spring-2027</code>.
      </p>
    </template>
  </DevportalPage>
</template>
