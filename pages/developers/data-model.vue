<script setup lang="ts">
definePageMeta({ layout: 'developers' })
const { link, useDocHead } = useDevPortal()
useDocHead(
  'Data model',
  'How patients, appointments, bonos, receipts, payments and VeriFactu facturas relate in QuiroFlow, and which of them the API reads and writes.',
  'data-model',
)

// The diagram's boxes. `api` is the path that reads it, or null for a record
// the API does not reach yet; those are drawn dashed.
interface Box {
  key: string
  x: number
  y: number
  name: string
  api: string | null
}
const W = 150
const H = 52
const BOXES: Box[] = [
  { key: 'clinic', x: 10, y: 10, name: 'Clinic', api: '/clinics' },
  { key: 'practitioner', x: 200, y: 10, name: 'Practitioner', api: '/practitioners' },
  { key: 'type', x: 390, y: 10, name: 'Appointment type', api: '/appointment-types' },
  { key: 'service', x: 580, y: 10, name: 'Service', api: '/services' },
  { key: 'patient', x: 10, y: 140, name: 'Patient', api: '/patients' },
  { key: 'appointment', x: 200, y: 140, name: 'Appointment', api: '/appointments' },
  { key: 'receipt', x: 390, y: 140, name: 'Receipt', api: '/invoices' },
  { key: 'payment', x: 580, y: 140, name: 'Payment', api: '/payments' },
  { key: 'bono', x: 200, y: 270, name: 'Bono', api: null },
  { key: 'factura', x: 580, y: 270, name: 'Factura', api: null },
]

// An arrow from one box's edge to another's, with its label where it fits.
const ARROWS: { d: string; label?: string; lx?: number; ly?: number; anchor?: 'start' | 'middle' | 'end' }[] = [
  { d: 'M160 166 H198', label: 'has', lx: 179, ly: 157 },
  { d: 'M350 166 H388', label: 'billed', lx: 369, ly: 157 },
  { d: 'M540 166 H578', label: 'paid by', lx: 559, ly: 157 },
  { d: 'M85 62 L245 138' },
  { d: 'M275 62 V138' },
  { d: 'M465 62 L305 138' },
  { d: 'M655 62 L500 138', label: 'line items', lx: 600, ly: 104 },
  { d: 'M275 270 V194', label: 'sessions used', lx: 283, ly: 236, anchor: 'start' },
  { d: 'M350 296 L600 194', label: 'sold for', lx: 486, ly: 254 },
  { d: 'M655 194 V268', label: 'one per payment', lx: 647, ly: 236, anchor: 'end' },
]
</script>

