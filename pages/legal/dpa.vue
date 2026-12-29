<script setup lang="ts">
import type { LegalSection } from '~/components/legal/Document.vue'
import { LEGAL_SUBPROCESSORS } from '~/utils/legalSubprocessors'

definePageMeta({ layout: false })

// The contract art. 28.3 GDPR requires between a clinic (controller) and
// QuiroFlow (processor), accepted with the Terms at sign-up: art. 28.9 allows
// electronic form. It follows, point by point, the content art. 28.3 lists and
// the AEPD's guide "Directrices para la elaboración de contratos entre
// responsables y encargados del tratamiento"; a breach is reported in under
// the 72 h the clinic itself has (the guide's own condition).
//
// Annex II repeats what /legal/security describes, and every deadline here is
// a promise somebody has to keep: files deleted in production stay in the
// backup vault until deleted there by hand (infra/cdk/lib/backup-vault-stack.ts
// does not replicate deletions), so closing a clinic includes that step.
const { preference } = useLang()
// English or Spanish only, like the other legal pages (see privacy.vue).
const lang = computed(() => (preference.value === 'es' ? 'es' : 'en'))
const t = (en: string, es: string) => (lang.value === 'es' ? es : en)

useHead({ title: () => t('Data processing agreement — QuiroFlow', 'Contrato de encargado del tratamiento — QuiroFlow') })

