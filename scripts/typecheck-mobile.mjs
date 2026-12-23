#!/usr/bin/env node
// Typechecks the app (mobile/), which nothing did before: the web's typecheck
// excludes it, and `nuxt generate` builds it without looking at a type. It
// builds with a call to a function that no longer exists, and the screen
// breaks when somebody opens it. That is how the app's «Terminar visita» kept
// reading `renewal.offerHabits.value` after the web took the habits pack out.
//
// Two things make it more than `vue-tsc` in mobile/:
//
// - `~/` in a shared file means the repo's root, but in this project it means
//   mobile/. Unresolved, every type behind it is lost, so here `~/` falls back
//   to the root. (Whether the app can BUNDLE such a file is a different
//   question, and the build answers it.)
// - A package both projects install is read from mobile/node_modules, the copy
//   the app ships. Two copies of supabase-js are two unrelated clients to
//   TypeScript.
//
// Only errors in mobile/ count. The app's types name every component of the
// web, so the web-only ones are read too, against the app's smaller stores,
// and complain about things that are fine where they are used. The web's own
// typecheck covers those files.
//
// It needs both installs: mobile/node_modules for the app's packages and the
// root's for vue-tsc. Without the app's, it says so and passes, except with
// --require (CI).
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const mobile = join(root, 'mobile')

if (!existsSync(join(mobile, 'node_modules/.bin/nuxi'))) {
  const how = 'mobile/node_modules is not installed (npm ci --prefix mobile)'
  if (process.argv.includes('--require')) {
    console.error(`typecheck-mobile: ${how}`)
    process.exit(1)
  }
  console.log(`typecheck-mobile: SKIPPED, ${how}. CI checks it.`)
  process.exit(0)
}

// As a production build sees the types, like the web's in preflight.sh.
const prepare = spawnSync(join(mobile, 'node_modules/.bin/nuxi'), ['prepare', '--logLevel', 'silent'], {
  cwd: mobile,
  encoding: 'utf8',
  env: { ...process.env, NODE_ENV: 'production' },
})
if (prepare.status !== 0) {
  console.error(prepare.stdout, prepare.stderr)
  console.error('typecheck-mobile: nuxi prepare failed')
  process.exit(1)
}

const generated = join(mobile, '.nuxt/tsconfig.json')
const { config, error } = ts.parseConfigFileTextToJson(generated, readFileSync(generated, 'utf8'))
if (error) {
  console.error(`typecheck-mobile: cannot read ${generated}`)
  process.exit(1)
}
const paths = config.compilerOptions.paths
for (const alias of ['~/*', '@/*', '~~/*', '@@/*']) paths[alias] = ['../*', '../../*']
const { dependencies } = JSON.parse(readFileSync(join(mobile, 'package.json'), 'utf8'))
// @sentry/core comes with @sentry/vue, and utils/sentryPrivacy.ts takes its types.
for (const name of [...Object.keys(dependencies), '@sentry/core']) {
  if (existsSync(join(mobile, 'node_modules', name))) paths[name] ??= [`../node_modules/${name}`]
}
const project = join(mobile, '.nuxt/tsconfig.typecheck.json')
writeFileSync(project, JSON.stringify({ extends: './tsconfig.json', compilerOptions: { paths } }, null, 2))

const args = [join(root, 'node_modules/.bin/vue-tsc'), '--noEmit', '-p', project]
if (!process.env.CI) {
  const cache = join(root, 'node_modules/.cache/quiroflow-preflight')
  mkdirSync(cache, { recursive: true })
  args.push('--incremental', '--tsBuildInfoFile', join(cache, 'vue-tsc-mobile.tsbuildinfo'))
}
const check = spawnSync(join(root, 'scripts/heavy-queue.sh'), args, {
  cwd: mobile,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
  env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=8192' },
})
if (check.stderr) process.stderr.write(check.stderr)

// An error starts at the margin and its explanation is indented under it.
const errors = []
for (const line of check.stdout.split('\n')) {
  if (/^\S.*error TS\d+:/.test(line)) errors.push([line])
  else if (/^\s+\S/.test(line) && errors.length) errors.at(-1).push(line)
}
// It stopped without naming an error: that is not a pass.
if (check.status !== 0 && !errors.length) {
  console.error(check.stdout, check.error ?? '')
  console.error(`typecheck-mobile: vue-tsc failed (${check.signal ?? check.status})`)
  process.exit(1)
}
const own = errors.filter(([first]) => !first.startsWith('../'))
if (process.argv.includes('--all')) console.log(errors.flat().join('\n'))
if (own.length) {
  for (const [first, ...rest] of own) console.error([/^error TS/.test(first) ? first : `mobile/${first}`, ...rest].join('\n'))
  console.error(`typecheck-mobile: ${own.length} type error(s) in the app`)
  process.exit(1)
}
console.log('typecheck-mobile: the app has no type errors')
