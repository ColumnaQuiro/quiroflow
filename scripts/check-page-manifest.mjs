#!/usr/bin/env node
// Fails if a page is missing from the client build manifest. Run after a build.
//
// The server decides what to modulepreload by looking each rendered
// component's source path up in the build's client.manifest.mjs. A page
// with no key there gets a modulepreload for the entry alone, and its own code
// is fetched only once the entry has run -- a round trip on every full load,
// with nothing failing and nothing on screen to say so. A lazily loaded child
// sharing modules with its page is what takes the key away (see
// pageChunkFacade in nuxt.config.ts); the booking page (#978) and the patient
// record both shipped like that.

import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
// Nuxt 4 builds into node_modules/.cache/nuxt/.nuxt whenever .nuxt already
// exists -- which it does after `npm ci`, whose postinstall runs `nuxt
// prepare` -- so the generated types and the build no longer overwrite each
// other. Into .nuxt only when it did not. The newer of the two is this build.
const manifestFile = ['node_modules/.cache/nuxt/.nuxt', '.nuxt']
  .map((dir) => join(root, dir, 'dist/server/client.manifest.mjs'))
  .filter((file) => existsSync(file))
  .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
if (!manifestFile) {
  console.error('No client manifest in node_modules/.cache/nuxt/.nuxt/dist/server or .nuxt/dist/server: run the build first.')
  process.exit(1)
}
const { default: manifest } = await import(pathToFileURL(manifestFile).href)

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return walk(full)
    return entry.name.endsWith('.vue') ? [relative(root, full)] : []
  })
}

const pages = walk(join(root, 'pages'))
const missing = pages.filter((page) => !manifest[page])
if (missing.length) {
  console.error(`${missing.length} page(s) have no key in the client manifest, so the server cannot preload their code:`)
  for (const page of missing) console.error(`  ${page}`)
  process.exit(1)
}
// A language's catalog is 400 KB that only its readers need. Marked for
// prefetch, every server-rendered page has everyone download all of them
// ('build:manifest' in nuxt.config.ts takes the mark off).
const catalogs = Object.entries(manifest).filter(([key, chunk]) => /i18n\/\w+\.json$/.test(chunk.src ?? key))
const prefetched = catalogs.filter(([, chunk]) => chunk.prefetch)
if (!catalogs.length || prefetched.length) {
  console.error(catalogs.length ? 'Language catalogs prefetched by every page:' : 'No language catalog found in the client manifest: has i18n/*.json moved?')
  for (const [key] of prefetched) console.error(`  ${key}`)
  process.exit(1)
}
console.log(`All ${pages.length} pages are in the client manifest.`)