const sections = computed<LegalSection[]>(() => [
  {
    id: 'parties',
    title: t('1. Parties and purpose', '1. Partes y objeto'),
    body: [
      t(
        'The clinic that holds the account is the controller. Columnaquiro S.L., NIF B16365504, Calle Vivons 29, Bajo Izquierdo, 46006 Valencia, Spain ("QuiroFlow") is the processor. This agreement authorises QuiroFlow to process, on the clinic\'s behalf, the personal data needed to provide the service. Annex I describes that processing.',
        'La clínica titular de la cuenta es la responsable del tratamiento. Columnaquiro S.L., NIF B16365504, Calle Vivons 29, Bajo Izquierdo, 46006 Valencia, España («QuiroFlow») es la encargada. Este contrato habilita a QuiroFlow para tratar, por cuenta de la clínica, los datos personales necesarios para prestar el servicio. El anexo I describe ese tratamiento.',
      ),
      t(
        'It does not cover the data QuiroFlow processes as controller, such as the account holder\'s and billing data, which the privacy policy explains.',
        'No cubre los datos que QuiroFlow trata como responsable, como los del titular de la cuenta y los de facturación, que se explican en la política de privacidad.',
      ),
    ],
  },
  {
    id: 'duration',
    title: t('2. Duration', '2. Duración'),
    body: [
      t(
        'It lasts as long as the service contract and, after that, until QuiroFlow has returned or deleted the data. The duty of confidentiality has no end date.',
        'Dura lo mismo que el contrato del servicio y, después, hasta que QuiroFlow haya devuelto o borrado los datos. El deber de confidencialidad no tiene fecha de fin.',
      ),
    ],
  },
  {
    id: 'instructions',
    title: t('3. The clinic\'s instructions', '3. Instrucciones de la clínica'),
    body: [
      t(
        'QuiroFlow processes the data only on the clinic\'s documented instructions, also for international transfers, and never for its own purposes. The instructions are this agreement, the terms of service, what the clinic sets up and does in the application, and what it asks for in writing at hola@quiroflow.com.',
        'QuiroFlow trata los datos solo siguiendo instrucciones documentadas de la clínica, también para las transferencias internacionales, y nunca para fines propios. Las instrucciones son este contrato, las condiciones del servicio, lo que la clínica configura y hace en la aplicación y lo que pida por escrito a hola@quiroflow.com.',
      ),
      t(
        'If EU or Spanish law obliged QuiroFlow to process the data in another way, it would tell the clinic first, unless that law forbids it. If QuiroFlow believes an instruction breaks data protection law, it will say so immediately and can wait to carry it out until the clinic confirms or changes it.',
        'Si el Derecho de la Unión o el español obligara a QuiroFlow a tratar los datos de otra forma, avisaría antes a la clínica, salvo que esa norma lo prohíba. Si QuiroFlow considera que una instrucción infringe la normativa de protección de datos, lo dirá de inmediato y podrá esperar a cumplirla hasta que la clínica la confirme o la cambie.',
      ),
    ],
  },
  {
    id: 'confidentiality',
    title: t('4. Confidentiality', '4. Confidencialidad'),
    body: [
      t(
        'Only the people who need it to run the service can access the data. They have committed in writing to confidentiality, or are bound to it by law, and know the security measures they must follow. QuiroFlow keeps the proof of this available to the clinic.',
        'Solo acceden a los datos las personas que lo necesitan para prestar el servicio. Se han comprometido por escrito a la confidencialidad, o están obligadas a ella por ley, y conocen las medidas de seguridad que deben seguir. QuiroFlow tiene la prueba de ello a disposición de la clínica.',
      ),
    ],
  },
  {
    id: 'security',
    title: t('5. Security', '5. Seguridad'),
    body: [
      t(
        'QuiroFlow applies the measures of Annex II, chosen for the risk of processing health data (art. 32 GDPR), and reviews them at least once a year. It can replace them with others as long as the level of protection does not fall.',
        'QuiroFlow aplica las medidas del anexo II, elegidas según el riesgo de tratar datos de salud (art. 32 RGPD), y las revisa al menos una vez al año. Puede sustituirlas por otras siempre que no baje el nivel de protección.',
      ),
    ],
  },
  {
    id: 'subprocessors',
    title: t('6. Subprocessors', '6. Subencargados'),
    body: [
      t(
        'The clinic gives general authorisation to use the subprocessors in Annex III. QuiroFlow will email the account\'s owners at least 30 days before adding or replacing one. The clinic can object within 15 days, on reasonable data protection grounds. If no solution is found, it can end the contract before the change, with a refund of what it has paid and not used. If a replacement is urgent for security or continuity, QuiroFlow will give notice as soon as possible and the clinic keeps the same right.',
        'La clínica autoriza con carácter general el uso de los subencargados del anexo III. QuiroFlow avisará por email a los propietarios de la cuenta con al menos 30 días antes de añadir o sustituir alguno. La clínica puede oponerse en 15 días, por motivos razonables de protección de datos. Si no se encuentra una solución, puede terminar el contrato antes del cambio, con devolución de lo pagado y no disfrutado. Si una sustitución es urgente por seguridad o continuidad, QuiroFlow avisará lo antes posible y la clínica conserva el mismo derecho.',
      ),
      t(
        'QuiroFlow binds each subprocessor by contract to data protection obligations equivalent to these, and answers to the clinic if one does not comply. Providers the clinic hires or connects with its own account are not QuiroFlow\'s subprocessors.',
        'QuiroFlow obliga por contrato a cada subencargado a cumplir obligaciones de protección de datos equivalentes a estas, y responde ante la clínica si alguno no cumple. Los proveedores que la clínica contrata o conecta con su propia cuenta no son subencargados de QuiroFlow.',
      ),
    ],
  },
  {
    id: 'transfers',
    title: t('7. International transfers', '7. Transferencias internacionales'),
    body: [
      t(
        'The database and the files are stored in the European Union. Some subprocessors in Annex III process data outside the European Economic Area. That is only done with a safeguard from Chapter V of the GDPR: an adequacy decision, such as the EU-U.S. Data Privacy Framework, standard contractual clauses or binding corporate rules. Annex III shows which one applies. If a safeguard stops being valid, QuiroFlow will put another in place or stop the transfer.',
        'La base de datos y los archivos se guardan en la Unión Europea. Algunos subencargados del anexo III tratan datos fuera del Espacio Económico Europeo. Solo se hace con una garantía del capítulo V del RGPD: una decisión de adecuación, como el Marco de Privacidad de Datos UE-EE. UU., cláusulas contractuales tipo o normas corporativas vinculantes. El anexo III indica cuál se aplica. Si una garantía deja de ser válida, QuiroFlow pondrá otra o detendrá la transferencia.',
      ),
    ],
  },
  {
    id: 'rights',
    title: t('8. Patients\' rights', '8. Derechos de los pacientes'),
    body: [
      t(
        'The clinic answers requests for access, rectification, erasure, restriction, portability and objection, and those about automated decisions. The application gives it tools to do so. If somebody sends a request to QuiroFlow, it will forward it to the clinic within 2 working days, without answering it, and will help with what the clinic cannot do itself.',
        'La clínica atiende las solicitudes de acceso, rectificación, supresión, limitación, portabilidad y oposición, y las relativas a decisiones automatizadas. La aplicación le da herramientas para hacerlo. Si alguien envía una solicitud a QuiroFlow, la remitirá a la clínica en 2 días laborables, sin responderla, y ayudará con lo que la clínica no pueda hacer por sí misma.',
      ),
      t(
        'Informing patients, when their data is collected, is up to the clinic.',
        'Informar a los pacientes, cuando se recogen sus datos, corresponde a la clínica.',
      ),
    ],
  },
  {
    id: 'breaches',
    title: t('9. Security breaches', '9. Brechas de seguridad'),
    body: [
      t(
        'If a security breach affects the clinic\'s data, QuiroFlow will email the account\'s owners without undue delay, and within 48 hours of becoming aware of it at the latest. It will say, as far as it is known:',
        'Si una brecha de seguridad afecta a los datos de la clínica, QuiroFlow avisará por email a los propietarios de la cuenta sin dilación indebida y, como máximo, en las 48 horas siguientes a tener constancia de ella. Indicará, en la medida en que se sepa:',
      ),
      [
        t('what happened, and roughly what data and how many people it affects;', 'qué ha pasado y, de forma aproximada, a qué datos y a cuántas personas afecta;'),
        t('the likely consequences;', 'las consecuencias probables;'),
        t('what has been done or is proposed to fix it and limit the damage;', 'qué se ha hecho o se propone para corregirla y limitar los daños;'),
        t('who to contact.', 'con quién hablar.'),
      ],
      t(
        'What is not known at first will follow as it is. Notifying the authority and, where required, the patients is up to the clinic, with QuiroFlow\'s help.',
        'Lo que no se sepa al principio se enviará en cuanto se conozca. Notificar a la autoridad y, cuando proceda, a los pacientes corresponde a la clínica, con la ayuda de QuiroFlow.',
      ),
    ],
  },
  {
    id: 'assistance',
    title: t('10. Help and proof of compliance', '10. Ayuda y prueba del cumplimiento'),
    body: [
      t(
        'QuiroFlow helps the clinic, with the information it has, in impact assessments, prior consultations with the authority and its security obligations. It keeps a record of the processing it does for its clinics (art. 30.2 GDPR). The contact for data protection matters is hola@quiroflow.com.',
        'QuiroFlow ayuda a la clínica, con la información de que dispone, en las evaluaciones de impacto, las consultas previas a la autoridad y sus obligaciones de seguridad. Lleva un registro de los tratamientos que hace por cuenta de sus clínicas (art. 30.2 RGPD). El contacto para asuntos de protección de datos es hola@quiroflow.com.',
      ),
      t(
        'It gives the clinic the information needed to show that it complies with art. 28 GDPR, and allows and contributes to audits, by the clinic or an auditor it appoints who is bound to confidentiality. They are arranged with 30 days\' notice, no more than once a year, in working hours and without access to other clinics\' data. The notice and the yearly limit do not apply after a breach or if an authority requires the audit. Each party pays its own costs.',
        'Pone a disposición de la clínica la información necesaria para demostrar que cumple el art. 28 RGPD, y permite y facilita auditorías, de la clínica o de un auditor que designe y esté obligado a la confidencialidad. Se acuerdan con 30 días de antelación, como máximo una vez al año, en horario laboral y sin acceso a datos de otras clínicas. El preaviso y el límite anual no se aplican tras una brecha o si la auditoría la exige una autoridad. Cada parte paga sus gastos.',
      ),
    ],
  },
  {
    id: 'end',
    title: t('11. Return and deletion', '11. Devolución y borrado'),
    body: [
      t(
        'When the service ends, the clinic chooses whether to have the data returned, to itself or to the provider it names, or deleted. It has at least 30 days to export it. QuiroFlow deletes the data from the active systems within 30 days of the clinic\'s instruction, and the backup copies within the following 90 days. Until then the copies are blocked and used for nothing else. It confirms the deletion in writing if asked.',
        'Al terminar el servicio, la clínica elige si se le devuelven los datos, a ella o al proveedor que designe, o si se borran. Tiene al menos 30 días para exportarlos. QuiroFlow borra los datos de los sistemas activos en los 30 días siguientes a la instrucción de la clínica, y las copias de seguridad en los 90 días siguientes. Hasta entonces, las copias quedan bloqueadas y no se usan para nada más. Confirma el borrado por escrito si se le pide.',
      ),
      t(
        'If the clinic gives no instruction, the terms of service apply: nothing is deleted before 12 months, nor without 30 days\' warning. QuiroFlow keeps, blocked, only what the law obliges it to keep or what it needs while it could be held liable. The clinic must export the clinical records it is obliged to keep before asking for their deletion.',
        'Si la clínica no da instrucciones, se aplican las condiciones del servicio: no se borra nada antes de 12 meses, ni sin avisar 30 días antes. QuiroFlow conserva, bloqueado, solo lo que la ley le obligue a conservar o lo que necesite mientras se le pueda exigir responsabilidad. La clínica debe exportar las historias clínicas que esté obligada a conservar antes de pedir su borrado.',
      ),
    ],
  },
  {
    id: 'clinic',
    title: t('12. The clinic\'s obligations', '12. Obligaciones de la clínica'),
    body: [
      [
        t('Have a legal basis for the data it puts into QuiroFlow, and inform its patients.', 'Tener una base legal para los datos que introduce en QuiroFlow e informar a sus pacientes.'),
        t('Carry out an impact assessment, and any prior consultation, when required.', 'Hacer la evaluación de impacto y las consultas previas cuando sean obligatorias.'),
        t('Give lawful instructions, and set its team\'s permissions and the retention period correctly.', 'Dar instrucciones lícitas y configurar bien los permisos de su equipo y el plazo de conservación.'),
        t('Supervise the processing, before and during it.', 'Supervisar el tratamiento, antes y durante.'),
      ],
    ],
  },
  {
    id: 'other',
    title: t('13. Liability and applicable law', '13. Responsabilidad y ley aplicable'),
    body: [
      t(
        'Between the parties, the liability limits of the terms of service apply. They do not limit the rights of the people affected (art. 82 GDPR) or the powers of the authorities. If QuiroFlow used the data for other purposes or against this agreement, it would answer as a controller. Spanish law and the GDPR apply. If the Spanish and English versions differ, the Spanish one prevails.',
        'Entre las partes se aplican los límites de responsabilidad de las condiciones del servicio. No limitan los derechos de las personas afectadas (art. 82 RGPD) ni las facultades de las autoridades. Si QuiroFlow usara los datos para otros fines o contra este contrato, respondería como responsable del tratamiento. Se aplican la ley española y el RGPD. Si la versión en español y la inglesa difieren, prevalece la española.',
      ),
      t(
        'This agreement covers the GDPR. A clinic in the United States subject to HIPAA also needs a business associate agreement signed with us before entering patient data: ask for it at hola@quiroflow.com.',
        'Este contrato cubre el RGPD. Una clínica de Estados Unidos sujeta a HIPAA necesita además un business associate agreement firmado con nosotros antes de introducir datos de pacientes: pídelo en hola@quiroflow.com.',
      ),
    ],
  },
  {
    id: 'annex-1',
    title: t('Annex I. The processing', 'Anexo I. El tratamiento'),
    body: [
      [
        t('Purpose: to provide the clinic with the practice-management software, its app and patient portal, messaging, billing, migration from other programs and support.', 'Finalidad: prestar a la clínica el programa de gestión, su app y portal de pacientes, la mensajería, la facturación, la migración desde otros programas y el soporte.'),
        t('Operations: collection, recording, storage, consultation, modification, sending on the clinic\'s instructions, export, restriction and deletion, and automated analysis when the clinic uses the AI features.', 'Operaciones: recogida, registro, conservación, consulta, modificación, envío por instrucción de la clínica, exportación, limitación y supresión, y análisis automatizado cuando la clínica usa las funciones de IA.'),
        t('People: patients, their relatives and legal representatives, including minors; people who ask the clinic for information; and the clinic\'s staff.', 'Personas: pacientes, sus familiares y representantes legales, incluidos menores; personas que piden información a la clínica; y el personal de la clínica.'),
        t('Data: identity and contact details, date of birth, appointments, messages and voice notes, documents and signatures, invoices and payments, and the staff\'s working-hours and contract data if the clinic uses those features.', 'Datos: identificación y contacto, fecha de nacimiento, citas, mensajes y notas de voz, documentos y firmas, facturas y pagos, y los datos de jornada y contrato del personal si la clínica usa esas funciones.'),
        t('Special categories: health data (clinical history, notes, forms, exercises, posture photos and tests), and any others the clinic decides to record.', 'Categorías especiales: datos de salud (historia clínica, notas, formularios, ejercicios, fotos posturales y pruebas), y otras que la clínica decida registrar.'),
      ],
    ],
  },
  {
    id: 'annex-2',
    title: t('Annex II. Security measures', 'Anexo II. Medidas de seguridad'),
    body: [
      [
        t('Encryption in transit (TLS) and at rest (AES-256) of the database, files and backups.', 'Cifrado en tránsito (TLS) y en reposo (AES-256) de la base de datos, los archivos y las copias de seguridad.'),
        t('Each clinic\'s data isolated in the database itself, and roles and permissions within each clinic.', 'Datos de cada clínica aislados en la propia base de datos, y roles y permisos dentro de cada clínica.'),
        t('Two-factor login available to everyone, which the clinic can make compulsory.', 'Doble factor disponible para todos, que la clínica puede hacer obligatorio.'),
        t('A log of changes and of access to patients\' records that cannot be edited or deleted.', 'Registro de cambios y de accesos a las fichas de pacientes que no se puede editar ni borrar.'),
        t('Daily database backups and a replica of the files, in a separate account protected against deletion.', 'Copias diarias de la base de datos y réplica de los archivos, en una cuenta aparte protegida contra el borrado.'),
        t('Technical access limited to the people who run the service, with a record of administrative actions on the infrastructure, reviewed automatically every day.', 'Acceso técnico limitado a quienes mantienen el servicio, con registro de las acciones de administración sobre la infraestructura, revisado automáticamente cada día.'),
        t('Error reports with no patient data, and pseudonymous identifiers instead of names.', 'Informes de errores sin datos de pacientes, con identificadores seudónimos en lugar de nombres.'),
        t('Automated tests of every change to the software before it is released, and security updates to the servers.', 'Pruebas automáticas de cada cambio del programa antes de publicarlo, y actualizaciones de seguridad de los servidores.'),
      ],
    ],
  },
])
</script>

