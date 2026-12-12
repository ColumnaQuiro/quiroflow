<script setup lang="ts">
definePageMeta({ layout: 'developers' })
const { link, useDocHead } = useDevPortal()
useDocHead('Keeping a copy in sync', 'Keep a copy of QuiroFlow patients and appointments current: what changed, what was deleted, and finding records by your own keys.', 'sync')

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

const loop = `// Run every few minutes. lastDeletedAt is kept between runs.
let url = \`https://app.quiroflow.com/api/public/v1/deleted?since=\${encodeURIComponent(lastDeletedAt)}\`;
while (url) {
  const res = await fetch(url, { headers: { Authorization: \`Bearer \${process.env.QUIROFLOW_TOKEN}\` } });
  const page = await res.json();
  for (const record of page.data) {
    await removeLocalCopy(record.type, record.id); // must be safe to run twice
    lastDeletedAt = record.deleted_at;
  }
  url = page.links.next;
}`
</script>

<template>
  <DevportalPage
    title="Keeping a copy in sync"
    lead="An integration that keeps its own copy of a clinic's patients and appointments needs three things: what is new or changed, what was deleted, and a way to find records by its own keys."
  >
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
    <DevportalParams
      :params="[
        { name: 'since', type: 'datetime, required', description: 'Records deleted at or after this time (ISO 8601). Inclusive.' },
        { name: 'type', type: 'patient | appointment', description: 'Only this type. Without it, every type the token may read.' },
        { name: 'page, page_size', type: 'integer', description: 'As on every list.' },
      ]"
    />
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
  </DevportalPage>
</template>
