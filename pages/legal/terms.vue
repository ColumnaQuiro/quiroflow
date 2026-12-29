<script setup lang="ts">
import type { LegalSection } from '~/components/legal/Document.vue'

definePageMeta({ layout: false })

// The contract a clinic accepts when it signs up. What it says the product
// does was checked against the code on 29 Dec 2026: the 15-day trial and the
// grace week (utils/billing.ts), read-only afterwards, what can be exported
// (pages/reports/data-exports.vue, server/utils/patientExport.ts). Change the
// text with the thing it describes, and move LEGAL_VERSION with it.
//
// The law behind the less obvious clauses:
// - Section 10: Regulation (EU) 2023/2854 (Data Act), arts. 23-31. It has no
//   exemption for small SaaS providers; the "Digital Omnibus" that would add
//   one for some older contracts was still a proposal on 29 Dec 2026.
// - Section 12: art. 1102 Código Civil, liability for dolo cannot be waived.
// - Section 15: art. 54.2 LEC, a choice of court inside standard terms is not
//   valid in Spain even between businesses, so the clause does not claim it.
const { preference } = useLang()
// English or Spanish only, like the other legal pages (see privacy.vue).
const lang = computed(() => (preference.value === 'es' ? 'es' : 'en'))
const t = (en: string, es: string) => (lang.value === 'es' ? es : en)

useHead({ title: () => t('Terms of service — QuiroFlow', 'Condiciones del servicio — QuiroFlow') })

