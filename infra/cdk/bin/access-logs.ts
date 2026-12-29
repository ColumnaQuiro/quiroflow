#!/usr/bin/env node
// Turns CloudFront's access logs on and off (README.md, "Access logs").
//
//   npx tsx bin/access-logs.ts status
//   npx tsx bin/access-logs.ts check   runs both edge functions in AWS, on a copy no visitor reaches
//   npx tsx bin/access-logs.ts on
//   npx tsx bin/access-logs.ts off
//
// By hand and not in the stack: the delivery can only be set up through the
// CloudWatch Logs API in us-east-1, where the org's SCP refuses CloudFormation,
// and a custom resource would put a Lambda in prod for one call.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BOOKING_FUNCTION, VIEWER_HOST_FUNCTION } from '../lib/cloudfront-functions'
import { ACCESS_LOGS, DOMAINS, NAMES, ORG } from '../lib/config'

const profile = process.env.AWS_PROFILE || 'quiroflow-prod'

function aws<T = Record<string, unknown>>(...args: string[]): T {
  const out = execFileSync('aws', [...args, '--profile', profile, '--region', ORG.edgeRegion, '--output', 'json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  return (out.trim() ? JSON.parse(out) : {}) as T
}

interface Delivery { id: string, deliverySourceName: string, recordFields?: string[] }

const findDelivery = () =>
  aws<{ deliveries?: Delivery[] }>('logs', 'describe-deliveries').deliveries?.find((d) => d.deliverySourceName === NAMES.accessLogs)

function status() {
  const delivery = findDelivery()
  console.log(delivery ? `Access logs are ON (delivery ${delivery.id}): ${delivery.recordFields?.join(', ')}` : 'Access logs are OFF.')
}

function check() {
  const dir = mkdtempSync(join(tmpdir(), 'quiroflow-edge-'))
  const name = 'quiroflow-access-logs-check'
  const event = join(dir, 'event.json')
  writeFileSync(event, JSON.stringify({
    version: '1.0',
    context: { eventType: 'viewer-request' },
    viewer: { ip: '192.0.2.1' },
    request: { method: 'GET', uri: '/doc/example-code', querystring: {}, headers: { host: { value: DOMAINS.app } }, cookies: {} },
  }))
  try {
    for (const [label, source] of [['viewer host', VIEWER_HOST_FUNCTION], ['booking', BOOKING_FUNCTION]] as const) {
      const code = join(dir, 'function.js')
      writeFileSync(code, source)
      // Never published or attached to the distribution, and deleted below.
      const { ETag } = aws<{ ETag: string }>('cloudfront', 'create-function', '--name', name,
        '--function-config', 'Comment=temporary check,Runtime=cloudfront-js-2.0', '--function-code', `fileb://${code}`)
      try {
        const { TestResult: r } = aws<{ TestResult: { FunctionErrorMessage?: string, ComputeUtilization: string, FunctionOutput: string } }>(
          'cloudfront', 'test-function', '--name', name, '--if-match', ETag, '--stage', 'DEVELOPMENT', '--event-object', `fileb://${event}`)
        if (r.FunctionErrorMessage) throw new Error(`${label}: ${r.FunctionErrorMessage}`)
        if (JSON.parse(r.FunctionOutput).request?.headers?.['x-viewer-host']?.value !== DOMAINS.app) throw new Error(`${label}: x-viewer-host is missing`)
        console.log(`${label}: ok, ${r.ComputeUtilization}% of the time CloudFront allows`)
      } finally {
        aws('cloudfront', 'delete-function', '--name', name, '--if-match', ETag)
      }
    }
  } finally {
    rmSync(dir, { recursive: true })
  }
}

function on() {
  const { DistributionList } = aws<{ DistributionList: { Items?: Array<{ ARN: string, Aliases: { Items?: string[] } }> } }>('cloudfront', 'list-distributions')
  const distribution = DistributionList.Items?.find((d) => d.Aliases.Items?.includes(DOMAINS.app))
  if (!distribution) throw new Error(`No distribution answers for ${DOMAINS.app}`)

  aws('logs', 'put-delivery-source', '--name', NAMES.accessLogs, '--resource-arn', distribution.ARN, '--log-type', 'ACCESS_LOGS')
  const { deliveryDestination } = aws<{ deliveryDestination: { arn: string } }>('logs', 'put-delivery-destination',
    '--name', NAMES.accessLogs, '--output-format', 'json',
    '--delivery-destination-configuration', `destinationResourceArn=arn:aws:s3:::${NAMES.accessLogsBucket}`)

  // The fields go in the same call that starts the delivery: CloudFront's
  // default list includes the query string and the cookies.
  const settings = ['--record-fields', ...ACCESS_LOGS.fields, '--s3-delivery-configuration', JSON.stringify({ suffixPath: '{yyyy}/{MM}/{dd}' })]
  const existing = findDelivery()
  if (existing) aws('logs', 'update-delivery-configuration', '--id', existing.id, ...settings)
  else aws('logs', 'create-delivery', '--delivery-source-name', NAMES.accessLogs, '--delivery-destination-arn', deliveryDestination.arn, ...settings)
  status()
}

function off() {
  const delivery = findDelivery()
  if (delivery) aws('logs', 'delete-delivery', '--id', delivery.id)
  const { deliveryDestinations } = aws<{ deliveryDestinations?: Array<{ name: string }> }>('logs', 'describe-delivery-destinations')
  if (deliveryDestinations?.some((d) => d.name === NAMES.accessLogs)) aws('logs', 'delete-delivery-destination', '--name', NAMES.accessLogs)
  const { deliverySources } = aws<{ deliverySources?: Array<{ name: string }> }>('logs', 'describe-delivery-sources')
  if (deliverySources?.some((s) => s.name === NAMES.accessLogs)) aws('logs', 'delete-delivery-source', '--name', NAMES.accessLogs)
  status()
}

const commands: Record<string, () => void> = { status, check, on, off }
const command = commands[process.argv[2] ?? '']
if (!command) {
  console.error('Usage: npx tsx bin/access-logs.ts status | check | on | off')
  process.exit(1)
}
const { Account } = aws<{ Account: string }>('sts', 'get-caller-identity')
if (Account !== ORG.prodAccount) throw new Error(`Profile ${profile} is ${Account}, not quiroflow-prod (${ORG.prodAccount})`)
command()
