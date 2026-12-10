/**
 * Ragdoll for falls: a position-based-dynamics (Verlet) particle skeleton that maps one-to-one onto
 * the skier's joints. Bones are distance constraints, the pelvis and the chest are rigid clusters
 * joined by a flexible spine, knees and hips have hinge / range limits, the skis stay clamped to
 * the boots (ski + shin form a rigid frame) and the poles hang from the hands.
 *
 * Every particle collides with the snow surface (world.height / world.normal, so kickers and
 * cliff drops count) with Coulomb friction – clothing slides, skis glide along their length and
 * bite across it – and with the world's colliders (trees, rocks, buildings, towers).
 */
import * as THREE from 'three'
import type { World } from '../world/World'
import { restJoints, THIGH, SHIN } from '../player/skierIK'

export const P = {
  pelvis: 0, waist: 1, chest: 2, neck: 3, head: 4, shL: 5, shR: 6, elL: 7, elR: 8, handL: 9, handR: 10,
  hipL: 11, hipR: 12, kneeL: 13, kneeR: 14, ankleL: 15, ankleR: 16, tipL: 17, tailL: 18, tipR: 19, tailR: 20,
  poleL: 21, poleR: 22, footL: 23, footR: 24,
} as const
export const N_PARTICLES = 25

// pelvis … ankles, ski tips / tails, pole tips, a lateral point on each boot (makes shin + ski a
// proper 3D rigid body, otherwise the ski could spin freely around the shin axis)
const MASS = [12, 8, 14, 3, 5, 3, 3, 2, 2, 1, 1, 6, 6, 5, 5, 4, 4, 0.9, 0.9, 0.9, 0.9, 0.15, 0.15, 1, 1]
const RADIUS = [0.13, 0.13, 0.15, 0.07, 0.12, 0.08, 0.08, 0.06, 0.06, 0.05, 0.05, 0.09, 0.09, 0.07, 0.07, 0.08, 0.08, 0.012, 0.012, 0.012, 0.012, 0.01, 0.01, 0.04, 0.04]
/** kinetic friction coefficient against snow */
const MU = [0.32, 0.32, 0.3, 0.3, 0.3, 0.32, 0.32, 0.35, 0.35, 0.4, 0.4, 0.32, 0.32, 0.35, 0.35, 0.3, 0.3, 0, 0, 0, 0, 0.5, 0.5, 0.3, 0.3]
const SKI_MU_ALONG = 0.05
const SKI_MU_ACROSS = 0.75
const G = 9.81
const ITER = 10

type Cons =
  | { k: 'd'; a: number; b: number; len: number; st: number } // distance
  | { k: 'r'; a: number; b: number; min: number; max: number; st: number } // range

export interface RagdollImpact {
  pos: THREE.Vector3
  speed: number
  head: boolean
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _n = new THREE.Vector3()

export class Ragdoll {
  readonly x = new Float32Array(N_PARTICLES * 3)
  readonly prev = new Float32Array(N_PARTICLES * 3)
  private w = new Float32Array(N_PARTICLES)
  private cons: Cons[] = []
  private gh = new Float32Array(N_PARTICLES) // ground plane per step: height at the particle
  private gn = new Float32Array(N_PARTICLES * 3) // ground normal
  private push = new Float32Array(N_PARTICLES) // normal correction this step (friction)
  private colPush = new Float32Array(N_PARTICLES * 3) // obstacle depenetration this step
  /** ski frame helper: rest angle of the ankle around each ski's axis */
  private skiPhi = [0, 0]
  active = false
  time = 0
  calm = 0
  /** called for hard contacts (snow puffs, thuds) */
  onImpact: (e: RagdollImpact) => void = () => {}

  constructor() {
    for (let i = 0; i < N_PARTICLES; i++) this.w[i] = 1 / MASS[i]
  }

  get(i: number, out: THREE.Vector3) {
    return out.fromArray(this.x, i * 3)
  }

  velocity(i: number, dt: number, out: THREE.Vector3) {
    return out.set(this.x[i * 3] - this.prev[i * 3], this.x[i * 3 + 1] - this.prev[i * 3 + 1], this.x[i * 3 + 2] - this.prev[i * 3 + 2]).divideScalar(dt)
  }

