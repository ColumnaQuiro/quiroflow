<script setup lang="ts">
definePageMeta({ layout: 'developers' })
const { link, useDocHead } = useDevPortal()
useDocHead(
  'Testing your integration',
  'Get a test clinic, tag test records with metadata, and start a real clinic with ten records before the rest.',
  'testing',
)

const tagged = `curl -X POST https://app.quiroflow.com/api/public/v1/patients \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "first_name": "Prueba",
    "last_name": "Uno",
    "email": "you+qf-test-1@yourcompany.com",
    "external_reference": "test-0001",
    "metadata": { "test": "true", "run": "2027-03-01" }
  }'`

const findTagged = `GET /api/public/v1/patients?metadata[test]=true
GET /api/public/v1/patients?external_reference=like:test-`

const tidy = `# Cancel a test appointment (it stays in the calendar as cancelled)
curl -X DELETE https://app.quiroflow.com/api/public/v1/appointments/c41e… \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN"

# Mark a test patient inactive
curl -X PATCH https://app.quiroflow.com/api/public/v1/patients/0b4e9f3a-… \\
  -H "Authorization: Bearer $QUIROFLOW_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{ "status": "inactive" }'`

const firstTen = `GET /api/public/v1/patients?page_size=10&order=created_at.asc`
</script>

<template>
  <DevportalPage
    title="Testing your integration"
    lead="Build against a test clinic, mark everything you create as a test, and when a real clinic goes live, start with ten records."
  >
    <p>
      QuiroFlow has no separate sandbox: every token belongs to a real clinic account, and a booking made with it is a real booking that
      sends real messages. So the way to test is an account of your own, filled with invented people.
    </p>

    <h2>Getting a test clinic</h2>
    <ul>
      <li>
        <strong>A free trial.</strong> Sign up at <a href="https://app.quiroflow.com/signup">app.quiroflow.com/signup</a>. A trial is the whole
        product, API included, in an account that is yours alone. Create a token there under Settings → Developers.
      </li>
      <li>
        <strong>A demo clinic.</strong> Write to <a href="mailto:hola@quiroflow.com">hola@quiroflow.com</a> and say what you are building. We
        can give you a clinic already filled with invented patients, practitioners and a week of appointments, which is quicker when you need
        data to read.
      </li>
    </ul>
    <p>
      Never develop against a clinic's live account, even one that has given you a token: its patients get the confirmations and reminders
      your tests set off.
    </p>

    <h2>Setting it up</h2>
    <p>A new trial account is empty. Before <code>GET /availability</code> has anything to offer, it needs, in Settings:</p>
    <ol>
      <li>a clinic, with its opening hours;</li>
      <li>a practitioner who works at that clinic, with their weekly hours;</li>
      <li>an appointment type, with its length.</li>
    </ol>
    <p>
      Give invented patients an email address and phone number that reach you, such as <code>you+qf-test-1@yourcompany.com</code>. A booked
      appointment sends its confirmation to the patient, and you want to see it, not send it to a stranger.
    </p>

    <h2>Tagging test records</h2>
    <p>
      Mark everything you create, so it can be found and tidied away later, and so nobody mistakes it for a real person. Two fields do it:
      <code>metadata</code> for your own labels, and <code>external_reference</code> with a prefix you can search for.
    </p>
    <DevportalCode :code="tagged" language="curl" />
    <p>
      <NuxtLink :to="link('metadata')">Metadata</NuxtLink> comes back on every response and webhook, so your code can skip test records.
      Both can be searched for: <code>GET /patients</code> and <code>GET /appointments</code> filter on a metadata value, and on a prefix of
      <code>external_reference</code>:
    </p>
    <DevportalCode :code="findTagged" language="http" />
    <p>
      The API never deletes. Cancel test appointments and mark test patients inactive; a person at the clinic can delete them in QuiroFlow if
      they want them gone.
    </p>
    <DevportalCode :code="tidy" language="curl" />

    <h2>Start a real clinic with ten records</h2>
    <p>
      When a clinic is ready to go live, do not point the integration at its whole database at once. Whatever the integration does, do it to
      ten records first, and look at them in QuiroFlow with someone from the clinic:
    </p>
    <ul>
      <li>
        <strong>Reading:</strong> fetch one page of ten, and check each one against what the clinic sees on screen.
        <DevportalCode :code="firstTen" language="http" />
      </li>
      <li>
        <strong>Writing:</strong> create or update ten patients, or book ten appointments, then open each patient's record and the calendar
        with the clinic. Check names, phone numbers, times in the clinic's own timezone, and the practitioner.
      </li>
    </ul>
    <p>
      Only then send a hundred, and then the rest. A mistake in ten records is a few minutes of tidying; in two thousand, it is the clinic's
      week, and messages that cannot be unsent.
    </p>

    <h2>What reaches real people</h2>
    <p>Through the API, these send messages or start work at the clinic:</p>
    <ul>
      <li>Booking an appointment with status <code>booked</code>: the patient's confirmation, and later the clinic's reminders.</li>
      <li>Cancelling: the practitioner is told, the clinic's cancellation automations run, and the time may be offered to the waiting list.</li>
      <li>Moving an appointment: the practitioner is told.</li>
      <li><code>POST /whatsapp/send</code>: a WhatsApp message, at once.</li>
      <li><code>POST /leads</code>: a new lead in the clinic's pipeline, and whatever follow-up the clinic has set up for leads.</li>
    </ul>
    <p>
      Appointments written as already <code>completed</code> or <code>cancelled</code> send nothing, which is what to use when copying in
      history.
    </p>

    <h2>Seeing what happened</h2>
    <ul>
      <li>
        The request log in <strong>Settings → Developers</strong> lists every call, newest first, and can be narrowed to one token or to
        errors.
      </li>
      <li>
        Every response carries an <code>X-QuiroFlow-Request-Id</code>. Log it with your own records; quote it when you write to us.
      </li>
      <li>
        Each webhook endpoint keeps a delivery log in <strong>Settings → Developers → Webhooks</strong>. A webhook needs an
        <code>https://</code> URL, so while developing, receive it on a public HTTPS address that forwards to your machine.
      </li>
    </ul>
  </DevportalPage>
</template>
