// What a Pizarra can be drawn on (components/whiteboard/Board.vue): a blank
// page, three line drawings of the body, or the patient's last posture photo.
//
// The drawings are SVG built here rather than image files, so they are crisp
// at any zoom and in the exported PNG, need no asset pipeline, and work the
// same in the web app and the staff app (which auto-imports root utils/).
// Grey line work on white, as in the approved canvas: the practitioner's
// colours are what should stand out.

export type WhiteboardTemplateKey = 'blank' | 'spine' | 'skeleton' | 'front' | 'back'

export interface WhiteboardTemplate {
  key: WhiteboardTemplateKey
  label: [string, string]
  /** Board size in its own units; the PNG is exported at twice this. */
  width: number
  height: number
}

export const WHITEBOARD_TEMPLATES: WhiteboardTemplate[] = [
  { key: 'blank', label: ['Blank', 'En blanco'], width: 900, height: 1200 },
  { key: 'spine', label: ['Spine', 'Columna vertebral'], width: 600, height: 1000 },
  { key: 'skeleton', label: ['Full skeleton', 'Esqueleto completo'], width: 600, height: 1000 },
  { key: 'front', label: ['Body, front', 'Figura de frente'], width: 600, height: 1000 },
  { key: 'back', label: ['Body, back', 'Figura de espalda'], width: 600, height: 1000 },
]

export function whiteboardTemplate(key: WhiteboardTemplateKey): WhiteboardTemplate {
  return WHITEBOARD_TEMPLATES.find((tpl) => tpl.key === key) ?? WHITEBOARD_TEMPLATES[0]
}

const LINE = '#9A9EAC'
const FILL = '#F7F7F9'
const FAINT = '#C5C9D1'

/** Catmull-Rom through the points, as cubic Béziers: a smooth outline from a short list. */
function smoothPath(points: [number, number][], closed: boolean): string {
  const n = points.length
  if (n < 2) return ''
  const at = (i: number) => points[closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i))]
  let d = `M${points[0][0]} ${points[0][1]}`
  const last = closed ? n : n - 1
  for (let i = 0; i < last; i++) {
    const p0 = at(i - 1)
    const p1 = at(i)
    const p2 = at(i + 1)
    const p3 = at(i + 2)
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += ` C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0]} ${p2[1]}`
  }
  return closed ? `${d} Z` : d
}

function svg(width: number, height: number, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#ffffff"/>${body}</svg>`
}

// Seen from behind: cervical C1-C7, thoracic T1-T12, lumbar L1-L5, then the
// sacrum. Each vertebra a little wider and taller than the one above, with
// its name at the side every few levels so "L4" can be pointed at.
function spineSvg(): string {
  const cx = 300
  const levels: { name: string; w: number; h: number }[] = []
  for (let i = 1; i <= 7; i++) levels.push({ name: `C${i}`, w: 46 + i * 2.5, h: 20 })
  for (let i = 1; i <= 12; i++) levels.push({ name: `T${i}`, w: 64 + i * 2.2, h: 24 })
  for (let i = 1; i <= 5; i++) levels.push({ name: `L${i}`, w: 96 + i * 4, h: 32 })
  let y = 40
  const gap = 7
  let parts = ''
  for (const v of levels) {
    const x = cx - v.w / 2
    parts += `<rect x="${x.toFixed(1)}" y="${y}" width="${v.w.toFixed(1)}" height="${v.h}" rx="6" fill="${FILL}" stroke="${LINE}" stroke-width="3"/>`
    // Spinous process: the bump a practitioner feels, drawn as a short line.
    parts += `<line x1="${cx}" y1="${y + v.h * 0.25}" x2="${cx}" y2="${y + v.h * 0.75}" stroke="${FAINT}" stroke-width="3" stroke-linecap="round"/>`
    const labelled = ['C1', 'C7', 'T1', 'T6', 'T12', 'L1', 'L2', 'L3', 'L4', 'L5'].includes(v.name)
    if (labelled) parts += `<text x="${(x - 16).toFixed(1)}" y="${y + v.h / 2 + 6}" text-anchor="end" font-family="Inter, system-ui, sans-serif" font-size="17" fill="${LINE}">${v.name}</text>`
    y += v.h + gap
  }
  // Sacrum and coccyx.
  const top = y + 2
  parts += `<path d="M${cx - 68} ${top} H${cx + 68} L${cx + 30} ${top + 120} H${cx - 30} Z" fill="${FILL}" stroke="${LINE}" stroke-width="3" stroke-linejoin="round"/>`
  parts += `<path d="M${cx - 18} ${top + 130} L${cx} ${top + 170} L${cx + 18} ${top + 130}" fill="none" stroke="${LINE}" stroke-width="3" stroke-linejoin="round"/>`
  parts += `<text x="${cx - 84}" y="${top + 50}" text-anchor="end" font-family="Inter, system-ui, sans-serif" font-size="17" fill="${LINE}">S</text>`
  return svg(600, 1000, parts)
}