  /**
   * Start from world-space joint positions (indexed like P), each with an initial velocity.
   * skiUp: world up vector of each ski at the start (to recover the ski roll later).
   */
  start(points: THREE.Vector3[], vel: THREE.Vector3[], skiUp: [THREE.Vector3, THREE.Vector3], dt: number) {
    for (let i = 0; i < N_PARTICLES; i++) {
      points[i].toArray(this.x, i * 3)
      this.prev[i * 3] = points[i].x - vel[i].x * dt
      this.prev[i * 3 + 1] = points[i].y - vel[i].y * dt
      this.prev[i * 3 + 2] = points[i].z - vel[i].z * dt
    }
    this.active = true
    this.time = 0
    this.calm = 0
    const C: Cons[] = (this.cons = [])
    const dist = (a: number, b: number) => points[a].distanceTo(points[b])
    const d = (a: number, b: number, st = 1) => C.push({ k: 'd', a, b, len: dist(a, b), st })
    const r = (a: number, b: number, min: number, max: number, st = 1) => {
      // never start outside a limit: that would be resolved in one step as a violent kick
      const d0 = dist(a, b)
      C.push({ k: 'r', a, b, min: Math.min(min, d0 * 0.98), max: Math.max(max, d0 * 1.02), st })
    }
    const rigid = (ids: number[]) => {
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) d(ids[i], ids[j])
    }
    // torso: pelvis block and chest block, joined at the waist by a flexible lumbar spine
    rigid([P.pelvis, P.waist, P.hipL, P.hipR])
    rigid([P.waist, P.chest, P.neck, P.shL, P.shR])
    const R = restJoints()
    const restP = [R.pelvis, R.waist, R.chest, R.neck, R.head, R.shL, R.shR, R.elL, R.elR, R.handL, R.handR, R.hipL, R.hipR]
    const rest = (a: number, b: number) => restP[a].distanceTo(restP[b])
    for (const [a, b] of [[P.pelvis, P.chest], [P.pelvis, P.neck], [P.hipL, P.shL], [P.hipR, P.shR], [P.hipL, P.shR], [P.hipR, P.shL]] as const)
      r(a, b, rest(a, b) * 0.78, rest(a, b) * 1.01, 0.6)
    // neck
    d(P.neck, P.head)
    r(P.head, P.chest, dist(P.head, P.chest) * 0.85, dist(P.head, P.chest) * 1.04, 0.5)
    r(P.head, P.shL, dist(P.head, P.shL) * 0.82, dist(P.head, P.shL) * 1.12, 0.4)
    r(P.head, P.shR, dist(P.head, P.shR) * 0.82, dist(P.head, P.shR) * 1.12, 0.4)
    // arms
    for (const [sh, el, hand, pole] of [[P.shL, P.elL, P.handL, P.poleL], [P.shR, P.elR, P.handR, P.poleR]]) {
      d(sh, el)
      d(el, hand)
      r(sh, hand, 0.14, 9)
      r(el, P.neck, 0.16, 9, 0.5)
      r(hand, P.chest, 0.16, 9, 0.5)
      r(hand, P.pelvis, 0.12, 9, 0.5)
      // pole: hangs from the hand, loosely held at the wrist
      d(hand, pole)
      d(el, pole, 0.15)
    }
    // legs, knees, skis clamped to the boots (shin + ski are one rigid frame)
    for (const [hip, knee, ankle, tip, tail, foot, other] of [[P.hipL, P.kneeL, P.ankleL, P.tipL, P.tailL, P.footL, P.hipR], [P.hipR, P.kneeR, P.ankleR, P.tipR, P.tailR, P.footR, P.hipL]]) {
      d(hip, knee)
      d(knee, ankle)
      r(hip, ankle, 0.3, THIGH + SHIN)
      r(knee, P.chest, 0.28, 9, 0.6)
      rigid([knee, ankle, tip, tail, foot])
      // leg axial rotation (hip + knee) is limited: keep the boot's side point roughly in place
      const df = dist(foot, other), dh = dist(foot, hip)
      r(foot, other, df * 0.8, df * 1.2, 0.35)
      r(foot, P.pelvis, dist(foot, P.pelvis) * 0.75, dist(foot, P.pelvis) * 1.25, 0.2)
      void dh
    }
    r(P.kneeL, P.kneeR, 0.13, 9, 0.7)
    r(P.ankleL, P.ankleR, 0.15, 9, 0.7)
    r(P.tipL, P.tipR, 0.1, 9, 0.5)
    r(P.tailL, P.tailR, 0.1, 9, 0.5)

    // the ankle sits above the ski at a fixed angle around the ski axis: remember it
    for (const s of [0, 1]) {
      const tip = points[s ? P.tipR : P.tipL], tail = points[s ? P.tailR : P.tailL], ank = points[s ? P.ankleR : P.ankleL]
      const f = _a.subVectors(tip, tail).normalize()
      const up = _b.copy(skiUp[s]).addScaledVector(f, -skiUp[s].dot(f)).normalize()
      const left = _c.crossVectors(up, f)
      const v = _n.addVectors(tip, tail).multiplyScalar(0.5).subVectors(ank, _n)
      this.skiPhi[s] = Math.atan2(v.dot(left), v.dot(up))
    }
  }