<template>
  <LegalDocument
    :title="t('Data processing agreement', 'Contrato de encargado del tratamiento')"
    :updated="t('Last updated: 29 December 2026', 'Última actualización: 29 de diciembre de 2026')"
    :intro="t('The agreement required by article 28 of the General Data Protection Regulation (GDPR) between each clinic and QuiroFlow. It is part of the terms of service and is accepted with them. If your clinic needs a signed copy, ask for it at hola@quiroflow.com.', 'El contrato que exige el artículo 28 del Reglamento General de Protección de Datos (RGPD) entre cada clínica y QuiroFlow. Forma parte de las condiciones del servicio y se acepta con ellas. Si tu clínica necesita una copia firmada, pídela en hola@quiroflow.com.')"
    :sections="sections"
  >
    <div id="annex-3" class="scroll-mt-6">
      <h2 class="text-[15px] font-semibold text-ink-900">{{ t('Annex III. Subprocessors', 'Anexo III. Subencargados') }}</h2>
      <ul class="mt-2 list-disc space-y-1.5 pl-5" data-cy="subprocessors">
        <li v-for="p in LEGAL_SUBPROCESSORS" :key="p.name">
          <strong>{{ p.name }}</strong> ({{ p.purpose[lang] }}) — {{ p.location[lang] }}; {{ p.basis[lang] }}.<template v-if="p.note"> {{ p.note[lang] }}.</template>
        </li>
      </ul>
    </div>
    <p class="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
      <NuxtLink to="/legal/terms" class="text-brand-text hover:text-brand-hover">{{ t('Terms of service', 'Condiciones del servicio') }}</NuxtLink>
      <NuxtLink to="/legal/privacy" class="text-brand-text hover:text-brand-hover">{{ t('Privacy policy', 'Política de privacidad') }}</NuxtLink>
      <NuxtLink to="/legal/security" class="text-brand-text hover:text-brand-hover">{{ t('Security & data protection', 'Seguridad y protección de datos') }}</NuxtLink>
    </p>
  </LegalDocument>
</template>
