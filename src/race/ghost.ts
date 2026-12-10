/**
 * Ghost racer: every timed run is recorded (root position, heading and the animation-relevant pose
 * channels at 15 Hz, plus gate split times). The best run of each course is kept in localStorage
 * and replayed as a translucent skier on the next attempts, with split deltas at every gate.
 */
import type { SkierPose } from '../player/pose'

const STORE_KEY = 'alpenglow.ghost.v1'
const PREF_KEY = 'alpenglow.ghost.on'
export const GHOST_HZ = 15
/** x, y, z, heading, crouch, tuck, edge, skidAngle, plough, push, pushPhase, polePlant, plantSide, air, fallen */
const STRIDE = 15
/** decimals kept per channel (keeps a 90 s run around 60 kB of JSON) */
const DEC = [2, 2, 2, 3, 2, 2, 3, 3, 2, 2, 2, 2, 0, 2, 2]

export interface GhostRun {
  course: string
  /** total time incl. penalties */
  total: number
  /** raw running time the samples cover */
  time: number
  /** race time (incl. penalties so far) at each gate, NaN for a missed gate */
  splits: number[]
  data: number[]
  date: number
}

function load(): Record<string, GhostRun> {
  try {
    const o = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}')
    for (const k of Object.keys(o)) o[k].splits = (o[k].splits as (number | null)[]).map((v) => (v === null ? NaN : v))
    return o
  } catch {
    return {}
  }
}

function round(v: number, d: number) {
  const k = 10 ** d
  return Math.round(v * k) / k
}

function wrapAngle(a: number) {
  return a - Math.PI * 2 * Math.floor((a + Math.PI) / (Math.PI * 2))
}

export interface GhostFrame {
  x: number
  y: number
  z: number
  heading: number
}

export const ghost = {
  enabled: (() => {
    try {
      return localStorage.getItem(PREF_KEY) !== '0'
    } catch {
      return true
    }
  })(),
  runs: load(),
  /** recording of the run in progress */
  rec: null as { course: string; data: number[]; splits: number[]; next: number } | null,
  /** the stored best run being replayed for the current attempt */
  play: null as GhostRun | null,

  toggle() {
    this.enabled = !this.enabled
    try {
      localStorage.setItem(PREF_KEY, this.enabled ? '1' : '0')
    } catch {
      /* ignore */
    }
    return this.enabled
  },

  /** race started: record this run and replay the best one */
  start(course: string) {
    this.rec = { course, data: [], splits: [], next: 0 }
    this.play = this.runs[course] ?? null
  },

  stop() {
    this.rec = null
    this.play = null
  },

  /** called by the player every frame while a race runs, with the current race clock */
  capture(time: number, x: number, y: number, z: number, heading: number, p: SkierPose, fallen: number) {
    const r = this.rec
    if (!r) return
    // one sample per 1/15 s slot (a long frame fills the slots it skipped with the same pose)
    while (r.next <= time * GHOST_HZ && r.data.length < STRIDE * GHOST_HZ * 900) {
      const vals = [x, y, z, heading, p.crouch, p.tuck, p.edge, p.skidAngle, p.plough, p.push, p.pushPhase % (Math.PI * 2), p.polePlant, p.plantSide, p.air, fallen]
      for (let i = 0; i < STRIDE; i++) r.data.push(round(vals[i], DEC[i]))
      r.next++
    }
  },

  /** gate k passed at race time t (incl. penalties); returns the delta to the ghost, if any */
  gate(k: number, t: number, clean: boolean): number | null {
    if (this.rec) this.rec.splits[k] = clean ? t : NaN
    const g = this.play?.splits[k]
    return g !== undefined && Number.isFinite(g) && clean ? t - g : null
  },

  /** race finished; keeps the run if it beats the stored ghost. Returns the delta to the old ghost */
  finish(total: number, time: number, gates: number): { delta: number | null; saved: boolean } {
    const r = this.rec
    const old = this.play
    this.rec = null
    if (!r) return { delta: null, saved: false }
    const delta = old ? total - old.total : null
    if (old && total >= old.total) return { delta, saved: false }
    const splits = Array.from({ length: gates }, (_, i) => r.splits[i] ?? NaN)
    this.runs = { ...this.runs, [r.course]: { course: r.course, total, time, splits, data: r.data, date: Date.now() } }
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.runs, (_, v) => (typeof v === 'number' && !Number.isFinite(v) ? null : v)))
    } catch {
      /* storage full: the ghost lives for this session only */
    }
    return { delta, saved: true }
  },

  clear(course?: string) {
    if (course) {
      const { [course]: _drop, ...rest } = this.runs
      this.runs = rest
    } else this.runs = {}
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.runs))
    } catch {
      /* ignore */
    }
  },

  /**
   * Ghost state at race time t, interpolated between samples; false when there is nothing to show
   * (no ghost, disabled, or more than 2.5 s after the ghost crossed the line).
   */
  sample(t: number, out: GhostFrame, pose: SkierPose): boolean {
    const g = this.play
    if (!g || !this.enabled) return false
    const n = g.data.length / STRIDE
    if (n < 2 || t > g.time + 2.5) return false
    const f = Math.min(n - 1.001, Math.max(0, t * GHOST_HZ))
    const i = Math.floor(f), a = f - i
    const d = g.data
    const A = i * STRIDE, B = A + STRIDE
    const L = (c: number) => d[A + c] + (d[B + c] - d[A + c]) * a
    out.x = L(0)
    out.y = L(1)
    out.z = L(2)
    out.heading = d[A + 3] + wrapAngle(d[B + 3] - d[A + 3]) * a
    pose.crouch = L(4)
    pose.tuck = L(5)
    pose.edge = L(6)
    pose.skidAngle = L(7)
    pose.plough = L(8)
    pose.push = L(9)
    pose.pushPhase = d[A + 10] + wrapAngle(d[B + 10] - d[A + 10]) * a
    pose.polePlant = L(11)
    pose.plantSide = d[A + 12] >= 0 ? 1 : -1
    pose.air = L(13)
    pose.fallen = L(14)
    pose.speed = Math.hypot(d[B] - d[A], d[B + 2] - d[A + 2]) * GHOST_HZ
    return true
  },
}
