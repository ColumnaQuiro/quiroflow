<script setup lang="ts">
import { DEV_PORTAL_ORIGIN } from '~/utils/devPortal'

definePageMeta({ layout: 'developers' })
const { link, lang, tr, useDocHead } = useDevPortal()
useDocHead(
  tr('Use with AI', 'Usar con IA'),
  tr(
    'Connect the QuiroFlow API docs to Claude, Claude Code, ChatGPT, Cursor or VS Code, and read every page as Markdown.',
    'Conecta la documentación de la API de QuiroFlow a Claude, Claude Code, ChatGPT, Cursor o VS Code, y lee cada página en Markdown.',
  ),
  'ai-tools',
)

const mcpUrl = `${DEV_PORTAL_ORIGIN}/mcp`

const claudeCode = `claude mcp add --transport http quiroflow-docs ${mcpUrl}`

const cursor = `{
  "mcpServers": {
    "quiroflow-docs": {
      "url": "${mcpUrl}"
    }
  }
}`

const vscode = `{
  "servers": {
    "quiroflow-docs": {
      "type": "http",
      "url": "${mcpUrl}"
    }
  }
}`

const skill = `mkdir -p .claude/skills/quiroflow-api
curl -o .claude/skills/quiroflow-api/SKILL.md ${DEV_PORTAL_ORIGIN}/skill.md`

const markdown = `curl ${DEV_PORTAL_ORIGIN}/webhooks.md

# or ask for Markdown at the page's own address
curl -H "Accept: text/markdown" ${DEV_PORTAL_ORIGIN}/webhooks`

const MCP_TOOLS = computed(() => [
  {
    name: 'search_quiroflow_docs',
    type: 'query',
    description: tr(
      'Searches every page and returns the sections that match, with links.',
      'Busca en todas las páginas y devuelve las secciones que coinciden, con enlaces.',
    ),
  },
  {
    name: 'read_quiroflow_doc',
    type: 'page',
    description: tr('Reads one page in full, as Markdown.', 'Lee una página entera, en Markdown.'),
  },
  {
    name: 'get_quiroflow_openapi',
    type: tr('path or schema', 'path o schema'),
    description: tr(
      'Reads the OpenAPI document, whole or just one path or schema.',
      'Lee el documento OpenAPI, entero o solo una ruta o un esquema.',
    ),
  },
])
</script>

