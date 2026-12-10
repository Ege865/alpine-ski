/**
 * Ski physics. A point-mass skier constrained to the heightfield with:
 *  - slope gravity, snow friction (groomed / powder), aerodynamic drag (stance dependent)
 *  - edge model: carving rotates the velocity vector towards the skis (speed preserving, limited by
 *    edge grip), the remainder skids and bleeds speed (side-slip friction)
 *  - speed dependent steering (pivot at low speed, sidecut/grip-limited carving at high speed)
 *  - snowplough / hockey-stop braking, pole push & skating at low speed
 *  - ballistic flight off crests, jumping, landing impacts, collisions and falls
 */
import * as THREE from 'three'
import type { World, Collider } from '../world/World'
import { PLAY_LIMIT } from '../world/layout'

export interface SkiControls {
  forward: boolean
  brake: boolean
  left: boolean
  right: boolean
  tuck: boolean
  jump: boolean // edge-triggered
}

export type BodyMode = 'skiing' | 'airborne' | 'fallen'

const G = 9.81
const MASS = 80
const AIR_RHO = 1.0 // thin alpine air
const SKIER_RADIUS = 0.38
const WALL_TAN = 1.5 // rises steeper than ~56° stop the skier

const _g = new THREE.Vector3()
const _f = new THREE.Vector3()
const _l = new THREE.Vector3()
const _n2 = new THREE.Vector3()
const _tmp = new THREE.Vector3()
const _q = new THREE.Quaternion()

export class SkierBody {
  pos = new THREE.Vector3()
  vel = new THREE.Vector3()
  /** velocity at the start of the last step (before any impact in it) */
  preStepVel = new THREE.Vector3()
  normal = new THREE.Vector3(0, 1, 0)
  heading = 0 // yaw; ski forward = (sin h, 0, cos h)
  mode: BodyMode = 'skiing'
  steer = 0 // smoothed steering input -1..1 (+ = left)
  edge = 0 // signed edge/inclination angle (rad), + leans left
  crouch = 0.3 // 0 tall, 1 deep
  tuck = 0 // 0..1 aerodynamic tuck amount
  brake = 0 // 0..1 smoothed braking
  plough = 0 // 0..1 snowplough (low speed braking)
  skidAngle = 0 // visual ski yaw offset during hockey stops (rad)
  skid = 0 // 0..1 skid intensity
  carve = 0 // 0..1 carve intensity
  lateralAccel = 0
  airTime = 0
  fallTimer = 0
  fallSpin = 0
  push = 0 // 0..1 pole push / skating intensity
  pushPhase = 0
  lastTurnSign = 0
  polePlant = 0 // 0..1 pulse when a new turn is initiated
  groomed = 1
  powder = 0
  onLanding: (impact: number) => void = () => {}
  onFall: (reason: string) => void = () => {}
  onCollide: (speed: number) => void = () => {}
  onJump: () => void = () => {}
  boundaryHit = false

  reset(x: number, z: number, heading: number, world: World) {
    this.pos.set(x, world.height(x, z), z)
    this.vel.set(0, 0, 0)
    this.heading = heading
    this.mode = 'skiing'
    this.edge = 0
    this.steer = 0
    this.airTime = 0
    this.fallTimer = 0
    this.skid = 0
    this.carve = 0
    world.normal(x, z, this.normal)
  }

  get speed() {
    return this.vel.length()
  }

  forward(out: THREE.Vector3) {
    return out.set(Math.sin(this.heading), 0, Math.cos(this.heading))
  }

  step(dt: number, c: SkiControls, world: World) {
    this.preStepVel.copy(this.vel)
    this.polePlant = Math.max(0, this.polePlant - dt * 2.5)
    if (this.mode === 'fallen') return this.stepFallen(dt, world)

    // smoothed inputs (skiers cannot switch edges instantly)
    const steerTarget = (c.left ? 1 : 0) - (c.right ? 1 : 0)
    const steerRate = steerTarget === 0 ? 5 : Math.sign(steerTarget) !== Math.sign(this.steer) ? 6 : 3.2
    this.steer += (steerTarget - this.steer) * Math.min(1, dt * steerRate)
    this.tuck += ((c.tuck ? 1 : 0) - this.tuck) * Math.min(1, dt * 4)
    this.brake += ((c.brake ? 1 : 0) - this.brake) * Math.min(1, dt * 5)

    if (this.mode === 'airborne') return this.stepAir(dt, c, world)
    this.stepGround(dt, c, world)
  }

