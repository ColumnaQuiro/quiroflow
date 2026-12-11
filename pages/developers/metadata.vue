<script setup lang="ts">
import { METADATA_MAX_KEYS, METADATA_MAX_KEY_LENGTH, METADATA_MAX_VALUE_LENGTH } from '~/utils/apiContract'

definePageMeta({ layout: 'developers' })
const { link, useDocHead } = useDevPortal()
useDocHead('Metadata', 'Keep your own key/value pairs on QuiroFlow patients and appointments.', 'metadata')

const create = `curl -X POST https://app.quiroflow.com/api/public/v1/patients \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "first_name": "Lucía",
    "metadata": { "crm_id": "C-1042", "campaign": "spring-2027" }
  }'`

const update = `curl -X PATCH https://app.quiroflow.com/api/public/v1/patients/0b4e9f3a-… \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{ "metadata": { "campaign": null, "segment": "returning" } }'

# → "metadata": { "crm_id": "C-1042", "segment": "returning" }`
</script>

<template>
  <DevportalPage
    title="Metadata"
    lead="Keep your own key/value pairs on patients and appointments: your CRM's id, the campaign that brought someone in, anything your side needs to match a record."
  >
    <p>
      <code>metadata</code> is an object of strings on every patient and appointment. QuiroFlow stores it and returns it, in every response and
      in every <NuxtLink :to="link('webhooks')">webhook</NuxtLink>, and never reads it or shows it to the clinic. It saves you a lookup table
      on your side keyed by our ids.
    </p>

    <h2>Writing it</h2>
    <DevportalCode :code="create" language="curl" />
    <p>On <code>PATCH</code>, the keys you send are merged into what is stored, so two integrations can each keep their own keys:</p>
    <DevportalCode :code="update" language="curl" />
    <DevportalParams
      :params="[
        { name: 'A key with a string', type: 'set', description: 'Adds the key, or replaces its value.' },
        { name: 'A key with null', type: 'remove', description: 'Removes that key. Keys you do not send are left alone.' },
        { name: 'metadata: null', type: 'clear', description: 'Removes every key.' },
      ]"
    />

    <h2>Limits</h2>
    <ul>
      <li>Up to {{ METADATA_MAX_KEYS }} keys, each of 1 to {{ METADATA_MAX_KEY_LENGTH }} characters.</li>
      <li>
        Values are strings of up to {{ METADATA_MAX_VALUE_LENGTH }} characters. Send numbers and booleans as text: a value reads back exactly
        as it was written.
      </li>
      <li>A write that breaks a limit is refused with 400 and <code>"field": "metadata"</code>, and changes nothing.</li>
    </ul>

    <DevportalCallout tone="warning">
      Keep clinical details and anything you would not put in a log out of metadata. It is not encrypted beyond the rest of the record, and it
      goes out in webhooks. When a clinic anonymises a patient, their metadata, and their appointments' metadata, is erased with the rest.
    </DevportalCallout>

    <p>
      One timing detail: an appointment created with metadata gets it saved just after the booking, so its <code>appointment.created</code>
      webhook comes without it and the <code>appointment.updated</code> that follows carries it. Patients get it in
      <code>patient.created</code>.
    </p>

    <p>
      Metadata cannot be filtered on. To find a record by your own id, use <code>external_reference</code>, which is unique per account and
      filterable: <code>GET /patients?external_reference=C-1042</code>.
    </p>
  </DevportalPage>
</template>
