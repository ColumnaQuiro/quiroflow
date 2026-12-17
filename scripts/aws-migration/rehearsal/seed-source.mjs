#!/usr/bin/env node
// Fills a LOCAL Supabase stack with what the migration must carry intact, on
// top of whatever volume scripts/seed-report-scale.mjs already put there:
//
//   - facturas through the real trigger, so every account with patients gets
//     a VeriFactu chain of record_factura_alta() records, and every 100th is
//     annulled through annul_factura() (an anulación record in the chain);
//   - a verified TOTP factor for a few users;
//   - Storage objects of mixed sizes in several buckets, uploaded through
//     Supabase's own S3 endpoint (so storage.objects rows and versions are
//     Supabase's, not invented), a few of them overwritten so they carry a
//     second version.
//
//   SOURCE_DB_URL=postgresql://postgres:postgres@127.0.0.1:54922/postgres \
//   SUPABASE_S3_ENDPOINT=http://127.0.0.1:54921/storage/v1/s3 SUPABASE_S3_REGION=local \
//   SUPABASE_S3_ACCESS_KEY_ID=... SUPABASE_S3_SECRET_ACCESS_KEY=... \
//     node scripts/aws-migration/rehearsal/seed-source.mjs [--facturas 2000] [--objects 400]
//
// Refuses anything that is not on this machine. Invented data only.

import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3'
import { randomBytes } from 'node:crypto'
import { parseArgs, requireEnv, fail, sqlExec, sqlJson, fmtBytes } from '../lib.mjs'

const args = parseArgs()
const env = requireEnv(['SOURCE_DB_URL', 'SUPABASE_S3_ENDPOINT', 'SUPABASE_S3_ACCESS_KEY_ID', 'SUPABASE_S3_SECRET_ACCESS_KEY'])
for (const u of [env.SOURCE_DB_URL, env.SUPABASE_S3_ENDPOINT]) {
  if (!/(127\.0\.0\.1|localhost)/.test(u)) fail('Local stacks only.')
}
const facturas = Number(args.facturas ?? 2000)
const objects = Number(args.objects ?? 400)

console.log(`seeding ${facturas} facturas per account …`)
await sqlExec(env.SOURCE_DB_URL, `
  do $$
  declare
    acc uuid;
    pats uuid[];
    f uuid;
    i int;
  begin
    for acc in select a.id from accounts a where exists (select 1 from patients p where p.account_id = a.id) loop
      continue when exists (select 1 from facturas where account_id = acc and number like 'R-%');
      update clinics set tax_id = 'B00000000' where account_id = acc and tax_id is null;
      select array_agg(id) into pats from (select id from patients where account_id = acc order by id limit 200) s;
      for i in 1..${facturas} loop
        insert into facturas (account_id, patient_id, number, kind, description, amount_cents,
                              tax_base_cents, tax_rate_bp, tax_amount_cents, tax_exemption_code)
        values (acc, pats[1 + i % array_length(pats, 1)], 'R-' || lpad(i::text, 6, '0'), 'simplified',
                'Consulta', 4500 + i % 7, 4500 + i % 7, 0, 0, 'E1')
        returning id into f;
        if i % 100 = 0 then perform annul_factura(f, 'ensayo'); end if;
      end loop;
    end loop;
  end $$;

  insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
  select gen_random_uuid(), u.id, 'Ensayo', 'totp', 'verified', now(), now(),
         upper(translate(encode(extensions.gen_random_bytes(20), 'base64'), '+/=018', 'ABCDEF'))
  from (select id from auth.users order by created_at limit 3) u
  where not exists (select 1 from auth.mfa_factors m where m.user_id = u.id);
`)
const [chain] = await sqlJson(env.SOURCE_DB_URL, `select json_build_object('records', (select count(*) from factura_records),
  'anulaciones', (select count(*) from factura_records where record_type = 'anulacion'),
  'factors', (select count(*) from auth.mfa_factors))`)
console.log(`  ${chain.records} chain records (${chain.anulaciones} anulaciones), ${chain.factors} MFA factors`)

const s3 = new S3Client({
  endpoint: env.SUPABASE_S3_ENDPOINT,
  region: process.env.SUPABASE_S3_REGION ?? 'local',
  forcePathStyle: true,
  credentials: { accessKeyId: env.SUPABASE_S3_ACCESS_KEY_ID, secretAccessKey: env.SUPABASE_S3_SECRET_ACCESS_KEY },
})
const kinds = [
  { bucket: 'patient-files', ext: 'pdf', type: 'application/pdf' },
  { bucket: 'patient-photos', ext: 'jpg', type: 'image/jpeg' },
  { bucket: 'invoice-pdfs', ext: 'pdf', type: 'application/pdf' },
  { bucket: 'whatsapp-media', ext: 'ogg', type: 'audio/ogg' },
  { bucket: 'clinic-logos', ext: 'png', type: 'image/png' },
]
const [acct] = await sqlJson(env.SOURCE_DB_URL, 'select id from accounts order by created_at desc limit 1')
let bytes = 0
console.log(`uploading ${objects} objects …`)
const keys = []
for (let i = 0; i < objects; i++) {
  const k = kinds[i % kinds.length]
  // Log-uniform between 2 KB and 3 MB: mostly small, a few large.
  const size = Math.round(2048 * Math.pow(1536, Math.random()))
  const key = `${acct}/ensayo/${String(i).padStart(5, '0')}-documento de prueba (1).${k.ext}`
  await s3.send(new PutObjectCommand({ Bucket: k.bucket, Key: key, Body: randomBytes(size), ContentType: k.type, CacheControl: 'max-age=3600' }))
  keys.push({ bucket: k.bucket, key, type: k.type })
  bytes += size
}
// Overwrite a few: each gets a new version, so a new key on the target.
for (const o of keys.slice(0, 5)) {
  const body = randomBytes(4096)
  await s3.send(new PutObjectCommand({ Bucket: o.bucket, Key: o.key, Body: body, ContentType: o.type }))
  bytes += body.length
}
console.log(`  ${fmtBytes(bytes)} uploaded`)
