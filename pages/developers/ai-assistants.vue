<script setup lang="ts">
// The clinic MCP server (server/api/mcp.ts): connecting Claude, ChatGPT or
// another assistant to a clinic's own QuiroFlow, as somebody on its team.
// Not the docs MCP server, which is ai-tools.vue.
definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Connect an AI assistant', 'Conectar un asistente de IA'),
  tr(
    "Connect Claude, ChatGPT, Cursor or any MCP client to your clinic's QuiroFlow: it reads patients, appointments and free times as you, with your role.",
    'Conecta Claude, ChatGPT, Cursor o cualquier cliente MCP al QuiroFlow de tu clínica: lee pacientes, citas y huecos libres como tú, con tu rol.',
  ),
  'ai-assistants',
)

const mcpUrl = 'https://app.quiroflow.com/api/mcp'

const claudeCode = `claude mcp add --transport http quiroflow ${mcpUrl}`

const cursor = `{
  "mcpServers": {
    "quiroflow": {
      "url": "${mcpUrl}"
    }
  }
}`

const vscode = `{
  "servers": {
    "quiroflow": {
      "type": "http",
      "url": "${mcpUrl}"
    }
  }
}`

const tools = [
  {
    name: 'get_clinic_overview',
    type: 'tool',
    description: tr(
      'Who it is connected as, today\'s date at the clinic, and the ids of its locations, practitioners and appointment types.',
      'Como quién está conectado, la fecha de hoy en la clínica y los ids de sus centros, profesionales y tipos de cita.',
    ),
  },
  {
    name: 'search_patients',
    type: 'tool',
    description: tr('Finds patients by name, email or phone number.', 'Busca pacientes por nombre, email o teléfono.'),
  },
  {
    name: 'get_patient',
    type: 'tool',
    description: tr(
      'One patient\'s details with their next and most recent appointments. Recorded in the clinic\'s access log, as opening a record in the app is.',
      'La ficha de un paciente con sus próximas citas y las más recientes. Queda en el registro de accesos de la clínica, igual que abrir una ficha en la app.',
    ),
  },
  {
    name: 'list_appointments',
    type: 'tool',
    description: tr(
      'The appointments between two dates, for the clinic or for one practitioner, location or patient.',
      'Las citas entre dos fechas, de toda la clínica o de un profesional, centro o paciente.',
    ),
  },
  {
    name: 'find_free_slots',
    type: 'tool',
    description: tr(
      'Times an appointment type can be booked, with the same rules as the clinic\'s own online booking. It does not book.',
      'Las horas en que se puede reservar un tipo de cita, con las mismas reglas que la reserva online de la clínica. No reserva.',
    ),
  },
]
</script>

