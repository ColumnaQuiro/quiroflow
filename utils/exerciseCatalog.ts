// QuiroFlow's starter catalogue of home exercises, so a clinic does not write
// every one from scratch. Each has an animated demonstration, rendered in 3D
// by scripts/exercise-catalog/3d/ into public/exercise-catalog/<slug>.mp4
// (with a <slug>.jpg poster) from the movements in
// scripts/exercise-catalog/exercises.py -- a MakeHuman person and clothes
// (CC0) and our own props, ours to ship.
//
// Nothing here is in a clinic's library until someone adds it: adding copies
// the name, instructions and dose into an `exercises` row with starter_key
// set (useExerciseCatalog), so the clinic can then edit or archive its copy
// like any other, and patients see the copy. The slug is what keeps the
// video attached, and what stops the same one being added twice.
//
// Text is in both languages and taken in the language of whoever adds it,
// the same as anything else typed into the library.

export interface CatalogText {
  en: string
  es: string
}

export type CatalogRegion = 'neck' | 'shoulder' | 'back' | 'hip' | 'leg' | 'breathing' | 'reflexes'

export interface CatalogExercise {
  slug: string
  region: CatalogRegion
  name: CatalogText
  instructions: CatalogText
  sets: number | null
  reps: CatalogText
  frequency: CatalogText
}

export interface CatalogProgram {
  slug: string
  name: CatalogText
  description: CatalogText
  /** Exercise slugs, in order. */
  items: string[]
}

export const EXERCISE_CATALOG_REGIONS: { key: CatalogRegion; label: CatalogText }[] = [
  { key: 'neck', label: { en: 'Neck', es: 'Cuello' } },
  { key: 'shoulder', label: { en: 'Shoulder and upper back', es: 'Hombro y espalda alta' } },
  { key: 'back', label: { en: 'Low back and core', es: 'Zona lumbar y core' } },
  { key: 'hip', label: { en: 'Hip', es: 'Cadera' } },
  { key: 'leg', label: { en: 'Knee, ankle and balance', es: 'Rodilla, tobillo y equilibrio' } },
  { key: 'breathing', label: { en: 'Breathing and relaxation', es: 'Respiración y relajación' } },
  { key: 'reflexes', label: { en: 'Primitive reflexes', es: 'Reflejos primitivos' } },
]

const DAILY = { en: 'Daily', es: 'A diario' }
const TWICE_DAILY = { en: 'Twice a day', es: 'Dos veces al día' }
const ALT_DAYS = { en: '3 times a week', es: '3 veces por semana' }
const reps = (n: number) => ({ en: `${n}`, es: `${n}` })
const repsEach = (n: number) => ({ en: `${n} each side`, es: `${n} por lado` })
const hold = (s: number) => ({ en: `${s} s hold`, es: `${s} s` })
const holdEach = (s: number) => ({ en: `${s} s each side`, es: `${s} s por lado` })