  private stepGround(dt: number, c: SkiControls, world: World) {
    const n = world.normal(this.pos.x, this.pos.z, this.normal)
    this.groomed = world.groomed(this.pos.x, this.pos.z)
    this.powder = 1 - this.groomed

    // project velocity onto the surface
    this.vel.addScaledVector(n, -this.vel.dot(n))
    let speed = this.vel.length()

    // --- steering --------------------------------------------------------------------------------
    const pivot = 1.75 * Math.exp(-speed / 6.5) + 0.22
    const carveRate = Math.min(speed / 7.2, (14.5 + 4 * this.crouch) / Math.max(speed, 0.5))
    let yawRate = this.steer * Math.max(pivot, carveRate)
    yawRate *= 1 - this.tuck * 0.45
    yawRate *= 1 - this.powder * 0.15
    if (this.brake > 0.5 && speed > 6) yawRate *= 0.6
    this.heading += yawRate * dt

    // pole plant cue when a new turn starts
    const turnSign = Math.abs(this.steer) > 0.35 ? Math.sign(this.steer) : 0
    if (turnSign !== 0 && turnSign !== this.lastTurnSign && speed > 2.5) this.polePlant = 1
    if (turnSign !== 0) this.lastTurnSign = turnSign

    // ski frame on the slope
    _f.set(Math.sin(this.heading), 0, Math.cos(this.heading))
    _f.addScaledVector(n, -_f.dot(n)).normalize()
    _l.crossVectors(n, _f).normalize() // points to the skier's left

    // low speed: if travelling backwards, the skier pivots to face the motion
    let vf = this.vel.dot(_f)
    let vl = this.vel.dot(_l)
    if (speed > 0.6 && vf < 0 && speed < 4) {
      const target = Math.atan2(this.vel.x, this.vel.z)
      this.heading = lerpAngle(this.heading, target, Math.min(1, dt * 3))
    }

    // --- edge grip: rotate velocity towards the skis --------------------------------------------
    const grip = (13 + 5 * this.crouch + (c.forward ? 3 : 0)) * (1 - this.powder * 0.25) * (1 - this.brake * 0.7)
    const delta = Math.atan2(vl, Math.max(Math.abs(vf), 1e-3)) * (vf >= 0 ? 1 : -1)
    const maxRot = (grip / Math.max(speed, 1.2)) * dt
    const rot = clamp(delta, -maxRot, maxRot)
    if (speed > 0.05 && vf > -0.5) {
      _q.setFromAxisAngle(n, -rot * (vf >= 0 ? 1 : -1))
      this.vel.applyQuaternion(_q)
    }
    const carveUse = Math.abs(rot) / Math.max(1e-5, maxRot)
    vf = this.vel.dot(_f)
    vl = this.vel.dot(_l)

    // --- skidding: remaining side slip is scrubbed by the edges ----------------------------------
    const N = G * n.y
    const slip = Math.abs(vl)
    const muSide = (slip < 0.6 ? 0.85 : 0.38) + this.brake * 0.35
    const dvl = Math.min(slip, muSide * N * dt)
    this.vel.addScaledVector(_l, -Math.sign(vl) * dvl)
    this.skid = Math.min(1, slip / (2 + speed * 0.15)) * Math.min(1, speed / 3)
    this.carve = speed > 4 ? Math.min(1, Math.abs(this.steer) * (1 - this.skid)) * Math.min(1, carveUse + 0.3) : 0

    // --- gravity ---------------------------------------------------------------------------------
    _g.set(0, -G, 0)
    _g.addScaledVector(n, -_g.dot(n))
    // static edge hold across the fall line when nearly stopped
    const gl = _g.dot(_l)
    if (speed < 0.5 && Math.abs(gl) < 0.75 * N) _g.addScaledVector(_l, -gl)
    this.vel.addScaledVector(_g, dt)

    // --- snow friction ---------------------------------------------------------------------------
    speed = this.vel.length()
    if (speed > 1e-4) {
      const muK = 0.042 + this.powder * 0.05
      let decel = muK * N + this.powder * 0.028 * speed * speed * 0.1
      // aerodynamic drag
      const cda = lerp(0.52 - this.crouch * 0.1 - (c.forward ? 0.04 : 0), 0.19, this.tuck)
      decel += (0.5 * AIR_RHO * cda * speed * speed) / MASS
      // braking: snowplough at low speed, hockey stop (skid) at high speed
      const hockey = smoothstep(4, 9, speed)
      this.plough = this.brake * (1 - hockey)
      decel += this.brake * (lerp(0.32, 0.62, hockey) * G * n.y)
      const dv = Math.min(speed, decel * dt)
      this.vel.multiplyScalar((speed - dv) / speed)
      if (this.brake > 0.3) this.skid = Math.max(this.skid, this.brake * hockey * Math.min(1, speed / 6))
    }
    const hockeyVis = this.brake * smoothstep(5, 9, speed)
    const skidDir = Math.abs(this.steer) > 0.1 ? Math.sign(this.steer) : this.lastTurnSign || 1
    this.skidAngle += (hockeyVis * 1.15 * skidDir - this.skidAngle) * Math.min(1, dt * 6)

    // --- propulsion: pole push / skating ---------------------------------------------------------
    speed = this.vel.length()
    if (c.forward && !c.brake) {
      const p = Math.max(0, 1 - speed / 6.5)
      this.push += (p - this.push) * Math.min(1, dt * 4)
      if (p > 0) this.vel.addScaledVector(_f, 2.6 * p * dt)
    } else {
      this.push += (0 - this.push) * Math.min(1, dt * 4)
    }
    if (this.push > 0.05) this.pushPhase += dt * (2.2 + speed * 0.25)

    // stance
    const crouchTarget = c.tuck ? 0.95 : c.forward ? 0.55 : 0.32 + Math.abs(this.steer) * 0.25 + this.brake * 0.15
    this.crouch += (crouchTarget - this.crouch) * Math.min(1, dt * 4)

    // inclination from lateral acceleration (centripetal)
    speed = this.vel.length()
    this.lateralAccel = speed * yawRate
    const edgeTarget = clamp(Math.atan2(this.lateralAccel, G), -1.05, 1.05) + this.skidAngle * 0.35
    this.edge += (edgeTarget - this.edge) * Math.min(1, dt * 7)

    // --- jump ------------------------------------------------------------------------------------
    if (c.jump) {
      this.vel.addScaledVector(n, 4.3).y += 0.6
      this.pos.addScaledVector(n, 0.05)
      this.mode = 'airborne'
      this.airTime = 0
      this.onJump()
      return
    }

    // --- integrate and follow terrain ------------------------------------------------------------
    const speedBefore = this.vel.length()
    const ox = this.pos.x, oz = this.pos.z, oy = this.pos.y
    this.pos.addScaledVector(this.vel, dt)
    this.collide(world)
    let h = world.height(this.pos.x, this.pos.z)
    const run = Math.hypot(this.pos.x - ox, this.pos.z - oz)
    if (h - oy > 0.04 && h - oy > run * WALL_TAN) {
      // the ground ahead rises steeper than a skier can climb (cliff face, side of a drop): a wall
      this.hitWall(ox, oz, oy, world)
      h = world.height(this.pos.x, this.pos.z)
    }
    const gap = this.pos.y - h
    if ((gap > 0.1 && speedBefore > 5) || gap > 0.35) {
      // terrain falls away faster than the tangent path: take off
      this.mode = 'airborne'
      this.airTime = 0
      return
    }
    const n2 = world.normal(this.pos.x, this.pos.z, _n2)
    const into = this.vel.dot(n2)
    // convex lip / crest: the surface turns away faster than gravity can hold the skier on it
    // (v²/R > g·cos θ  ⇔  per-step normal velocity > g·n·dt) – leave the ground with full velocity
    if (into > G * n2.y * dt * 1.5 + 0.04 && speedBefore > 3) {
      this.pos.y = Math.max(this.pos.y, h + 0.005)
      this.mode = 'airborne'
      this.airTime = 0
      return
    }
    this.pos.y = h
    this.vel.addScaledVector(n2, -into)
    // concave transitions redirect motion without losing speed (normal force does no work)
    const sp = this.vel.length()
    if (sp > 1e-4 && Math.abs(into) < 4) this.vel.multiplyScalar(speedBefore / sp)
    else if (into < -4) {
      // very hard compression – absorbs speed
      this.onLanding(-into)
    }
    this.boundary()
  }

