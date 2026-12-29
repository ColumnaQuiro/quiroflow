<script setup lang="ts">
import { LEGAL_SUBPROCESSORS } from '~/utils/legalSubprocessors'

definePageMeta({ layout: false })

// The subprocessors come from utils/legalSubprocessors.ts, the same list
// /legal/security shows, so the two pages cannot drift apart. The facts
// behind it (regions, transfer safeguards) are recorded there.
const { preference } = useLang()
// English or Spanish only: the legal text is not machine-translated, so a
// Portuguese or German reader gets the English (scripts/i18n-extract.mjs
// leaves these pages out of the catalogs for the same reason).
const lang = computed(() => (preference.value === 'es' ? 'es' : 'en'))
const t = (en: string, es: string) => (lang.value === 'es' ? es : en)

useHead({ title: () => t('Privacy policy — QuiroFlow', 'Política de privacidad — QuiroFlow') })
</script>

<template>
  <div class="min-h-screen bg-surface-page">
    <div class="mx-auto max-w-[720px] px-4 py-12 sm:px-6 sm:py-16">
      <div class="flex items-center justify-between gap-4">
        <NuxtLink to="/" class="text-[13px] font-normal text-brand-text hover:text-brand-hover">&larr; QuiroFlow</NuxtLink>
        <AuthLangToggle />
      </div>

      <h1 class="mt-8 text-2xl font-semibold text-ink-900">{{ t('Privacy policy', 'Política de privacidad') }}</h1>
      <p class="mt-1 text-[13px] text-ink-faint">{{ t('Last updated: 29 December 2026', 'Última actualización: 29 de diciembre de 2026') }}</p>

      <div class="mt-8 rounded-card border border-line bg-surface p-5 text-[13.5px] leading-relaxed text-ink-700">
        <p class="font-normal text-ink-900">{{ t('Who this policy covers, and who it doesn\'t', 'A quién se aplica esta política, y a quién no') }}</p>
        <p class="mt-2">
          {{
            t(
              'QuiroFlow ("we", "us") is the software clinics use to run their practice. For a clinic\'s own patient data (appointments, clinical notes, billing, messages) the clinic is the data controller and QuiroFlow is its data processor under Art. 28 GDPR, acting only on the clinic\'s instructions. This policy describes what QuiroFlow itself does as a company: the account and staff data we hold directly, and our role as a processor. It does not replace the privacy notice each clinic gives its own patients; each clinic is responsible for that.',
              'QuiroFlow ("nosotros") es el programa que usan las clínicas para gestionar su consulta. De los datos de pacientes de cada clínica (citas, notas clínicas, facturación, mensajes) la clínica es la responsable del tratamiento y QuiroFlow es su encargado según el art. 28 del RGPD, y solo actúa siguiendo sus instrucciones. Esta política describe lo que hace QuiroFlow como empresa: los datos de cuentas y del personal que tratamos directamente, y nuestro papel como encargado. No sustituye a la información de privacidad que cada clínica da a sus propios pacientes; eso es responsabilidad de cada clínica.',
            )
          }}
          {{ t('The terms of that role are in the', 'Las condiciones de ese papel están en el') }}
          <NuxtLink to="/legal/dpa" class="text-brand-text hover:text-brand-hover">{{ t('data processing agreement', 'contrato de encargado del tratamiento') }}</NuxtLink>.
        </p>
      </div>

      <section class="mt-8 space-y-6 text-[13.5px] leading-relaxed text-ink-700">
        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">{{ t('1. Who we are', '1. Quiénes somos') }}</h2>
          <p class="mt-2">Columnaquiro S.L., NIF B16365504, Calle Vivons 29, Bajo Izquierdo, 46006 Valencia, {{ t('Spain', 'España') }}. {{ t('Contact', 'Contacto') }}: hola@quiroflow.com{{ t(', also for data protection matters.', ', también para asuntos de protección de datos.') }}</p>
        </div>

        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">{{ t('2. What data we process, and why', '2. Qué datos tratamos y para qué') }}</h2>
          <ul class="mt-2 list-disc space-y-1.5 pl-5">
            <li>
              <strong>{{ t('Clinic staff accounts', 'Cuentas del personal de la clínica') }}</strong>
              {{ t('(name, email, role): to provide the service and manage access, under our contract with the clinic (GDPR Art. 6(1)(b)).', '(nombre, email, rol): para prestar el servicio y gestionar los accesos, en virtud de nuestro contrato con la clínica (art. 6.1.b RGPD).') }}
            </li>
            <li>
              <strong>{{ t('Contract and billing data', 'Datos del contrato y de facturación') }}</strong>
              {{ t('(the account holder\'s contact and tax details, plan, payments, and which version of our terms was accepted and when): to manage the contract (GDPR Art. 6(1)(b)) and meet our tax and accounting obligations (Art. 6(1)(c)). Stripe processes the card details; we do not store them.', '(datos de contacto y fiscales del titular de la cuenta, plan, pagos, y qué versión de nuestras condiciones se aceptó y cuándo): para gestionar el contrato (art. 6.1.b RGPD) y cumplir nuestras obligaciones fiscales y contables (art. 6.1.c). Los datos de la tarjeta los trata Stripe; nosotros no los guardamos.') }}
            </li>
            <li>
              <strong>{{ t('Patient data entered by clinics', 'Datos de pacientes que introducen las clínicas') }}</strong>
              {{ t('(appointments, clinical notes, billing, messages, uploaded files): processed strictly on each clinic\'s instructions, as its processor. We do not decide why this data is collected or how it is used.', '(citas, notas clínicas, facturación, mensajes, archivos): tratados estrictamente según las instrucciones de cada clínica, como su encargado. No decidimos para qué se recogen ni cómo se usan.') }}
            </li>
            <li>
              <strong>{{ t('Device and usage data', 'Datos del dispositivo y de uso') }}</strong>
              {{ t('(app opens, push-notification tokens): to operate and improve the mobile app, which is our legitimate interest (GDPR Art. 6(1)(f)).', '(aperturas de la app, identificadores de notificaciones): para hacer funcionar y mejorar la app móvil, que es nuestro interés legítimo (art. 6.1.f RGPD).') }}
            </li>
            <li data-cy="privacy-location">
              <strong>{{ t('Location, in the patient app', 'Ubicación, en la app del paciente') }}</strong>
              {{
                t(
                  '(precise and approximate location, including in the background): only if the patient uses place-based habit reminders (Cuidarme › Mis hábitos). The patient saves a place, such as home, and the app checks whether they are there, even when the app is closed or not in use, so that a habit reminds them only at that place. The app asks before using location, and the patient can decline and keep reminders by time. Saved places and location readings are kept and processed only on the phone: they are not sent to QuiroFlow, to the clinic or to anyone else, are not used for advertising, and are erased when the patient deletes the place or uninstalls the app. Legal basis: the patient\'s consent (GDPR Art. 6(1)(a)), which they can withdraw at any time in the phone\'s settings.',
                  '(ubicación precisa y aproximada, también en segundo plano): solo si el paciente usa los recordatorios de hábitos por lugar (Cuidarme › Mis hábitos). El paciente guarda un lugar, como su casa, y la app comprueba si está allí, incluso con la app cerrada o sin usar, para que un hábito le avise solo en ese lugar. La app pide permiso antes de usar la ubicación, y el paciente puede negarlo y seguir con recordatorios por horas. Los lugares guardados y las lecturas de ubicación se guardan y se tratan solo en el teléfono: no se envían a QuiroFlow, a la clínica ni a nadie más, no se usan para publicidad y se borran cuando el paciente elimina el lugar o desinstala la app. Base jurídica: el consentimiento del paciente (art. 6.1.a RGPD), que puede retirar en cualquier momento desde los ajustes del teléfono.',
                )
              }}
            </li>
            <li data-cy="privacy-location-payments">
              <strong>{{ t('Location, when a clinic takes a card with Tap to Pay', 'Ubicación, cuando una clínica cobra con Tap to Pay') }}</strong>
              {{
                t(
                  '(precise and approximate location of the staff member\'s phone): only if the clinic turns on Tap to Pay and only on the phones of the staff who take payments with it. Stripe, which processes the payment, needs to know where the phone is to accept cards and to prevent fraud, so its software in the app reads the location while the app is open and sends it to Stripe. It is never read in the background. QuiroFlow does not receive or keep it, the patient\'s location is not used, and it is not used for advertising. The app explains this and asks before using location; without the permission Tap to Pay does not work, and everything else does. Legal basis: the legitimate interest in taking card payments securely (GDPR Art. 6(1)(f)). The permission can be withdrawn at any time in the phone\'s settings.',
                  '(ubicación precisa y aproximada del teléfono del profesional): solo si la clínica activa Tap to Pay y solo en los teléfonos del personal que cobra con él. Stripe, que procesa el pago, necesita saber dónde está el teléfono para aceptar tarjetas y prevenir el fraude, así que su software dentro de la app lee la ubicación con la app abierta y la envía a Stripe. Nunca se lee en segundo plano. QuiroFlow no la recibe ni la guarda, no se usa la ubicación del paciente y no se usa para publicidad. La app lo explica y pide permiso antes de usar la ubicación; sin el permiso, Tap to Pay no funciona y todo lo demás sí. Base jurídica: el interés legítimo en cobrar con tarjeta de forma segura (art. 6.1.f RGPD). El permiso se puede retirar en cualquier momento desde los ajustes del teléfono.',
                )
              }}
            </li>
            <li>
              <strong>{{ t('Security and audit logs', 'Registros de seguridad y auditoría') }}</strong>
              {{ t('(staff sign-ins with IP address and device; who opened or changed which record, and when): to protect the clinic\'s data and let the clinic answer who accessed a patient\'s record (GDPR Art. 32; legitimate interest, Art. 6(1)(f)). Visible only to the clinic\'s owners.', '(inicios de sesión del personal con dirección IP y dispositivo; quién abrió o cambió cada ficha y cuándo): para proteger los datos de la clínica y que pueda responder quién accedió a la historia de un paciente (art. 32 RGPD; interés legítimo, art. 6.1.f). Solo los ven los propietarios de la clínica.') }}
            </li>
            <li id="ai-assistants" data-cy="privacy-ai-assistants">
              <strong>{{ t('AI assistants a staff member connects', 'Asistentes de IA que conecta el personal') }}</strong>
              {{
                t(
                  '(Claude, ChatGPT or another assistant connected through QuiroFlow\'s MCP server): only if the clinic allows it and a staff member connects one, signing in and approving it. The assistant then reads, as that person and within their role, the patients, appointments and free times it asks for; it cannot change anything, and clinical notes, documents, payments and messages are not available to it. What it reads is sent to the assistant\'s provider, which the clinic chooses and which is not a QuiroFlow subprocessor: the clinic is responsible for having an agreement with that provider that lets it share patient data. QuiroFlow does not receive or keep the conversation with the assistant. For each request we record who made it, through which assistant, which tool, whether it worked and how long it took — never what was asked or answered — and every patient record the assistant opens goes to the clinic\'s access log, as opening it in the app does. These records are kept while the clinic\'s account is active. A staff member can disconnect an assistant at any time in Account settings › AI assistants, and it stops working at once.',
                  '(Claude, ChatGPT u otro asistente conectado mediante el servidor MCP de QuiroFlow): solo si la clínica lo permite y alguien del personal conecta uno, iniciando sesión y aprobándolo. El asistente lee entonces, como esa persona y dentro de su rol, los pacientes, citas y huecos libres que pide; no puede cambiar nada, y las notas clínicas, documentos, pagos y mensajes quedan fuera. Lo que lee se envía al proveedor del asistente, que elige la clínica y que no es un subencargado de QuiroFlow: la clínica es responsable de tener con ese proveedor un acuerdo que le permita compartir datos de pacientes. QuiroFlow no recibe ni guarda la conversación con el asistente. De cada petición registramos quién la hizo, con qué asistente, qué herramienta, si funcionó y cuánto tardó — nunca lo que se preguntó ni lo que se respondió —, y cada ficha de paciente que abre el asistente queda en el registro de accesos de la clínica, igual que al abrirla en la app. Estos registros se conservan mientras la cuenta de la clínica esté activa. Cualquier persona puede desconectar su asistente cuando quiera en Ajustes de la cuenta › Asistentes de IA, y deja de funcionar al momento.',
                )
              }}
            </li>
            <li>
              <strong>{{ t('Error reports', 'Informes de errores') }}</strong>
              {{ t('(the page and code location where the app failed, the browser, and the clinic and staff account IDs): to find and fix faults. Request bodies, search terms, cookies and IP addresses are removed before sending; no patient data is included. Legal basis: our legitimate interest in a service that works (GDPR Art. 6(1)(f)).', '(la página y el punto del código donde falló la app, el navegador y los identificadores de la clínica y del usuario): para encontrar y corregir fallos. Antes de enviarlos se quitan los cuerpos de petición, las búsquedas, las cookies y las direcciones IP; no incluyen datos de pacientes. Base jurídica: nuestro interés legítimo en que el servicio funcione (art. 6.1.f RGPD).') }}
            </li>
            <li>
              <strong>{{ t('Support communications:', 'Comunicaciones de soporte:') }}</strong>
              {{ t('to answer clinics that contact us, under the contract or, before there is one, at their request (GDPR Art. 6(1)(b)).', 'para responder a las clínicas que nos escriben, en virtud del contrato o, antes de que exista, a petición suya (art. 6.1.b RGPD).') }}
            </li>
          </ul>
        </div>

        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">{{ t('3. Where data is hosted', '3. Dónde se alojan los datos') }}</h2>
          <p class="mt-2">
            {{
              t(
                'The database and all files are hosted in the EU (Ireland), and the application servers run in the same region. The web app is delivered through Amazon CloudFront, whose network has points outside the EU: a connection made from there passes through the nearest one. How the data is protected is described in',
                'La base de datos y todos los archivos se alojan en la UE (Irlanda), y los servidores de la aplicación funcionan en la misma región. La aplicación web se entrega a través de Amazon CloudFront, cuya red tiene puntos fuera de la UE: una conexión hecha desde allí pasa por el más cercano. Cómo se protegen los datos se explica en',
              )
            }}
            <NuxtLink to="/legal/security" class="text-brand-text hover:text-brand-hover">{{ t('Security & data protection', 'Seguridad y protección de datos') }}</NuxtLink>.
          </p>
        </div>

        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">{{ t('4. Subprocessors', '4. Subencargados') }}</h2>
          <p class="mt-2">
            {{
              t(
                'We use the following subprocessors. Each has its own data processing terms; where data leaves the EU/EEA, the safeguard is shown.',
                'Usamos los siguientes subencargados. Cada uno tiene sus propias condiciones de tratamiento de datos; cuando los datos salen de la UE/EEE, se indica la garantía que se aplica.',
              )
            }}
          </p>
          <ul class="mt-2 list-disc space-y-1.5 pl-5" data-cy="subprocessors">
            <li v-for="p in LEGAL_SUBPROCESSORS" :key="p.name">
              <strong>{{ p.name }}</strong> ({{ p.purpose[lang] }}) — {{ p.location[lang] }}; {{ p.basis[lang] }}.<template v-if="p.note"> {{ p.note[lang] }}.</template>
            </li>
          </ul>
        </div>

        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">{{ t('5. How long we keep data', '5. Cuánto tiempo conservamos los datos') }}</h2>
          <p class="mt-2">
            {{
              t(
                'Staff account data is kept while the clinic\'s account is active. Our own invoices and accounting records are kept for 6 years (art. 30 of the Spanish Commercial Code), and the record that our terms were accepted for as long as claims can arise from the contract. When the contract ends, we delete or return the clinic\'s data as the clinic instructs and the data processing agreement sets out, except what the law requires to be kept. Patient data retention is set by each clinic in Settings › Privacy, in line with health-records law (Spain\'s Ley 41/2002 sets a minimum of 5 years for clinical records, longer in some regions); nothing is deleted without an owner deciding to.',
                'Los datos de las cuentas del personal se conservan mientras la cuenta de la clínica esté activa. Nuestras propias facturas y registros contables se conservan 6 años (art. 30 del Código de Comercio), y la constancia de que se aceptaron nuestras condiciones, mientras puedan surgir reclamaciones del contrato. Al terminar el contrato, borramos o devolvemos los datos de la clínica según nos indique y como establece el contrato de encargado del tratamiento, salvo lo que la ley obliga a conservar. El plazo de conservación de los datos de pacientes lo fija cada clínica en Ajustes › Privacidad, conforme a la normativa sanitaria (la Ley 41/2002 exige al menos 5 años para la historia clínica, más en algunas comunidades); nada se borra sin que lo decida un propietario.',
              )
            }}
          </p>
        </div>

        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">{{ t('6. Your rights', '6. Tus derechos') }}</h2>
          <p class="mt-2">
            {{
              t(
                'If you are a clinic staff member or an account holder, write to hola@quiroflow.com to access, correct or delete the data we hold as controller, receive a copy to take elsewhere, or object to or restrict its use. If something relies on your consent, you can withdraw it at any time. We answer within one month, and may ask for what is strictly needed to check who you are. If you are a patient, please contact your clinic: it is the controller of your health data and handles your request, and we assist it as its processor.',
                'Si formas parte del personal de una clínica o eres titular de una cuenta, escribe a hola@quiroflow.com para acceder a los datos que tratamos como responsables, corregirlos, borrarlos, recibir una copia para llevártela, u oponerte a su uso o limitarlo. Si algo se basa en tu consentimiento, puedes retirarlo en cualquier momento. Respondemos en un mes, y podemos pedirte lo estrictamente necesario para comprobar quién eres. Si eres paciente, dirígete a tu clínica: es la responsable de tus datos de salud y atiende tu solicitud, y nosotros la ayudamos como su encargado.',
              )
            }}
          </p>
        </div>

        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">{{ t('7. Security', '7. Seguridad') }}</h2>
          <p class="mt-2">
            {{
              t(
                'Data is encrypted in transit (HTTPS) and at rest (AES-256). Each clinic\'s data is isolated by row-level security in the database, two-factor login can be made compulsory per clinic, and every change and every opening of a patient\'s record is kept in an audit log that cannot be edited or deleted. The full description is in',
                'Los datos van cifrados en tránsito (HTTPS) y en reposo (AES-256). Los datos de cada clínica están aislados por seguridad a nivel de fila en la base de datos, el doble factor se puede hacer obligatorio por clínica, y cada cambio y cada apertura de la ficha de un paciente quedan en un registro de auditoría que no se puede editar ni borrar. La descripción completa está en',
              )
            }}
            <NuxtLink to="/legal/security" class="text-brand-text hover:text-brand-hover">{{ t('Security & data protection', 'Seguridad y protección de datos') }}</NuxtLink>.
          </p>
        </div>

        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">{{ t('8. Supervisory authority', '8. Autoridad de control') }}</h2>
          <p class="mt-2">
            {{ t('You can lodge a complaint with your local data protection authority: in Spain, the', 'Puedes presentar una reclamación ante la autoridad de protección de datos: en España, la') }}
            <a href="https://www.aepd.es" target="_blank" rel="noopener" class="text-brand-text hover:text-brand-hover">Agencia Española de Protección de Datos (AEPD)</a>.
          </p>
        </div>

        <div>
          <h2 class="text-[15px] font-semibold text-ink-900">{{ t('9. Changes to this policy', '9. Cambios en esta política') }}</h2>
          <p class="mt-2">
            {{
              t(
                'We update the date at the top of this page when this policy changes and, for material changes, notify clinics directly.',
                'Cuando cambie esta política actualizaremos la fecha de arriba y, si el cambio es importante, avisaremos directamente a las clínicas.',
              )
            }}
          </p>
        </div>
      </section>
    </div>
  </div>
</template>
