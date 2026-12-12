<script setup lang="ts">
import { API_VERSION } from '~/utils/apiContract'

definePageMeta({ layout: 'developers' })
const { lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Base URL & versioning', 'URL base y versiones'),
  tr('Where the QuiroFlow API lives and how it changes over time.', 'Dónde está la API de QuiroFlow y cómo cambia con el tiempo.'),
  'base-url',
)

const base = `https://app.quiroflow.com/api/public/${API_VERSION}`
const example = `${base}/appointments?starts_at=gte:2026-03-01T00:00:00Z`

const RESPONSE_HEADERS = computed(() => [
  {
    name: 'X-QuiroFlow-Request-Id',
    type: 'uuid',
    description: tr(
      'Unique to this request. It appears in the clinic’s usage log — quote it in any support email.',
      'Única para cada petición. Aparece en el registro de uso de la clínica: inclúyela en cualquier correo de soporte.',
    ),
  },
  {
    name: 'X-QuiroFlow-Api-Version',
    type: 'string',
    description: tr('The API version that served the request.', 'La versión de la API que ha atendido la petición.'),
  },
  { name: 'X-RateLimit-Limit', type: 'integer', description: tr('Requests allowed per window.', 'Peticiones permitidas por ventana.') },
  {
    name: 'X-RateLimit-Remaining',
    type: 'integer',
    description: tr('Requests left in the current window.', 'Peticiones que quedan en la ventana actual.'),
  },
  {
    name: 'X-RateLimit-Reset',
    type: 'integer',
    description: tr('Seconds until the window resets.', 'Segundos que faltan para que la ventana se reinicie.'),
  },
])
</script>

<template>
  <DevportalPage
    :title="tr('Base URL & versioning', 'URL base y versiones')"
    :lead="tr(
      'One base URL for every clinic, and a stated policy on what can change under it.',
      'Una sola URL base para todas las clínicas y una política clara sobre lo que puede cambiar en ella.',
    )"
  >
    <template v-if="lang === 'es'">
      <h2>URL base</h2>
      <DevportalCode :code="base" />
      <p>
        A diferencia de otras APIs de software de gestión de clínicas, aquí no hay un dominio por clínica ni una región en la URL. La clínica
        para la que actúas la decide únicamente tu token, así que la misma URL base sirve para todas las cuentas y nunca tienes que preguntar a
        una clínica cuál es la dirección de su API.
      </p>
    </template>
    <template v-else>
      <h2>Base URL</h2>
      <DevportalCode :code="base" />
      <p>
        Unlike some practice-management APIs, there is no per-clinic hostname and no region in the URL. Which clinic you're acting for is
        decided entirely by your token, so the same base URL works for every account and you never have to ask a clinic what their API
        address is.
      </p>
    </template>
    <DevportalCode :code="example" :language="tr('Example', 'Ejemplo')" />

    <template v-if="lang === 'es'">
      <h2>Versiones</h2>
      <p>
        La versión va en la ruta. La actual es <code>{{ API_VERSION }}</code>. Dentro de una versión, estos cambios pueden llegar en cualquier
        momento, así que tu cliente tiene que tolerarlos:
      </p>
      <ul>
        <li>endpoints nuevos;</li>
        <li>campos nuevos en un objeto de respuesta;</li>
        <li>campos opcionales nuevos en la petición;</li>
        <li>valores nuevos en un campo de texto que no sea un enum cerrado.</li>
      </ul>
      <p>
        En la práctica: convierte el JSON a una estructura que ignore los campos desconocidos y no des por hecho que un objeto tendrá siempre
        exactamente las claves que tiene hoy.
      </p>
      <p>Esto, en cambio, no ocurrirá dentro de una versión; llegaría como <code>v2</code>:</p>
      <ul>
        <li>eliminar o renombrar un campo;</li>
        <li>cambiar el tipo de un campo;</li>
        <li>eliminar un endpoint o cambiar lo que hace uno existente;</li>
        <li>añadir un campo obligatorio a la petición.</li>
      </ul>

      <DevportalCallout>
        Cuando llegue <code>v2</code>, <code>v1</code> seguirá funcionando. Avisaremos con al menos 12 meses de antelación antes de apagar una
        versión, por correo al email de contacto guardado en cada token que todavía la use. Esa es la razón práctica para rellenar ese campo.
      </DevportalCallout>

      <h2>Cabeceras de respuesta</h2>
    </template>
    <template v-else>
      <h2>Versioning</h2>
      <p>
        The version is in the path. <code>{{ API_VERSION }}</code> is current. Within a version these changes can happen at any time, so your
        client must tolerate them:
      </p>
      <ul>
        <li>new endpoints;</li>
        <li>new fields in a response object;</li>
        <li>new optional request fields;</li>
        <li>new values in a string field that isn't a fixed enum.</li>
      </ul>
      <p>
        In practice that means: parse JSON into a structure that ignores unknown fields, and don't assume an object has exactly the keys it
        has today.
      </p>
      <p>These will not happen inside a version — they'd ship as <code>v2</code>:</p>
      <ul>
        <li>removing or renaming a field;</li>
        <li>changing a field's type;</li>
        <li>removing an endpoint, or changing what an existing one does;</li>
        <li>adding a required request field.</li>
      </ul>

      <DevportalCallout>
        When <code>v2</code> arrives, <code>v1</code> keeps working. We'll give at least 12 months' notice before switching one off, sent to
        the contact email recorded on each token that's still calling it — which is the practical reason to fill that field in.
      </DevportalCallout>

      <h2>Response headers</h2>
    </template>
    <DevportalParams :params="RESPONSE_HEADERS" />

    <template v-if="lang === 'es'">
      <h2>Convenciones</h2>
      <ul>
        <li>
          Las <strong>fechas</strong> van siempre en UTC con formato ISO 8601, en las dos direcciones. Las respuestas escriben el desfase como
          <code>+00:00</code> (<code>2026-03-14T09:30:00+00:00</code>); en las peticiones puedes usar <code>Z</code> o un desfase.
        </li>
        <li>
          Los <strong>importes</strong> son un número entero de céntimos, en campos que terminan en <code>_cents</code>. No hay decimales:
          <code>4500</code> son 45,00 €.
        </li>
        <li>Los <strong>ids</strong> son UUID.</li>
        <li>
          El <strong>horario de apertura</strong> es la única excepción a UTC: son horas locales en la zona horaria de la clínica, que viene
          en el campo <code>timezone</code> de la clínica.
        </li>
        <li>Los campos van en <code>snake_case</code>.</li>
      </ul>
    </template>
    <template v-else>
      <h2>Conventions</h2>
      <ul>
        <li><strong>Timestamps</strong> are UTC ISO 8601 everywhere, in both directions. Responses write the offset as <code>+00:00</code> (<code>2026-03-14T09:30:00+00:00</code>); requests may use <code>Z</code> or an offset.</li>
        <li>
          <strong>Money</strong> is an integer number of cents, in fields ending <code>_cents</code>. There are no floats — <code>4500</code>
          is €45.00.
        </li>
        <li><strong>Ids</strong> are UUIDs.</li>
        <li>
          <strong>Opening hours</strong> are the one exception to UTC: they're wall-clock strings in the clinic's own timezone, which is
          returned as <code>timezone</code> on the clinic.
        </li>
        <li>Fields are <code>snake_case</code>.</li>
      </ul>
    </template>
  </DevportalPage>
</template>