export const EXERCISE_CATALOG: CatalogExercise[] = [
  // ---- neck ----------------------------------------------------------------
  {
    slug: 'chin-tuck',
    region: 'neck',
    name: { en: 'Chin tuck', es: 'Retracción cervical' },
    instructions: {
      en: 'Sit tall and look straight ahead.\nGlide your chin straight back, as if making a double chin, without tipping your head down.\nHold for 3 seconds and relax.',
      es: 'Siéntate erguido mirando al frente.\nLleva la barbilla hacia atrás en línea recta, como haciendo papada, sin bajar la cabeza.\nMantén 3 segundos y relaja.',
    },
    sets: 2,
    reps: reps(10),
    frequency: TWICE_DAILY,
  },
  {
    slug: 'neck-side-bend',
    region: 'neck',
    name: { en: 'Neck side bend stretch', es: 'Estiramiento lateral de cuello' },
    instructions: {
      en: 'Stand or sit tall with your shoulders relaxed.\nTilt your ear towards your shoulder until you feel a stretch on the other side. Keep looking forward.\nHold, come back to the middle and repeat on the other side.',
      es: 'De pie o sentado, con la espalda recta y los hombros relajados.\nInclina la oreja hacia el hombro hasta notar el estiramiento en el lado contrario, sin girar la cara.\nMantén, vuelve al centro y repite hacia el otro lado.',
    },
    sets: 1,
    reps: holdEach(20),
    frequency: TWICE_DAILY,
  },
  {
    slug: 'neck-rotation',
    region: 'neck',
    name: { en: 'Neck rotation', es: 'Rotación cervical' },
    instructions: {
      en: 'Stand or sit tall.\nSlowly turn your head to look over one shoulder, as far as is comfortable.\nPause, come back to the middle and turn to the other side.',
      es: 'De pie o sentado, con la espalda recta.\nGira la cabeza despacio para mirar por encima de un hombro, hasta donde te resulte cómodo.\nPausa, vuelve al centro y gira hacia el otro lado.',
    },
    sets: 1,
    reps: repsEach(8),
    frequency: DAILY,
  },
  {
    slug: 'anterior-scalene-stretch',
    region: 'neck',
    name: { en: 'Anterior scalene stretch', es: 'Estiramiento de escaleno anterior' },
    instructions: {
      en: 'Sit or stand tall. Place both hands on the collarbone of the side you are stretching and hold it down gently.\nTilt your head away to the other side, then look up diagonally until you feel a stretch at the front of the neck.\nHold, come back slowly and swap sides.',
      es: 'Sentado o de pie, con la espalda recta. Coloca las dos manos sobre la clavícula del lado que vas a estirar y sujétala suavemente hacia abajo.\nInclina la cabeza hacia el lado contrario y después mira en diagonal hacia arriba hasta notar el estiramiento en la parte delantera del cuello.\nMantén, vuelve despacio y cambia de lado.',
    },
    sets: 1,
    reps: holdEach(20),
    frequency: TWICE_DAILY,
  },
  {
    slug: 'posterior-scalene-stretch',
    region: 'neck',
    name: { en: 'Posterior scalene stretch', es: 'Estiramiento de escaleno posterior' },
    instructions: {
      en: 'Sit or stand tall. Let the arm on the side you are stretching hang down, reaching towards the floor to keep that shoulder low.\nTilt your head away to the other side and bring your chin slightly down. Rest the other hand on your head without pulling.\nHold, come back slowly and swap sides.',
      es: 'Sentado o de pie, con la espalda recta. Deja caer el brazo del lado que vas a estirar, como si quisieras tocar el suelo, para mantener ese hombro bajo.\nInclina la cabeza hacia el lado contrario y baja ligeramente la barbilla. Apoya la otra mano sobre la cabeza, sin tirar.\nMantén, vuelve despacio y cambia de lado.',
    },
    sets: 1,
    reps: holdEach(20),
    frequency: TWICE_DAILY,
  },
  // ---- shoulder and upper back --------------------------------------------------
  {
    slug: 'scapular-retraction',
    region: 'shoulder',
    name: { en: 'Shoulder blade squeeze', es: 'Retracción escapular' },
    instructions: {
      en: 'Sit tall with your elbows bent at your sides.\nDraw your shoulder blades back and down, as if squeezing a pencil between them. Do not shrug.\nHold for 5 seconds and relax.',
      es: 'Siéntate erguido con los codos doblados junto al cuerpo.\nJunta las escápulas hacia atrás y abajo, como si apretaras un lápiz entre ellas, sin subir los hombros.\nMantén 5 segundos y relaja.',
    },
    sets: 2,
    reps: reps(10),
    frequency: DAILY,
  },
  {
    slug: 'thoracic-extension',
    region: 'shoulder',
    name: { en: 'Seated thoracic extension', es: 'Extensión torácica sentado' },
    instructions: {
      en: 'Sit on a stool with your arms crossed on your chest.\nLift your chest and lean your upper back gently backwards, keeping your lower back still.\nPause and come back up slowly.',
      es: 'Siéntate en un taburete con los brazos cruzados sobre el pecho.\nEleva el pecho e inclina suavemente la parte alta de la espalda hacia atrás, sin mover la zona lumbar.\nPausa y vuelve despacio.',
    },
    sets: 2,
    reps: reps(8),
    frequency: DAILY,
  },
  {
    slug: 'wall-angels',
    region: 'shoulder',
    name: { en: 'Wall angels', es: 'Ángeles en la pared' },
    instructions: {
      en: 'Stand with your back, head and arms against a wall, elbows bent like a "W".\nSlide your arms up the wall into a "Y" as far as you can keep them touching it.\nSlide back down slowly.',
      es: 'De pie con la espalda, la cabeza y los brazos apoyados en la pared, los codos doblados en forma de «W».\nDesliza los brazos hacia arriba hasta formar una «Y», mientras sigan tocando la pared.\nBaja despacio.',
    },
    sets: 2,
    reps: reps(10),
    frequency: DAILY,
  },
  {
    slug: 'pendulum',
    region: 'shoulder',
    name: { en: 'Pendulum swings', es: 'Péndulo de Codman' },
    instructions: {
      en: 'Lean forward with your good hand on a table and let the sore arm hang loose.\nShift your weight gently so the arm swings forwards and back, then in small circles. Let the body move the arm, do not lift it.\nKeep it relaxed and pain-free.',
      es: 'Inclínate hacia delante apoyando la mano sana en una mesa y deja colgar el brazo afectado.\nBalancea suavemente el cuerpo para que el brazo se mueva adelante y atrás y luego en pequeños círculos. Es el cuerpo el que mueve el brazo.\nSin tensión y sin dolor.',
    },
    sets: 1,
    reps: { en: '1 minute', es: '1 minuto' },
    frequency: TWICE_DAILY,
  },
  {
    slug: 'shoulder-external-rotation',
    region: 'shoulder',
    name: { en: 'External rotation with band', es: 'Rotación externa con banda elástica' },
    instructions: {
      en: 'Hold an elastic band in both hands, elbows bent at 90 degrees and tucked in at your sides.\nRotate your forearms outwards, stretching the band, keeping your elbows against your body.\nReturn slowly.',
      es: 'Sujeta una banda elástica con ambas manos, codos a 90 grados y pegados al cuerpo.\nAbre los antebrazos hacia fuera estirando la banda, sin separar los codos del cuerpo.\nVuelve despacio.',
    },
    sets: 3,
    reps: reps(12),
    frequency: ALT_DAYS,
  },
  {
    slug: 'cross-body-stretch',
    region: 'shoulder',
    name: { en: 'Cross-body shoulder stretch', es: 'Estiramiento posterior de hombro' },
    instructions: {
      en: 'Bring one arm across your chest at shoulder height.\nWith the other hand, gently draw it closer until you feel a stretch at the back of the shoulder.\nHold and swap sides.',
      es: 'Lleva un brazo cruzado por delante del pecho, a la altura del hombro.\nCon la otra mano, acércalo suavemente hasta notar el estiramiento en la parte posterior del hombro.\nMantén y cambia de lado.',
    },
    sets: 1,
    reps: holdEach(30),
    frequency: DAILY,
  },
  {
    slug: 'thoracic-extension-roller',
    region: 'shoulder',
    name: { en: 'Thoracic extension on a foam roller', es: 'Extensión torácica con rodillo' },
    instructions: {
      en: 'Lie on your back with a foam roller (or a rolled-up towel) across your upper back, under your shoulder blades. Knees bent, hands supporting your head.\nKeeping your buttocks on the floor, let your upper back arch gently over the roller.\nPause and come back. Move the roller a few centimetres up or down and repeat. Do not roll it under your lower back.',
      es: 'Túmbate boca arriba con un rodillo de espuma (o una toalla enrollada) atravesado bajo las escápulas, rodillas dobladas y las manos sujetando la cabeza.\nSin despegar los glúteos del suelo, deja que la parte alta de la espalda se arquee suavemente sobre el rodillo.\nPausa y vuelve. Desplaza el rodillo unos centímetros arriba o abajo y repite. No lo coloques bajo la zona lumbar.',
    },
    sets: 2,
    reps: reps(8),
    frequency: DAILY,
  },
  {
    slug: 'doorway-pec-stretch',
    region: 'shoulder',
    name: { en: 'Doorway chest stretch', es: 'Estiramiento pectoral en el marco de la puerta' },
    instructions: {
      en: 'Stand in a doorway with your forearms on the frame, elbows at shoulder height and bent at 90 degrees.\nStep forward with one foot until you feel a stretch across the front of your chest and shoulders. Keep your back straight and do not shrug.\nHold, then step back.',
      es: 'Colócate en el marco de una puerta con los antebrazos apoyados en él, los codos a la altura de los hombros y doblados a 90 grados.\nDa un paso adelante hasta notar el estiramiento en el pecho y la parte delantera de los hombros, con la espalda recta y sin subir los hombros.\nMantén y vuelve atrás.',
    },
    sets: 1,
    reps: { en: '3 × 30 s hold', es: '3 × 30 s' },
    frequency: DAILY,
  },
  {
    slug: 'band-row',
    region: 'shoulder',
    name: { en: 'Row with band', es: 'Remo con banda elástica' },
    instructions: {
      en: 'Fix an elastic band at waist height (a door anchor or something sturdy) and hold one end in each hand, arms straight in front of you.\nPull your elbows back past your body, squeezing your shoulder blades together. Keep your shoulders down and your wrists straight.\nReturn slowly.',
      es: 'Ancla una banda elástica a la altura de la cintura (en una puerta o algo firme) y sujeta un extremo con cada mano, con los brazos estirados al frente.\nLleva los codos hacia atrás pasando junto al cuerpo y junta las escápulas, sin subir los hombros y con las muñecas rectas.\nVuelve despacio.',
    },
    sets: 3,
    reps: reps(12),
    frequency: ALT_DAYS,
  },
  {
    slug: 'face-pull',
    region: 'shoulder',
    name: { en: 'Face pull with band', es: 'Face pull con banda elástica' },
    instructions: {
      en: 'Fix an elastic band at head height and hold one end in each hand, arms straight in front of you, palms down.\nPull the band towards your face, elbows high and out to the sides, finishing with your hands beside your ears.\nSqueeze your shoulder blades for a second and return slowly.',
      es: 'Ancla una banda elástica a la altura de la cabeza y sujeta un extremo con cada mano, brazos estirados al frente y palmas hacia abajo.\nTira de la banda hacia la cara con los codos altos y abiertos, hasta dejar las manos junto a las orejas.\nJunta las escápulas un segundo y vuelve despacio.',
    },
    sets: 3,
    reps: reps(12),
    frequency: ALT_DAYS,
  },
  {
    slug: 'pnf-shoulder-diagonal',
    region: 'shoulder',
    name: { en: 'PNF diagonal (D2) with band', es: 'Diagonal FNP (D2) con banda elástica' },
    instructions: {
      en: 'Stand on one end of an elastic band with the opposite foot and hold the other end, hand by the opposite hip, thumb down.\nDraw the arm diagonally up and out across your body until it is above your head on the same side, thumb pointing back, as if drawing a sword. Follow your hand with your eyes.\nReturn slowly along the same diagonal.',
      es: 'Pisa un extremo de la banda elástica con el pie contrario y sujeta el otro con la mano junto a la cadera opuesta, con el pulgar hacia abajo.\nLleva el brazo en diagonal hacia arriba y afuera, cruzando por delante del cuerpo, hasta dejarlo por encima de la cabeza en su mismo lado, con el pulgar hacia atrás, como si desenvainaras una espada. Sigue la mano con la mirada.\nVuelve despacio por la misma diagonal.',
    },
    sets: 2,
    reps: repsEach(10),
    frequency: ALT_DAYS,
  },
  {
    slug: 'towel-internal-rotation',
    region: 'shoulder',
    name: { en: 'Internal rotation with a towel behind the back', es: 'Rotación interna con toalla a la espalda' },
    instructions: {
      en: 'Hold a towel behind your back: the good arm over the shoulder holding the top end, the sore arm behind your lower back holding the bottom end.\nWith the top hand, pull the towel slowly upwards so the lower hand slides up your back.\nHold where you feel the stretch, then let it down slowly.',
      es: 'Sujeta una toalla por detrás de la espalda: el brazo sano por encima del hombro, sujetando el extremo de arriba, y el brazo afectado por detrás de la zona lumbar, sujetando el de abajo.\nCon la mano de arriba, tira de la toalla despacio hacia arriba para que la mano de abajo suba por la espalda.\nMantén donde notes el estiramiento y baja despacio.',
    },
    sets: 1,
    reps: { en: '5 × 15 s hold', es: '5 × 15 s' },
    frequency: TWICE_DAILY,
  },
  {
    slug: 'wall-finger-walk',
    region: 'shoulder',
    name: { en: 'Finger walk up the wall', es: 'Subir por la pared con los dedos' },
    instructions: {
      en: 'Stand facing a wall, a little less than an arm\'s length away, and put the fingertips of the sore arm on it at chest height.\nWalk your fingers up the wall, little by little, as high as you can without pain. Keep your shoulder down and step closer at the top if you need to.\nHold for a few seconds and slide the hand back down.',
      es: 'De pie frente a una pared, a algo menos de un brazo de distancia, apoya en ella las puntas de los dedos del brazo afectado a la altura del pecho.\nSube los dedos por la pared poco a poco, como si caminaran, todo lo alto que puedas sin dolor. No subas el hombro; si hace falta, acércate un paso al final.\nMantén unos segundos y baja la mano deslizándola.',
    },
    sets: 1,
    reps: reps(10),
    frequency: TWICE_DAILY,
  },
  {
    slug: 'wall-slide',
    region: 'shoulder',
    name: { en: 'Wall slide', es: 'Deslizamiento en pared (wall slide)' },
    instructions: {
      en: 'Stand facing a wall with your forearms on it, little-finger side touching, elbows at shoulder height.\nSlide your forearms up the wall as far as is comfortable, keeping your shoulders down and away from your ears.\nSlide back down slowly.',
      es: 'De pie frente a una pared, con los antebrazos apoyados en ella por el lado del meñique y los codos a la altura de los hombros.\nDesliza los antebrazos hacia arriba por la pared hasta donde te resulte cómodo, con los hombros bajos y lejos de las orejas.\nBaja despacio.',
    },
    sets: 2,
    reps: reps(10),
    frequency: DAILY,
  },
  {
    slug: 'band-internal-rotation',
    region: 'shoulder',
    name: { en: 'Internal rotation with band', es: 'Rotación interna con banda elástica' },
    instructions: {
      en: 'Fix an elastic band at waist height to the side of the arm you are working. Stand side-on to it and hold the band, elbow bent at 90 degrees and tucked in at your side.\nRotate your forearm in towards your stomach, keeping your elbow against your body.\nReturn slowly. Turn round to work the other arm.',
      es: 'Ancla una banda elástica a la altura de la cintura, en el lado del brazo que vas a trabajar. Colócate de lado y sujeta la banda con el codo a 90 grados y pegado al cuerpo.\nLleva el antebrazo hacia la tripa, sin separar el codo del cuerpo.\nVuelve despacio. Date la vuelta para trabajar el otro brazo.',
    },
    sets: 3,
    reps: repsEach(12),
    frequency: ALT_DAYS,
  },
  {
    slug: 'band-scaption',
    region: 'shoulder',
    name: { en: 'Scaption with band', es: 'Elevación en plano escapular (scaption) con banda' },
    instructions: {
      en: 'Stand on the middle of an elastic band and hold one end in each hand, arms by your sides, thumbs pointing forward.\nRaise your arms up and out at an angle, slightly in front of your body (halfway between forward and sideways), up to shoulder height. Keep your thumbs up and do not shrug.\nLower slowly.',
      es: 'Pisa el centro de una banda elástica y sujeta un extremo con cada mano, brazos a los lados y pulgares hacia delante.\nEleva los brazos en diagonal, algo por delante del cuerpo (a medio camino entre hacia delante y hacia los lados), hasta la altura de los hombros. Pulgares hacia arriba y sin subir los hombros.\nBaja despacio.',
    },
    sets: 3,
    reps: reps(12),
    frequency: ALT_DAYS,
  },
  {
    slug: 'band-shoulder-extension',
    region: 'shoulder',
    name: { en: 'Shoulder extension with band', es: 'Extensión de hombro con banda elástica' },
    instructions: {
      en: 'Fix an elastic band at chest height and hold one end in each hand, arms straight in front of you.\nKeeping your elbows straight, pull your arms down and back until your hands are just behind your hips. Squeeze your shoulder blades together.\nReturn slowly.',
      es: 'Ancla una banda elástica a la altura del pecho y sujeta un extremo con cada mano, con los brazos estirados al frente.\nSin doblar los codos, lleva los brazos hacia abajo y atrás hasta dejar las manos justo por detrás de la cadera, juntando las escápulas.\nVuelve despacio.',
    },
    sets: 3,
    reps: reps(12),
    frequency: ALT_DAYS,
  },
  {
    slug: 'band-shoulder-flexion',
    region: 'shoulder',
    name: { en: 'Shoulder flexion with band', es: 'Flexión de hombro con banda elástica' },
    instructions: {
      en: 'Stand on one end of an elastic band and hold the other end, arm by your side, thumb pointing forward.\nRaise your straight arm forwards and up, as high as you can without pain or arching your back.\nLower slowly.',
      es: 'Pisa un extremo de la banda elástica y sujeta el otro, con el brazo junto al cuerpo y el pulgar hacia delante.\nEleva el brazo estirado hacia delante y hacia arriba, todo lo alto que puedas sin dolor y sin arquear la espalda.\nBaja despacio.',
    },
    sets: 3,
    reps: repsEach(10),
    frequency: ALT_DAYS,
  },
  {
    slug: 'band-adduction',
    region: 'shoulder',
    name: { en: 'Adduction from abduction with band', es: 'Aducción desde abducción con banda elástica' },
    instructions: {
      en: 'Fix an elastic band high up, above head height, to the side of the arm you are working. Stand side-on to it and hold the band with your arm out to the side and up.\nPull your straight arm down to your side, as if pulling something towards your hip.\nReturn slowly. Turn round to work the other arm.',
      es: 'Ancla una banda elástica en alto, por encima de la cabeza, en el lado del brazo que vas a trabajar. Colócate de lado y sujeta la banda con el brazo separado del cuerpo y elevado.\nBaja el brazo estirado hasta pegarlo al costado, como si tiraras de algo hacia la cadera.\nVuelve despacio. Date la vuelta para trabajar el otro brazo.',
    },
    sets: 3,
    reps: repsEach(12),
    frequency: ALT_DAYS,
  },
  {
    slug: 'pnf-contract-relax-er',
    region: 'shoulder',
    name: { en: 'Contract-relax: external rotation', es: 'Contraer-relajar de rotación externa' },
    instructions: {
      en: 'Stand with both elbows bent at 90 degrees and tucked in at your sides, holding a stick (a broom handle will do) in both hands.\nWith the good arm, push the stick so the sore arm\'s forearm turns out until you feel a stretch. Then push the sore hand back against the stick for 5 seconds without letting it move, the good arm holding it still.\nRelax, breathe out and use the good arm to turn the forearm a little further. Hold, then repeat from the new position.',
      es: 'De pie, con los codos a 90 grados y pegados al cuerpo, sujeta un palo (vale el de una escoba) con las dos manos.\nCon el brazo sano, empuja el palo para que el antebrazo afectado gire hacia fuera hasta notar el estiramiento. Después empuja con la mano afectada contra el palo durante 5 segundos, sin que se mueva: el brazo sano lo sujeta.\nRelaja, suelta el aire y usa el brazo sano para girar el antebrazo un poco más. Mantén y repite desde la nueva posición.',
    },
    sets: 1,
    reps: reps(4),
    frequency: DAILY,
  },
  {
    slug: 'pnf-contract-relax-ir',
    region: 'shoulder',
    name: { en: 'Contract-relax: internal rotation', es: 'Contraer-relajar de rotación interna' },
    instructions: {
      en: 'Hold a towel behind your back: the good arm over the shoulder holding the top end, the sore arm behind your lower back holding the bottom end. Pull up with the top hand until you feel a stretch.\nPull the lower hand down against the towel for 5 seconds, the top hand holding it still so nothing moves.\nRelax, breathe out and pull the towel a little higher. Hold, then repeat from the new position.',
      es: 'Sujeta una toalla por detrás de la espalda: el brazo sano por encima del hombro, sujetando el extremo de arriba, y el afectado por detrás de la zona lumbar, sujetando el de abajo. Tira hacia arriba con la mano de arriba hasta notar el estiramiento.\nTira con la mano de abajo hacia abajo contra la toalla durante 5 segundos, mientras la de arriba la sujeta para que nada se mueva.\nRelaja, suelta el aire y sube la toalla un poco más. Mantén y repite desde la nueva posición.',
    },
    sets: 1,
    reps: reps(4),
    frequency: DAILY,
  },
  {
    slug: 'pnf-contract-relax-elevation',
    region: 'shoulder',
    name: { en: 'Contract-relax: elevation', es: 'Contraer-relajar de elevación' },
    instructions: {
      en: 'Stand facing a wall and slide the hand of the sore arm up it until you feel a stretch.\nPress the hand into the wall, as if pushing it down, for 5 seconds, without letting it move.\nRelax, breathe out and slide the hand a little higher, stepping closer if you need to. Hold, then repeat from the new position.',
      es: 'De pie frente a una pared, sube por ella la mano del brazo afectado hasta notar el estiramiento.\nEmpuja la mano contra la pared, como si quisieras bajarla, durante 5 segundos, sin que se mueva.\nRelaja, suelta el aire y sube la mano un poco más, acercándote un paso si hace falta. Mantén y repite desde la nueva posición.',
    },
    sets: 1,
    reps: reps(4),
    frequency: DAILY,
  },
  {
    slug: 'pnf-shoulder-diagonal-d1',
    region: 'shoulder',
    name: { en: 'PNF diagonal (D1) with band', es: 'Diagonal FNP (D1) con banda elástica' },
    instructions: {
      en: 'Stand on one end of an elastic band with the foot on the same side and hold the other end, hand a little out from your hip, palm facing back.\nDraw the arm diagonally up and across your body until your hand is above your head on the other side, palm turned towards you, as if reaching for something over the opposite shoulder. Follow your hand with your eyes.\nReturn slowly along the same diagonal.',
      es: 'Pisa un extremo de la banda elástica con el pie del mismo lado y sujeta el otro con la mano algo separada de la cadera, con la palma hacia atrás.\nLleva el brazo en diagonal hacia arriba, cruzando por delante del cuerpo, hasta dejar la mano por encima de la cabeza en el lado contrario, con la palma girada hacia ti, como si fueras a coger algo por encima del hombro opuesto. Sigue la mano con la mirada.\nVuelve despacio por la misma diagonal.',
    },
    sets: 2,
    reps: repsEach(10),
    frequency: ALT_DAYS,
  },
  {
    slug: 'rhythmic-stabilization',
    region: 'shoulder',
    name: { en: 'Rhythmic stabilisation', es: 'Estabilización rítmica' },
    instructions: {
      en: 'Lie on your back with your knees bent and the sore arm pointing straight up at the ceiling.\nSomeone at home (or your other hand) gives your hand short, gentle pushes in changing directions: forwards, back, in and out. Hold your arm still against each push, without letting it move.\nKeep breathing. Push more firmly and change direction faster as it gets easier.',
      es: 'Túmbate boca arriba con las rodillas dobladas y el brazo afectado estirado hacia el techo.\nOtra persona (o tu otra mano) da a tu mano empujones cortos y suaves en direcciones cambiantes: hacia la cabeza, hacia los pies, hacia dentro y hacia fuera. Mantén el brazo quieto contra cada empujón, sin dejar que se mueva.\nSigue respirando. Cuando sea fácil, empujones algo más firmes y cambios más rápidos.',
    },
    sets: 3,
    reps: { en: '30 s', es: '30 s' },
    frequency: DAILY,
  },
  {
    slug: 'serratus-punch',
    region: 'shoulder',
    name: { en: 'Serratus punch lying down', es: 'Serrato: punch-out tumbado' },
    instructions: {
      en: 'Lie on your back with your knees bent and your arms pointing straight up at the ceiling (holding a light weight if you have one).\nKeeping your elbows straight, reach your hands higher towards the ceiling so your shoulder blades lift off the floor.\nHold for 2 seconds and lower your shoulder blades back down slowly.',
      es: 'Túmbate boca arriba con las rodillas dobladas y los brazos estirados hacia el techo (con un peso ligero si lo tienes).\nSin doblar los codos, empuja las manos más hacia el techo para que las escápulas se despeguen del suelo.\nMantén 2 segundos y vuelve a bajar las escápulas despacio.',
    },
    sets: 3,
    reps: reps(12),
    frequency: ALT_DAYS,
  },
  {
    slug: 'wall-push-up-plus',
    region: 'shoulder',
    name: { en: 'Wall push-up plus', es: 'Push-up plus en pared' },
    instructions: {
      en: 'Stand facing a wall, feet back, hands on the wall at shoulder height and a little wider than your shoulders.\nBend your elbows to bring your chest towards the wall, then push back until your arms are straight.\nAt the end, push a little further so your upper back rounds slightly and your shoulder blades spread apart. Hold for 2 seconds and relax.',
      es: 'De pie frente a una pared, con los pies algo atrasados y las manos apoyadas a la altura de los hombros, algo más separadas que ellos.\nDobla los codos para acercar el pecho a la pared y empuja hasta estirar los brazos.\nAl final, empuja un poco más para que la parte alta de la espalda se redondee ligeramente y las escápulas se separen. Mantén 2 segundos y relaja.',
    },
    sets: 3,
    reps: reps(10),
    frequency: ALT_DAYS,
  },
  {
    slug: 'y-t-w',
    region: 'shoulder',
    name: { en: 'Y, T and W raises', es: 'Elevaciones en Y, T y W' },
    instructions: {
      en: 'Stand tall with your arms by your sides, thumbs pointing up.\nY: raise your arms up and out into a "Y". T: raise them out to the sides to shoulder height, a "T". W: bend your elbows and draw them down and back, hands at shoulder height, a "W". In each, squeeze your shoulder blades back and down without shrugging.\nHold each for 2 seconds. Make it harder with a light weight, or lying face down on a bed.',
      es: 'De pie, erguido, con los brazos a los lados y los pulgares hacia arriba.\nY: eleva los brazos por encima de la cabeza y hacia fuera, en forma de «Y». T: elévalos hacia los lados hasta la altura de los hombros, en forma de «T». W: dobla los codos y llévalos hacia abajo y atrás, con las manos a la altura de los hombros, en forma de «W». En cada una, junta las escápulas hacia atrás y abajo sin subir los hombros.\nMantén 2 segundos cada una. Para hacerlo más difícil, con un peso ligero o tumbado boca abajo en una cama.',
    },
    sets: 2,
    reps: { en: '8 of each letter', es: '8 de cada letra' },
    frequency: ALT_DAYS,
  },
  {
    slug: 'side-lying-external-rotation',
    region: 'shoulder',
    name: { en: 'Side-lying external rotation with a light weight', es: 'Rotación externa tumbado de lado con peso ligero' },
    instructions: {
      en: 'Lie on your good side with the top arm bent at 90 degrees, elbow resting on your side (a rolled towel between elbow and waist helps), holding a light weight with the forearm across your stomach.\nKeeping your elbow on your side, rotate the forearm up towards the ceiling.\nLower slowly.',
      es: 'Túmbate sobre el lado sano, con el brazo de arriba doblado a 90 grados y el codo apoyado en el costado (ayuda una toalla enrollada entre el codo y la cintura), sujetando un peso ligero con el antebrazo sobre la tripa.\nSin separar el codo del costado, gira el antebrazo hacia el techo.\nBaja despacio.',
    },
    sets: 3,
    reps: reps(12),
    frequency: ALT_DAYS,
  },
  {
    slug: 'wall-push-up',
    region: 'shoulder',
    name: { en: 'Wall or incline push-up', es: 'Flexión de brazos en pared o inclinada' },
    instructions: {
      en: 'Stand facing a wall, feet back, hands on the wall at shoulder height and a little wider than your shoulders. Keep your body straight from head to heels.\nBend your elbows to bring your chest towards the wall, elbows angled back rather than out to the sides.\nPush back until your arms are straight. To progress, use a kitchen worktop or a sturdy table instead of the wall.',
      es: 'De pie frente a una pared, con los pies algo atrasados y las manos apoyadas a la altura de los hombros, algo más separadas que ellos. El cuerpo recto de la cabeza a los talones.\nDobla los codos para acercar el pecho a la pared, con los codos hacia atrás y no abiertos hacia los lados.\nEmpuja hasta estirar los brazos. Para progresar, apóyate en la encimera o en una mesa firme en lugar de la pared.',
    },
    sets: 3,
    reps: reps(10),
    frequency: ALT_DAYS,
  },
  {
    slug: 'dumbbell-press',
    region: 'shoulder',
    name: { en: 'Overhead press with a light weight', es: 'Press con mancuerna ligera' },
    instructions: {
      en: 'Stand tall holding a light weight in each hand at shoulder height, elbows below your hands, palms facing forward.\nPush the weights up overhead until your arms are straight, without arching your lower back.\nLower slowly to shoulder height. Start light and increase the weight only when it is easy and pain-free.',
      es: 'De pie, erguido, con una mancuerna ligera en cada mano a la altura de los hombros, los codos por debajo de las manos y las palmas hacia delante.\nEmpuja las mancuernas hacia arriba hasta estirar los brazos, sin arquear la zona lumbar.\nBaja despacio hasta la altura de los hombros. Empieza con poco peso y súbelo solo cuando resulte fácil y sin dolor.',
    },
    sets: 3,
    reps: reps(10),
    frequency: ALT_DAYS,
  },
  {
    slug: 'towel-spine-chest-opener',
    region: 'shoulder',
    name: { en: 'Chest opener on a lengthwise towel', es: 'Apertura torácica sobre toalla en vertical' },
    instructions: {
      en: 'Roll a towel up tightly and lie on your back on it, the roll running along your spine from your lower back to your head. Knees bent.\nWith your arms pointing at the ceiling, take them slowly overhead towards the floor, as far as is comfortable. You can also rest them out to the sides, palms up, and just breathe.\nHold and bring them back slowly.',
      es: 'Enrolla bien una toalla y túmbate boca arriba sobre ella, colocada a lo largo de la columna, desde la zona lumbar hasta la cabeza. Rodillas dobladas.\nCon los brazos estirados hacia el techo, llévalos despacio por encima de la cabeza hacia el suelo, hasta donde te resulte cómodo. También puedes dejarlos abiertos en cruz, con las palmas hacia arriba, y simplemente respirar.\nMantén y vuelve despacio.',
    },
    sets: 1,
    reps: { en: '8, with a 5 s hold', es: '8, manteniendo 5 s' },
    frequency: DAILY,
  },
  // ---- low back and core -----------------------------------------------------
  {
    slug: 'glute-bridge',
    region: 'back',
    name: { en: 'Glute bridge', es: 'Puente de glúteo' },
    instructions: {
      en: 'Lie on your back with your knees bent and feet flat.\nSqueeze your buttocks and lift your hips until your body is in a line from shoulders to knees.\nHold for 3 seconds and lower slowly.',
      es: 'Túmbate boca arriba con las rodillas dobladas y los pies apoyados.\nAprieta los glúteos y eleva la cadera hasta formar una línea de hombros a rodillas.\nMantén 3 segundos y baja despacio.',
    },
    sets: 3,
    reps: reps(10),
    frequency: DAILY,
  },
  {
    slug: 'dead-bug',
    region: 'back',
    name: { en: 'Dead bug', es: 'Bicho muerto (dead bug)' },
    instructions: {
      en: 'Lie on your back, arms pointing to the ceiling and hips and knees bent at 90 degrees.\nKeeping your lower back pressed to the floor, lower one arm overhead and straighten the opposite leg.\nCome back and swap sides.',
      es: 'Túmbate boca arriba con los brazos hacia el techo y cadera y rodillas a 90 grados.\nSin despegar la zona lumbar del suelo, lleva un brazo hacia atrás y estira la pierna contraria.\nVuelve y cambia de lado.',
    },
    sets: 2,
    reps: repsEach(8),
    frequency: DAILY,
  },
  {
    slug: 'bird-dog',
    region: 'back',
    name: { en: 'Bird dog', es: 'Perro de caza (bird dog)' },
    instructions: {
      en: 'On hands and knees, hands under shoulders and knees under hips.\nReach one arm forward and the opposite leg back until both are level with your body. Keep your back still.\nHold for 3 seconds, come back and swap sides.',
      es: 'A cuatro patas, manos bajo los hombros y rodillas bajo la cadera.\nEstira un brazo hacia delante y la pierna contraria hacia atrás, a la altura del cuerpo, sin mover la espalda.\nMantén 3 segundos, vuelve y cambia de lado.',
    },
    sets: 2,
    reps: repsEach(8),
    frequency: DAILY,
  },
  {
    slug: 'cat-camel',
    region: 'back',
    name: { en: 'Cat-camel', es: 'Gato-camello' },
    instructions: {
      en: 'On hands and knees.\nRound your back up towards the ceiling, letting your head drop.\nThen slowly let your back sag and lift your head. Move gently through the range that is comfortable.',
      es: 'A cuatro patas.\nArquea la espalda hacia el techo dejando caer la cabeza.\nDespués deja que la espalda se hunda despacio y levanta la cabeza. Muévete con suavidad, dentro del rango cómodo.',
    },
    sets: 1,
    reps: reps(10),
    frequency: TWICE_DAILY,
  },
  {
    slug: 'childs-pose',
    region: 'back',
    name: { en: "Child's pose", es: 'Postura del niño' },
    instructions: {
      en: 'Start on hands and knees.\nSit your hips back towards your heels and let your chest sink towards the floor, arms stretched forward.\nBreathe slowly and hold.',
      es: 'Empieza a cuatro patas.\nLleva la cadera hacia los talones y deja que el pecho baje hacia el suelo, con los brazos estirados hacia delante.\nRespira despacio y mantén.',
    },
    sets: 1,
    reps: hold(30),
    frequency: DAILY,
  },
  {
    slug: 'knee-to-chest',
    region: 'back',
    name: { en: 'Knee to chest', es: 'Rodilla al pecho' },
    instructions: {
      en: 'Lie on your back with your knees bent.\nHold one knee with both hands and draw it gently towards your chest until you feel a stretch in your lower back.\nHold, lower it and swap legs.',
      es: 'Túmbate boca arriba con las rodillas dobladas.\nAbraza una rodilla con ambas manos y acércala suavemente al pecho hasta notar el estiramiento en la zona lumbar.\nMantén, baja y cambia de pierna.',
    },
    sets: 1,
    reps: holdEach(20),
    frequency: TWICE_DAILY,
  },
  {
    slug: 'prone-press-up',
    region: 'back',
    name: { en: 'Prone press-up', es: 'Extensión lumbar en prono' },
    instructions: {
      en: 'Lie on your front with your hands under your shoulders.\nPush your upper body up, keeping your hips on the floor and your lower back relaxed.\nPause at the top and lower slowly. Stop if pain spreads down your leg.',
      es: 'Túmbate boca abajo con las manos bajo los hombros.\nEmpuja para elevar el tronco, dejando la cadera en el suelo y la zona lumbar relajada.\nPausa arriba y baja despacio. Para si el dolor se extiende hacia la pierna.',
    },
    sets: 1,
    reps: reps(10),
    frequency: { en: 'Every 2-3 hours', es: 'Cada 2-3 horas' },
  },
  {
    slug: 'forearm-plank',
    region: 'back',
    name: { en: 'Forearm plank', es: 'Plancha frontal' },
    instructions: {
      en: 'Lie on your front, propped on your forearms with elbows under your shoulders.\nLift your body onto your forearms and toes, in a straight line from head to heels. Keep breathing.\nHold, then lower down.',
      es: 'Túmbate boca abajo apoyado en los antebrazos, con los codos bajo los hombros.\nEleva el cuerpo sobre antebrazos y puntas de los pies, en línea recta de la cabeza a los talones. Sigue respirando.\nMantén y baja.',
    },
    sets: 3,
    reps: hold(20),
    frequency: ALT_DAYS,
  },
  {
    slug: 'side-plank',
    region: 'back',
    name: { en: 'Side plank', es: 'Plancha lateral' },
    instructions: {
      en: 'Lie on your side, propped on your forearm with the elbow under your shoulder, legs straight.\nLift your hips until your body is in a straight line. Keep it from rolling forward or back.\nHold, lower and swap sides.',
      es: 'Túmbate de lado apoyado en el antebrazo, con el codo bajo el hombro y las piernas estiradas.\nEleva la cadera hasta que el cuerpo forme una línea recta, sin girar hacia delante ni atrás.\nMantén, baja y cambia de lado.',
    },
    sets: 2,
    reps: holdEach(15),
    frequency: ALT_DAYS,
  },
  {
    slug: 'standing-side-bend',
    region: 'back',
    name: { en: 'Standing side bend', es: 'Inclinación lateral de tronco' },
    instructions: {
      en: 'Stand with your feet hip-width apart.\nReach one arm overhead and lean your trunk to the opposite side, sliding the other hand down your leg.\nHold, come back up and swap sides.',
      es: 'De pie con los pies a la anchura de la cadera.\nLleva un brazo por encima de la cabeza e inclina el tronco hacia el lado contrario, deslizando la otra mano por la pierna.\nMantén, vuelve y cambia de lado.',
    },
    sets: 1,
    reps: holdEach(15),
    frequency: DAILY,
  },
  {
    slug: 'sciatic-nerve-glide',
    region: 'back',
    name: { en: 'Sciatic nerve glide', es: 'Deslizamiento neural del ciático' },
    instructions: {
      en: 'Sit tall on the edge of a chair.\nStraighten one knee, pulling your toes towards you, and at the same time look up.\nThen bend the knee back under the chair, pointing your foot, and look down. Move smoothly and gently: a light pull or tingle that goes away at once is fine, pain is not.',
      es: 'Siéntate erguido en el borde de una silla.\nEstira una rodilla llevando la punta del pie hacia ti y, a la vez, mira hacia arriba.\nDespués dobla la rodilla hacia debajo de la silla, estirando la punta del pie, y mira hacia abajo. Muévete de forma fluida y suave: un ligero tirón u hormigueo que desaparece al momento es normal; dolor, no.',
    },
    sets: 2,
    reps: repsEach(10),
    frequency: DAILY,
  },
  // ---- hip ---------------------------------------------------------------------
  {
    slug: 'piriformis-stretch',
    region: 'hip',
    name: { en: 'Piriformis stretch (figure 4)', es: 'Estiramiento de piriforme (figura 4)' },
    instructions: {
      en: 'Lie on your back with your knees bent and cross one ankle over the other knee.\nHold behind the thigh of the bottom leg and draw it towards your chest until you feel a stretch in the buttock.\nHold and swap sides.',
      es: 'Túmbate boca arriba con las rodillas dobladas y cruza un tobillo sobre la rodilla contraria.\nSujeta el muslo de la pierna de abajo y acércalo al pecho hasta notar el estiramiento en el glúteo.\nMantén y cambia de lado.',
    },
    sets: 1,
    reps: holdEach(30),
    frequency: DAILY,
  },
  {
    slug: 'hip-flexor-stretch',
    region: 'hip',
    name: { en: 'Half-kneeling hip flexor stretch', es: 'Estiramiento de psoas en semirrodillas' },
    instructions: {
      en: 'Kneel on one knee with the other foot flat in front.\nTuck your pelvis under and shift your weight forward until you feel a stretch at the front of the back hip. Raise that arm overhead to deepen it.\nHold and swap sides.',
      es: 'Apoya una rodilla en el suelo con el otro pie delante.\nMete la pelvis y lleva el peso hacia delante hasta notar el estiramiento en la parte delantera de la cadera de atrás. Eleva ese brazo para intensificarlo.\nMantén y cambia de lado.',
    },
    sets: 1,
    reps: holdEach(30),
    frequency: DAILY,
  },
  {
    slug: 'side-lying-hip-abduction',
    region: 'hip',
    name: { en: 'Side-lying leg raise', es: 'Abducción de cadera tumbado de lado' },
    instructions: {
      en: 'Lie on your side with your legs straight and your head resting on your arm.\nLift the top leg towards the ceiling, keeping your toes pointing forward and your hips stacked.\nLower slowly.',
      es: 'Túmbate de lado con las piernas estiradas y la cabeza apoyada en el brazo.\nEleva la pierna de arriba hacia el techo, con la punta del pie mirando al frente y sin girar la cadera.\nBaja despacio.',
    },
    sets: 3,
    reps: repsEach(12),
    frequency: ALT_DAYS,
  },
  {
    slug: 'clamshell',
    region: 'hip',
    name: { en: 'Clamshell', es: 'Almeja (clamshell)' },
    instructions: {
      en: 'Lie on your side with your hips and knees bent and your feet together.\nKeeping your feet touching, lift the top knee as far as you can without rolling your hips back.\nLower slowly.',
      es: 'Túmbate de lado con cadera y rodillas dobladas y los pies juntos.\nSin separar los pies, eleva la rodilla de arriba todo lo que puedas sin girar la cadera hacia atrás.\nBaja despacio.',
    },
    sets: 3,
    reps: repsEach(12),
    frequency: ALT_DAYS,
  },
  {
    slug: 'hamstring-stretch',
    region: 'hip',
    name: { en: 'Hamstring stretch with towel', es: 'Estiramiento de isquiotibiales con toalla' },
    instructions: {
      en: 'Lie on your back and loop a towel or strap around one foot.\nStraighten that leg and raise it until you feel a stretch at the back of the thigh. Keep the other leg on the floor.\nHold and swap legs.',
      es: 'Túmbate boca arriba y pasa una toalla o cinta por un pie.\nEstira esa pierna y elévala hasta notar el estiramiento en la parte posterior del muslo, con la otra pierna en el suelo.\nMantén y cambia de pierna.',
    },
    sets: 1,
    reps: holdEach(30),
    frequency: DAILY,
  },
  {
    slug: 'lateral-band-walk',
    region: 'hip',
    name: { en: 'Lateral band walk (crab walk)', es: 'Paso lateral con banda (cangrejo)' },
    instructions: {
      en: 'Put a loop band around your ankles (or just above your knees). Stand with your feet hip-width apart, knees slightly bent and hands on your hips.\nTake a step to the side, then bring the other foot after it, keeping the band tight. Keep your knees pushed out and your hips level.\nTake the same number of steps back the other way.',
      es: 'Coloca una banda elástica cerrada alrededor de los tobillos (o justo encima de las rodillas). De pie, pies a la anchura de la cadera, rodillas algo flexionadas y manos en la cintura.\nDa un paso lateral y acerca el otro pie sin que la banda pierda tensión, con las rodillas hacia fuera y la cadera nivelada.\nVuelve con el mismo número de pasos hacia el otro lado.',
    },
    sets: 3,
    reps: { en: '10 steps each way', es: '10 pasos a cada lado' },
    frequency: ALT_DAYS,
  },
  {
    slug: 'psoas-activation',
    region: 'hip',
    name: { en: 'Seated psoas activation', es: 'Activación de psoas sentado' },
    instructions: {
      en: 'Sit tall on the front of a chair or stool, holding its sides.\nLift one knee above the level of your hip without leaning back, and hold it there.\nLower slowly and swap legs.',
      es: 'Siéntate erguido en el borde de una silla o taburete, sujetándote a los lados.\nEleva una rodilla por encima de la altura de la cadera sin echarte hacia atrás y mantenla arriba.\nBaja despacio y cambia de pierna.',
    },
    sets: 2,
    reps: { en: '5 × 5 s hold each side', es: '5 × 5 s por lado' },
    frequency: DAILY,
  },
  {
    slug: 'piriformis-ball-release',
    region: 'hip',
    name: { en: 'Piriformis release with a ball', es: 'Liberación del piramidal con pelota' },
    instructions: {
      en: 'Stand with your back to a wall and place a massage or tennis ball between the wall and the middle of one buttock.\nBend and straighten your knees slowly so the ball rolls over the muscle. When you find a tender spot, stay on it and breathe until it eases.\nKeep the pressure firm but bearable, and avoid rolling on the bone.',
      es: 'De pie, de espaldas a una pared, coloca una pelota de masaje o de tenis entre la pared y el centro de un glúteo.\nFlexiona y estira las rodillas despacio para que la pelota recorra el músculo. Cuando encuentres un punto sensible, quédate en él y respira hasta que ceda.\nPresión firme pero tolerable, sin apoyar sobre el hueso.',
    },
    sets: 1,
    reps: { en: '1 minute each side', es: '1 minuto por lado' },
    frequency: DAILY,
  },
  {
    slug: 'hip-pendulum',
    region: 'hip',
    name: { en: 'Hip pendulum swings', es: 'Péndulo de cadera' },
    instructions: {
      en: 'Stand sideways on a step or a thick book, holding on to a wall, with one leg hanging free over the edge.\nLet the hanging leg swing gently forwards and backwards like a pendulum, relaxed, without forcing the range.\nSwap legs.',
      es: 'De pie de lado sobre un escalón o un libro grueso, apoyado en la pared, con una pierna colgando libre por fuera del borde.\nDeja que la pierna que cuelga se balancee suavemente hacia delante y hacia atrás como un péndulo, relajada y sin forzar.\nCambia de pierna.',
    },
    sets: 1,
    reps: { en: '1 minute each side', es: '1 minuto por lado' },
    frequency: TWICE_DAILY,
  },
  // ---- knee, ankle and balance -----------------------------------------------
  {
    slug: 'sit-to-stand',
    region: 'leg',
    name: { en: 'Sit to stand', es: 'Sentarse y levantarse' },
    instructions: {
      en: 'Sit near the front of a chair with your feet flat and arms crossed.\nLean forward and stand up without using your hands.\nSit back down slowly and with control.',
      es: 'Siéntate en el borde de una silla con los pies apoyados y los brazos cruzados.\nInclínate hacia delante y levántate sin ayudarte de las manos.\nVuelve a sentarte despacio y con control.',
    },
    sets: 3,
    reps: reps(10),
    frequency: DAILY,
  },
  {
    slug: 'heel-slides',
    region: 'leg',
    name: { en: 'Heel slides', es: 'Deslizamiento de talón' },
    instructions: {
      en: 'Lie on your back with your legs straight.\nSlide one heel towards your buttock, bending the knee as far as is comfortable.\nSlide it back out and repeat.',
      es: 'Túmbate boca arriba con las piernas estiradas.\nDesliza un talón hacia el glúteo, doblando la rodilla hasta donde te resulte cómodo.\nVuelve a estirarla y repite.',
    },
    sets: 2,
    reps: reps(10),
    frequency: TWICE_DAILY,
  },
  {
    slug: 'straight-leg-raise',
    region: 'leg',
    name: { en: 'Straight leg raise', es: 'Elevación de pierna recta' },
    instructions: {
      en: 'Lie on your back with one knee bent and the other leg straight.\nTighten the thigh of the straight leg and lift it to the height of the other knee.\nHold for 2 seconds and lower slowly.',
      es: 'Túmbate boca arriba con una rodilla doblada y la otra pierna estirada.\nContrae el muslo de la pierna estirada y elévala hasta la altura de la otra rodilla.\nMantén 2 segundos y baja despacio.',
    },
    sets: 3,
    reps: reps(10),
    frequency: DAILY,
  },
  {
    slug: 'step-up',
    region: 'leg',
    name: { en: 'Step-up', es: 'Subir escalón' },
    instructions: {
      en: 'Stand in front of a step or the bottom stair, holding on if you need to.\nStep up with one foot, push through it to bring the other foot up, and stand tall.\nStep back down with control. Lead with each leg in turn.',
      es: 'De pie frente a un escalón, con apoyo si lo necesitas.\nSube un pie, empuja con él para subir el otro y quédate erguido.\nBaja con control. Alterna la pierna que empieza.',
    },
    sets: 2,
    reps: repsEach(10),
    frequency: ALT_DAYS,
  },
  {
    slug: 'standing-quad-stretch',
    region: 'leg',
    name: { en: 'Standing quad stretch', es: 'Estiramiento de cuádriceps de pie' },
    instructions: {
      en: 'Stand near a wall with one hand on it for balance.\nBend one knee and hold your ankle, bringing the heel towards your buttock. Keep your knees together.\nHold and swap legs.',
      es: 'De pie junto a una pared, apoyando una mano para mantener el equilibrio.\nDobla una rodilla y sujeta el tobillo, llevando el talón hacia el glúteo, con las rodillas juntas.\nMantén y cambia de pierna.',
    },
    sets: 1,
    reps: holdEach(30),
    frequency: DAILY,
  },
  {
    slug: 'calf-raise',
    region: 'leg',
    name: { en: 'Calf raise', es: 'Elevación de talones' },
    instructions: {
      en: 'Stand facing a wall with your hands on it for balance.\nRise up onto your toes as high as you can.\nLower your heels slowly to the floor.',
      es: 'De pie frente a una pared, con las manos apoyadas para mantener el equilibrio.\nSube sobre las puntas de los pies lo más alto que puedas.\nBaja los talones despacio hasta el suelo.',
    },
    sets: 3,
    reps: reps(15),
    frequency: DAILY,
  },
  {
    slug: 'calf-stretch',
    region: 'leg',
    name: { en: 'Calf stretch at the wall', es: 'Estiramiento de gemelo en la pared' },
    instructions: {
      en: 'Stand facing a wall with your hands on it, one foot forward and the other back.\nKeeping the back leg straight and its heel on the floor, lean towards the wall until you feel a stretch in the calf.\nHold and swap legs.',
      es: 'De pie frente a una pared con las manos apoyadas, un pie delante y otro detrás.\nCon la pierna de atrás estirada y el talón en el suelo, inclínate hacia la pared hasta notar el estiramiento en el gemelo.\nMantén y cambia de pierna.',
    },
    sets: 1,
    reps: holdEach(30),
    frequency: DAILY,
  },
  {
    slug: 'single-leg-balance',
    region: 'leg',
    name: { en: 'Single-leg balance', es: 'Equilibrio sobre una pierna' },
    instructions: {
      en: 'Stand near something stable to hold if you need it.\nLift one foot off the floor and balance on the other leg, standing tall.\nHold, then swap legs. Make it harder by closing your eyes.',
      es: 'De pie cerca de algo estable donde agarrarte si lo necesitas.\nLevanta un pie del suelo y mantén el equilibrio sobre la otra pierna, erguido.\nMantén y cambia de pierna. Para hacerlo más difícil, cierra los ojos.',
    },
    sets: 3,
    reps: holdEach(30),
    frequency: DAILY,
  },
  {
    slug: 'peroneal-nerve-glide',
    region: 'leg',
    name: { en: 'Peroneal nerve glide', es: 'Deslizamiento neural del peroneo' },
    instructions: {
      en: 'Sit tall on the edge of a chair.\nStraighten one knee while pointing your foot down and turning the sole inwards, and at the same time look up.\nThen bend the knee back under the chair with the foot relaxed, and look down. Move smoothly and gently: a light pull or tingle on the outside of the leg that goes away at once is fine, pain is not.',
      es: 'Siéntate erguido en el borde de una silla.\nEstira una rodilla mientras apuntas el pie hacia abajo y giras la planta hacia dentro y, a la vez, mira hacia arriba.\nDespués dobla la rodilla hacia debajo de la silla con el pie relajado y mira hacia abajo. Muévete de forma fluida y suave: un ligero tirón u hormigueo en la parte externa de la pierna que desaparece al momento es normal; dolor, no.',
    },
    sets: 2,
    reps: repsEach(10),
    frequency: DAILY,
  },
  // ---- breathing and relaxation ----------------------------------------------
  {
    slug: 'lateral-costal-breathing',
    region: 'breathing',
    name: { en: 'Lateral rib breathing', es: 'Respiración costal lateral' },
    instructions: {
      en: 'Sit or stand tall with your hands on the sides of your lower ribs.\nBreathe in slowly through your nose, sending the air into your hands so your ribs widen sideways. Keep your shoulders and neck relaxed; they should not rise.\nBreathe out slowly through your mouth and feel the ribs close again.',
      es: 'Sentado o de pie, erguido, con las manos a los lados de las costillas bajas.\nToma aire despacio por la nariz llevándolo hacia las manos, de forma que las costillas se abran hacia los lados. Hombros y cuello relajados: no deben subir.\nSuelta el aire despacio por la boca y nota cómo las costillas se cierran.',
    },
    sets: 1,
    reps: { en: '10 breaths', es: '10 respiraciones' },
    frequency: TWICE_DAILY,
  },
  {
    slug: 'breathing-4-7-8',
    region: 'breathing',
    name: { en: '4-7-8 breathing', es: 'Respiración 4-7-8' },
    instructions: {
      en: 'Sit comfortably with your back supported, or lie down, and rest a hand on your stomach.\nBreathe in quietly through your nose for a count of 4, hold your breath for a count of 7, then breathe out slowly through your mouth for a count of 8.\nThat is one breath. Useful to relax tense muscles or before sleeping. Stop if you feel dizzy.',
      es: 'Siéntate cómodo con la espalda apoyada, o túmbate, con una mano sobre la tripa.\nToma aire en silencio por la nariz contando hasta 4, retén el aire contando hasta 7 y suéltalo despacio por la boca contando hasta 8.\nEsa es una respiración. Útil para relajar la musculatura en tensión o antes de dormir. Para si te mareas.',
    },
    sets: 1,
    reps: { en: '4 breaths', es: '4 respiraciones' },
    frequency: TWICE_DAILY,
  },
  // ---- primitive reflexes ------------------------------------------------------
  // Integration exercises for the primitive reflexes, for children and adults
  // alike. The movement is the same for both; the last line of each, "With
  // children", is for the adult doing it with a child. Written to describe
  // the movement, not to promise what it treats.
  {
    slug: 'reflex-starfish',
    region: 'reflexes',
    name: { en: 'Starfish', es: 'Estrella de mar' },
    instructions: {
      en: 'Sit on a chair or stand. Curl in: cross your arms over your chest, cross one ankle over the other and tuck your chin.\nBreathe in slowly and open out like a star: arms up and wide, legs apart, head gently back. Hold for a moment.\nBreathe out as you curl back in, this time with the other arm and leg on top.\nWith children: do it with them, as a starfish closing and opening. Slow and calm, not a jump.',
      es: 'Siéntate en una silla o ponte de pie. Recógete: cruza los brazos sobre el pecho, cruza un tobillo sobre el otro y baja la barbilla.\nCoge aire despacio y ábrete como una estrella: brazos arriba y abiertos, piernas separadas y la cabeza un poco hacia atrás. Mantén un momento.\nSuelta el aire mientras vuelves a recogerte, ahora con el otro brazo y la otra pierna por encima.\nCon niños: hacedlo juntos, como una estrella de mar que se cierra y se abre. Despacio y tranquilos, sin saltar.',
    },
    sets: 1,
    reps: { en: '5 slow', es: '5 lentas' },
    frequency: DAILY,
  },
  {
    slug: 'reflex-hug-and-open',
    region: 'reflexes',
    name: { en: 'Hug and open', es: 'Abrazo y apertura' },
    instructions: {
      en: 'Stand or sit tall. Breathe in slowly through your nose as you open your arms wide and lift your gaze.\nBreathe out through your mouth as you wrap your arms around yourself in a hug and lower your chin.\nKeep the movement soft and in time with your breath, with the breath out a little longer than the breath in.\nWith children: they can hug a soft toy as they close, and breathe out as if blowing on hot soup.',
      es: 'De pie o sentado, con la espalda recta. Coge aire despacio por la nariz mientras abres los brazos y levantas la mirada.\nSuelta el aire por la boca mientras te abrazas y bajas la barbilla.\nQue el movimiento sea suave y siga a la respiración, con la salida del aire algo más larga que la entrada.\nCon niños: pueden abrazar un peluche al cerrar y soltar el aire como si soplaran una sopa caliente.',
    },
    sets: 1,
    reps: { en: '6 breaths', es: '6 respiraciones' },
    frequency: DAILY,
  },
  {
    slug: 'reflex-superman',
    region: 'reflexes',
    name: { en: 'Superman', es: 'Superman' },
    instructions: {
      en: 'Lie face down with your arms stretched out in front of you.\nLift your head, arms and legs a little off the floor at the same time, looking at the floor just ahead of your hands. Hold, breathing normally.\nLower slowly and rest.\nWith children: they fly like a superhero for as long as they can without straining. Start with 5 seconds.',
      es: 'Túmbate boca abajo con los brazos estirados por delante.\nLevanta a la vez un poco la cabeza, los brazos y las piernas, mirando al suelo justo delante de las manos. Mantén respirando con normalidad.\nBaja despacio y descansa.\nCon niños: que vuelen como un superhéroe mientras aguanten sin forzar. Empezad por 5 segundos.',
    },
    sets: 1,
    reps: { en: '5 holds of 5–10 s', es: '5 veces, 5–10 s' },
    frequency: DAILY,
  },
  {
    slug: 'reflex-curl-up-ball',
    region: 'reflexes',
    name: { en: 'Curl up into a ball', es: 'Bolita' },
    instructions: {
      en: 'Lie on your back. Bring both knees to your chest and hug them.\nLift your head and bring your forehead towards your knees, making yourself into a ball. Hold, breathing normally.\nUncurl slowly: head down first, then the legs.\nWith children: a hedgehog rolling into a ball. If they cannot keep the head up, they can rest it and just hug the knees.',
      es: 'Túmbate boca arriba. Lleva las dos rodillas al pecho y abrázalas.\nLevanta la cabeza y acerca la frente a las rodillas, haciéndote una bola. Mantén respirando con normalidad.\nDesenróscate despacio: primero baja la cabeza y después las piernas.\nCon niños: un erizo que se hace una bola. Si no aguantan la cabeza arriba, pueden apoyarla y solo abrazar las rodillas.',
    },
    sets: 1,
    reps: { en: '5 holds of 5–10 s', es: '5 veces, 5–10 s' },
    frequency: DAILY,
  },
  {
    slug: 'reflex-lizard',
    region: 'reflexes',
    name: { en: 'Lizard', es: 'Lagartija' },
    instructions: {
      en: 'Lie face down with your forehead on the floor and your arms bent at your sides, hands near your shoulders.\nTurn your head to one side. As you do, slide the arm and the knee on that side up towards each other along the floor. The other arm and leg stay long.\nTurn your head to the other side and switch, slowly, like a lizard crawling.\nWith children: on their tummy on the floor or a bed. You can guide the arm and leg the first few times.',
      es: 'Túmbate boca abajo con la frente en el suelo y los brazos doblados a los lados, con las manos cerca de los hombros.\nGira la cabeza hacia un lado y, a la vez, desliza por el suelo el brazo y la rodilla de ese lado para acercarlos. El otro brazo y la otra pierna se quedan estirados.\nGira la cabeza al otro lado y cambia, despacio, como una lagartija que avanza.\nCon niños: boca abajo en el suelo o en la cama. Las primeras veces puedes guiarles el brazo y la pierna.',
    },
    sets: 1,
    reps: repsEach(6),
    frequency: DAILY,
  },
  {
    slug: 'reflex-cross-crawl',
    region: 'reflexes',
    name: { en: 'Cross crawl', es: 'Marcha cruzada' },
    instructions: {
      en: 'Stand tall. Lift one knee and touch it with the opposite hand.\nLower it and do the same with the other knee and hand, like a slow march.\nKeep a steady rhythm and stay upright. Touching the knee with the opposite elbow is harder.\nWith children: march to a song or a count, and let them hold on to something if they wobble.',
      es: 'De pie, con la espalda recta. Levanta una rodilla y tócala con la mano contraria.\nBájala y haz lo mismo con la otra rodilla y la otra mano, como una marcha lenta.\nMantén un ritmo regular y el tronco recto. Tocar la rodilla con el codo contrario es más difícil.\nCon niños: marchad al ritmo de una canción o contando, y que se apoyen en algo si se desequilibran.',
    },
    sets: 1,
    reps: repsEach(10),
    frequency: DAILY,
  },
  {
    slug: 'reflex-rocking-on-all-fours',
    region: 'reflexes',
    name: { en: 'Rocking on all fours', es: 'Balanceo a cuatro patas' },
    instructions: {
      en: 'Start on hands and knees, hands under your shoulders and elbows straight.\nLift your head to look up and, at the same time, sit back towards your heels without moving your hands.\nTuck your chin to your chest and rock forward over your hands. Move slowly, with your head leading.\nWith children: a cat looking up at a bird and down at a mouse. Their hands stay flat on the floor.',
      es: 'Colócate a cuatro patas, con las manos debajo de los hombros y los codos estirados.\nLevanta la cabeza para mirar arriba y, a la vez, échate hacia atrás hacia los talones sin mover las manos.\nLleva la barbilla al pecho y balancéate hacia delante por encima de las manos. Despacio, con la cabeza guiando el movimiento.\nCon niños: un gato que mira arriba a un pájaro y abajo a un ratón. Las manos se quedan planas en el suelo.',
    },
    sets: 1,
    reps: reps(10),
    frequency: DAILY,
  },
  {
    slug: 'reflex-slow-crawl',
    region: 'reflexes',
    name: { en: 'Slow crawling', es: 'Gateo lento' },
    instructions: {
      en: 'On hands and knees, crawl slowly forwards, moving one hand and the opposite knee together.\nLook at the hand that moves forward and keep your back level.\nCrawl a few metres, turn round and come back.\nWith children: crawl alongside them, through a tunnel or over cushions.',
      es: 'A cuatro patas, gatea despacio hacia delante moviendo a la vez una mano y la rodilla contraria.\nMira la mano que avanza y mantén la espalda recta.\nGatea unos metros, da la vuelta y vuelve.\nCon niños: gatead juntos, por un túnel o por encima de cojines.',
    },
    sets: 1,
    reps: { en: '2 minutes', es: '2 minutos' },
    frequency: DAILY,
  },
  {
    slug: 'reflex-snow-angel',
    region: 'reflexes',
    name: { en: 'Snow angel', es: 'Ángel en la nieve' },
    instructions: {
      en: 'Lie on your back with your arms by your sides and your legs together.\nSlide your arms out and up along the floor towards your head while you open your legs wide, as if making an angel in the snow.\nBring them back together slowly, keeping everything on the floor.\nWith children: first both sides together, then only the right arm and leg, then only the left, then opposite arm and leg.',
      es: 'Túmbate boca arriba con los brazos a los lados y las piernas juntas.\nDesliza los brazos por el suelo hacia la cabeza mientras abres bien las piernas, como haciendo un ángel en la nieve.\nVuelve a juntarlos despacio, sin despegar nada del suelo.\nCon niños: primero todo a la vez, luego solo el brazo y la pierna derechos, luego los izquierdos y después brazo y pierna contrarios.',
    },
    sets: 1,
    reps: reps(10),
    frequency: DAILY,
  },
  {
    slug: 'reflex-ball-squeeze',
    region: 'reflexes',
    name: { en: 'Ball squeeze', es: 'Apretar la pelota' },
    instructions: {
      en: 'Sit comfortably with a soft ball or a piece of modelling clay in one hand.\nSqueeze it as hard as is comfortable for 3 seconds, then open your fingers wide and stretch them.\nDo the same with the other hand.\nWith children: make little balls of play dough, or squeeze a sponge in the bath.',
      es: 'Siéntate cómodo con una pelota blanda o un trozo de plastilina en una mano.\nAprieta todo lo que puedas sin molestias durante 3 segundos y luego abre bien los dedos y estíralos.\nHaz lo mismo con la otra mano.\nCon niños: haced bolitas de plastilina o que aprieten una esponja en el baño.',
    },
    sets: 1,
    reps: repsEach(10),
    frequency: DAILY,
  },
  {
    slug: 'reflex-heels-and-tiptoes',
    region: 'reflexes',
    name: { en: 'Heels and tiptoes', es: 'Talones y puntillas' },
    instructions: {
      en: 'Stand barefoot, holding on to a chair or a wall if you need to.\nRise slowly onto your tiptoes and hold for 2 seconds.\nCome down and rock back onto your heels, lifting your toes off the floor, and hold for 2 seconds.\nWith children: walk on tiptoes like a mouse and on heels like a penguin, and let them walk barefoot on different surfaces: grass, sand, a towel.',
      es: 'De pie y descalzo, apoyándote en una silla o en la pared si lo necesitas.\nSube despacio de puntillas y mantén 2 segundos.\nBaja y échate sobre los talones, levantando los dedos del suelo, y mantén 2 segundos.\nCon niños: caminad de puntillas como un ratón y de talones como un pingüino, y que anden descalzos por superficies distintas: césped, arena, una toalla.',
    },
    sets: 1,
    reps: reps(10),
    frequency: DAILY,
  },
  {
    slug: 'reflex-gentle-rocking',
    region: 'reflexes',
    name: { en: 'Gentle rocking', es: 'Balanceo suave' },
    instructions: {
      en: 'Lie on your back, arms relaxed and legs straight. Someone kneels at your feet and holds them gently around the ankles.\nThey push your feet softly towards your head and let them come back, in a steady rhythm of about one push a second, so your whole body rocks a little.\nRelax and let the movement pass through you. Stop if it becomes uncomfortable.\nWith children: the adult does the rocking. Keep it gentle and even, and stop if they tense up or ask to stop.',
      es: 'Túmbate boca arriba, con los brazos relajados y las piernas estiradas. Otra persona se arrodilla a tus pies y te sujeta suavemente por los tobillos.\nEmpuja con suavidad tus pies hacia la cabeza y los deja volver, con un ritmo constante de un empujón por segundo, de modo que todo el cuerpo se balancee un poco.\nRelájate y deja que el movimiento te recorra. Para si resulta incómodo.\nCon niños: el balanceo lo hace el adulto. Suave y regular, y parad si se tensa o pide parar.',
    },
    sets: 1,
    reps: { en: '2–3 minutes', es: '2–3 minutos' },
    frequency: DAILY,
  },
]