  step(dt: number, world: World) {
    const x = this.x, pv = this.prev, w = this.w
    this.time += dt
    // ---- predict (Verlet with light air drag) and sample the ground under every particle
    for (let i = 0; i < N_PARTICLES; i++) {
      const o = i * 3
      for (let k = 0; k < 3; k++) {
        const cur = x[o + k]
        const v = (cur - pv[o + k]) * 0.9985
        pv[o + k] = cur
        x[o + k] = cur + v + (k === 1 ? -G * dt * dt : 0)
      }
      this.gh[i] = world.height(x[o], x[o + 2])
      world.normal(x[o], x[o + 2], _n)
      this.gn[o] = _n.x; this.gn[o + 1] = _n.y; this.gn[o + 2] = _n.z
      this.push[i] = 0
      this.colPush[o] = this.colPush[o + 1] = this.colPush[o + 2] = 0
    }
    const cols = world.query(x[P.pelvis * 3], x[P.pelvis * 3 + 2], 3.5)
    // a body ploughs through loose off-piste snow; after the first tumbles the skier also digs in
    // hands and edges to stop (self-arrest)
    const powder = 1 - world.groomed(x[P.pelvis * 3], x[P.pelvis * 3 + 2])
    const muScale = (1 + powder * 0.9) * (1 + Math.min(1, Math.max(0, (this.time - 1.8) / 2)) * 0.9)

    // ---- constraints + contacts
    for (let it = 0; it < ITER; it++) {
      for (const c of this.cons) {
        const ao = c.a * 3, bo = c.b * 3
        const dx = x[bo] - x[ao], dy = x[bo + 1] - x[ao + 1], dz = x[bo + 2] - x[ao + 2]
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz)
        if (len < 1e-6) continue
        let target: number
        if (c.k === 'd') target = c.len
        else if (len < c.min) target = c.min
        else if (len > c.max) target = c.max
        else continue
        const wa = w[c.a], wb = w[c.b]
        const corr = ((len - target) / (len * (wa + wb))) * c.st
        x[ao] += dx * corr * wa; x[ao + 1] += dy * corr * wa; x[ao + 2] += dz * corr * wa
        x[bo] -= dx * corr * wb; x[bo + 1] -= dy * corr * wb; x[bo + 2] -= dz * corr * wb
      }
      this.limits()
      // snow: keep each particle above the local ground plane
      for (let i = 0; i < N_PARTICLES; i++) {
        const o = i * 3
        const nx = this.gn[o], ny = this.gn[o + 1], nz = this.gn[o + 2]
        // signed distance to the plane through (x, gh, z) with normal n
        const dist = (x[o + 1] - this.gh[i]) * ny - RADIUS[i]
        if (dist < 0) {
          x[o] -= nx * dist; x[o + 1] -= ny * dist; x[o + 2] -= nz * dist
          this.push[i] -= dist
        }
      }
      // trees, rocks, posts, buildings (2D, below their top)
      if (it % 2 === 0) for (const col of cols) for (let i = 0; i < N_PARTICLES; i++) this.collide(i, col)
    }

    // ---- obstacles: depenetration moves the particle but must not launch it; motion into the
    // obstacle is absorbed
    for (let i = 0; i < N_PARTICLES; i++) {
      const o = i * 3
      const cx = this.colPush[o], cz = this.colPush[o + 2]
      const cl = Math.hypot(cx, cz)
      if (cl < 1e-6) continue
      pv[o] += cx; pv[o + 2] += cz
      const nx = cx / cl, nz = cz / cl
      const vn = (x[o] - pv[o]) * nx + (x[o + 2] - pv[o + 2]) * nz
      if (vn < 0) { pv[o] += nx * vn * 1.0; pv[o + 2] += nz * vn * 1.0 }
    }

