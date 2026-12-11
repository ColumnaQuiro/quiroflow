<script setup lang="ts">
import { DEV_PORTAL_ORIGIN } from '~/utils/devPortal'

definePageMeta({ layout: 'developers' })
const { link, useDocHead } = useDevPortal()
useDocHead('Use with AI', 'Connect the QuiroFlow API docs to Claude, Claude Code, ChatGPT, Cursor or VS Code, and read every page as Markdown.', 'ai-tools')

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
</script>

<template>
  <DevportalPage
    title="Use with AI"
    lead="These docs are built to be read by AI tools as well as people: as an MCP server, as a skill file, and as plain Markdown."
  >
    <p>
      An assistant that answers from these pages gets the details right that it would otherwise guess: money in cents, UTC timestamps, which
      scope an endpoint needs, and the filters the API actually accepts. Everything on this page reads <strong>documentation only</strong> — none of
      it can see a clinic, a token or any patient data.
    </p>

    <h2>MCP server</h2>
    <p>
      The documentation is a Model Context Protocol server at <code>{{ mcpUrl }}</code>, with no sign-in. It gives an assistant three tools:
    </p>
    <DevportalParams
      :params="[
        { name: 'search_quiroflow_docs', type: 'query', description: 'Searches every page and returns the sections that match, with links.' },
        { name: 'read_quiroflow_doc', type: 'page', description: 'Reads one page in full, as Markdown.' },
        { name: 'get_quiroflow_openapi', type: 'path or schema', description: 'Reads the OpenAPI document, whole or just one path or schema.' },
      ]"
    />

    <h3>Claude Code</h3>
    <DevportalCode :code="claudeCode" language="bash" />

    <h3>Claude and Claude Desktop</h3>
    <p>
      In <strong>Settings → Connectors</strong>, choose <strong>Add custom connector</strong>, name it <em>QuiroFlow API docs</em> and give it the
      URL above. On a Team or Enterprise plan an owner adds it once for everyone.
    </p>

    <h3>Cursor</h3>
    <p>Add it to <code>.cursor/mcp.json</code> in your project, or to <code>~/.cursor/mcp.json</code> for every project:</p>
    <DevportalCode :code="cursor" language="json" />

    <h3>VS Code</h3>
    <p>Add it to <code>.vscode/mcp.json</code>, then start it from the file or from <strong>MCP: List Servers</strong>:</p>
    <DevportalCode :code="vscode" language="json" />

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
    <DevportalCode :code="skill" language="bash" />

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
    <DevportalCode :code="markdown" language="bash" />

    <h2>What it cannot do</h2>
    <p>
      These tools read the documentation and the OpenAPI document. They cannot call the API for you: to read or change a clinic's data, your
      code calls the API with a token the clinic created, as described in <NuxtLink :to="link('authentication')">Authentication</NuxtLink>. Keep
      that token out of prompts and chat logs; an assistant writing your integration needs the docs, not the key.
    </p>
  </DevportalPage>
</template>