<template>
  <DevportalPage
    :title="tr('Connect an AI assistant', 'Conectar un asistente de IA')"
    :lead="tr(
      'QuiroFlow is an MCP server. Connect Claude, ChatGPT, Cursor or another assistant, sign in, and it can look things up in your clinic for you: who is booked tomorrow, when there is a free hour for a first visit, a patient\'s phone number.',
      'QuiroFlow es un servidor MCP. Conecta Claude, ChatGPT, Cursor u otro asistente, inicia sesión y podrá consultar cosas de tu clínica por ti: quién tiene cita mañana, cuándo hay una hora libre para una primera visita o el teléfono de un paciente.',
    )"
  >
    <template v-if="lang === 'es'">
      <p>
        El asistente trabaja <strong>como tú</strong>. Ve exactamente lo que tu rol ve en QuiroFlow (si tu rol solo muestra tu propia agenda, eso
        es todo lo que ve) y <strong>no puede cambiar nada</strong>: ni reservar, ni mover, ni cancelar, ni editar. Las notas clínicas, los
        documentos, los pagos y los mensajes quedan fuera.
      </p>
      <p>
        No es lo mismo que <NuxtLink :to="link('ai-tools')">Usar con IA</NuxtLink>, que conecta un asistente a esta documentación. Aquel lee la
        documentación; este lee tu clínica.
      </p>

      <h2>Antes de empezar</h2>
      <ul>
        <li>
          Los propietarios pueden conectar uno directamente. Para cualquier otra persona, un propietario activa
          <strong>Conectar asistentes de IA</strong> para su rol en <strong>Ajustes → Roles</strong>.
        </li>
        <li>
          Los datos de los pacientes son datos de salud. Conecta un asistente con el que tu clínica pueda compartirlos: con el RGPD, eso suele
          significar un plan de empresa cuyo proveedor no entrene con tus conversaciones y haya firmado un contrato de encargado del
          tratamiento.
        </li>
      </ul>

      <h2>Conéctalo</h2>
      <p>La dirección del servidor es:</p>
      <DevportalCode :code="mcpUrl" language="text" />
      <p>
        Añádela a tu asistente como se explica abajo. La primera vez que se use, el asistente abre QuiroFlow en tu navegador: inicia sesión (con tu
        código de verificación en dos pasos, si lo usas), comprueba qué asistente lo pide y elige <strong>Permitir</strong>. No hay ninguna clave
        que copiar ni pegar.
      </p>

      <h3>Claude y Claude Desktop</h3>
      <p>
        En <strong>Settings → Connectors</strong>, elige <strong>Add custom connector</strong>, llámalo <em>QuiroFlow</em>, pon la dirección de
        arriba y pulsa <strong>Connect</strong>. En un plan Team o Enterprise, un propietario lo añade una vez y cada persona lo conecta con su
        propio usuario.
      </p>

      <h3>Claude Code</h3>
      <DevportalCode :code="claudeCode" language="bash" />
      <p>Después ejecuta <code>/mcp</code> y elige <strong>Authenticate</strong> junto a <code>quiroflow</code>.</p>

      <h3>Cursor</h3>
      <p>Añádelo a <code>~/.cursor/mcp.json</code> y después elige <strong>Connect</strong> en los ajustes de MCP de Cursor:</p>
      <DevportalCode :code="cursor" language="json" />

      <h3>VS Code</h3>
      <p>Añádelo a <code>.vscode/mcp.json</code> y arráncalo desde el propio archivo o desde <strong>MCP: List Servers</strong>:</p>
      <DevportalCode :code="vscode" language="json" />

      <h3>ChatGPT y otros clientes</h3>
      <p>
        Cualquier cliente que hable MCP por Streamable HTTP con inicio de sesión OAuth puede usar la misma dirección. En ChatGPT, añádelo como
        conector personalizado en el modo desarrollador.
      </p>

      <h2>Qué puede hacer</h2>
      <DevportalParams :params="tools" />
      <p>Las horas van en el reloj de la clínica. Prueba a preguntar:</p>
      <ul>
        <li>«¿A quién veo mañana por la mañana, y cuáles son primeras visitas?»</li>
        <li>«Búscame una hora libre para un ajuste con cualquier profesional la semana que viene.»</li>
        <li>«¿Cuál es el teléfono de la paciente que se apellida …, y cuándo tiene su próxima cita?»</li>
      </ul>

      <h2>Desconectar, y qué queda registrado</h2>
      <p>
        Cada persona ve los asistentes que ha conectado en <strong>Ajustes de la cuenta → Asistentes de IA</strong>, y
        <strong>Desconectar</strong> corta uno al momento. Si se quita <strong>Conectar asistentes de IA</strong> a un rol, o una persona deja el
        equipo, sus asistentes dejan de funcionar en la siguiente pregunta.
      </p>
      <p>
        Cada ficha de paciente que abre un asistente queda en <strong>Ajustes → Registro de actividad</strong> a nombre de quien lo conectó,
        marcada como asistente de IA. Si tu clínica exige la verificación en dos pasos, un asistente solo se acepta si se aprobó con el código.
      </p>

      <h2>Si algo no funciona</h2>
      <ul>
        <li>
          <strong>«Tu rol en QuiroFlow no permite conectar asistentes de IA».</strong> Un propietario tiene que activar
          <strong>Conectar asistentes de IA</strong> para tu rol en <strong>Ajustes → Roles</strong>. Después vuelve a preguntar; no hace falta
          conectarlo de nuevo.
        </li>
        <li>
          <strong>«Esta conexión ha terminado» o «La verificación en dos pasos se aplica ahora a esta cuenta».</strong> Se desconectó el asistente o
          tu clínica empezó a exigir el código. Desconéctalo y vuelve a conectarlo en tu asistente, y apruébalo con tu código.
        </li>
        <li>
          <strong>«Esta cuenta no está en el equipo de una clínica de QuiroFlow».</strong> Iniciaste sesión con una cuenta que no es del personal,
          como la de paciente de la app. Desconéctalo y vuelve a conectarlo con tu usuario de la clínica.
        </li>
        <li>
          <strong>No encuentra una cita o un paciente que sí está.</strong> El asistente ve lo mismo que tu rol: si tu rol solo muestra tu propia
          agenda, no verá la de los demás. Pídele también que use la fecha de la clínica, que le da <code>get_clinic_overview</code>.
        </li>
        <li>
          <strong>Le pides reservar, mover o cancelar.</strong> No puede: el conector solo lee. Puede buscarte la hora libre con
          <code>find_free_slots</code> para que la reserves tú en QuiroFlow.
        </li>
      </ul>

      <h2>Privacidad y soporte</h2>
      <p>
        Lo que el asistente lee se envía al proveedor del asistente, que elige tu clínica. QuiroFlow no recibe ni guarda la conversación: de cada
        petición solo registra quién la hizo, con qué asistente, qué herramienta y si funcionó. Los detalles están en la
        <a href="https://app.quiroflow.com/legal/privacy#ai-assistants">política de privacidad</a>. Para cualquier duda o problema, escríbenos a
        <a href="mailto:hola@quiroflow.com">hola@quiroflow.com</a>.
      </p>

      <h2>Para desarrolladores</h2>
      <p>
        El servidor sigue la especificación de autorización de MCP: una petición sin autenticar recibe un <code>401</code> cuya cabecera
        <code>WWW-Authenticate</code> apunta a <code>/.well-known/oauth-protected-resource/api/mcp</code> (RFC 9728), que indica el servidor de
        autorización OAuth 2.1 de QuiroFlow. Los clientes se registran solos (registro dinámico de clientes), usan PKCE y reciben un token de
        acceso de corta duración con un token de refresco. Es Streamable HTTP sin sesiones: cada <code>POST</code> recibe una respuesta JSON.
        Para construir tu propia integración, usa la <NuxtLink :to="link('introduction')">API REST</NuxtLink> con un token.
      </p>
    </template>
    <template v-else>
      <p>
        The assistant works <strong>as you</strong>. It sees exactly what your role sees in QuiroFlow — if your role shows only your own calendar,
        that is all it sees — and it <strong>cannot change anything</strong>: no booking, moving, cancelling or editing. Clinical notes, documents,
        payments and messages are not part of it.
      </p>
      <p>
        This is different from <NuxtLink :to="link('ai-tools')">Use with AI</NuxtLink>, which connects an assistant to these docs. That one reads
        documentation; this one reads your clinic.
      </p>

      <h2>Before you start</h2>
      <ul>
        <li>
          Owners can connect one straight away. For anyone else, an owner turns on <strong>Connect AI assistants</strong> for their role in
          <strong>Settings → Roles</strong>.
        </li>
        <li>
          Patient details are health data. Connect an assistant your clinic is allowed to share them with — under the GDPR that usually means a
          business or enterprise plan whose provider does not train on your conversations and has signed a data processing agreement.
        </li>
      </ul>

      <h2>Connect it</h2>
      <p>The server's address is:</p>
      <DevportalCode :code="mcpUrl" language="text" />
      <p>
        Add it to your assistant as below. The first time it is used, the assistant opens QuiroFlow in your browser: sign in (with your two-factor
        code, if you use one), check which assistant is asking, and choose <strong>Allow</strong>. There is no key to copy or paste.
      </p>

      <h3>Claude and Claude Desktop</h3>
      <p>
        In <strong>Settings → Connectors</strong>, choose <strong>Add custom connector</strong>, name it <em>QuiroFlow</em> and give it the address
        above, then <strong>Connect</strong>. On a Team or Enterprise plan an owner adds it once and each person connects it with their own login.
      </p>

      <h3>Claude Code</h3>
      <DevportalCode :code="claudeCode" language="bash" />
      <p>Then run <code>/mcp</code> and choose <strong>Authenticate</strong> next to <code>quiroflow</code>.</p>

      <h3>Cursor</h3>
      <p>Add it to <code>~/.cursor/mcp.json</code>, then choose <strong>Connect</strong> in Cursor's MCP settings:</p>
      <DevportalCode :code="cursor" language="json" />

      <h3>VS Code</h3>
      <p>Add it to <code>.vscode/mcp.json</code>, then start it from the file or from <strong>MCP: List Servers</strong>:</p>
      <DevportalCode :code="vscode" language="json" />

      <h3>ChatGPT and other clients</h3>
      <p>
        Any client that speaks MCP over Streamable HTTP with OAuth sign-in can use the same address. In ChatGPT, add it as a custom connector in
        developer mode.
      </p>

      <h2>What it can do</h2>
      <DevportalParams :params="tools" />
      <p>Times are on the clinic's own clock. Try asking:</p>
      <ul>
        <li>“Who do I see tomorrow morning, and which of them are first visits?”</li>
        <li>“Find me a free hour for an adjustment with any practitioner next week.”</li>
        <li>“What's the phone number of the patient whose surname is …, and when is she next booked?”</li>
      </ul>

      <h2>Disconnecting, and what is recorded</h2>
      <p>
        Each person sees the assistants they have connected in <strong>Account settings → AI assistants</strong>, and <strong>Disconnect</strong>
        ends one at once. Taking <strong>Connect AI assistants</strong> away from a role, or a person leaving the team, cuts off their assistants on
        the next thing they ask.
      </p>
      <p>
        Every patient record an assistant opens is in <strong>Settings → Activity log</strong> under the person who connected it, marked as an AI
        assistant. If your clinic requires two-factor login, an assistant is only accepted when it was approved with the code.
      </p>

      <h2>If something doesn't work</h2>
      <ul>
        <li>
          <strong>“Your role in QuiroFlow does not allow connecting AI assistants.”</strong> An owner turns on <strong>Connect AI assistants</strong>
          for your role in <strong>Settings → Roles</strong>. Then ask again; there is no need to reconnect.
        </li>
        <li>
          <strong>“This connection has ended” or “Two-factor login now applies to this account.”</strong> The assistant was disconnected, or your
          clinic started requiring the code. Disconnect and reconnect it in your assistant, and approve it with your code.
        </li>
        <li>
          <strong>“This account is not on the team of a QuiroFlow clinic.”</strong> You signed in with an account that is not staff, such as a
          patient login from the app. Disconnect and reconnect it with your clinic login.
        </li>
        <li>
          <strong>It can't find an appointment or a patient that is there.</strong> The assistant sees what your role sees: if your role shows only
          your own calendar, it won't see anyone else's. Ask it to use the clinic's date, which <code>get_clinic_overview</code> gives it.
        </li>
        <li>
          <strong>You ask it to book, move or cancel.</strong> It can't: the connector only reads. It can find the free time with
          <code>find_free_slots</code> so you can book it in QuiroFlow.
        </li>
      </ul>

      <h2>Privacy and support</h2>
      <p>
        What the assistant reads is sent to the assistant's provider, which your clinic chooses. QuiroFlow does not receive or keep the
        conversation: for each request it records only who made it, through which assistant, which tool and whether it worked. The details are in
        the <a href="https://app.quiroflow.com/legal/privacy#ai-assistants">privacy policy</a>. For any question or problem, email
        <a href="mailto:hola@quiroflow.com">hola@quiroflow.com</a>.
      </p>

      <h2>For developers</h2>
      <p>
        The server follows the MCP authorization spec: an unauthenticated request gets a <code>401</code> whose <code>WWW-Authenticate</code> header
        points to <code>/.well-known/oauth-protected-resource/api/mcp</code> (RFC 9728), which names QuiroFlow's OAuth 2.1 authorization server.
        Clients register themselves (dynamic client registration), use PKCE, and receive a short-lived access token with a refresh token. It is
        Streamable HTTP without sessions: every <code>POST</code> gets one JSON response. To build an integration of your own, use the
        <NuxtLink :to="link('introduction')">REST API</NuxtLink> with a token instead.
      </p>
    </template>
  </DevportalPage>
</template>
