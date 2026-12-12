<script setup lang="ts">
// The clinic MCP server (server/api/mcp.ts): connecting Claude, ChatGPT or
// another assistant to a clinic's own QuiroFlow, as somebody on its team.
// Not the docs MCP server, which is ai-tools.vue.
definePageMeta({ layout: 'developers' })
const { link, useDocHead } = useDevPortal()
useDocHead(
  'Connect an AI assistant',
  "Connect Claude, ChatGPT, Cursor or any MCP client to your clinic's QuiroFlow: it reads patients, appointments and free times as you, with your role.",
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
</script>

<template>
  <DevportalPage
    title="Connect an AI assistant"
    lead="QuiroFlow is an MCP server. Connect Claude, ChatGPT, Cursor or another assistant, sign in, and it can look things up in your clinic for you: who is booked tomorrow, when there is a free hour for a first visit, a patient's phone number."
  >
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
    <DevportalParams
      :params="[
        { name: 'get_clinic_overview', type: 'tool', description: 'Who it is connected as, today\'s date at the clinic, and the ids of its locations, practitioners and appointment types.' },
        { name: 'search_patients', type: 'tool', description: 'Finds patients by name, email or phone number.' },
        { name: 'get_patient', type: 'tool', description: 'One patient\'s details with their next and most recent appointments. Recorded in the clinic\'s access log, as opening a record in the app is.' },
        { name: 'list_appointments', type: 'tool', description: 'The appointments between two dates, for the clinic or for one practitioner, location or patient.' },
        { name: 'find_free_slots', type: 'tool', description: 'Times an appointment type can be booked, with the same rules as the clinic\'s own online booking. It does not book.' },
      ]"
    />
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

    <h2>For developers</h2>
    <p>
      The server follows the MCP authorization spec: an unauthenticated request gets a <code>401</code> whose <code>WWW-Authenticate</code> header
      points to <code>/.well-known/oauth-protected-resource/api/mcp</code> (RFC 9728), which names QuiroFlow's OAuth 2.1 authorization server.
      Clients register themselves (dynamic client registration), use PKCE, and receive a short-lived access token with a refresh token. It is
      Streamable HTTP without sessions: every <code>POST</code> gets one JSON response. To build an integration of your own, use the
      <NuxtLink :to="link('introduction')">REST API</NuxtLink> with a token instead.
    </p>
  </DevportalPage>
</template>
