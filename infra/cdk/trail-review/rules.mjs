// What the daily review of the audit trail looks for. Pure functions, no AWS
// calls, so test/trail-review.test.ts can run them on invented events.

/** Regions something may be changed in: ours, and where IAM, CloudFront and sign-ins are recorded. */
const REGIONS = new Set(['eu-west-1', 'us-east-1'])

/** Roles that act here every day. Anybody else is worth a line. */
const KNOWN_ROLES = [
  /^OrganizationAccountAccessRole$/, // us, from the management account
  /^AccountFullAccessRole$/, // us, in the management account
  /^cdk-hnb659fds-/, // cdk deploy
  /^QuiroflowProd-/, // the roles the stack creates
  /^quiroflow-prod-/,
  /^AWSServiceRoleFor/, // AWS's own
]
const KNOWN_WEB_IDENTITY = /^repo:ColumnaQuiro(@\d+)?\/quiroflow(@\d+)?:/
/** Only the host holds these two: used from another address, they have been copied. */
const HOST_ROLES = /^(QuiroflowProd-HostRole|quiroflow-prod-app-mail)/

/** Denied calls in a day, by one actor, that stop looking like an accident. */
const DENIED = 20
/** Refused every few minutes by design: the host asks about a secret it may not describe. */
const EXPECTED_DENIALS = [{ role: /^QuiroflowProd-HostRole/, source: 'secretsmanager.amazonaws.com', name: 'DescribeSecret' }]

const list = (names) => new Set(names.trim().split(/\s+/))
const WATCHED = [
  ['Se ha tocado el propio registro de actividad', 'cloudtrail.amazonaws.com', list('StopLogging DeleteTrail UpdateTrail PutEventSelectors')],
  ['Han cambiado usuarios, claves o permisos', 'iam.amazonaws.com', list(`
    CreateUser CreateAccessKey UpdateAccessKey CreateLoginProfile UpdateLoginProfile AddUserToGroup
    CreateRole UpdateAssumeRolePolicy AttachRolePolicy AttachUserPolicy AttachGroupPolicy
    PutRolePolicy PutUserPolicy PutGroupPolicy CreatePolicyVersion SetDefaultPolicyVersion
    DeleteRolePermissionsBoundary DeleteUserPermissionsBoundary
    CreateOpenIDConnectProvider UpdateOpenIDConnectProviderThumbprint AddClientIDToOpenIDConnectProvider
    CreateSAMLProvider UpdateSAMLProvider DeactivateMFADevice DeleteVirtualMFADevice`)],
  ['Ha cambiado la organización de cuentas', 'organizations.amazonaws.com', list(`
    CreateAccount CloseAccount InviteAccountToOrganization LeaveOrganization RemoveAccountFromOrganization
    DetachPolicy DeletePolicy UpdatePolicy DisablePolicyType`)],
  ['Ha cambiado quién puede llegar al servidor o a la base de datos', 'ec2.amazonaws.com', list(`
    AuthorizeSecurityGroupIngress ModifySecurityGroupRules CreateKeyPair ImportKeyPair ModifyInstanceAttribute
    ModifyInstanceMetadataOptions AssociateIamInstanceProfile ReplaceIamInstanceProfileAssociation
    RunInstances TerminateInstances StopInstances CreateVpcPeeringConnection AttachInternetGateway
    ModifySnapshotAttribute ModifyImageAttribute`)],
  ['Ha cambiado la base de datos o sus copias', 'rds.amazonaws.com', list(`
    ModifyDBInstance DeleteDBInstance StopDBInstance CreateDBSnapshot CopyDBSnapshot ModifyDBSnapshotAttribute
    DeleteDBSnapshot DeleteDBInstanceAutomatedBackup RestoreDBInstanceFromDBSnapshot
    RestoreDBInstanceToPointInTime StartExportTask AuthorizeDBSecurityGroupIngress`)],
  ['Ha cambiado la protección de los archivos o de las copias', 's3.amazonaws.com', list(`
    PutBucketPolicy DeleteBucketPolicy PutBucketAcl PutBucketPublicAccessBlock DeleteBucketPublicAccessBlock
    PutAccountPublicAccessBlock DeleteAccountPublicAccessBlock DeleteBucket PutBucketVersioning
    PutBucketLifecycle PutBucketReplication DeleteBucketReplication PutBucketObjectLockConfiguration
    PutObjectLockConfiguration PutBucketEncryption DeleteBucketEncryption PutBucketCors`)],
  ['Se han cambiado o borrado contraseñas guardadas', 'secretsmanager.amazonaws.com', list('PutSecretValue UpdateSecret DeleteSecret PutResourcePolicy')],
  ['Se ha tocado una clave de cifrado', 'kms.amazonaws.com', list('ScheduleKeyDeletion DisableKey PutKeyPolicy CreateGrant')],
]

/** The role or person behind an event; null when CloudTrail names nobody. */
export function actorOf(event) {
  const id = event.userIdentity ?? {}
  const role = id.sessionContext?.sessionIssuer?.userName ?? /:assumed-role\/([^/]+)\//.exec(id.arn ?? '')?.[1]
  return role ?? id.userName ?? id.invokedBy ?? (id.type === 'Root' ? 'usuario principal (root)' : null)
}

const byAws = (event) => {
  const id = event.userIdentity ?? {}
  return id.type === 'AWSService' || event.eventType === 'AwsServiceEvent' || (!id.type && !!id.invokedBy) || id.invokedBy === 'AWS Internal'
}

