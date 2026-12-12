<script setup lang="ts">
import { METADATA_MAX_KEYS, METADATA_MAX_KEY_LENGTH, METADATA_MAX_VALUE_LENGTH } from '~/utils/apiContract'

definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Metadata', 'Metadatos'),
  tr(
    'Keep your own key/value pairs on QuiroFlow patients and appointments.',
    'Guarda tus propios pares clave/valor en los pacientes y las citas de QuiroFlow.',
  ),
  'metadata',
)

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

const filter = `curl -G https://app.quiroflow.com/api/public/v1/patients \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN" \\
  --data-urlencode "metadata[campaign]=spring-2027" \\
  --data-urlencode "metadata[segment]=returning"`
</script>

<template>
  <DevportalPage
    :title="tr('Metadata', 'Metadatos')"
    :lead="tr(
      'Keep your own key/value pairs on patients and appointments: your CRM\'s id, the campaign that brought someone in, anything your side needs to match a record.',
      'Guarda tus propios pares clave/valor en pacientes y citas: el id de tu CRM, la campaña que trajo a alguien o cualquier dato que necesites en tu lado para casar un registro.',
    )"
  >
    <template v-if="lang === 'es'">
      <p>
        <code>metadata</code> es un objeto de cadenas presente en cada paciente y cada cita. QuiroFlow lo guarda y lo devuelve en todas las
        respuestas y en todos los <NuxtLink :to="link('webhooks')">webhooks</NuxtLink>, pero nunca lo lee ni se lo muestra a la clínica. Te
        ahorra mantener en tu lado una tabla de correspondencias con nuestros ids.
      </p>

      <h2>Escribirlos</h2>
    </template>
    <template v-else>
      <p>
        <code>metadata</code> is an object of strings on every patient and appointment. QuiroFlow stores it and returns it, in every response and
        in every <NuxtLink :to="link('webhooks')">webhook</NuxtLink>, and never reads it or shows it to the clinic. It saves you a lookup table
        on your side keyed by our ids.
      </p>

      <h2>Writing it</h2>
    </template>
    <DevportalCode :code="create" language="curl" />
    <p v-if="lang === 'es'">
      En un <code>PATCH</code>, las claves que envías se fusionan con lo que ya hay guardado, así que dos integraciones pueden tener cada una
      sus propias claves:
    </p>
    <p v-else>On <code>PATCH</code>, the keys you send are merged into what is stored, so two integrations can each keep their own keys:</p>
    <DevportalCode :code="update" language="curl" />
    <DevportalParams
      :params="[
        {
          name: tr('A key with a string', 'Una clave con una cadena'),
          type: tr('set', 'asigna'),
          description: tr('Adds the key, or replaces its value.', 'Añade la clave o sustituye su valor.'),
        },
        {
          name: tr('A key with null', 'Una clave con null'),
          type: tr('remove', 'elimina'),
          description: tr(
            'Removes that key. Keys you do not send are left alone.',
            'Elimina esa clave. Las claves que no envías se quedan como están.',
          ),
        },
        { name: 'metadata: null', type: tr('clear', 'vacía'), description: tr('Removes every key.', 'Elimina todas las claves.') },
      ]"
    />

    <template v-if="lang === 'es'">
      <h2>Límites</h2>
      <ul>
        <li>Hasta {{ METADATA_MAX_KEYS }} claves, cada una de 1 a {{ METADATA_MAX_KEY_LENGTH }} caracteres.</li>
        <li>
          Los valores son cadenas de hasta {{ METADATA_MAX_VALUE_LENGTH }} caracteres. Envía los números y los booleanos como texto: cada valor
          se devuelve exactamente como se escribió.
        </li>
        <li>Una escritura que se salta un límite se rechaza con un 400 y <code>"field": "metadata"</code>, y no cambia nada.</li>
      </ul>

      <DevportalCallout tone="warning">
        No guardes en los metadatos datos clínicos ni nada que no escribirías en un log. No van más cifrados que el resto de la
        ficha, y salen en los webhooks. Cuando una clínica anonimiza a un paciente, sus metadatos y los de sus citas se borran con todo lo
        demás.
      </DevportalCallout>

      <p>
        Un detalle de tiempos: una cita creada con metadatos los guarda justo después de la reserva, así que su webhook
        <code>appointment.created</code> llega sin ellos y el <code>appointment.updated</code> que le sigue ya los lleva. Los pacientes los
        tienen ya en <code>patient.created</code>.
      </p>

      <h2>Filtrar por metadatos</h2>
      <p>
        <code>GET /patients</code> y <code>GET /appointments</code> aceptan <code>metadata[clave]=valor</code>: coincide exactamente con el
        texto guardado en esa clave. Si pones varias claves, tienen que coincidir todas. Los operadores de filtro no se aplican aquí, y se
        combina con cualquier otro filtro.
      </p>
      <DevportalCode :code="filter" language="curl" />
      <p>
        Para buscar un registro concreto por tu propio id, sigue siendo mejor <code>external_reference</code>: es único en cada cuenta, así
        que un segundo registro con el mismo se rechaza en lugar de aparecer en la búsqueda.
      </p>
    </template>
    <template v-else>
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

      <h2>Filtering on it</h2>
      <p>
        <code>GET /patients</code> and <code>GET /appointments</code> take <code>metadata[key]=value</code>: an exact match on the string
        stored under that key. Several keys must all match. The filter operators do not apply here, and it combines with every other filter.
      </p>
      <DevportalCode :code="filter" language="curl" />
      <p>
        To look one record up by your own id, <code>external_reference</code> is still the better fit: it is unique per account, so a second
        record with the same one is refused rather than found.
      </p>
    </template>
  </DevportalPage>
</template>