/** The right half of a standing body seen from the front, from neck to crotch, mirrored to close it. */
const BODY_RIGHT: [number, number][] = [
  [22, 150], [28, 186], [92, 204], [126, 228], [136, 300], [146, 398], [152, 470], [156, 524],
  [164, 556], [152, 604], [130, 592], [126, 528], [118, 462], [110, 396], [100, 316],
  [96, 360], [84, 430], [100, 500], [104, 600], [92, 720], [94, 800], [80, 900], [94, 952],
  [86, 974], [44, 968], [42, 900], [38, 800], [30, 720], [18, 600], [0, 548],
]

function bodyOutline(): string {
  const cx = 300
  const right = BODY_RIGHT.map(([x, y]) => [cx + x, y] as [number, number])
  // Down the right side, then back up the left (mirrored, reversed), skipping
  // the shared point at the crotch.
  const left = BODY_RIGHT.slice(0, -1).reverse().map(([x, y]) => [cx - x, y] as [number, number])
  const head = `<ellipse cx="${cx}" cy="92" rx="50" ry="60" fill="${FILL}" stroke="${LINE}" stroke-width="3"/>`
  return `<path d="${smoothPath([...right, ...left], true)}" fill="${FILL}" stroke="${LINE}" stroke-width="3" stroke-linejoin="round"/>${head}`
}

function frontSvg(): string {
  const cx = 300
  // A few landmarks, faint, so a drawing has something to be placed against.
  const marks = [
    `<path d="M${cx - 70} 236 Q${cx} 250 ${cx + 70} 236" fill="none" stroke="${FAINT}" stroke-width="2.5" stroke-linecap="round"/>`,
    `<line x1="${cx}" y1="250" x2="${cx}" y2="520" stroke="${FAINT}" stroke-width="2.5" stroke-dasharray="6 8" stroke-linecap="round"/>`,
    `<circle cx="${cx}" cy="430" r="4" fill="${FAINT}"/>`,
    `<path d="M${cx - 92} 720 q12 -10 24 0 M${cx + 68} 720 q12 -10 24 0" fill="none" stroke="${FAINT}" stroke-width="2.5" stroke-linecap="round"/>`,
  ]
  return svg(600, 1000, bodyOutline() + marks.join(''))
}

function backSvg(): string {
  const cx = 300
  const marks = [
    // The spine, the shoulder blades and the top of the pelvis.
    `<line x1="${cx}" y1="186" x2="${cx}" y2="520" stroke="${LINE}" stroke-width="3" stroke-dasharray="2 9" stroke-linecap="round"/>`,
    `<path d="M${cx - 30} 250 L${cx - 82} 242 L${cx - 70} 330 Z M${cx + 30} 250 L${cx + 82} 242 L${cx + 70} 330 Z" fill="none" stroke="${FAINT}" stroke-width="2.5" stroke-linejoin="round"/>`,
    `<path d="M${cx - 92} 486 Q${cx} 470 ${cx + 92} 486" fill="none" stroke="${FAINT}" stroke-width="2.5" stroke-linecap="round"/>`,
    `<path d="M${cx - 40} 560 q-10 30 -40 40 M${cx + 40} 560 q10 30 40 40" fill="none" stroke="${FAINT}" stroke-width="2.5" stroke-linecap="round"/>`,
  ]
  return svg(600, 1000, bodyOutline() + marks.join(''))
}

