/**
 * Race timing: start-line detection, ordered gate passage with time penalties for missed gates,
 * finish, abort rules and persistent best times. Driven once per frame with the skier position.
 */
import { getCourses, formatTime, type Course, type CourseLine } from './courses'
import { useGame } from '../game/store'
import { ghost } from './ghost'

export const MISSED_GATE_PENALTY = 3 // seconds

type RaceState = 'idle' | 'running' | 'finished'

export interface RaceResult {
  course: Course
  time: number
  penalty: number
  missed: number
  total: number
  best: boolean
  previousBest: number | null
}

const STORE_KEY = 'alpenglow.race.v1'

function loadTimes(): Record<string, number[]> {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}')
  } catch {
    return {}
  }
}

/** signed distance along the line's downhill direction and lateral offset of a point */
function local(l: CourseLine, x: number, z: number) {
  const px = x - l.x, pz = z - l.z
  return { d: px * l.dx + pz * l.dz, lat: px * l.ax + pz * l.az }
}

/** did the move prev → cur cross the line downhill? returns the lateral offset at the crossing */
function crossing(l: CourseLine, px: number, pz: number, cx: number, cz: number): number | null {
  const a = local(l, px, pz), b = local(l, cx, cz)
  if (!(a.d < 0 && b.d >= 0)) return null
  const t = a.d / (a.d - b.d)
  return a.lat + (b.lat - a.lat) * t
}

export const race = {
  state: 'idle' as RaceState,
  course: null as Course | null,
  time: 0,
  next: 0,
  missed: 0,
  penalty: 0,
  /** HUD hint when standing near a start */
  hint: '',
  /** brief message shown under the timer (e.g. a missed gate) */
  flash: '',
  flashT: 0,
  lastResult: null as RaceResult | null,
  resultT: 0,
  times: loadTimes(),

  best(id: string): number | null {
    const t = this.times[id]
    return t && t.length ? t[0] : null
  },

  abort(reason: string) {
    if (this.state !== 'running') return
    ghost.stop()
    useGame.getState().notify({ title: 'Yarış iptal edildi', text: `${this.course!.name}: ${reason}`, kind: 'warning' })
    this.state = 'idle'
    this.course = null
  },

  setFlash(text: string) {
    this.flash = text
    this.flashT = 2.2
  },

  update(px: number, pz: number, cx: number, cz: number, dt: number, onLift: boolean) {
    this.flashT = Math.max(0, this.flashT - dt)
    if (this.state === 'finished') {
      this.resultT -= dt
      if (this.resultT <= 0) this.state = 'idle'
    }
    const jump = Math.hypot(cx - px, cz - pz) > 15 // teleport / respawn: no line crossings
    this.hint = ''

    if (this.state !== 'running') {
      if (onLift) return
      for (const c of getCourses()) {
        const s = local(c.start, cx, cz)
        if (s.d < 0 && s.d > -70 && Math.abs(s.lat) < c.start.hw + 6) {
          const best = this.best(c.id)
          this.hint = `${c.name} · ${c.gates.length} kapı — başlangıç çizgisini geçince süre başlar${best !== null ? ` · Rekor ${formatTime(best)}` : ''}`
        }
        if (jump) continue
        const lat = crossing(c.start, px, pz, cx, cz)
        if (lat !== null && Math.abs(lat) <= c.start.hw + 1) {
          this.state = 'running'
          this.course = c
          this.time = 0
          this.next = 0
          this.missed = 0
          this.penalty = 0
          this.flash = ''
          ghost.start(c.id)
          const gh = ghost.runs[c.id]
          const ghostTxt = gh ? (ghost.enabled ? ` Hayalet: ${formatTime(gh.total)} (G ile gizle).` : ' Hayalet gizli (G ile göster).') : ''
          useGame.getState().notify({ title: c.name, text: `Süre başladı — kapıların arasından geçin.${ghostTxt}`, kind: 'info' })
          return
        }
      }
      return
    }

    // running
    const c = this.course!
    this.time += dt
    if (onLift) return this.abort('asansöre binildi')
    if (this.time > 900) return this.abort('süre aşımı')
    if (jump) return this.abort('parkurdan ayrıldınız')
    let near = Infinity
    for (const [x, z] of c.path) near = Math.min(near, (x - cx) ** 2 + (z - cz) ** 2)
    if (near > 110 * 110) return this.abort('parkurdan çok uzaklaştınız')

    // gates in order; a later gate crossed first means the ones before it were skipped
    for (let k = this.next; k < Math.min(c.gates.length, this.next + 4); k++) {
      const g = c.gates[k]
      const lat = crossing(g, px, pz, cx, cz)
      if (lat === null || Math.abs(lat) > 45) continue
      for (let m = this.next; m < k; m++) {
        this.miss()
        ghost.gate(m, this.time + this.penalty, false)
      }
      if (Math.abs(lat) <= g.hw) {
        const d = ghost.gate(k, this.time + this.penalty, true)
        this.setFlash(`Kapı ${k + 1}/${c.gates.length}${d !== null && ghost.enabled ? ` · ${formatDelta(d)}` : ''}`)
      } else {
        this.miss()
        ghost.gate(k, this.time + this.penalty, false)
      }
      this.next = k + 1
      break
    }

    const fl = crossing(c.finish, px, pz, cx, cz)
    if (fl !== null && Math.abs(fl) <= c.finish.hw + 8) this.finish()
  },

  miss() {
    this.missed++
    this.penalty += MISSED_GATE_PENALTY
    this.setFlash(`Kapı kaçırıldı  +${MISSED_GATE_PENALTY} sn`)
  },

  finish() {
    const c = this.course!
    for (let m = this.next; m < c.gates.length; m++) this.miss()
    this.next = c.gates.length
    const total = this.time + this.penalty
    const prev = this.best(c.id)
    const list = [...(this.times[c.id] ?? []), total].sort((a, b) => a - b).slice(0, 5)
    this.times = { ...this.times, [c.id]: list }
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.times))
    } catch {
      /* ignore */
    }
    const gh = ghost.finish(total, this.time, c.gates.length)
    const best = prev === null || total < prev
    this.lastResult = { course: c, time: this.time, penalty: this.penalty, missed: this.missed, total, best, previousBest: prev }
    this.state = 'finished'
    this.resultT = 9
    const parts = [
      best ? (prev === null ? 'İlk derece!' : `Yeni rekor! (önceki ${formatTime(prev)})`) : `Rekor ${formatTime(prev!)} (+${(total - prev!).toFixed(2).replace('.', ',')} sn)`,
      this.missed ? `${this.missed} kapı kaçırıldı (+${this.penalty} sn)` : 'Tüm kapılar temiz',
    ]
    if (gh.delta !== null) parts.push(`hayalete göre ${formatDelta(gh.delta)}`)
    if (gh.saved) parts.push('yeni hayalet kaydedildi')
    useGame.getState().notify({ title: `Bitiş · ${formatTime(total)}`, text: `${c.name} — ${parts.join(' · ')}`, kind: 'discovery' })
  },
}

/** signed split, e.g. "−0,42 sn" (ahead) / "+1,07 sn" (behind) */
export function formatDelta(d: number) {
  return `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(2).replace('.', ',')} sn`
}
