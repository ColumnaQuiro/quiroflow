<script setup lang="ts">
import { RATE_LIMIT_REQUESTS, RATE_LIMIT_WINDOW_SECONDS } from '~/utils/apiContract'

definePageMeta({ layout: 'developers' })
const { link, useDocHead } = useDevPortal()
useDocHead(
  'Security',
  'What QuiroFlow guarantees about clinic data and API tokens, what an integration must do itself, and a checklist before going live.',
  'security',
)

const CHECKLIST = [
  'The token lives on your server, in a secret store or an environment variable, and never in a browser, a mobile app or a repository.',
  'The token carries only the scopes the integration uses.',
  'The token has an app name and a contact email, so the clinic knows whose it is.',
  'Authorization headers and webhook secrets are kept out of your logs.',
  'Every webhook delivery is verified against its signature before anything is done with it.',
  'A 401 stops the integration and alerts someone; it is not retried.',
  'A 429 waits for Retry-After; a 409 is handled, not retried.',
  'Every POST sends an Idempotency-Key.',
  'Patients marked do_not_contact are never messaged, and marketing goes only to those who agreed to it.',
  'No clinical detail is stored in metadata or anywhere you do not need it.',
  'The clinic has agreed in writing how you process its patients’ data.',
  'You know how to rotate the token, and who at the clinic can do it.',
  'The integration was tried end to end against a test clinic. See Testing your integration.',
]
</script>

<template>
  <DevportalPage
    title="Security"
    lead="A clinic's API token reaches health data. This page says what QuiroFlow does to protect it, what your integration has to do, and what to check before you go live."
  >
    <h2>What QuiroFlow guarantees</h2>

    <h3>Tokens</h3>
    <ul>
      <li>
        A token is generated in the browser and shown once. QuiroFlow keeps only its SHA-256 hash, so nobody at QuiroFlow can read it back,
        and a copy of our database would not reveal it.
      </li>
      <li>
        Its scopes are fixed when it is created; a token never gains one later. It can be made to expire after 30 or 90 days.
      </li>
      <li>
        Only staff with access to Settings → Developers can create, rotate or revoke tokens. Revoking takes effect on the very next request.
        Rotating makes a new token and keeps the old one working for a grace period the clinic chooses, from none to a week. See
        <NuxtLink :to="link('authentication')">Authentication</NuxtLink>.
      </li>
    </ul>

    <h3>One clinic's data, and nothing else</h3>
    <p>
      Every API request is limited to the account the token belongs to. There is no parameter that widens it, and an id from another account
      answers <code>404</code>, exactly like one that does not exist, so the API cannot be used to find out what other clinics hold. Inside
      QuiroFlow itself, the same separation is enforced by the database: row-level security on every table limits each person to their own
      clinic's rows, and patients to their own records.
    </p>

    <h3>Two-factor sign-in, enforced by the database</h3>
    <p>
      A clinic can require an authenticator code from its staff on top of their password. That is enforced by a policy on every table, not
      only by a screen: a session signed in with a password alone reads nothing. An API token is not a sign-in and is not asked for a second
      factor, which is why it has to be kept like a password.
    </p>

    <h3>A record of every change and every request</h3>
    <ul>
      <li>
        Changes to patients, appointments, receipts, payments, the clinic's settings and its API tokens go into the clinic's activity log, with
        the values before and after. Changes made through the API are there too, marked as automatic.
      </li>
      <li>
        Every API request goes into the clinic's request log in Settings → Developers: method, path, status, time, token and request id. The
        clinic can see exactly what an integration has done.
      </li>
    </ul>

    <h3>Limits and the rest</h3>
    <ul>
      <li>
        Each token may make {{ RATE_LIMIT_REQUESTS }} requests every {{ RATE_LIMIT_WINDOW_SECONDS }} seconds, so a leaked or runaway token
        cannot read a clinic out in one go. See <NuxtLink :to="link('rate-limits')">Rate limits</NuxtLink>.
      </li>
      <li>The API is HTTPS only.</li>
      <li>
        Clinical notes, documents and uploaded files are not in the API or in webhooks. Webhook payloads carry only the fields the API
        publishes, and every delivery is signed with HMAC-SHA256 and the endpoint's own secret.
      </li>
      <li>
        A patient marked <em>do not contact</em> cannot be booked or sent a WhatsApp message through the API.
      </li>
    </ul>

    <h2>What your integration must do</h2>
    <ul>
      <li>
        <strong>Keep the token on your server.</strong> Never in a web page, a mobile app, a browser extension or a repository: anything sent
        to a device can be read off it. A patient-facing booking widget calls your server, and your server calls QuiroFlow.
      </li>
      <li>
        <strong>Ask for the narrowest scopes.</strong> A booking integration has no use for <code>billing:read</code>, and a token that cannot
        read invoices cannot leak them. Use one token per integration and per clinic, so one can be revoked without stopping the others.
      </li>
      <li>
        <strong>Keep secrets out of logs.</strong> Redact the <code>Authorization</code> header and webhook secrets in request logging, error
        trackers and support tickets.
      </li>
      <li>
        <strong>Verify every webhook.</strong> Compute the signature over the raw body and compare it in constant time before acting on
        anything. See <NuxtLink :to="link('webhooks')">Webhooks</NuxtLink>.
      </li>
      <li>
        <strong>Treat what you read as health data.</strong> Under the GDPR, the fact that someone is a clinic's patient is health data. Keep
        only what you need, for as long as you need it, encrypted at rest, and agree with the clinic in writing how you process it on its
        behalf.
      </li>
      <li>
        <strong>Respect consent.</strong> Do not message a patient marked <code>do_not_contact</code>, and send marketing only through the
        channels in their <code>marketing_channels</code>.
      </li>
      <li>
        <strong>Handle failures as they are meant.</strong> A <code>401</code> means the token no longer works: stop and tell someone, do not
        retry. A <code>403</code> names the scope you are missing. See <NuxtLink :to="link('errors')">Errors</NuxtLink>.
      </li>
      <li>
        <strong>Plan for rotation.</strong> Make the token a setting you can change without a release, so a rotation is a five-minute job.
      </li>
    </ul>

    <h2>If something goes wrong</h2>
    <p>
      If a token may have leaked, the clinic revokes it, or rotates it with no grace period, and the old one stops on the next request. Then
      read the request log for that token to see what it did. Tell the clinic as soon as you know: they may have to report a breach of
      patient data. For anything you find in QuiroFlow itself, write to <a href="mailto:hola@quiroflow.com">hola@quiroflow.com</a>.
    </p>

    <h2>Launch checklist</h2>
    <ol>
      <li v-for="item in CHECKLIST" :key="item">{{ item }}</li>
    </ol>
  </DevportalPage>
</template>
