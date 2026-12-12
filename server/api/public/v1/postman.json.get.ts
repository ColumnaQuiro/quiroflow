// A Postman collection (v2.1) generated from the OpenAPI document, so the
// two can never describe different APIs. Import it in Postman with
// File → Import → Link and this URL; set the collection's `apiToken`
// variable to a token from Settings → Developers and every request carries
// it as a bearer token.
//
// The conversion is written here rather than pulled in from
// openapi-to-postmanv2: that package is several megabytes for what is a
// walk over paths and parameters, and nothing else needs it.

type Json = Record<string, any>

const METHODS = ['get', 'post', 'patch', 'put', 'delete'] as const

export default defineEventHandler(async (event) => {
  // In-process: Nitro answers its own route without a network hop.
  const spec = await $fetch<Json>('/api/public/v1/openapi.json' as string)

  setHeader(event, 'Content-Type', 'application/json; charset=utf-8')
  setHeader(event, 'Cache-Control', 'public, max-age=300')
  return toPostman(spec)
})

function toPostman(spec: Json) {
  const folders = new Map<string, { name: string; description?: string; item: Json[] }>()
  for (const tag of spec.tags ?? []) folders.set(tag.name, { name: tag.name, description: tag.description, item: [] })

  for (const [path, pathItem] of Object.entries<Json>(spec.paths ?? {})) {
    for (const method of METHODS) {
      const op = pathItem[method]
      if (!op) continue
      const tag = op.tags?.[0] ?? 'Other'
      if (!folders.has(tag)) folders.set(tag, { name: tag, item: [] })
      folders.get(tag)!.item.push(requestItem(spec, path, method, [...(pathItem.parameters ?? []), ...(op.parameters ?? [])], op))
    }
  }

  return {
    info: {
      name: spec.info?.title ?? 'QuiroFlow API',
      description: `${spec.info?.description ?? ''}\n\nGenerated from the OpenAPI document at ${spec.servers?.[0]?.url ?? ''}/openapi.json. Set the \`apiToken\` variable to your token.`,
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
      version: spec.info?.version,
    },
    auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{apiToken}}', type: 'string' }] },
    variable: [
      { key: 'baseUrl', value: spec.servers?.[0]?.url ?? '', type: 'string' },
      { key: 'apiToken', value: '', type: 'string', description: 'A token from QuiroFlow → Settings → Developers (qf_live_…).' },
    ],
    item: [...folders.values()].filter((f) => f.item.length),
  }
}

function requestItem(spec: Json, path: string, method: string, parameters: Json[], op: Json) {
  const segments = path.split('/').filter(Boolean).map((s) => s.replace(/^\{(.+)\}$/, ':$1'))
  const query: Json[] = []
  const header: Json[] = []
  const variable: Json[] = []

  for (const p of parameters) {
    if (p.in === 'path') variable.push({ key: p.name, value: '', description: p.description })
    else if (p.in === 'header') {
      // Idempotency-Key: Postman's own {{$guid}} gives each send a fresh key.
      header.push({ key: p.name, value: p.name === 'Idempotency-Key' ? '{{$guid}}' : '', description: p.description })
    } else if (p.in === 'query') {
      const name = p.style === 'deepObject' ? `${p.name}[key]` : p.name
      query.push({ key: name, value: p.required ? exampleFor(spec, p.schema) : '', description: p.description, disabled: !p.required })
    }
  }

  const bodySchema = op.requestBody?.content?.['application/json']?.schema
  // A file upload (POST /history/files): Postman sets the multipart
  // Content-Type and boundary itself, so no header is added for it.
  const formSchema = op.requestBody?.content?.['multipart/form-data']?.schema
  const body = bodySchema
    ? { mode: 'raw', raw: JSON.stringify(exampleBody(spec, bodySchema), null, 2), options: { raw: { language: 'json' } } }
    : formSchema
      ? { mode: 'formdata', formdata: formFields(spec, formSchema) }
      : undefined
  if (bodySchema) header.push({ key: 'Content-Type', value: 'application/json' })

  const queryString = query.filter((q) => !q.disabled).map((q) => `${q.key}=${q.value}`).join('&')
  return {
    name: op.summary ?? `${method.toUpperCase()} ${path}`,
    request: {
      method: method.toUpperCase(),
      header,
      url: {
        raw: `{{baseUrl}}/${segments.join('/')}${queryString ? `?${queryString}` : ''}`,
        host: ['{{baseUrl}}'],
        path: segments,
        ...(query.length ? { query } : {}),
        ...(variable.length ? { variable } : {}),
      },
      ...(body ? { body } : {}),
      description: op.description,
    },
  }
}

function resolve(spec: Json, schema: Json | undefined): Json {
  let s = schema ?? {}
  for (let i = 0; i < 5 && s.$ref; i++) s = spec.components?.schemas?.[String(s.$ref).split('/').pop()!] ?? {}
  return s
}

// The smallest body that shows the shape: every required field, plus any
// field the document gives an example for.
function exampleBody(spec: Json, schema: Json): unknown {
  const s = resolve(spec, schema)
  if (s.type !== 'object' || !s.properties) return exampleFor(spec, s)
  const required = new Set<string>(s.required ?? [])
  const out: Json = {}
  for (const [key, prop] of Object.entries<Json>(s.properties)) {
    const p = resolve(spec, prop)
    if (required.has(key) || p.example !== undefined) out[key] = p.example ?? exampleFor(spec, p)
  }
  return out
}

// One form field per property: a binary one as a file to pick, the rest as
// text, with the optional ones switched off as in the query strings.
function formFields(spec: Json, schema: Json): Json[] {
  const s = resolve(spec, schema)
  const required = new Set<string>(s.required ?? [])
  return Object.entries<Json>(s.properties ?? {}).map(([key, prop]) => {
    const p = resolve(spec, prop)
    const disabled = !required.has(key)
    if (p.format === 'binary') return { key, type: 'file', src: [], description: p.description, disabled }
    const value = p.example ?? exampleFor(spec, p)
    return { key, type: 'text', value: typeof value === 'string' ? value : JSON.stringify(value), description: p.description, disabled }
  })
}

function exampleFor(spec: Json, schema: Json | undefined): any {
  const s = resolve(spec, schema)
  if (s.example !== undefined) return s.example
  if (s.enum?.length) return s.enum[0]
  switch (s.type) {
    case 'integer':
    case 'number':
      return 0
    case 'boolean':
      return false
    case 'array':
      return []
    case 'object':
      return {}
  }
  if (s.format === 'date-time') return '2026-03-14T09:30:00Z'
  if (s.format === 'date') return '2026-03-14'
  if (s.format === 'uuid') return '00000000-0000-0000-0000-000000000000'
  if (s.format === 'email') return 'patient@example.com'
  return ''
}
