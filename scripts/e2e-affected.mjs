#!/usr/bin/env node
// Which browser specs a pull request can reach. The merge queue runs all of
// them whatever this says; a pull request runs these.
//
//   node scripts/e2e-affected.mjs --base <ref> --touches <dir> [--why]
//
// Prints { all, specs, api, reasons }: run everything or these specs, and
// whether to run the API tests (tests/api).
//
// A shared piece of the interface (a button, a dialog, the menu) reaches nearly
// all of them. For that one a pull request runs a couple of specs per screen,
// and every spec that names something the piece itself draws.
//
// Two halves meet at the page and at the server route:
//
//   - what each spec touches: the pages it opened and the routes it called,
//     written down by the last full pass (tests/playwright/compat/touches.ts);
//   - what each page and route is made of: every file it reaches through
//     imports, component tags and auto-imported names, read from the source.
//
// Whenever it cannot tell, it runs more: a file it does not know, a spec that
// was not in the last pass, a migration, a dependency -- all mean everything,
// or that spec. Names are matched as words, so a chance match also only adds.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { root, specsOnDisk } from './e2e-shard.mjs'

/** Reach every spec: what they all run on, or what the graph cannot follow. */
const EVERYTHING = [
  /^supabase\//,
  /^(package(-lock)?\.json|\.npmrc|\.nvmrc|nuxt\.config\.ts|tsconfig\.json|tailwind\.[\w.]+|playwright\.config\.ts)$/,
  /^(assets|public|patches)\//,
  /^server\/(plugins|requestMiddleware|middleware)\//,
  /^tests\/playwright\/(?!timings\.json)/,
  /^cypress\/support\/(commands|e2e)\.ts$/,
  /^cypress\/support\/tasks\//,
  /^cypress\/fixtures\//,
  /^scripts\/(e2e-(shard|shard-run|affected|plan)\.\w+|ci-supabase\.sh|with-node\.sh)$/,
  /^\.github\/(workflows\/e2e(-app)?\.yml|actions\/(e2e-machine|supabase-cache)\/|e2e\.env)/,
]
/** Reach none: not in the app the specs run against. */
const NOTHING = [
  /\.md$/,
  /^(docs|mobile|infra|marketing|scripts|\.github|\.husky|\.claude|\.impeccable|\.vscode)\//,
  /^tests\/(unit|evals)\//,
  /^tests\/playwright\/timings\.json$/,
  /^cypress\/e2e-timings\.json$/,
  /^(\.gitignore|\.dockerignore|\.env\.example|Dockerfile|netlify\.toml|eslint\.config\.mjs|cypress\.config\.ts|vitest(\.evals)?\.config\.ts|sentry\.(client|server)\.config\.ts)$/,
]

/** Looks, not logic: a composable or a helper as shared as these still runs all it reaches. */
const INTERFACE = /^(components|layouts)\/.*\.vue$/
/** Shared: reaches more than this part of the specs. */
const SHARED_FROM = 0.25
const SPECS_PER_PAGE = 2

const SOURCE = /^(app\.vue|error\.vue|(components|composables|utils|stores|pages|layouts|middleware|plugins|server|types|cypress|tests\/api)\/.*\.(vue|ts|mjs|js|json))$/
/** Portuguese and German only: English and Spanish are in the source. */
const CATALOG = /^i18n\/\w+\.json$/

// --- What each file is made of ----------------------------------------------

const withoutComments = (text) => text
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/^\s*\/\*[\s\S]*?\*\//gm, '')
  .replace(/^\s*\/\/.*$/gm, '')

/** components/calendar/list/Row.vue is CalendarListRow; a repeated prefix is said once. */
export function componentName(file) {
  const pascal = (s) => s.split(/[-_.\s]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join('')
  const words = (s) => pascal(s).match(/[A-Z]+(?![a-z])|[A-Z]?[a-z0-9]+|[A-Z]/g) ?? []
  const parts = file.replace(/^components\//, '').replace(/\.(client|server|global)?\.?vue$/, '').split('/')
  const name = parts.pop()
  const folders = parts.flatMap(words)
  const own = name === 'index' ? [] : words(name)
  // The longest tail of the folders that the name already starts with.
  let keep = folders.length
  for (let i = 0; i < folders.length; i++) {
    const tail = folders.slice(i)
    if (tail.every((w, j) => w.toLowerCase() === own[j]?.toLowerCase())) { keep = i; break }
  }
  return [...folders.slice(0, keep), ...own].join('')
}

function exportsOf(file, text) {
  const names = [...text.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|var|class|enum)\s+(\w+)/gm)].map((m) => m[1])
  for (const [, list] of text.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    names.push(...list.split(',').map((n) => n.trim()).filter((n) => n && !n.startsWith('type ')).map((n) => n.split(/\s+as\s+/).pop()))
  }
  if (/^export default/m.test(text)) names.push(file.split('/').pop().replace(/\.\w+$/, ''))
  return names
}