const sections = computed<LegalSection[]>(() => [
  {
    id: 'who',
    title: t('1. Who we are and who these terms are for', '1. Quiénes somos y a quién se aplican'),
    body: [
      t(
        'QuiroFlow is a service of Columnaquiro S.L. ("QuiroFlow", "we"), NIF B16365504, Calle Vivons 29, Bajo Izquierdo, 46006 Valencia, Spain, entered in the Valencia Commercial Register, volume 11548, book 8826, folio 61, section 8, sheet V-217556. Contact: hola@quiroflow.com.',
        'QuiroFlow es un servicio de Columnaquiro S.L. («QuiroFlow», «nosotros»), NIF B16365504, Calle Vivons 29, Bajo Izquierdo, 46006 Valencia, España, inscrita en el Registro Mercantil de Valencia, tomo 11548, libro 8826, folio 61, sección 8, hoja V-217556. Contacto: hola@quiroflow.com.',
      ),
      t(
        'These terms are the contract between us and the clinic or professional that opens an account ("the clinic", "you"). The service is only for businesses and professionals, not for consumers. Whoever creates the account declares that they can bind the clinic. Patients who use the app or the portal do so through their clinic, which is the one that provides their care.',
        'Estas condiciones son el contrato entre nosotros y la clínica o profesional que abre una cuenta («la clínica», «tú»). El servicio es solo para empresas y profesionales, no para consumidores. Quien crea la cuenta declara que puede obligar a la clínica. Los pacientes que usan la app o el portal lo hacen a través de su clínica, que es quien les presta la asistencia.',
      ),
    ],
  },
  {
    id: 'contract',
    title: t('2. How the contract is made', '2. Cómo se formaliza el contrato'),
    body: [
      t(
        'The contract is made when you create the account, having had these terms available to read, save and print. We record which version was accepted, by whom and when. It is available in Spanish and English; if the two differ, the Spanish version prevails.',
        'El contrato se celebra cuando creas la cuenta, tras haber podido leer, guardar e imprimir estas condiciones. Registramos qué versión se aceptó, quién y cuándo. Está disponible en español y en inglés; si hay diferencias, prevalece la versión en español.',
      ),
      t(
        'The data processing agreement (app.quiroflow.com/legal/dpa) is part of this contract. On the protection of patients\' data, it prevails over these terms.',
        'El contrato de encargado del tratamiento (app.quiroflow.com/legal/dpa) forma parte de este contrato. En lo relativo a la protección de los datos de los pacientes, prevalece sobre estas condiciones.',
      ),
    ],
  },
  {
    id: 'service',
    title: t('3. The service', '3. El servicio'),
    body: [
      t(
        'QuiroFlow is online practice-management software: diary, patient records, documents, billing, messaging, an app for patients and the other features of the plan you choose. We give the clinic a non-exclusive, non-transferable right to use it while the contract lasts. We can improve or change features; if a change removes something essential from your plan, we will tell you at least 30 days before, and you can end the contract with a refund of what you have paid and not used.',
        'QuiroFlow es un programa de gestión de clínicas en línea: agenda, fichas de pacientes, documentos, facturación, mensajería, una app para pacientes y las demás funciones del plan que elijas. Damos a la clínica un derecho de uso no exclusivo e intransferible mientras dure el contrato. Podemos mejorar o cambiar funciones; si un cambio elimina algo esencial de tu plan, te avisaremos con al menos 30 días y podrás terminar el contrato con devolución de lo pagado y no disfrutado.',
      ),
      t(
        'QuiroFlow is a management tool. It is not intended to diagnose, to decide treatments or to handle emergencies: clinical decisions, and what is written in the record, belong to the professional.',
        'QuiroFlow es una herramienta de gestión. No está destinada a diagnosticar, a decidir tratamientos ni a atender urgencias: las decisiones clínicas y lo que se escribe en la historia corresponden al profesional.',
      ),
      t(
        'Some features depend on third parties the clinic connects with its own account (for example WhatsApp, Stripe, GoCardless or Google). Their own terms and prices apply, and we do not answer for their failures or decisions.',
        'Algunas funciones dependen de terceros que la clínica conecta con su propia cuenta (por ejemplo WhatsApp, Stripe, GoCardless o Google). Se aplican sus propias condiciones y precios, y no respondemos de sus fallos ni de sus decisiones.',
      ),
    ],
  },
  {
    id: 'trial',
    title: t('4. Free trial', '4. Prueba gratuita'),
    body: [
      t(
        'New accounts have a 15-day free trial, with no card needed. If no payment method is added, the account keeps working for 7 more days and then becomes read-only: you can open and export everything, but not change it. Nothing is charged unless you add a payment method. If you add one during those 7 days, the paid period counts from the day the trial ended.',
        'Las cuentas nuevas tienen 15 días de prueba gratuita, sin tarjeta. Si no se añade un método de pago, la cuenta sigue funcionando 7 días más y después queda en solo lectura: puedes abrir y exportar todo, pero no cambiarlo. No se cobra nada si no añades un método de pago. Si lo añades durante esos 7 días, el periodo de pago cuenta desde el día en que terminó la prueba.',
      ),
    ],
  },
  {
    id: 'fees',
    title: t('5. Prices and payment', '5. Precios y pago'),
    body: [
      t(
        'The price is the one shown for your plan and add-ons when you subscribe, and in Subscription. Prices do not include VAT or equivalent taxes, which are added when they apply.',
        'El precio es el que se muestra para tu plan y complementos al contratar, y en Suscripción. Los precios no incluyen IVA ni impuestos equivalentes, que se añaden cuando corresponda.',
      ),
      [
        t('Payment is in advance, by month or by year, by card or the methods shown at checkout, through Stripe.', 'El pago es por adelantado, mensual o anual, con tarjeta o los métodos que se muestren al contratar, a través de Stripe.'),
        t('The subscription renews for the same period until you cancel it.', 'La suscripción se renueva por el mismo periodo hasta que la canceles.'),
        t('Changing plan, professionals or locations adjusts the price in proportion to the days left.', 'Cambiar de plan, de número de profesionales o de sedes ajusta el precio en proporción a los días que quedan.'),
        t('Use above what an add-on includes is charged at the price shown before you use it.', 'El consumo por encima de lo que incluye un complemento se cobra al precio que se muestra antes de usarlo.'),
      ],
      t(
        'We can change prices with at least 30 days\' notice by email. The new price applies from your next renewal, and you can cancel before then.',
        'Podemos cambiar los precios avisando por email con al menos 30 días. El nuevo precio se aplica desde tu siguiente renovación, y puedes cancelar antes.',
      ),
      t(
        'If a payment fails, we will tell you and try again. If it is still unpaid, the account can become read-only until it is settled. Late amounts can carry the interest set by Ley 3/2004 on late payment. We will not delete your data for non-payment without following section 11.',
        'Si un pago falla, te avisaremos y lo intentaremos de nuevo. Si sigue sin pagarse, la cuenta puede quedar en solo lectura hasta que se regularice. Las cantidades vencidas pueden devengar el interés de la Ley 3/2004, de lucha contra la morosidad. No borraremos tus datos por impago sin seguir el apartado 11.',
      ),
    ],
  },
  {
    id: 'clinic',
    title: t('6. What the clinic is responsible for', '6. De qué responde la clínica'),
    body: [
      [
        t('Its patients\' data. The clinic is the controller: it must inform patients, have a legal basis for each use and, for marketing messages, the permission the law requires, separate from consent to treatment.', 'Los datos de sus pacientes. La clínica es la responsable del tratamiento: debe informar a los pacientes, tener una base legal para cada uso y, para los mensajes comerciales, el permiso que exige la ley, aparte del consentimiento para el tratamiento sanitario.'),
        t('The clinical record: what it contains, and keeping it for as long as health law requires.', 'La historia clínica: su contenido y su conservación durante el plazo que exija la normativa sanitaria.'),
        t('Its invoices and taxes. QuiroFlow issues what the clinic sets up; the clinic checks that its tax details, rates and exemptions are right.', 'Sus facturas e impuestos. QuiroFlow emite lo que la clínica configura; la clínica comprueba que sus datos fiscales, tipos y exenciones son correctos.'),
        t('Its team\'s access: personal accounts, passwords that are not shared, the right permissions for each person, and removing whoever leaves. We recommend compulsory two-factor login.', 'Los accesos de su equipo: cuentas personales, contraseñas que no se comparten, los permisos adecuados para cada persona y la baja de quien se marcha. Recomendamos hacer obligatorio el doble factor.'),
        t('Its professional licences and permits.', 'Sus títulos, colegiación y autorizaciones profesionales.'),
        t('Telling us at once at hola@quiroflow.com if it suspects somebody has got into its account.', 'Avisarnos de inmediato en hola@quiroflow.com si sospecha que alguien ha entrado en su cuenta.'),
      ],
    ],
  },
  {
    id: 'acceptable-use',
    title: t('7. Acceptable use', '7. Uso aceptable'),
    body: [
      t('It is not allowed to:', 'No está permitido:'),
      [
        t('use the service for anything unlawful, or send spam or messages people have not agreed to receive;', 'usar el servicio para algo ilícito, ni enviar spam o mensajes que las personas no hayan aceptado recibir;'),
        t('try to reach another clinic\'s data, or get round security measures or limits;', 'intentar acceder a los datos de otra clínica, ni saltarse las medidas de seguridad o los límites;'),
        t('upload malicious code, or overload the service on purpose;', 'subir código malicioso ni sobrecargar el servicio a propósito;'),
        t('copy, resell or decompile the software, except where the law allows it and does not let us forbid it;', 'copiar, revender o descompilar el programa, salvo cuando la ley lo permita sin que podamos prohibirlo;'),
        t('upload content that infringes other people\'s rights.', 'subir contenido que infrinja derechos de otras personas.'),
      ],
      t(
        'If you find a security problem, write to us: reporting it in good faith is not a breach. For a serious breach, or a risk to other clinics or patients, we can suspend the access affected for as long as needed. We will tell you why, beforehand if possible.',
        'Si encuentras un problema de seguridad, escríbenos: avisar de buena fe no es un incumplimiento. Ante un incumplimiento grave, o un riesgo para otras clínicas o pacientes, podemos suspender el acceso afectado el tiempo necesario. Te diremos el motivo, si es posible antes de hacerlo.',
      ),
    ],
  },
  {
    id: 'ai',
    title: t('8. Artificial intelligence features', '8. Funciones de inteligencia artificial'),
    body: [
      t(
        'The AI receptionist, the reply drafts and the other AI features can make mistakes. The clinic decides whether to turn on the AI receptionist and within what limits, supervises its conversations and stays responsible for its relationship with patients. AI answers are not health advice.',
        'La recepcionista IA, los borradores de respuesta y las demás funciones de IA pueden equivocarse. La clínica decide si activa la recepcionista IA y con qué límites, supervisa sus conversaciones y sigue siendo responsable de la relación con sus pacientes. Las respuestas de la IA no son consejo sanitario.',
      ),
      t(
        'People must know when they are talking to an AI (art. 50 of Regulation (EU) 2024/1689). A clinic that turns on the AI receptionist must not hide it from its patients or present it as a person, and must keep the notices that QuiroFlow provides for this. This does not replace the obligations the law places on us as provider.',
        'Las personas deben saber cuándo están hablando con una IA (art. 50 del Reglamento (UE) 2024/1689). La clínica que active la recepcionista IA no puede ocultarlo a sus pacientes ni presentarla como una persona, y debe mantener los avisos que QuiroFlow ofrezca para ello. Esto no sustituye a las obligaciones que la ley nos impone como proveedor.',
      ),
    ],
  },
  {
    id: 'availability',
    title: t('9. Availability and support', '9. Disponibilidad y soporte'),
    body: [
      t(
        'We work to keep the service available at all times, but we do not guarantee that it will never be interrupted, and we do not promise a specific uptime percentage. We announce planned maintenance that will be noticed in advance whenever we can, and do it outside usual clinic hours when possible.',
        'Trabajamos para que el servicio esté siempre disponible, pero no garantizamos que no haya interrupciones ni nos comprometemos a un porcentaje concreto de disponibilidad. Avisamos con antelación, siempre que podamos, de los mantenimientos programados que se vayan a notar, y los hacemos fuera del horario habitual de las clínicas cuando es posible.',
      ),
      t(
        'Support is by email at hola@quiroflow.com and from the app. We answer on working days in Valencia, serious incidents first.',
        'El soporte se da por email en hola@quiroflow.com y desde la aplicación. Respondemos en días laborables en Valencia, primero las incidencias graves.',
      ),
    ],
  },
  {
    id: 'your-data',
    title: t('10. Your data, and moving to another provider', '10. Tus datos y el cambio de proveedor'),
    body: [
      t(
        'The data you put into QuiroFlow is yours. You can export it whenever you want, at no cost, also while the account is read-only. As Regulation (EU) 2023/2854 (Data Act) provides, you can move to another provider or to your own systems like this:',
        'Los datos que metes en QuiroFlow son tuyos. Puedes exportarlos cuando quieras y sin coste, también con la cuenta en solo lectura. Como prevé el Reglamento (UE) 2023/2854 (Reglamento de Datos), puedes pasarte a otro proveedor o a tus propios sistemas así:',
      ),
      [
        t('Write to hola@quiroflow.com saying you are moving, or that you just want your data deleted. You choose the date, and we will never ask for more than two months\' notice.', 'Escribe a hola@quiroflow.com diciendo que te cambias, o que solo quieres que borremos tus datos. Tú eliges la fecha, y nunca te pediremos más de dos meses de preaviso.'),
        t('From the end of that notice, the move is completed within 30 days. If that were technically impossible, we would tell you why within 14 working days and give another date, no later than 7 months. You can extend the period once if you need to.', 'Desde que termina ese preaviso, el cambio se completa en un máximo de 30 días. Si fuera técnicamente imposible, te diríamos por qué en 14 días laborables y te daríamos otra fecha, como máximo a 7 meses. Tú puedes prolongar el plazo una vez si lo necesitas.'),
        t('Meanwhile we keep the service running and secure, and give you and whoever you name reasonable help and the information needed.', 'Mientras tanto mantenemos el servicio en marcha y seguro, y te damos a ti y a quien designes una ayuda razonable y la información necesaria.'),
        t('What can be exported: patients, their history of changes, appointments, care plans, treatment notes, form answers, attached files, invoices and payments, in common formats such as CSV, PDF and the original files. What is not yet available as a bulk download, we prepare on request.', 'Qué se puede exportar: pacientes, su registro de cambios, citas, planes de cuidados, notas de tratamiento, respuestas de formularios, archivos adjuntos, facturas y pagos, en formatos habituales como CSV, PDF y los archivos originales. Lo que todavía no se pueda descargar en bloque, lo preparamos si lo pides.'),
        t('What is not included: the software itself, its internal configuration and our security records, whose disclosure would expose trade secrets or other clinics. This never prevents or delays the move.', 'Qué no se incluye: el propio programa, su configuración interna y nuestros registros de seguridad, cuya entrega expondría secretos empresariales o a otras clínicas. Esto nunca impide ni retrasa el cambio.'),
        t('You have at least 30 more days after the move to collect your data. We then delete it as section 11 says.', 'Después del cambio tienes al menos 30 días más para recuperar tus datos. Después los borramos como indica el apartado 11.'),
        t('We do not charge for the move.', 'No cobramos por el cambio.'),
      ],
      t(
        'The contract ends when the move is complete or, if you only asked for deletion, when the notice ends. We will confirm it to you. Where the servers are, and what we do if an authority outside the EU asks for data, is described at app.quiroflow.com/legal/security.',
        'El contrato termina cuando se completa el cambio o, si solo has pedido el borrado, cuando acaba el preaviso. Te lo confirmaremos. Dónde están los servidores y qué hacemos si una autoridad de fuera de la UE pide datos se explica en app.quiroflow.com/legal/security.',
      ),
    ],
  },
  {
    id: 'termination',
    title: t('11. Length and end of the contract', '11. Duración y fin del contrato'),
    body: [
      t(
        'There is no minimum stay. You can cancel in Subscription whenever you like: it stops the next renewal, and you keep what you have paid for until the end of the period. Periods already started are not refunded, except when the contract ends because of our breach, in the other cases these terms provide for, or when the law requires it.',
        'No hay permanencia. Puedes cancelar cuando quieras en Suscripción: se detiene la siguiente renovación y conservas lo que has pagado hasta el final del periodo. Los periodos ya empezados no se devuelven, salvo que el contrato termine por incumplimiento nuestro, en los demás casos previstos en estas condiciones o cuando lo exija la ley.',
      ),
      t(
        'Either of us can end the contract if the other seriously breaches it and does not put it right within 15 days of being told. We can also stop offering the service with at least 90 days\' notice, refunding what has been paid and not used.',
        'Cualquiera de las partes puede terminar el contrato si la otra lo incumple gravemente y no lo corrige en 15 días desde el aviso. También podemos dejar de ofrecer el servicio avisando con al menos 90 días y devolviendo lo pagado y no disfrutado.',
      ),
      t(
        'When it ends, the account stays read-only for at least 30 days so you can export your data. We delete it when you tell us to, as the data processing agreement sets out. If you give no instruction, we will not delete clinical records before 12 months, nor without warning you by email 30 days before. We keep what the law obliges us to keep.',
        'Al terminar, la cuenta queda en solo lectura al menos 30 días para que puedas exportar tus datos. Los borramos cuando nos lo indiques, como establece el contrato de encargado del tratamiento. Si no nos das instrucciones, no borraremos historias clínicas antes de 12 meses, ni sin avisarte por email 30 días antes. Conservamos lo que la ley nos obligue a conservar.',
      ),
    ],
  },
  {
    id: 'liability',
    title: t('12. Liability', '12. Responsabilidad'),
    body: [
      t(
        'We answer for the damage we cause by breaching this contract, with these limits:',
        'Respondemos de los daños que causemos por incumplir este contrato, con estos límites:',
      ),
      [
        t('Our total liability for everything that happens in a 12-month period is limited to what the clinic has paid us for the service in the 12 months before the event.', 'Nuestra responsabilidad total por todo lo ocurrido en un periodo de 12 meses se limita a lo que la clínica nos haya pagado por el servicio en los 12 meses anteriores al hecho.'),
        t('We do not answer for lost profits, lost patients or reputation, or other indirect damage.', 'No respondemos del lucro cesante, de la pérdida de pacientes o de reputación ni de otros daños indirectos.'),
        t('Nor for what is caused by the clinic\'s misuse, by third-party services it connects, or by events outside our reasonable control.', 'Tampoco de lo causado por un mal uso de la clínica, por servicios de terceros que conecte o por hechos fuera de nuestro control razonable.'),
      ],
      t(
        'These limits do not apply to wilful misconduct or gross negligence, to death or personal injury, or to any other liability the law does not allow to be limited. They do not affect the rights that patients and other people have against either of us under data protection law.',
        'Estos límites no se aplican en caso de dolo o culpa grave, de muerte o daños personales, ni a cualquier otra responsabilidad que la ley no permita limitar. No afectan a los derechos que la normativa de protección de datos da a los pacientes y a otras personas frente a cualquiera de las partes.',
      ),
      t(
        'The clinic answers for the damage its breach of these terms causes us, including claims from third parties about the content it uploads or the messages it sends.',
        'La clínica responde de los daños que nos cause al incumplir estas condiciones, incluidas las reclamaciones de terceros por el contenido que suba o los mensajes que envíe.',
      ),
    ],
  },
  {
    id: 'ip',
    title: t('13. Intellectual property and confidentiality', '13. Propiedad intelectual y confidencialidad'),
    body: [
      t(
        'The software, the brand and the content of QuiroFlow belong to us or to whoever licenses them to us. The clinic\'s data, texts, logos and files belong to the clinic, which only allows us to use them to provide the service. If you send us suggestions, we can use them without owing you anything.',
        'El programa, la marca y los contenidos de QuiroFlow son nuestros o de quien nos los licencia. Los datos, textos, logotipos y archivos de la clínica son de la clínica, que solo nos permite usarlos para prestar el servicio. Si nos envías sugerencias, podemos usarlas sin deberte nada por ello.',
      ),
      t(
        'Each of us will keep confidential the other\'s non-public information, during the contract and for 5 years after it. For patients\' data the duty has no end date.',
        'Cada parte mantendrá confidencial la información no pública de la otra, durante el contrato y 5 años después. Para los datos de los pacientes, el deber no tiene fecha de fin.',
      ),
    ],
  },
  {
    id: 'changes',
    title: t('14. Changes to these terms', '14. Cambios en estas condiciones'),
    body: [
      t(
        'We can change these terms for legal, technical or business reasons. If the change matters to you, we will email the account\'s owners at least 30 days before. If you do not agree, you can end the contract before it takes effect, with a refund of what you have paid and not used. Accounts opened before this version are covered by it from 30 days after we send them that notice.',
        'Podemos cambiar estas condiciones por motivos legales, técnicos o de negocio. Si el cambio te afecta de forma relevante, avisaremos por email a los propietarios de la cuenta con al menos 30 días. Si no estás de acuerdo, puedes terminar el contrato antes de que entre en vigor, con devolución de lo pagado y no disfrutado. A las cuentas abiertas antes de esta versión se les aplica a partir de los 30 días de enviarles ese aviso.',
      ),
      t(
        'You cannot transfer the contract without our agreement, which we will not refuse without reason if you sell or transfer the clinic. If a clause turns out not to be valid, the rest still applies.',
        'No puedes ceder el contrato sin nuestro acuerdo, que no negaremos sin motivo si vendes o traspasas la clínica. Si una cláusula resulta no ser válida, el resto se sigue aplicando.',
      ),
    ],
  },
  {
    id: 'law',
    title: t('15. Law and courts', '15. Ley aplicable y tribunales'),
    body: [
      t(
        'Spanish law applies. If there is a problem, write to us first: we will try to solve it within 30 days. Otherwise, the competent courts are those the law determines and, where the law allows it to be agreed in terms like these, those of the city of Valencia.',
        'Se aplica la ley española. Si hay un problema, escríbenos primero: intentaremos resolverlo en 30 días. Si no se resuelve, serán competentes los tribunales que determine la ley y, cuando la ley permita pactarlo en condiciones como estas, los de la ciudad de Valencia.',
      ),
    ],
  },
])
</script>

<template>
  <LegalDocument
    :title="t('Terms of service', 'Condiciones del servicio')"
    :updated="t('Last updated: 29 December 2026', 'Última actualización: 29 de diciembre de 2026')"
    :intro="t('These are the terms on which a clinic uses QuiroFlow. We have tried to write them so they can be read.', 'Estas son las condiciones con las que una clínica usa QuiroFlow. Hemos intentado escribirlas para que se puedan leer.')"
    :sections="sections"
  >
    <p class="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
      <NuxtLink to="/legal/dpa" class="text-brand-text hover:text-brand-hover">{{ t('Data processing agreement', 'Contrato de encargado del tratamiento') }}</NuxtLink>
      <NuxtLink to="/legal/privacy" class="text-brand-text hover:text-brand-hover">{{ t('Privacy policy', 'Política de privacidad') }}</NuxtLink>
      <NuxtLink to="/legal/security" class="text-brand-text hover:text-brand-hover">{{ t('Security & data protection', 'Seguridad y protección de datos') }}</NuxtLink>
    </p>
  </LegalDocument>
</template>