<template>
  <DevportalPage
    title="Data model"
    lead="The records a clinic's day is made of, how they point at each other, and which of them the API reads and writes."
  >
    <p>
      QuiroFlow is built for chiropractic and physiotherapy clinics in Spain, so some of its records have no exact English equivalent. This
      page explains the ones you will meet through the API. Spanish words that turn up in the app and in clinic conversations are in the
      <NuxtLink :to="link('glossary')">glossary</NuxtLink>.
    </p>

    <figure data-md-skip class="my-6">
      <div class="overflow-x-auto rounded-card border border-line bg-surface p-4">
        <svg viewBox="0 0 740 332" class="dm-diagram w-full min-w-[620px]" role="img" aria-labelledby="dm-title">
          <title id="dm-title">
            A patient has appointments. Each appointment is at a clinic, with a practitioner, of an appointment type. An appointment is billed
            on a receipt, which is paid by payments. A bono is sold for a payment and its sessions are used by appointments. A factura is
            issued for each payment.
          </title>
          <defs>
            <marker id="dm-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0 L8 4 L0 8 z" class="dm-head" />
            </marker>
          </defs>
          <g v-for="arrow in ARROWS" :key="arrow.d">
            <path :d="arrow.d" class="dm-line" marker-end="url(#dm-arrow)" />
            <text v-if="arrow.label" :x="arrow.lx" :y="arrow.ly" :text-anchor="arrow.anchor ?? 'middle'" class="dm-label">{{ arrow.label }}</text>
          </g>
          <g v-for="box in BOXES" :key="box.key">
            <rect :x="box.x" :y="box.y" :width="W" :height="H" rx="8" class="dm-box" :class="{ 'dm-box-off': !box.api }" />
            <text :x="box.x + 14" :y="box.y + 22" class="dm-name">{{ box.name }}</text>
            <text :x="box.x + 14" :y="box.y + 40" class="dm-api">{{ box.api ?? 'not in the API' }}</text>
          </g>
        </svg>
      </div>
      <figcaption class="mt-2 text-[12.5px] text-ink-faint">Dashed: kept by QuiroFlow, not readable through the API yet.</figcaption>
    </figure>

    <h2>The account and its catalog</h2>
    <p>
      A token belongs to one <strong>clinic account</strong>, which is the practice: its team, its patients, its money. An account has one
      or more <strong>clinics</strong>, the physical locations, each with its own address, timezone and opening hours. The catalog around them
      is read-only through the API (<code>catalog:read</code>):
    </p>
    <ul>
      <li><strong>Practitioners</strong> are the members of the team who see patients, each with their own weekly hours.</li>
      <li>
        <strong>Appointment types</strong> are what can be booked: a first visit, an adjustment, a check-up. Each has a length, a price and a
        <code>stage</code> such as <code>first_visit</code> or <code>adjustment</code>, which the clinic's reports count by.
      </li>
      <li><strong>Services</strong> are the other things a clinic sells, with a price and a tax rate.</li>
    </ul>

    <h2>Patients</h2>
    <p>
      One record per person, which clinic staff call the <em>ficha</em>. Children have their own record, with
      <code>tutor_patient_id</code> pointing at the adult responsible for them. <code>balance_cents</code> is what the patient owes the clinic
      (positive) or has paid ahead (negative), worked out by QuiroFlow from their receipts and payments. Store your own id in
      <code>external_reference</code>, which is unique per account and can be filtered on.
    </p>
    <p>
      Clinical notes, documents and uploaded files belong to the patient too, but they are not in the API, nor in any webhook.
    </p>

    <h2>Appointments</h2>
    <p>
      A visit: one patient, at one clinic, with one practitioner, of one appointment type, from <code>starts_at</code> to
      <code>ends_at</code> in UTC. <code>status</code> is <code>booked</code>, <code>completed</code>, <code>cancelled</code> or
      <code>no_show</code>. A cancelled appointment is kept, because cancellations are part of the clinic's record and its reports.
      <code>source</code> says where it was booked: the clinic's calendar, the online booking page, the waiting list, the AI receptionist or
      the API. How booking works is in <NuxtLink :to="link('booking')">Booking appointments</NuxtLink>.
    </p>

    <h2>Receipts and payments</h2>
    <p>
      What a patient owes and what they pay are kept apart. A <strong>receipt</strong> is a charge: usually one per visit, with its line
      items, saying what the visit cost. In the app it is called a <em>recibo</em>; in the API it is an <strong>invoice</strong>
      (<code>/invoices</code>), with <code>status</code> <code>unpaid</code>, <code>paid</code> or <code>void</code>. A refund is a receipt of
      its own, with <code>is_refund</code> set and <code>refunds_invoice_id</code> pointing at the one it refunds.
    </p>
    <p>
      A <strong>payment</strong> (<code>/payments</code>) is money arriving: cash, card, transfer or the clinic's own methods, and the receipt
      it settles in <code>invoice_id</code>. Two methods are not money arriving: <code>credit</code> is the patient spending a balance they
      already paid, and <code>write_off</code> is a debt the clinic has forgiven. Leave both out when you add up takings.
    </p>
    <p>Both are read-only through the API (<code>billing:read</code>).</p>

    <h2>Bonos</h2>
    <p>
      A <em>bono</em> is a prepaid pack of sessions, such as ten adjustments for a set price, and the usual way patients pay in Spanish
      clinics. It can be shared within a family. Selling a bono is a payment with no <code>invoice_id</code>, because it settles no single
      visit. Each visit then uses one of its sessions: that visit's receipt is paid from the bono, so it shows as paid without a payment of
      its own. A membership's monthly fee is likewise a payment with no <code>invoice_id</code>.
    </p>
    <p>
      Bonos and memberships themselves are not in the API yet. If you add up a patient's spending, count the bono's payment once, not again
      for each visit it covers.
    </p>

    <h2>Facturas</h2>
    <p>
      A <em>factura</em> is the fiscal invoice Spanish law requires, and it is a different thing from a receipt. QuiroFlow issues at most one
      factura per payment, describing what that money bought, under <strong>VeriFactu</strong>: the Spanish tax agency's (AEAT's) system in
      which each factura is chained to the one before it by a hash and sent to the agency. A factura is either full, with the patient's tax
      id and address, or simplified, without them. Once issued it cannot be edited or deleted; a mistake is corrected by issuing a corrective
      one, a <em>rectificativa</em>.
    </p>
    <DevportalCallout tone="warning">
      Facturas are not in the API, and receipts are not facturas. Do not issue your own fiscal invoices for visits a clinic charges in
      QuiroFlow: QuiroFlow already issues them, and the same sale would be declared twice.
    </DevportalCallout>

    <h2>Conventions</h2>
    <ul>
      <li>Every id is a UUID. An id from another clinic account answers <code>404</code>, exactly like an id that does not exist.</li>
      <li>Money is an integer number of cents: <code>4500</code> is 45,00 €.</li>
      <li>Timestamps are UTC ISO 8601. Clinic hours are wall-clock times in the clinic's <code>timezone</code>.</li>
    </ul>
  </DevportalPage>
</template>

<style scoped>
.dm-box {
  fill: rgb(var(--color-surface));
  stroke: rgb(var(--color-line-control));
  stroke-width: 1;
}
.dm-box-off {
  stroke-dasharray: 4 3;
}
.dm-line {
  fill: none;
  stroke: rgb(var(--color-line-control));
  stroke-width: 1;
}
.dm-head {
  fill: rgb(var(--color-line-control));
}
.dm-name {
  font-size: 13px;
  fill: rgb(var(--color-ink-900));
}
.dm-api {
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, monospace;
  font-size: 11px;
  fill: rgb(var(--color-ink-faint));
}
.dm-label {
  font-size: 11px;
  fill: rgb(var(--color-ink-muted2));
  paint-order: stroke;
  stroke: rgb(var(--color-surface));
  stroke-width: 4px;
}
</style>
