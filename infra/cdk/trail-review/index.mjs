import { gunzipSync } from 'node:zlib'
import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3'
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns'
import { reviewEmail, reviewEvents, silentAccounts } from './rules.mjs'

// Runs once a day in the backups account (TrailReviewStack). Reads what the
// trails wrote in the last 24 hours and emails only when something stands out.

const s3 = new S3Client({})
const sns = new SNSClient({})
const DAY = 86_400_000
const { BUCKET, TOPIC_ARN, HOST_ADDRESS, MANAGEMENT_ACCOUNT } = process.env
/** { "<account id>": "<name in the email>" } */
const ACCOUNTS = JSON.parse(process.env.ACCOUNTS ?? '{}')

async function list(prefix, delimiter) {
  const found = { keys: [], prefixes: [] }
  let token
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix, Delimiter: delimiter, ContinuationToken: token }))
    found.keys.push(...(page.Contents ?? []))
    found.prefixes.push(...(page.CommonPrefixes ?? []).map((p) => p.Prefix))
    token = page.NextContinuationToken
  } while (token)
  return found
}

/** Everything under `kind` for the days the window touches, in every Region. */
async function objects(account, kind, since, until) {
  const { prefixes } = await list(`AWSLogs/${account}/${kind}/`, '/')
  const days = new Set([since, until].map((t) => new Date(t).toISOString().slice(0, 10).replaceAll('-', '/')))
  const pages = await Promise.all(prefixes.flatMap((region) => [...days].map((day) => list(`${region}${day}/`))))
  return pages.flatMap((p) => p.keys)
}

async function read(key) {
  const { Body } = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }))
  return JSON.parse(gunzipSync(await Body.transformToByteArray()).toString()).Records ?? []
}

export async function handler(event) {
  // The schedule's own time, so a retry reads the same day and none is skipped.
  const now = Date.parse(event?.time ?? '') || Date.now()
  const since = now - DAY
  const events = []
  const state = []
  for (const id of Object.keys(ACCOUNTS)) {
    const [logs, digests] = await Promise.all([objects(id, 'CloudTrail', since, now), objects(id, 'CloudTrail-Digest', since, now)])
    const inWindow = logs.filter((o) => o.LastModified >= since && o.LastModified < now)
    for (let i = 0; i < inWindow.length; i += 20) events.push(...(await Promise.all(inWindow.slice(i, i + 20).map((o) => read(o.Key)))).flat())
    state.push({ id, lastDigest: Math.max(0, ...digests.map((o) => o.LastModified.getTime())) || null })
  }
  const findings = reviewEvents(events, { hostAddress: HOST_ADDRESS, managementAccount: MANAGEMENT_ACCOUNT })
  const silent = silentAccounts(state, now)
  const email = reviewEmail({ findings, silent, names: ACCOUNTS })
  // `dryRun` reports without writing to anybody.
  if (email && !event?.dryRun) await sns.send(new PublishCommand({ TopicArn: TOPIC_ARN, Subject: email.subject, Message: email.message }))
  const result = { events: events.length, findings: findings.length, silent: silent.map((a) => a.id), emailed: !!email && !event?.dryRun }
  console.log(JSON.stringify(result))
  return event?.dryRun ? { ...result, email } : result
}