<template>
  <DevportalPage
    :title="tr('Use with AI', 'Usar con IA')"
    :lead="tr(
      'These docs are built to be read by AI tools as well as people: as an MCP server, as a skill file, and as plain Markdown.',
      'Esta documentación está pensada para que la lean tanto las personas como las herramientas de IA: como servidor MCP, como archivo de skill y como Markdown sin más.',
    )"
  >
    <template v-if="lang === 'es'">
      <p>
        Un asistente que responde a partir de estas páginas acierta en los detalles que, si no, se inventaría: importes en céntimos, fechas en
        UTC, qué permiso necesita cada endpoint y qué filtros acepta de verdad la API. Todo lo que hay en esta página lee
        <strong>solo la documentación</strong>: nada de esto puede ver una clínica, un token ni ningún dato de pacientes.
      </p>

      <h2>Servidor MCP</h2>
      <p>
        La documentación es un servidor Model Context Protocol en <code>{{ mcpUrl }}</code>, sin inicio de sesión. Le da a un asistente tres
        herramientas:
      </p>
    </template>
    <template v-else>
      <p>
        An assistant that answers from these pages gets the details right that it would otherwise guess: money in cents, UTC timestamps, which
        scope an endpoint needs, and the filters the API actually accepts. Everything on this page reads <strong>documentation only</strong> — none of
        it can see a clinic, a token or any patient data.
      </p>

      <h2>MCP server</h2>
      <p>
        The documentation is a Model Context Protocol server at <code>{{ mcpUrl }}</code>, with no sign-in. It gives an assistant three tools:
      </p>
    </template>
    <DevportalParams :params="MCP_TOOLS" />
    <p v-if="lang === 'es'">
      Las herramientas de búsqueda y de lectura aceptan un argumento opcional <code>language: "es"</code> para trabajar con las páginas en
      español.
    </p>

    <h3>Claude Code</h3>
    <DevportalCode :code="claudeCode" language="bash" />

    <template v-if="lang === 'es'">
      <h3>Claude y Claude Desktop</h3>
      <p>
        En <strong>Configuración → Conectores</strong>, elige <strong>Añadir conector personalizado</strong>, llámalo
        <em>QuiroFlow API docs</em> y pon la URL de arriba. En un plan Team o Enterprise, un propietario lo añade una vez para todo el equipo.
      </p>

      <h3>Cursor</h3>
      <p>Añádelo a <code>.cursor/mcp.json</code> en tu proyecto, o a <code>~/.cursor/mcp.json</code> para todos tus proyectos:</p>
    </template>
    <template v-else>
      <h3>Claude and Claude Desktop</h3>
      <p>
        In <strong>Settings → Connectors</strong>, choose <strong>Add custom connector</strong>, name it <em>QuiroFlow API docs</em> and give it the
        URL above. On a Team or Enterprise plan an owner adds it once for everyone.
      </p>

      <h3>Cursor</h3>
      <p>Add it to <code>.cursor/mcp.json</code> in your project, or to <code>~/.cursor/mcp.json</code> for every project:</p>
    </template>
    <DevportalCode :code="cursor" language="json" />

    <h3>VS Code</h3>
    <p v-if="lang === 'es'">
      Añádelo a <code>.vscode/mcp.json</code> y arráncalo desde el propio archivo o con <strong>MCP: List Servers</strong>:
    </p>
    <p v-else>Add it to <code>.vscode/mcp.json</code>, then start it from the file or from <strong>MCP: List Servers</strong>:</p>
    <DevportalCode :code="vscode" language="json" />

    <template v-if="lang === 'es'">
      <h3>ChatGPT y otros clientes</h3>
      <p>
        Cualquier cliente que hable MCP sobre Streamable HTTP puede usar la misma URL. En ChatGPT, eso significa añadirlo como conector
        personalizado en el modo desarrollador.
      </p>

      <h2>Archivo de skill</h2>
      <p>
        <a :href="`${DEV_PORTAL_ORIGIN}/skill.md`">skill.md</a> es una página con las reglas en las que un agente se equivoca más a menudo: URL
        base, permisos, céntimos, UTC, paginación, reintentos y firmas de webhooks. Está escrita para un agente de código, no para una persona.
        En Claude Code, guárdala como skill del proyecto y se usará siempre que el trabajo toque la API de QuiroFlow:
      </p>
    </template>
    <template v-else>
      <h3>ChatGPT and other clients</h3>
      <p>
        Any client that speaks MCP over Streamable HTTP can use the same URL. In ChatGPT that means adding it as a custom connector in developer
        mode.
      </p>

      <h2>Skill file</h2>
      <p>
        <a :href="`${DEV_PORTAL_ORIGIN}/skill.md`">skill.md</a> is one page of the rules an agent most often gets wrong — base URL, scopes, cents,
        UTC, pagination, retries, webhook signatures — written for a coding agent rather than a person. In Claude Code, save it as a project skill
        and it is used whenever the work touches the QuiroFlow API:
      </p>
    </template>
    <DevportalCode :code="skill" language="bash" />

    <template v-if="lang === 'es'">
      <h2>Markdown y llms.txt</h2>
      <p>Cada página está también en Markdown, que es lo que conviene pegar en un chat o pasar a una herramienta que lee URLs:</p>
      <ul>
        <li>añade <code>.md</code> a la dirección de la página, o envía <code>Accept: text/markdown</code>;</li>
        <li>
          <a :href="`${DEV_PORTAL_ORIGIN}/llms.txt`">llms.txt</a> lista todas las páginas con una línea sobre lo que cubre cada una, según la
          convención <a href="https://llmstxt.org" target="_blank" rel="noopener">llms.txt</a>;
        </li>
        <li><a :href="`${DEV_PORTAL_ORIGIN}/llms-full.txt`">llms-full.txt</a> es el sitio entero en un solo archivo;</li>
        <li>el botón <strong>Copiar página</strong>, arriba en cada página, la copia en Markdown o la abre en Claude o ChatGPT.</li>
      </ul>
      <p>
        Las páginas en español están en <code>/es/&lt;slug&gt;.md</code>, su índice en
        <a :href="`${DEV_PORTAL_ORIGIN}/es/llms.txt`">/es/llms.txt</a> y todas juntas en
        <a :href="`${DEV_PORTAL_ORIGIN}/es/llms-full.txt`">/es/llms-full.txt</a>.
      </p>
    </template>
    <template v-else>
      <h2>Markdown and llms.txt</h2>
      <p>Every page is also plain Markdown, which is what to paste into a chat or feed to a tool that reads URLs:</p>
      <ul>
        <li>add <code>.md</code> to a page's address, or send <code>Accept: text/markdown</code>;</li>
        <li>
          <a :href="`${DEV_PORTAL_ORIGIN}/llms.txt`">llms.txt</a> lists every page with a line on what it covers, following the
          <a href="https://llmstxt.org" target="_blank" rel="noopener">llms.txt</a> convention;
        </li>
        <li><a :href="`${DEV_PORTAL_ORIGIN}/llms-full.txt`">llms-full.txt</a> is the whole site in one file;</li>
        <li>the <strong>Copy page</strong> button at the top of every page copies it as Markdown, or opens it in Claude or ChatGPT.</li>
      </ul>
    </template>
    <DevportalCode :code="markdown" language="bash" />

    <template v-if="lang === 'es'">
      <h2>Lo que no puede hacer</h2>
      <p>
        Estas herramientas leen la documentación y el documento OpenAPI. No pueden llamar a la API por ti: para leer o cambiar los datos de una
        clínica, tu código llama a la API con un token que ha creado la clínica, como se explica en
        <NuxtLink :to="link('authentication')">Autenticación</NuxtLink>. No pongas ese token en prompts ni en conversaciones: un asistente que
        escribe tu integración necesita la documentación, no la clave.
      </p>
    </template>
    <template v-else>
      <h2>What it cannot do</h2>
      <p>
        These tools read the documentation and the OpenAPI document. They cannot call the API for you: to read or change a clinic's data, your
        code calls the API with a token the clinic created, as described in <NuxtLink :to="link('authentication')">Authentication</NuxtLink>. Keep
        that token out of prompts and chat logs; an assistant writing your integration needs the docs, not the key.
      </p>
    </template>
  </DevportalPage>
</template>