  private stepAir(dt: number, c: SkiControls, world: World) {
    this.airTime += dt
    this.vel.y -= G * dt
    const speed = this.vel.length()
    const cda = lerp(0.5, 0.25, this.tuck)
    const drag = (0.5 * AIR_RHO * cda * speed * speed) / MASS
    if (speed > 1e-3) this.vel.multiplyScalar(Math.max(0, 1 - (drag * dt) / speed))
    // small in-air rotation
    this.heading += this.steer * 2.2 * dt
    this.edge += (0 - this.edge) * Math.min(1, dt * 3)
    this.skid = 0
    this.carve = 0
    this.crouch += ((c.tuck ? 0.9 : 0.55) - this.crouch) * Math.min(1, dt * 5)
    this.pos.addScaledVector(this.vel, dt)
    this.collide(world)
    const h = world.height(this.pos.x, this.pos.z)
    if (this.pos.y <= h) {
      this.pos.y = h
      const n = world.normal(this.pos.x, this.pos.z, this.normal)
      const vn = this.vel.dot(n)
      const impact = Math.max(0, -vn)
      this.vel.addScaledVector(n, -vn)
      // ski alignment with the direction of travel
      _tmp.copy(this.vel).addScaledVector(n, -this.vel.dot(n))
      const hs = _tmp.length()
      this.forward(_f)
      const align = hs > 1 ? _f.dot(_tmp) / hs : 1
      this.mode = 'skiing'
      const airTime = this.airTime
      this.airTime = 0
      // deep off-piste snow cushions a landing far better than a hard groomed run
      const powder = 1 - world.groomed(this.pos.x, this.pos.z)
      const limit = 12.5 + powder * 3.5
      if (impact > limit || (align < 0.35 && hs > 6) || (impact > 9 + powder * 2 && this.tuck > 0.5)) {
        this.fall(impact > limit ? 'Sert iniş' : 'Dengesiz iniş')
        return
      }
      if (align < 0.7 && hs > 4) {
        // land sideways: snap heading and bleed speed
        const target = Math.atan2(_tmp.x, _tmp.z)
        this.heading = lerpAngle(this.heading, target, 0.7)
        this.vel.multiplyScalar(0.7)
      }
      this.vel.multiplyScalar(1 - Math.min(0.25, impact * 0.015))
      this.crouch = Math.min(1, this.crouch + impact * 0.06)
      if (airTime > 0.15 || impact > 2) this.onLanding(impact)
    }
    this.boundary()
  }