function skeletonSvg(): string {
  const cx = 300
  const s = `fill="none" stroke="${LINE}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"`
  const parts: string[] = []
  // Skull and jaw.
  parts.push(`<path d="M${cx - 44} 110 C${cx - 50} 40 ${cx + 50} 40 ${cx + 44} 110 C${cx + 40} 140 ${cx + 24} 150 ${cx} 152 C${cx - 24} 150 ${cx - 40} 140 ${cx - 44} 110 Z" fill="${FILL}" stroke="${LINE}" stroke-width="3"/>`)
  parts.push(`<circle cx="${cx - 18}" cy="100" r="9" ${s}/><circle cx="${cx + 18}" cy="100" r="9" ${s}/>`)
  // Spine, as small vertebrae.
  for (let y = 160; y < 500; y += 15) {
    const w = 10 + ((y - 160) / 340) * 14
    parts.push(`<rect x="${(cx - w / 2).toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="10" rx="3" fill="${FILL}" stroke="${LINE}" stroke-width="2.5"/>`)
  }
  // Clavicles and shoulders.
  parts.push(`<path d="M${cx - 8} 196 Q${cx - 50} 188 ${cx - 96} 202 M${cx + 8} 196 Q${cx + 50} 188 ${cx + 96} 202" ${s}/>`)
  // Ribs: six arcs a side around the sternum.
  parts.push(`<line x1="${cx}" y1="208" x2="${cx}" y2="300" stroke="${LINE}" stroke-width="6" stroke-linecap="round"/>`)
  for (let i = 0; i < 6; i++) {
    const y = 214 + i * 20
    const w = 62 + i * 6 - (i > 3 ? (i - 3) * 8 : 0)
    parts.push(`<path d="M${cx - 6} ${y} C${cx - w} ${y - 6} ${cx - w - 10} ${y + 26} ${cx - w + 6} ${y + 40}" ${s}/>`)
    parts.push(`<path d="M${cx + 6} ${y} C${cx + w} ${y - 6} ${cx + w + 10} ${y + 26} ${cx + w - 6} ${y + 40}" ${s}/>`)
  }
  // Pelvis.
  parts.push(`<path d="M${cx - 18} 500 C${cx - 70} 470 ${cx - 110} 488 ${cx - 96} 530 C${cx - 84} 566 ${cx - 40} 578 ${cx - 14} 566 Z M${cx + 18} 500 C${cx + 70} 470 ${cx + 110} 488 ${cx + 96} 530 C${cx + 84} 566 ${cx + 40} 578 ${cx + 14} 566 Z" fill="${FILL}" stroke="${LINE}" stroke-width="3" stroke-linejoin="round"/>`)
  // Arms: humerus, forearm, hand.
  for (const side of [-1, 1]) {
    const sx = cx + side * 100
    parts.push(`<line x1="${sx}" y1="210" x2="${sx + side * 18}" y2="380" ${s}/>`)
    parts.push(`<circle cx="${sx + side * 18}" cy="388" r="7" ${s}/>`)
    parts.push(`<line x1="${sx + side * 16}" y1="396" x2="${sx + side * 30}" y2="536" ${s}/><line x1="${sx + side * 26}" y1="396" x2="${sx + side * 42}" y2="532" ${s}/>`)
    parts.push(`<path d="M${sx + side * 30} 540 l${side * 4} 46 M${sx + side * 38} 540 l${side * 10} 44 M${sx + side * 44} 538 l${side * 16} 36" ${s}/>`)
    // Legs: femur, knee, tibia and fibula, foot.
    const hx = cx + side * 52
    parts.push(`<circle cx="${hx}" cy="546" r="11" ${s}/>`)
    parts.push(`<line x1="${hx}" y1="558" x2="${hx - side * 8}" y2="740" ${s}/>`)
    parts.push(`<ellipse cx="${hx - side * 8}" cy="752" rx="13" ry="10" ${s}/>`)
    parts.push(`<line x1="${hx - side * 12}" y1="764" x2="${hx - side * 14}" y2="930" ${s}/><line x1="${hx + side * 4}" y1="768" x2="${hx + side * 2}" y2="926" ${s}/>`)
    parts.push(`<path d="M${hx - side * 16} 938 L${hx + side * 30} 962 L${hx - side * 20} 966 Z" fill="${FILL}" stroke="${LINE}" stroke-width="3" stroke-linejoin="round"/>`)
  }
  return svg(600, 1000, parts.join(''))
}

/** The template as an SVG document, white background included. */
export function whiteboardTemplateSvg(key: WhiteboardTemplateKey): string {
  switch (key) {
    case 'spine': return spineSvg()
    case 'skeleton': return skeletonSvg()
    case 'front': return frontSvg()
    case 'back': return backSvg()
    default: return svg(900, 1200, '')
  }
}

export function whiteboardTemplateDataUrl(key: WhiteboardTemplateKey): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(whiteboardTemplateSvg(key))}`
}
