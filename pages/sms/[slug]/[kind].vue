<script setup lang="ts">
// A US clinic's text-message terms (/sms/<slug>/terms) and privacy policy
// (/sms/<slug>/privacy). Toll-free verification asks for both URLs, for the
// business the texts come from, and is refused without them; a clinic's own
// website often has neither. The consent box on the booking page links here.
//
// English only, like the rest of what a US clinic's patients read about
// texting: carriers review it in English. Not machine-translated into the
// interface catalogs (no t()), for the same reason as pages/legal.
definePageMeta({ layout: false })

const route = useRoute()
const slug = route.params.slug as string
const kind = route.params.kind as string
if (kind !== 'terms' && kind !== 'privacy') {
  throw createError({ statusCode: 404, statusMessage: 'Page not found', fatal: true })
}

type Program = { name: string; legalName: string; phone: string | null; email: string | null; address: string | null }
const { data: program, error } = await useFetch<Program>('/api/public-booking/sms-program', { query: { slug } })
if (error.value || !program.value) {
  throw createError({ statusCode: 404, statusMessage: 'Page not found', fatal: true })
}

const p = computed(() => program.value!)
const isTerms = computed(() => kind === 'terms')
const operator = computed(() => (p.value.legalName !== p.value.name ? `${p.value.legalName} ("${p.value.name}")` : p.value.name))
const contact = computed(() => [p.value.phone, p.value.email].filter(Boolean).join(' · '))

useHead({ title: () => `${isTerms.value ? 'Text message terms' : 'Privacy policy'} — ${p.value.name}` })
</script>

<template>
  <div class="min-h-screen bg-surface">
    <div class="mx-auto max-w-[680px] px-5 py-12 sm:py-16">
      <p class="text-[13px] text-ink-muted">{{ p.name }}</p>
      <h1 class="mt-1 text-2xl font-semibold text-ink-900">{{ isTerms ? 'Text message terms' : 'Privacy policy' }}</h1>
      <p class="mt-1 text-[13px] text-ink-muted">Last updated: December 17, 2026</p>

      <!-- Terms: the program, as carriers ask it to be described. -->
      <section v-if="isTerms" class="mt-8 space-y-6 text-[14px] leading-relaxed text-ink-700" data-cy="sms-terms">
        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">The program</h2>
          <p class="mt-2">{{ operator }} sends text messages about your appointments: a confirmation when an appointment is booked, a reminder before it, and a notice if it is moved or cancelled. We do not send marketing or promotional texts.</p>
          <p class="mt-2">The texts are sent through QuiroFlow, the scheduling software the practice uses.</p>
        </div>
        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">How you join</h2>
          <p class="mt-2">You receive texts about your appointments when you give us your mobile number as a patient of the practice, or when you tick the box as you book online or on a patient form. Receiving them is optional and is not a condition of booking or of care: tell the front desk, or reply STOP, and we will not text you.</p>
        </div>
        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">How often</h2>
          <p class="mt-2">Message frequency varies with your appointments, usually two messages for each one. Message and data rates may apply.</p>
        </div>
        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">Stopping and help</h2>
          <p class="mt-2">Reply <strong>STOP</strong> at any time to stop receiving texts. You will receive one message confirming it, and no more after that. Reply <strong>START</strong> to join again. Reply <strong>HELP</strong> for help<template v-if="contact">, or contact us at {{ contact }}</template>.</p>
        </div>
        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">Delivery</h2>
          <p class="mt-2">Carriers are not liable for delayed or undelivered messages.</p>
        </div>
        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">Privacy</h2>
          <p class="mt-2">How we handle your information is described in our <NuxtLink :to="`/sms/${slug}/privacy`" class="text-ink-900 underline underline-offset-2">privacy policy</NuxtLink>.</p>
        </div>
      </section>

      <!-- Privacy: what a messaging privacy policy has to say, including the
           carriers' required statement that mobile numbers and consent are
           never shared for marketing. -->
      <section v-else class="mt-8 space-y-6 text-[14px] leading-relaxed text-ink-700" data-cy="sms-privacy">
        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">Who we are</h2>
          <p class="mt-2">This policy is from {{ operator }}<template v-if="p.address">, {{ p.address }}</template>. It covers the information we use to schedule your visits and to send you appointment messages.</p>
        </div>
        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">What we collect</h2>
          <p class="mt-2">Your name, mobile number, email address, the appointments you book with us, and whether we may send you text messages, with since when and how that was set.</p>
        </div>
        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">How we use it</h2>
          <p class="mt-2">To book and manage your appointments and to send you confirmations, reminders and notices about them. We text the mobile number you gave us, only about your appointments, and you can stop it at any time by replying STOP.</p>
        </div>
        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">Who we share it with</h2>
          <p class="mt-2">Only with the service providers that deliver our messages on our behalf: QuiroFlow, our scheduling software, and its messaging provider. They may use it only to provide that service to us.</p>
          <p class="mt-2">No mobile information will be shared with third parties or affiliates for marketing or promotional purposes. Text messaging opt-in data and consent are not shared with any third parties.</p>
        </div>
        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">How long we keep it</h2>
          <p class="mt-2">For as long as you are a patient of the practice, and afterwards for as long as the law requires us to keep patient records.</p>
        </div>
        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">Your choices</h2>
          <p class="mt-2">You can ask us to see, correct or delete your information, or to stop texts, at any time<template v-if="contact"> by contacting us at {{ contact }}</template>. Our <NuxtLink :to="`/sms/${slug}/terms`" class="text-ink-900 underline underline-offset-2">text message terms</NuxtLink> describe the messages themselves.</p>
        </div>
      </section>
    </div>
  </div>
</template>