    // ---- contact response: inelastic normal, Coulomb friction (anisotropic for the skis)
    let calmV = 0
    for (let i = 0; i < N_PARTICLES; i++) {
      const o = i * 3
      if (this.push[i] <= 0) continue
      const nx = this.gn[o], ny = this.gn[o + 1], nz = this.gn[o + 2]
      let vx = x[o] - pv[o], vy = x[o + 1] - pv[o + 1], vz = x[o + 2] - pv[o + 2]
      const vn = vx * nx + vy * ny + vz * nz
      // inbound speed before this step's depenetration (for thuds / snow puffs)
      const inSpeed = -vn / dt + this.push[i] / dt
      // snow is inelastic, and depenetration must not turn into a bounce (energy injection)
      vx -= nx * vn; vy -= ny * vn; vz -= nz * vn
      const fr = this.push[i] // ~ g·cosθ·dt² for resting contact, more on impact
      const ski = i >= P.tipL && i <= P.tailR
      if (ski) {
        // split tangential motion along / across the ski
        const s = i <= P.tailL ? 0 : 1
        const a = s ? P.tipR : P.tipL, b = s ? P.tailR : P.tailL
        let ax = x[a * 3] - x[b * 3], ay = x[a * 3 + 1] - x[b * 3 + 1], az = x[a * 3 + 2] - x[b * 3 + 2]
        const al = Math.hypot(ax, ay, az) || 1
        ax /= al; ay /= al; az /= al
        const va = vx * ax + vy * ay + vz * az
        let px = vx - ax * va, py = vy - ay * va, pz = vz - az * va
        const pl = Math.hypot(px, py, pz)
        const ka = Math.max(0, 1 - (SKI_MU_ALONG * fr) / (Math.abs(va) + 1e-9))
        const kp = Math.max(0, 1 - (SKI_MU_ACROSS * muScale * fr) / (pl + 1e-9))
        px *= kp; py *= kp; pz *= kp
        vx = ax * va * ka + px; vy = ay * va * ka + py; vz = az * va * ka + pz
      } else {
        const tl = Math.hypot(vx, vy, vz)
        const k = Math.max(0, 1 - (MU[i] * muScale * fr) / (tl + 1e-9))
        vx *= k; vy *= k; vz *= k
      }
      pv[o] = x[o] - vx; pv[o + 1] = x[o + 1] - vy; pv[o + 2] = x[o + 2] - vz
      if (inSpeed > 2.5 && (i === P.head || i === P.chest || i === P.pelvis || i === P.shL || i === P.shR || i === P.hipL || i === P.hipR)) {
        this.onImpact({ pos: _a.fromArray(x, o), speed: inSpeed, head: i === P.head })
      }
    }
    // internal damping: bleed off motion relative to the centre of mass (stabilises spinning limbs)
    let mx = 0, my = 0, mz = 0, mt = 0
    for (let i = 0; i < N_PARTICLES; i++) {
      const o = i * 3, m = 1 / w[i]
      mx += (x[o] - pv[o]) * m; my += (x[o + 1] - pv[o + 1]) * m; mz += (x[o + 2] - pv[o + 2]) * m; mt += m
    }
    mx /= mt; my /= mt; mz /= mt
    const kd = 0.012
    const vmax = 16 * dt // limbs never whip faster than ~16 m/s relative to the body
    for (let i = 0; i < N_PARTICLES; i++) {
      const o = i * 3
      let rx = x[o] - pv[o] - mx, ry = x[o + 1] - pv[o + 1] - my, rz = x[o + 2] - pv[o + 2] - mz
      const rl = Math.hypot(rx, ry, rz)
      const k = rl > vmax ? 1 - vmax / rl : kd
      rx *= k; ry *= k; rz *= k
      pv[o] += rx; pv[o + 1] += ry; pv[o + 2] += rz
    }
    for (const i of [P.pelvis, P.chest, P.head]) {
      const o = i * 3
      calmV += Math.hypot(x[o] - pv[o], x[o + 1] - pv[o + 1], x[o + 2] - pv[o + 2]) / dt
    }
    if (calmV / 3 < 0.45) this.calm += dt
    else this.calm = Math.max(0, this.calm - dt * 2)
  }

  /** lying still long enough to get up (or sliding too long: self-arrest) */
  get settled() {
    return (this.calm > 0.9 && this.time > 1.6) || this.time > 9
  }

  /** knee hinge (no hyper-extension) and hip range relative to the pelvis (spine flex is limited by the range constraints) */
  private limits() {
    const x = this.x
    // pelvis frame: left = hipL − hipR, up = waist − pelvis, forward = left × up
    const L = _a.set(x[P.hipL * 3] - x[P.hipR * 3], x[P.hipL * 3 + 1] - x[P.hipR * 3 + 1], x[P.hipL * 3 + 2] - x[P.hipR * 3 + 2]).normalize()
    const U = _b.set(x[P.waist * 3] - x[P.pelvis * 3], x[P.waist * 3 + 1] - x[P.pelvis * 3 + 1], x[P.waist * 3 + 2] - x[P.pelvis * 3 + 2]).normalize()
    const F = _c.crossVectors(L, U).normalize()
    for (const [hip, knee, ankle, tip, tail] of [[P.hipL, P.kneeL, P.ankleL, P.tipL, P.tailL], [P.hipR, P.kneeR, P.ankleR, P.tipR, P.tailR]]) {
      // knee bends towards the ski tips only
      const sx = x[tip * 3] - x[tail * 3], sy = x[tip * 3 + 1] - x[tail * 3 + 1], sz = x[tip * 3 + 2] - x[tail * 3 + 2]
      const sl = Math.hypot(sx, sy, sz) || 1
      const mx = (x[hip * 3] + x[ankle * 3]) / 2, my = (x[hip * 3 + 1] + x[ankle * 3 + 1]) / 2, mz = (x[hip * 3 + 2] + x[ankle * 3 + 2]) / 2
      const side = ((x[knee * 3] - mx) * sx + (x[knee * 3 + 1] - my) * sy + (x[knee * 3 + 2] - mz) * sz) / sl
      if (side < 0.01) this.shove(knee, sx / sl, sy / sl, sz / sl, 0.01 - side, [hip, ankle])
      // the thigh cannot swing far behind the pelvis
      const back = (x[knee * 3] - x[hip * 3]) * F.x + (x[knee * 3 + 1] - x[hip * 3 + 1]) * F.y + (x[knee * 3 + 2] - x[hip * 3 + 2]) * F.z
      if (back < -0.14) this.shove(knee, F.x, F.y, F.z, -0.14 - back, [P.pelvis])
    }
  }

  /**
   * Separate particle i from a group of counter particles by `amt` along dir, conserving momentum
   * (i moves +, the group moves − as one body).
   */
  private shove(i: number, dx: number, dy: number, dz: number, amt: number, counter: number[]) {
    const x = this.x
    const mi = MASS[i]
    let mc = 0
    for (const c of counter) mc += MASS[c]
    amt *= 0.35 // soft limit: resolved over several iterations instead of one violent kick
    const ai = (amt * mc) / (mi + mc), ac = (amt * mi) / (mi + mc)
    x[i * 3] += dx * ai; x[i * 3 + 1] += dy * ai; x[i * 3 + 2] += dz * ai
    for (const c of counter) {
      x[c * 3] -= dx * ac; x[c * 3 + 1] -= dy * ac; x[c * 3 + 2] -= dz * ac
    }
  }

  private collide(i: number, col: import('../world/World').Collider) {
    const x = this.x, o = i * 3
    if (x[o + 1] > col.top) return
    const r = RADIUS[i] + 0.02
    if (col.kind === 'circle') {
      const dx = x[o] - col.x, dz = x[o + 2] - col.z
      const d = Math.hypot(dx, dz)
      const pen = col.r + r - d
      if (pen > 0 && d > 1e-5) {
        x[o] += (dx / d) * pen
        x[o + 2] += (dz / d) * pen
        this.colPush[o] += (dx / d) * pen
        this.colPush[o + 2] += (dz / d) * pen
      }
    } else {
      const cs = Math.cos(col.rot), sn = Math.sin(col.rot)
      const dx = x[o] - col.x, dz = x[o + 2] - col.z
      const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs
      const px = col.hx + r - Math.abs(lx), pz = col.hz + r - Math.abs(lz)
      if (px <= 0 || pz <= 0) return
      let ox = 0, oz = 0
      if (px < pz) ox = Math.sign(lx) * px
      else oz = Math.sign(lz) * pz
      x[o] += ox * cs + oz * sn
      x[o + 2] += -ox * sn + oz * cs
      this.colPush[o] += ox * cs + oz * sn
      this.colPush[o + 2] += -ox * sn + oz * cs
    }
  }

  /** ski frame (centre, forward, up) recovered from the ski + ankle particles */
  skiFrame(s: 0 | 1, center: THREE.Vector3, fwd: THREE.Vector3, up: THREE.Vector3) {
    const tip = this.get(s ? P.tipR : P.tipL, _a), tail = this.get(s ? P.tailR : P.tailL, _b)
    center.addVectors(tip, tail).multiplyScalar(0.5)
    fwd.subVectors(tip, tail).normalize()
    const ank = this.get(s ? P.ankleR : P.ankleL, _c)
    const v = ank.sub(center)
    v.addScaledVector(fwd, -v.dot(fwd)).normalize()
    // rotate the ankle direction back by its rest angle around the ski axis
    const phi = this.skiPhi[s]
    _n.crossVectors(fwd, v)
    up.copy(v).multiplyScalar(Math.cos(phi)).addScaledVector(_n, Math.sin(phi)).normalize()
  }
}