/** Every file of the app, and the files each one uses directly. */
export function readGraph(files, read) {
  const texts = new Map(files.filter((f) => SOURCE.test(f)).map((f) => [f, f.endsWith('.json') ? '' : withoutComments(read(f))]))
  const components = new Map()
  const app = new Map()
  const server = new Map()
  const add = (map, name, file) => map.set(name, [...(map.get(name) ?? []), file])
  for (const [file, text] of texts) {
    if (/^components\/.*\.vue$/.test(file)) add(components, componentName(file), file)
    else if (/^(composables|utils|stores)\/[^/]+(\/index)?\.ts$/.test(file)) for (const name of exportsOf(file, text)) add(app, name, file)
    else if (/^server\/utils\//.test(file)) for (const name of exportsOf(file, text)) add(server, name, file)
  }

  const resolveImport = (from, target) => {
    let path
    if (/^(~~|@@|~|@)\//.test(target)) path = target.replace(/^(~~|@@|~|@)\//, '')
    else if (target.startsWith('.')) path = normalize(join(dirname(from), target))
    else return null
    return [path, `${path}.ts`, `${path}.vue`, `${path}.mjs`, `${path}.js`, `${path}/index.ts`].find((p) => texts.has(p)) ?? null
  }

  const uses = new Map()
  for (const [file, text] of texts) {
    const found = new Set()
    for (const [, clause, target] of text.matchAll(/(?:^|[;\n>])\s*(?:import|export)\s+([^'"`;]*?from\s*)?['"]([^'"]+)['"]/g)) {
      if (/^type\s/.test(clause ?? '')) continue
      // import { type A, type B }: nothing of it is left when it runs.
      const list = clause?.match(/^\{([^}]*)\}/)?.[1]
      if (list && list.split(',').map((n) => n.trim()).filter(Boolean).every((n) => n.startsWith('type '))) continue
      found.add(resolveImport(file, target))
    }
    for (const [, target] of text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]/g)) found.add(resolveImport(file, target))
    const inApp = !/^(server|cypress|tests)\//.test(file)
    const names = inApp ? app : /^server\//.test(file) ? server : null
    if (names) for (const word of new Set(text.match(/[A-Za-z_$][\w$]*/g) ?? [])) {
      for (const hit of names.get(word) ?? []) found.add(hit)
      if (inApp) for (const hit of components.get(word) ?? components.get(word.replace(/^Lazy/, '')) ?? []) found.add(hit)
    }
    if (inApp) for (const [, tag] of text.matchAll(/<([a-z]+(?:-[a-z0-9]+)+)/g)) {
      for (const hit of components.get(tag.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join('')) ?? []) found.add(hit)
    }
    found.delete(null)
    found.delete(file)
    uses.set(file, found)
  }
  return { texts, uses }
}

/** The data-cy and data-test names a component gives to what it draws. */
const marksIn = (text) => [...new Set([...text.matchAll(/\sdata-(?:cy|test|testid)="([\w-]+)"/g)].map((m) => m[1]))]

function reach(uses, roots) {
  const seen = new Set()
  const queue = [...roots]
  while (queue.length) {
    const file = queue.pop()
    if (seen.has(file)) continue
    seen.add(file)
    queue.push(...(uses.get(file) ?? []))
  }
  return seen
}

// --- Which file answers a path ----------------------------------------------

function pattern(path) {
  const parts = path.split('/').filter((p) => p && p !== 'index').map((p) => {
    if (/^\[\.\.\./.test(p)) return '(?:/.*)?'
    if (/^\[\[/.test(p)) return '(?:/[^/]+)?'
    return `/${p.replace(/[.*+?^${}()|\\]/g, '\\$&').replace(/\[[^\]]+\]/g, '[^/]+')}`
  })
  return new RegExp(`^${parts.join('') || '/'}/?$`)
}

const routeOf = (file) => {
  const path = file.replace(/^server\/(routes\/)?/, '').replace(/\.ts$/, '').replace(/\.(get|post|put|patch|delete|head|options)$/, '')
  return pattern(path)
}
const pageOf = (file) => pattern(file.replace(/^pages\//, '').replace(/\.vue$/, ''))

/** Published without the prefix, and in Spanish, by nuxt.config.ts. */
const asDeveloperPage = (path) => `/developers${path.replace(/^\/developers/, '').replace(/^\/es(?=\/)/, '')}`

// --- The answer --------------------------------------------------------------

/**
 * `changed`: paths. `touches`: Map of spec -> ['page /x', 'route /api/y'], and 'ran /' always.
 * `read(file)` gives a file's text. `left`: specs a shared piece reaches that only the queue runs.
 */
export function affected({ changed, files, specs, touches, read }) {
  const everything = (reason) => ({ all: true, specs, api: true, reasons: { '*': reason }, left: 0 })
  if (!touches?.size) return everything('no record of a full pass')

  const catalog = changed.find((f) => CATALOG.test(f))
  const relevant = changed.filter((f) => !CATALOG.test(f)).filter((f) => EVERYTHING.some((p) => p.test(f)) || !NOTHING.some((p) => p.test(f)))
  const wide = relevant.find((f) => EVERYTHING.some((p) => p.test(f)))
  if (wide) return everything(wide)
  const known = new Set(files)
  const unknown = relevant.find((f) => !SOURCE.test(f) && known.has(f))
  if (unknown) return everything(unknown)

  const { texts, uses } = readGraph(files, read)
  const hit = new Set(relevant)
  const hitsIn = (set) => [...set].filter((f) => hit.has(f))
  const first = (set) => hitsIn(set)[0]

  const pages = files.filter((f) => /^pages\/.*\.vue$/.test(f))
  const shared = reach(uses, files.filter((f) => /^(app|error)\.vue$|^(middleware|plugins)\//.test(f)))
  const sharedHits = hitsIn(shared)
  const wideHit = sharedHits.find((f) => !INTERFACE.test(f))
  if (wideHit) return everything(wideHit)

  // A page, the page it sits inside and its layout.
  const pageHits = new Map(pages.map((page) => {
    const layout = texts.get(page).match(/layout:\s*(?:'(\w+)'|(false))/)
    const parents = pages.filter((p) => page.startsWith(`${p.replace(/\.vue$/, '')}/`))
    const roots = [page, ...parents, ...(layout?.[2] ? [] : [`layouts/${layout?.[1] ?? 'default'}.vue`])]
    return [page, [...new Set([...sharedHits, ...hitsIn(reach(uses, roots))])]]
  }))
  const pagePatterns = pages.map((p) => [p, pageOf(p)])

  // A route that is gone still counts for the specs that called it.
  const routes = [...new Set([...files, ...relevant])].filter((f) => /^server\/(api|routes)\/.*\.ts$/.test(f))
  const routeHits = new Map(routes.map((r) => [r, hitsIn(reach(uses, [r]))]))
  const routePatterns = routes.map((r) => [r, routeOf(r)])

  const cache = new Map()
  /** The pages and routes behind a touch, and the changed files in them. */
  const behind = (touch) => {
    if (cache.has(touch)) return cache.get(touch)
    const [kind, path] = [touch.slice(0, touch.indexOf(' ')), decodeURI(touch.slice(touch.indexOf(' ') + 1))]
    let answer = []
    if (kind === 'page') {
      let found = pagePatterns.filter(([, p]) => p.test(path))
      if (!found.length) found = pagePatterns.filter(([, p]) => p.test(asDeveloperPage(path)))
      answer = found.map(([p]) => [p, pageHits.get(p)])
    } else if (kind === 'route') {
      answer = routePatterns.filter(([, p]) => p.test(path)).map(([r]) => [r, routeHits.get(r)])
    }
    cache.set(touch, answer)
    return answer
  }

  const reasons = {}
  const reached = new Map()
  for (const spec of specs) {
    // Measures by hand; playwright.config.ts leaves it out.
    if (spec.startsWith('cypress/e2e/_perf/') && !hit.has(spec)) continue
    const reason = first(reach(uses, [spec]))
      ?? (touches.has(spec) ? null : 'not in the last full pass')
      ?? (catalog && /['"](pt|de)(-\w+)?['"]/.test(texts.get(spec) ?? '') ? catalog : null)
    if (reason) reasons[spec] = reason
    const found = new Set((touches.get(spec) ?? []).flatMap(behind).flatMap(([, hits]) => hits))
    if (found.size) reached.set(spec, found)
  }

  // Which of the changed files are shared pieces, and what each one draws that a spec can name.
  const reachedBy = (file) => [...reached.values()].filter((found) => found.has(file)).length
  const sharedPieces = new Set(relevant.filter((f) => INTERFACE.test(f) && texts.has(f) && reachedBy(f) > specs.length * SHARED_FROM))
  const drawn = [...sharedPieces].flatMap((f) => marksIn(texts.get(f)).map((mark) => [mark, f]))
  const words = new Map()
  const wordsIn = (f) => words.get(f) ?? words.set(f, new Set(texts.get(f)?.match(/[\w-]+/g))).get(f)
  const waiting = []
  for (const [spec, found] of reached) {
    if (reasons[spec]) continue
    const own = [...found].find((f) => !sharedPieces.has(f))
    const written = own || !drawn.length ? [] : [...reach(uses, [spec])].map(wordsIn)
    const named = drawn.find(([mark, f]) => found.has(f) && written.some((w) => w.has(mark)))
    if (own) reasons[spec] = own
    else if (named) reasons[spec] = `${named[1]}, which it names`
    else waiting.push(spec)
  }

  // The rest only meet a shared piece: enough of them for every screen that has it.
  const screens = new Map([...reached.keys()].map((spec) => [spec, new Set(
    touches.get(spec).filter((t) => t.startsWith('page ')).flatMap(behind).filter(([, hits]) => hits.some((f) => sharedPieces.has(f))).map(([p]) => p),
  )]))
  const seen = new Map()
  const see = (spec) => { for (const page of screens.get(spec) ?? []) seen.set(page, (seen.get(page) ?? 0) + 1) }
  for (const spec of Object.keys(reasons)) see(spec)
  const lacking = (spec) => [...screens.get(spec)].filter((page) => (seen.get(page) ?? 0) < SPECS_PER_PAGE).length
  while (waiting.length) {
    const best = waiting.reduce((a, b) => (lacking(b) > lacking(a) ? b : a))
    if (!lacking(best)) break
    waiting.splice(waiting.indexOf(best), 1)
    reasons[best] = `${[...reached.get(best)][0]}, ${SPECS_PER_PAGE} specs per screen`
    see(best)
  }
  const apiTests = files.filter((f) => /^(tests\/api|server\/(api|routes))\/.*\.ts$/.test(f))
  const api = relevant.includes('vitest.api.config.ts') || !!first(reach(uses, apiTests)) || relevant.some((f) => /^(tests\/api|server)\//.test(f))
  return { all: false, specs: specs.filter((s) => reasons[s]), api, reasons, left: waiting.length }
}

/** One text file per spec, or one folder of them per machine. */
export function readTouches(dir) {
  const touches = new Map()
  if (!dir || !existsSync(dir)) return touches
  for (const file of readdirSync(dir, { recursive: true })) {
    if (!String(file).endsWith('.cy.ts.txt')) continue
    const spec = String(file).split('/').pop().replace(/\.txt$/, '').replaceAll('~', '/')
    const lines = readFileSync(join(dir, String(file)), 'utf8').split('\n').filter(Boolean)
    touches.set(spec, [...new Set([...(touches.get(spec) ?? []), ...lines])])
  }
  return touches
}

export function affectedBy(base, dir) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter(Boolean)
  return affected({
    changed: git('diff', '--name-only', '--no-renames', base),
    files: git('ls-files'),
    specs: specsOnDisk(),
    touches: readTouches(dir),
    read: (file) => readFileSync(join(root, file), 'utf8'),
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const option = (name) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1] }
  const { reasons, ...answer } = affectedBy(option('--base') ?? 'origin/main', option('--touches'))
  if (process.argv.includes('--why')) for (const [spec, why] of Object.entries(reasons)) console.error(`${spec}  <-  ${why}`)
  console.log(JSON.stringify(answer))
}