  private stepFallen(dt: number, world: World) {
    this.fallTimer += dt
    const n = world.normal(this.pos.x, this.pos.z, this.normal)
    _g.set(0, -G, 0)
    _g.addScaledVector(n, -_g.dot(n))
    this.vel.addScaledVector(_g, dt * 0.6)
    const speed = this.vel.length()
    if (speed > 1e-4) {
      const dv = Math.min(speed, (0.7 * G * n.y + 0.08 * speed * speed) * dt)
      this.vel.multiplyScalar((speed - dv) / speed)
    }
    this.pos.addScaledVector(this.vel, dt)
    this.collide(world)
    this.pos.y = world.height(this.pos.x, this.pos.z)
    this.vel.addScaledVector(n, -this.vel.dot(n))
    this.fallSpin *= Math.exp(-dt * 2)
    this.heading += this.fallSpin * dt
    this.boundary()
    if ((this.fallTimer > 2.4 && this.vel.length() < 1.2) || this.fallTimer > 5) {
      // stand up across the fall line so we do not immediately slide away
      const fx = -n.x, fz = -n.z
      const across = Math.atan2(fx, fz) + Math.PI / 2
      const alt = across + Math.PI
      this.heading = Math.abs(angleDiff(this.heading, across)) < Math.abs(angleDiff(this.heading, alt)) ? across : alt
      this.vel.set(0, 0, 0)
      this.mode = 'skiing'
      this.crouch = 0.5
      this.edge = 0
      this.steer = 0
    }
  }

  /** stop against a near-vertical rise in the terrain: step back and lose the inward velocity */
  private hitWall(ox: number, oz: number, oy: number, world: World) {
    const e = 0.25
    const gx = world.height(this.pos.x + e, this.pos.z) - world.height(this.pos.x - e, this.pos.z)
    const gz = world.height(this.pos.x, this.pos.z + e) - world.height(this.pos.x, this.pos.z - e)
    const gl = Math.hypot(gx, gz) || 1
    const nx = -gx / gl, nz = -gz / gl // horizontal normal pointing away from the wall
    this.pos.set(ox, oy, oz)
    const vn = this.vel.x * nx + this.vel.z * nz
    if (vn < 0) {
      this.vel.x -= nx * vn * 1.2
      this.vel.z -= nz * vn * 1.2
      this.vel.multiplyScalar(0.85)
      this.onCollide(-vn)
      if (-vn > 6.5) this.fall('Kayaya çarpma')
    }
  }

  /** back on the skis after a fall (the ragdoll decides where and when) */
  standUp(x: number, z: number, heading: number, world: World) {
    this.pos.set(x, world.height(x, z), z)
    this.vel.set(0, 0, 0)
    this.heading = heading
    this.mode = 'skiing'
    this.crouch = 0.55
    this.edge = 0
    this.steer = 0
    this.skid = 0
    this.carve = 0
    this.skidAngle = 0
    this.airTime = 0
    world.normal(x, z, this.normal)
  }

