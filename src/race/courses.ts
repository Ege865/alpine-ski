/**
 * Timed race courses set on existing pistes: start line, alternating red/blue gates and a finish line.
 * Gates are generated from the piste centreline (deterministic), so they always sit on groomed snow.
 */
import { PISTES, type PisteDef } from '../world/layout'
import { resample } from '../world/worldgen'

export type Discipline = 'SL' | 'GS' | 'SG' | 'DH'

export const DISCIPLINE_INFO: Record<Discipline, { label: string; spacing: number; amp: number; hw: number }> = {
  SL: { label: 'Slalom', spacing: 17, amp: 3.2, hw: 2.4 },
  GS: { label: 'Dev Slalom', spacing: 29, amp: 6, hw: 3.4 },
  SG: { label: 'Süper-G', spacing: 46, amp: 7.5, hw: 4.2 },
  DH: { label: 'İniş', spacing: 64, amp: 5, hw: 5 },
}

/** a line across the course: centre, unit vector across, unit vector downhill, half width */
export interface CourseLine {
  x: number
  z: number
  ax: number
  az: number
  dx: number
  dz: number
  hw: number
}
export interface Gate extends CourseLine {
  color: 'red' | 'blue'
  index: number
}
export interface Course {
  id: string
  name: string
  discipline: Discipline
  piste: PisteDef
  start: CourseLine
  finish: CourseLine
  gates: Gate[]
  /** centreline samples every ~4 m, start → finish */
  path: [number, number][]
  length: number
}

/** pistes that carry a race course (netted along their full length) */
export const RACE_PISTES = [3, 5, 4, 6]

const COURSE_DEFS: { id: string; name: string; discipline: Discipline; piste: number; from?: number; to?: number }[] = [
  { id: 'panorama-gs', name: 'Panorama Dev Slalom', discipline: 'GS', piste: 3 },
  { id: 'kuzey-sl', name: 'Kuzey Duvarı Slalomu', discipline: 'SL', piste: 5 },
  { id: 'kartal-sg', name: 'Kartal Süper-G', discipline: 'SG', piste: 4 },
  { id: 'seytan-dh', name: 'Şeytan Oluğu İnişi', discipline: 'DH', piste: 6 },
]

function hash(n: number) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return s - Math.floor(s)
}

function lineAt(pts: [number, number][], cum: number[], s: number, hw: number, lateral = 0): CourseLine {
  let i = 1
  while (i < cum.length - 1 && cum[i] < s) i++
  const t = (s - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1])
  const [x0, z0] = pts[i - 1], [x1, z1] = pts[i]
  // direction from a wider window so gates are not twisted by local wiggles
  const a = pts[Math.max(0, i - 4)], b = pts[Math.min(pts.length - 1, i + 3)]
  let dx = b[0] - a[0], dz = b[1] - a[1]
  const l = Math.hypot(dx, dz) || 1
  dx /= l
  dz /= l
  const ax = -dz, az = dx
  return { x: x0 + (x1 - x0) * t + ax * lateral, z: z0 + (z1 - z0) * t + az * lateral, ax, az, dx, dz, hw }
}

let cache: Course[] | null = null

export function getCourses(): Course[] {
  if (cache) return cache
  cache = COURSE_DEFS.map((def) => {
    const piste = PISTES.find((p) => p.id === def.piste)!
    const pts = resample(piste.points, 4)
    const cum = [0]
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
    const total = cum[cum.length - 1]
    const info = DISCIPLINE_INFO[def.discipline]
    const s0 = 30, s1 = total - 35
    const archHw = Math.min(piste.width * 0.5 - 1, 8.5)
    const gates: Gate[] = []
    const amp = Math.min(info.amp, piste.width * 0.5 - info.hw - 4)
    let side = 1
    for (let s = s0 + info.spacing * 1.3, k = 0; s < s1 - info.spacing * 0.7; s += info.spacing * (0.9 + 0.2 * hash(k + 7)), k++) {
      const lat = side * amp * (0.55 + 0.45 * hash(k + def.piste * 13))
      gates.push({ ...lineAt(pts, cum, s, info.hw, lat), color: k % 2 === 0 ? 'red' : 'blue', index: k })
      side = -side
    }
    const path: [number, number][] = []
    for (let i = 0; i < pts.length; i++) if (cum[i] >= s0 - 40 && cum[i] <= s1 + 10) path.push(pts[i])
    return {
      id: def.id,
      name: def.name,
      discipline: def.discipline,
      piste,
      start: lineAt(pts, cum, s0, archHw),
      finish: lineAt(pts, cum, s1, archHw),
      gates,
      path,
      length: s1 - s0,
    }
  })
  return cache
}

/** where to drop the skier to start a run: a little above the start line, facing down the course */
export function startSpot(c: Course) {
  const s = c.start
  return { x: s.x - s.dx * 22, z: s.z - s.dz * 22, heading: Math.atan2(s.dx, s.dz) }
}

export function formatTime(t: number) {
  const m = Math.floor(t / 60)
  const sec = t - m * 60
  return `${m}:${sec.toFixed(2).padStart(5, '0').replace('.', ',')}`
}