const isKnown = (event, actor, managementAccount) => {
  if (event.userIdentity?.type === 'WebIdentityUser') return KNOWN_WEB_IDENTITY.test(actor ?? '')
  // Us, stepping in from the management account: prod is told the account, not the role.
  if (!actor && event.eventName === 'AssumeRole' && event.userIdentity?.accountId === managementAccount) return true
  // The two ends of a Session Manager session name no role, only its id.
  if (!actor) return event.eventSource === 'ssm.amazonaws.com' && event.eventName === 'OpenDataChannel'
  return event.userIdentity?.type === 'AssumedRole' && KNOWN_ROLES.some((r) => r.test(actor))
}

const isAddress = (ip) => /^[\d.]+$/.test(ip ?? '') || /^[0-9a-f:]+$/i.test(ip ?? '')
const isDenied = (event) => /AccessDenied|Unauthorized/i.test(event.errorCode ?? '')

/** Why each event deserves a line, if it does: [reason, ...]. */
function reasonsFor(event, { hostAddress, managementAccount }) {
  const id = event.userIdentity ?? {}
  const actor = actorOf(event)
  const reasons = []
  if (id.type === 'Root' && !id.invokedBy) reasons.push('Alguien ha usado el usuario principal de AWS')
  if (byAws(event)) return reasons
  if (event.eventName === 'ConsoleLogin' && event.responseElements?.ConsoleLogin === 'Failure') reasons.push('Intento de entrar en AWS fallido')
  if (id.type !== 'Root' && !isKnown(event, actor, managementAccount)) reasons.push('Alguien que no es de los habituales ha usado AWS')
  if (HOST_ROLES.test(actor ?? '') && isAddress(event.sourceIPAddress) && event.sourceIPAddress !== hostAddress) reasons.push('Las claves del servidor se han usado desde otro sitio')
  if (event.errorCode) return reasons
  if (!event.readOnly && !REGIONS.has(event.awsRegion)) reasons.push('Se ha cambiado algo en una región que no usamos')
  for (const [reason, source, names] of WATCHED) if (event.eventSource === source && names.has(event.eventName)) reasons.push(reason)
  return reasons
}

/** What the day's events have to say, grouped by reason, actor, call and address. */
export function reviewEvents(events, options) {
  const lines = new Map()
  const denied = new Map()
  const add = (reason, event, what) => {
    const line = { reason, what, actor: actorOf(event) ?? 'sin identificar', account: event.recipientAccountId, from: event.sourceIPAddress ?? '-', region: event.awsRegion }
    const key = JSON.stringify(line)
    const seen = lines.get(key) ?? { ...line, times: 0, last: '' }
    seen.times += 1
    if (event.eventTime > seen.last) seen.last = event.eventTime
    lines.set(key, seen)
  }
  for (const event of events) {
    for (const reason of reasonsFor(event, options)) add(reason, event, event.eventName)
    const actor = actorOf(event) ?? 'sin identificar'
    if (isDenied(event) && !byAws(event) && !EXPECTED_DENIALS.some((d) => d.role.test(actor) && d.source === event.eventSource && d.name === event.eventName)) {
      const key = `${event.recipientAccountId} ${actor}`
      denied.set(key, [...(denied.get(key) ?? []), event])
    }
  }
  for (const found of denied.values()) {
    if (found.length < DENIED) continue
    const last = found.reduce((a, b) => (a.eventTime > b.eventTime ? a : b))
    lines.set(`denied ${found[0].recipientAccountId} ${actorOf(last)}`, {
      reason: 'Muchos intentos sin permiso',
      what: [...new Set(found.map((e) => e.eventName))].slice(0, 5).join(', '),
      actor: actorOf(last) ?? 'sin identificar',
      account: last.recipientAccountId,
      from: last.sourceIPAddress ?? '-',
      region: last.awsRegion,
      times: found.length,
      last: last.eventTime,
    })
  }
  return [...lines.values()]
}

/** Accounts whose trail has gone quiet: CloudTrail writes a digest every hour, busy or not. */
export function silentAccounts(accounts, now, maxHours = 3) {
  return accounts.filter((a) => !a.lastDigest || now - a.lastDigest > maxHours * 3_600_000)
}

const MAX_LINES = 40
const madrid = (iso) => new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))

/** The email, or null on a day with nothing to say. */
export function reviewEmail({ findings, silent, names }) {
  if (!findings.length && !silent.length) return null
  const nameOf = (account) => names[account] ?? account
  const parts = ['Revisión diaria del registro de actividad de AWS.', '']
  for (const a of silent) parts.push(`EL REGISTRO NO LLEGA de la cuenta ${nameOf(a.id)}. Último control: ${a.lastDigest ? madrid(a.lastDigest) : 'ninguno'}.`, '')
  const reasons = [...new Set(findings.map((f) => f.reason))]
  let left = MAX_LINES
  for (const reason of reasons) {
    if (left <= 0) break
    parts.push(reason)
    for (const f of findings.filter((x) => x.reason === reason).slice(0, left)) {
      parts.push(`  - ${f.what}, cuenta ${nameOf(f.account)}, por ${f.actor}, desde ${f.from} (${f.region}). ${f.times} ${f.times === 1 ? 'vez' : 'veces'}, la última el ${madrid(f.last)}.`)
      left -= 1
    }
    parts.push('')
  }
  if (findings.length > MAX_LINES) parts.push(`Y ${findings.length - MAX_LINES} más.`, '')
  parts.push('Si ese día se cambió algo en AWS a propósito, es normal que salga aquí. Si no reconoces algo, no lo dejes pasar.')
  return { subject: silent.length ? 'AWS: el registro de actividad no llega' : 'AWS: revisa esta actividad', message: parts.join('\n') }
}