  /** heading across the fall line at (x, z), the side closest to `current` */
  static acrossFallLine(x: number, z: number, current: number, world: World) {
    const n = world.normal(x, z, _tmp)
    const across = Math.atan2(-n.x, -n.z) + Math.PI / 2
    const alt = across + Math.PI
    return Math.abs(angleDiff(current, across)) < Math.abs(angleDiff(current, alt)) ? across : alt
  }

  fall(reason: string) {
    if (this.mode === 'fallen') return
    this.mode = 'fallen'
    this.fallTimer = 0
    this.fallSpin = (Math.random() - 0.5) * 6
    this.vel.multiplyScalar(0.75)
    this.onFall(reason)
  }

  private collide(world: World) {
    const list = world.query(this.pos.x, this.pos.z, 3)
    for (const col of list) this.resolve(col)
  }

  private resolve(col: Collider) {
    if (this.pos.y > col.top) return
    let nx = 0, nz = 0, pen = 0
    if (col.kind === 'circle') {
      const dx = this.pos.x - col.x, dz = this.pos.z - col.z
      const d = Math.hypot(dx, dz)
      pen = col.r + SKIER_RADIUS - d
      if (pen <= 0) return
      nx = d > 1e-4 ? dx / d : 1
      nz = d > 1e-4 ? dz / d : 0
    } else {
      const cs = Math.cos(col.rot), sn = Math.sin(col.rot)
      const dx = this.pos.x - col.x, dz = this.pos.z - col.z
      const lx = dx * cs - dz * sn
      const lz = dx * sn + dz * cs
      const cx = clamp(lx, -col.hx, col.hx), cz = clamp(lz, -col.hz, col.hz)
      let ox = lx - cx, oz = lz - cz
      let d = Math.hypot(ox, oz)
      if (d < 1e-4) {
        // inside the box: push out through the nearest face
        const px = col.hx - Math.abs(lx), pz = col.hz - Math.abs(lz)
        if (px < pz) { ox = Math.sign(lx) || 1; oz = 0; d = 0; pen = px + SKIER_RADIUS }
        else { ox = 0; oz = Math.sign(lz) || 1; d = 0; pen = pz + SKIER_RADIUS }
      } else {
        pen = SKIER_RADIUS - d
        if (pen <= 0) return
        ox /= d; oz /= d
      }
      // back to world
      nx = ox * cs + oz * sn
      nz = -ox * sn + oz * cs
    }
    this.pos.x += nx * pen
    this.pos.z += nz * pen
    const vn = this.vel.x * nx + this.vel.z * nz
    if (vn < 0 && col.kind === 'box' && col.net) {
      // a B-net gives: the normal speed is absorbed, the skier slides along the net
      const impact = -vn
      this.vel.x -= nx * vn
      this.vel.z -= nz * vn
      this.vel.multiplyScalar(impact > 3 ? 0.6 : 0.9)
      this.onCollide(impact * 0.5)
      if (impact > 9 && this.mode !== 'fallen') this.fall('Güvenlik ağı')
      return
    }
    if (vn < 0) {
      const impact = -vn
      this.vel.x -= nx * vn * 1.25
      this.vel.z -= nz * vn * 1.25
      this.vel.multiplyScalar(0.82)
      this.onCollide(impact)
      if (impact > 6.5 && this.mode !== 'fallen') this.fall('Çarpışma')
    }
  }

  private boundary() {
    this.boundaryHit = false
    const L = PLAY_LIMIT
    if (Math.abs(this.pos.x) > L) {
      this.pos.x = Math.sign(this.pos.x) * L
      this.vel.x *= -0.2
      this.boundaryHit = true
    }
    if (Math.abs(this.pos.z) > L) {
      this.pos.z = Math.sign(this.pos.z) * L
      this.vel.z *= -0.2
      this.boundaryHit = true
    }
  }
}

function clamp(v: number, a: number, b: number) {
  return v < a ? a : v > b ? b : v
}
function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t
}
function smoothstep(e0: number, e1: number, x: number) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1)
  return t * t * (3 - 2 * t)
}
export function angleDiff(a: number, b: number) {
  let d = (b - a) % (Math.PI * 2)
  if (d > Math.PI) d -= Math.PI * 2
  if (d < -Math.PI) d += Math.PI * 2
  return d
}
export function lerpAngle(a: number, b: number, t: number) {
  return a + angleDiff(a, b) * t
}
