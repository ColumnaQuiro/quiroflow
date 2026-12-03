<script setup lang="ts">
// "Rebuild templates from PracticeHub" under Treatment notes and Form
// responses, where people look for it; it started out only under Signed forms,
// because that is where the website sign-in it needs was first asked for.
//
// The sign-in is saved for the account (email, password, session, trusted
// device), so a clinic that connected under Signed forms sees the button
// straight away; one that has not gets the same sign-in form here.
const t = useT()

const { status, busy, error, act } = usePracticeHubWeb(() => false)
const anyRunning = computed(() => status.value?.job.status === 'running' || status.value?.invoiceOriginals.job.status === 'running')
</script>

<template>
  <!-- Nothing until the status is known, and nothing without a PracticeHub address: Connection says so. -->
  <section v-if="status?.hasAddress" class="border-t border-line-row pt-4" data-cy="ph-templates-step">
    <p class="text-[13px] text-ink-700">
      {{ t('PracticeHub’s API does not give the forms as its editor has them, so this reads them from its website with your PracticeHub sign-in. It is the same sign-in as Signed forms and is saved: enter it once.', 'La API de PracticeHub no da los formularios tal como están en su editor, así que esto los lee de su web con tu acceso a PracticeHub. Es el mismo acceso que Formularios firmados y queda guardado: se introduce una sola vez.') }}
    </p>
    <ImportPracticeHubWebSignIn :status="status" :busy="busy" :locked="anyRunning" :act="act">
      <ImportPracticeHubTemplatesRebuild v-model:status="status" v-model:error="error" :busy="busy" />
    </ImportPracticeHubWebSignIn>
    <p v-if="error" class="mt-3 text-[12.5px] text-danger-text">{{ error }}</p>
  </section>
</template>