export const EXERCISE_CATALOG_PROGRAMS: CatalogProgram[] = [
  {
    slug: 'low-back-basics',
    name: { en: 'Low back basics', es: 'Lumbalgia básica' },
    description: { en: 'Gentle mobility and core control for low back pain.', es: 'Movilidad suave y control del core para el dolor lumbar.' },
    items: ['cat-camel', 'knee-to-chest', 'glute-bridge', 'bird-dog', 'childs-pose'],
  },
  {
    slug: 'neck-pain',
    name: { en: 'Neck pain', es: 'Cervicalgia' },
    description: { en: 'Posture and mobility for the neck and upper back.', es: 'Postura y movilidad para el cuello y la espalda alta.' },
    items: ['chin-tuck', 'neck-side-bend', 'neck-rotation', 'scapular-retraction', 'thoracic-extension'],
  },
  {
    slug: 'shoulder-mobility',
    name: { en: 'Shoulder mobility', es: 'Movilidad de hombro' },
    description: { en: 'Early mobility and strength for a stiff or painful shoulder.', es: 'Movilidad y fuerza iniciales para un hombro rígido o doloroso.' },
    items: ['pendulum', 'cross-body-stretch', 'shoulder-external-rotation', 'wall-angels', 'scapular-retraction'],
  },
  {
    slug: 'core-stability',
    name: { en: 'Core stability', es: 'Estabilidad del core' },
    description: { en: 'Trunk control, from easiest to hardest.', es: 'Control del tronco, de más fácil a más difícil.' },
    items: ['dead-bug', 'bird-dog', 'glute-bridge', 'forearm-plank', 'side-plank'],
  },
  {
    slug: 'hip-and-glutes',
    name: { en: 'Hip and glutes', es: 'Cadera y glúteos' },
    description: { en: 'Hip strength and flexibility.', es: 'Fuerza y flexibilidad de cadera.' },
    items: ['glute-bridge', 'clamshell', 'side-lying-hip-abduction', 'hip-flexor-stretch', 'piriformis-stretch'],
  },
  {
    slug: 'knee-rehab',
    name: { en: 'Knee', es: 'Rodilla' },
    description: { en: 'From range of movement to strength and balance.', es: 'Del rango de movimiento a la fuerza y el equilibrio.' },
    items: ['heel-slides', 'straight-leg-raise', 'sit-to-stand', 'step-up', 'calf-raise'],
  },
  {
    slug: 'upper-posture',
    name: { en: 'Upper back posture', es: 'Postura de espalda alta' },
    description: { en: 'Open the chest and strengthen the upper back, for rounded shoulders and a forward head.', es: 'Abrir el pecho y fortalecer la espalda alta, para hombros adelantados y cabeza adelantada.' },
    items: ['chin-tuck', 'doorway-pec-stretch', 'thoracic-extension-roller', 'band-row', 'face-pull'],
  },
  {
    slug: 'shoulder-assisted-mobility',
    name: { en: 'Shoulder: assisted mobility', es: 'Hombro: movilidad asistida' },
    description: { en: 'Regaining range without load.', es: 'Recuperar el rango de movimiento sin carga.' },
    items: ['towel-internal-rotation', 'cross-body-stretch', 'wall-finger-walk', 'wall-slide'],
  },
  {
    slug: 'shoulder-bands',
    name: { en: 'Shoulder: bands in every plane', es: 'Hombro: banda elástica en distintos planos' },
    description: { en: 'Strength through each of the shoulder\'s movements.', es: 'Fuerza en cada uno de los movimientos del hombro.' },
    items: ['shoulder-external-rotation', 'band-internal-rotation', 'band-scaption', 'band-shoulder-extension', 'band-shoulder-flexion', 'band-adduction'],
  },
  {
    slug: 'shoulder-pnf',
    name: { en: 'Shoulder: PNF', es: 'Hombro: FNP' },
    description: { en: 'Contract-relax for range, diagonal patterns and rhythmic stabilisation.', es: 'Contraer-relajar para ganar rango, diagonales y estabilización rítmica.' },
    items: ['pnf-contract-relax-er', 'pnf-contract-relax-ir', 'pnf-contract-relax-elevation', 'pnf-shoulder-diagonal-d1', 'pnf-shoulder-diagonal', 'rhythmic-stabilization'],
  },
  {
    slug: 'scapular-control',
    name: { en: 'Scapular control', es: 'Control escapular' },
    description: { en: 'Serratus and lower trapezius, for a shoulder blade that moves well.', es: 'Serrato y trapecio inferior, para que la escápula se mueva bien.' },
    items: ['serratus-punch', 'wall-push-up-plus', 'y-t-w'],
  },
  {
    slug: 'rotator-cuff-strength',
    name: { en: 'Rotator cuff and strength', es: 'Manguito rotador y fuerza' },
    description: { en: 'From the rotator cuff to pushing and pulling, as a progression.', es: 'Del manguito rotador a empujar y tirar, como progresión.' },
    items: ['side-lying-external-rotation', 'band-internal-rotation', 'band-row', 'face-pull', 'wall-push-up', 'dumbbell-press'],
  },
  {
    slug: 'shoulder-related-areas',
    name: { en: 'Shoulder: areas that affect it', es: 'Hombro: zonas que influyen' },
    description: { en: 'Thoracic mobility and rib breathing.', es: 'Movilidad torácica y respiración costal.' },
    items: ['thoracic-extension-roller', 'towel-spine-chest-opener', 'lateral-costal-breathing'],
  },
  {
    slug: 'reflexes-children-daily',
    name: { en: 'Primitive reflexes: daily routine for children', es: 'Reflejos primitivos: rutina diaria para niños' },
    description: { en: 'About ten minutes a day, done with an adult. Start with the rocking.', es: 'Unos diez minutos al día, con un adulto. Empezad por el balanceo.' },
    items: ['reflex-gentle-rocking', 'reflex-starfish', 'reflex-superman', 'reflex-curl-up-ball', 'reflex-lizard', 'reflex-rocking-on-all-fours', 'reflex-snow-angel'],
  },
  {
    slug: 'reflexes-adults-daily',
    name: { en: 'Primitive reflexes: daily routine for adults', es: 'Reflejos primitivos: rutina diaria para adultos' },
    description: { en: 'About ten minutes a day, slowly and in time with the breath.', es: 'Unos diez minutos al día, despacio y siguiendo la respiración.' },
    items: ['reflex-hug-and-open', 'reflex-starfish', 'reflex-superman', 'reflex-curl-up-ball', 'reflex-rocking-on-all-fours', 'reflex-cross-crawl'],
  },
  {
    slug: 'reflexes-moro',
    name: { en: 'Moro reflex', es: 'Reflejo de Moro' },
    description: { en: 'Opening and closing the whole body with the breath.', es: 'Abrir y cerrar todo el cuerpo siguiendo la respiración.' },
    items: ['reflex-hug-and-open', 'reflex-starfish'],
  },
  {
    slug: 'reflexes-tonic-labyrinthine',
    name: { en: 'Tonic labyrinthine reflex', es: 'Reflejo tónico laberíntico' },
    description: { en: 'Whole-body extension face down and flexion on the back.', es: 'Extensión de todo el cuerpo boca abajo y flexión boca arriba.' },
    items: ['reflex-superman', 'reflex-curl-up-ball'],
  },
  {
    slug: 'reflexes-asymmetrical-tonic-neck',
    name: { en: 'Asymmetrical tonic neck reflex', es: 'Reflejo tónico asimétrico del cuello' },
    description: { en: 'Turning the head with one side of the body, then crossing the midline.', es: 'Girar la cabeza con un lado del cuerpo y después cruzar la línea media.' },
    items: ['reflex-lizard', 'reflex-cross-crawl'],
  },
  {
    slug: 'reflexes-symmetrical-tonic-neck',
    name: { en: 'Symmetrical tonic neck reflex', es: 'Reflejo tónico simétrico del cuello' },
    description: { en: 'On all fours: the head moves up and down apart from the arms and legs.', es: 'A cuatro patas: la cabeza sube y baja sin arrastrar brazos y piernas.' },
    items: ['reflex-rocking-on-all-fours', 'reflex-slow-crawl'],
  },
  {
    slug: 'reflexes-galant-hands-feet',
    name: { en: 'Spinal Galant, hands and feet', es: 'Galant espinal, manos y pies' },
    description: { en: 'Snow angels, the grip of the hand and the soles of the feet.', es: 'Ángel en la nieve, la prensión de la mano y la planta del pie.' },
    items: ['reflex-snow-angel', 'reflex-ball-squeeze', 'reflex-heels-and-tiptoes'],
  },
]

export function exerciseCatalogItem(slug: string | null | undefined): CatalogExercise | null {
  if (!slug) return null
  return EXERCISE_CATALOG.find((e) => e.slug === slug) ?? null
}

/** Where a catalogue exercise's video and poster are served, relative to the web app. */
export function exerciseCatalogMediaPaths(slug: string) {
  return { video: `/exercise-catalog/${slug}.mp4`, poster: `/exercise-catalog/${slug}.jpg` }
}
