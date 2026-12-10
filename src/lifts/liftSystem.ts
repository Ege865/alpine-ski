/**
 * Lift simulation: cable geometry (towers, sag, clearance), carrier motion on a continuous loop,
 * boarding queues, riding and unloading at any station along the line.
 */
import * as THREE from 'three'
import { LIFTS, PISTES, type LiftDef } from '../world/layout'
import type { World } from '../world/World'
import { resample } from '../world/worldgen'

export interface Tower {
  pos: THREE.Vector3 // base on the terrain
  height: number
  yaw: number
}

export interface StationInfo {
  name: string
  pos: THREE.Vector3 // platform centre on the ground
  s: number // arc length position on the up track
  dir: THREE.Vector3 // horizontal direction of travel (up)
}

export interface LiftRuntime {
  def: LiftDef
  up: THREE.Vector3[] // up-track cable polyline (dense)
  upS: number[] // cumulative arc length
  length: number // length of one track
  lateral: THREE.Vector3[] // lateral (right of up-travel) unit vectors per point
  towers: Tower[]
  stations: StationInfo[]
  carrierCount: number
  hang: number // distance between cable and seat
  offset: number // half distance between up and down tracks
  phase: number // travelled cable distance (time * speed)
}

const STATION_CABLE_H = { gondola: 6.2, chair: 5.6 }
const TOWER_H = { gondola: 16, chair: 11 }
const CLEARANCE = { gondola: 9, chair: 6.5 }

export function buildLifts(world: World): LiftRuntime[] {
  return LIFTS.map((def) => buildLift(def, world))
}

function buildLift(def: LiftDef, world: World): LiftRuntime {
  const kind = def.kind
  const supports: { p: THREE.Vector3; station: number }[] = []
  const towers: Tower[] = []
  const stations: StationInfo[] = []
  const offset = kind === 'gondola' ? 3.4 : 2.7
  const hang = kind === 'gondola' ? 3.1 : 4.6

  for (let si = 0; si < def.stations.length; si++) {
    const [x, z] = def.stations[si]
    const g = world.height(x, z)
    supports.push({ p: new THREE.Vector3(x, g + STATION_CABLE_H[kind], z), station: si })
    if (si === def.stations.length - 1) break
    const [x2, z2] = def.stations[si + 1]
    const len = Math.hypot(x2 - x, z2 - z)
    // keep towers out of the station buildings
    const start = 34, end = len - 34
    const n = Math.max(1, Math.round((end - start) / def.towerSpacing))
    const yaw = Math.atan2(x2 - x, z2 - z)
    for (let k = 0; k <= n; k++) {
      const t = (start + ((end - start) * k) / n) / len
      const tx = x + (x2 - x) * t, tz = z + (z2 - z) * t
      const th = world.height(tx, tz)
      const tower: Tower = { pos: new THREE.Vector3(tx, th, tz), height: TOWER_H[kind], yaw }
      towers.push(tower)
      supports.push({ p: new THREE.Vector3(tx, th + tower.height, tz), station: -1 })
    }
  }

  // raise towers until the sagging cable clears the terrain everywhere
  for (let iter = 0; iter < 12; iter++) {
    let ok = true
    for (let k = 0; k < supports.length - 1; k++) {
      const a = supports[k].p, b = supports[k + 1].p
      const span = Math.hypot(b.x - a.x, b.z - a.z)
      for (let t = 0.1; t < 0.95; t += 0.1) {
        const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t
        const y = a.y + (b.y - a.y) * t - sag(span, t)
        const need = world.height(x, z) + CLEARANCE[kind] + (supports[k].station >= 0 || supports[k + 1].station >= 0 ? -3 : 0)
        if (y < need) {
          ok = false
          const deficit = need - y + 0.5
          for (const sp of [supports[k], supports[k + 1]]) {
            if (sp.station >= 0) continue
            sp.p.y += deficit
          }
        }
      }
    }
    if (ok) break
  }
  // write tower heights back
  let ti = 0
  for (const sp of supports) {
    if (sp.station >= 0) continue
    towers[ti].height = sp.p.y - towers[ti].pos.y
    ti++
  }

  // dense up-track polyline with sag
  const up: THREE.Vector3[] = []
  for (let k = 0; k < supports.length - 1; k++) {
    const a = supports[k].p, b = supports[k + 1].p
    const span = Math.hypot(b.x - a.x, b.z - a.z)
    const n = Math.max(2, Math.ceil(span / 4))
    for (let i = 0; i < n; i++) {
      const t = i / n
      up.push(new THREE.Vector3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t - sag(span, t), a.z + (b.z - a.z) * t))
    }
  }
  up.push(supports[supports.length - 1].p.clone())

  const upS = [0]
  for (let i = 1; i < up.length; i++) upS.push(upS[i - 1] + up[i].distanceTo(up[i - 1]))
  const lateral = up.map((_p, i) => {
    const q = up[Math.min(up.length - 1, i + 1)]
    const r = up[Math.max(0, i - 1)]
    const d = new THREE.Vector3(q.x - r.x, 0, q.z - r.z).normalize()
    return new THREE.Vector3(-d.z, 0, d.x) // right-hand side of travel
  })

  for (const sp of supports) {
    if (sp.station < 0) continue
    // closest polyline index
    let best = 0, bd = Infinity
    for (let i = 0; i < up.length; i++) {
      const d = Math.hypot(up[i].x - sp.p.x, up[i].z - sp.p.z)
      if (d < bd) { bd = d; best = i }
    }
    const nxt = def.stations[Math.min(def.stations.length - 1, sp.station + 1)]
    const prv = def.stations[Math.max(0, sp.station - 1)]
    const dir = new THREE.Vector3(nxt[0] - prv[0], 0, nxt[1] - prv[1]).normalize()
    stations.push({
      name: def.stationNames[sp.station],
      pos: new THREE.Vector3(sp.p.x, world.height(sp.p.x, sp.p.z), sp.p.z),
      s: upS[best],
      dir,
    })
  }

  const length = upS[upS.length - 1]
  return {
    def, up, upS, length, lateral, towers, stations,
    carrierCount: Math.floor((length * 2) / def.spacing),
    hang, offset, phase: 0,
  }
}

function sag(span: number, t: number) {
  return 4 * span * 0.011 * t * (1 - t)
}

/** cable point at arc length s on the up track (clamped) */
export function cablePoint(l: LiftRuntime, s: number, out: THREE.Vector3, latOut?: THREE.Vector3) {
  s = Math.max(0, Math.min(l.length, s))
  // binary search
  let lo = 0, hi = l.upS.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (l.upS[mid] <= s) lo = mid
    else hi = mid
  }
  const t = (s - l.upS[lo]) / Math.max(1e-6, l.upS[hi] - l.upS[lo])
  out.lerpVectors(l.up[lo], l.up[hi], t)
  if (latOut) latOut.lerpVectors(l.lateral[lo], l.lateral[hi], t).normalize()
  return out
}

export interface CarrierState {
  pos: THREE.Vector3 // grip point on the cable
  dir: THREE.Vector3 // horizontal travel direction
  upward: boolean
  s: number // position on the up track (0..length)
}

const _lat = new THREE.Vector3()
const _c = new THREE.Vector3()
const _d = new THREE.Vector3()
const _pa = new THREE.Vector3()
const _pb = new THREE.Vector3()
const _ta = new THREE.Vector3()
const _tb = new THREE.Vector3()

/** loop coordinate → arc length on the up track and side */
function loopS(l: LiftRuntime, u: number) {
  const loop = l.length * 2
  u = ((u % loop) + loop) % loop
  const upward = u < l.length
  return { s: upward ? u : loop - u, upward }
}

/** horizontal travel direction of the up track at arc length s */
function trackDir(l: LiftRuntime, s: number, out: THREE.Vector3) {
  cablePoint(l, Math.min(l.length, s + 1), _ta)
  cablePoint(l, Math.max(0, s - 1), _tb)
  return out.copy(_ta).sub(_tb).setY(0).normalize()
}

/**
 * Grip position for arc length s on one side of the loop. Along the line the two tracks run at
 * ±offset; inside the last `offset` metres at each terminal the rope wraps around the bullwheel
 * (radius = offset), so carriers swing round the wheel instead of jumping across.
 */
export function loopPoint(l: LiftRuntime, s: number, upward: boolean, out: THREE.Vector3) {
  const R = l.offset
  const side = upward ? 1 : -1
  if (s > l.length - R || s < R) {
    const top = s > l.length - R
    const sc = top ? l.length - R : R
    cablePoint(l, sc, _c, _lat)
    trackDir(l, sc, _d)
    const phi = (top ? s - sc : sc - s) / R * (Math.PI / 2)
    out.copy(_c).addScaledVector(_d, (top ? 1 : -1) * R * Math.sin(phi)).addScaledVector(_lat, side * R * Math.cos(phi))
    return out
  }
  cablePoint(l, s, out, _lat)
  return out.addScaledVector(_lat, side * R)
}

/** centre of the bullwheel at the bottom (0) or top (1) terminal */
export function bullwheelCentre(l: LiftRuntime, top: boolean, out: THREE.Vector3) {
  return cablePoint(l, top ? l.length - l.offset : l.offset, out)
}

/**
 * Carrier i on the loop. Loop coordinate u in [0, 2L): [0,L) up track, [L,2L) down track.
 */
export function carrierState(l: LiftRuntime, i: number, out: CarrierState): CarrierState {
  const loop = l.length * 2
  const u = (((i * loop) / l.carrierCount + l.phase) % loop + loop) % loop
  const { s, upward } = loopS(l, u)
  loopPoint(l, s, upward, out.pos)
  const a = loopS(l, u + 0.6), b = loopS(l, u - 0.6)
  loopPoint(l, a.s, a.upward, _pa)
  loopPoint(l, b.s, b.upward, _pb)
  out.dir.copy(_pa).sub(_pb).setY(0)
  if (out.dir.lengthSq() < 1e-8) trackDir(l, s, out.dir).multiplyScalar(upward ? 1 : -1)
  out.dir.normalize()
  out.upward = upward
  out.s = s
  return out
}

/** loop coordinate where carrier i currently is */
export function carrierU(l: LiftRuntime, i: number) {
  const loop = l.length * 2
  return (((i * loop) / l.carrierCount + l.phase) % loop + loop) % loop
}

/** Find the carrier that will arrive first at loop coordinate u, and the distance to go. */
export function nextCarrierAt(l: LiftRuntime, u: number): { index: number; dist: number } {
  const loop = l.length * 2
  let best = 0, bd = Infinity
  for (let i = 0; i < l.carrierCount; i++) {
    const d = (((u - carrierU(l, i)) % loop) + loop) % loop
    if (d < bd) { bd = d; best = i }
  }
  return { index: best, dist: bd }
}

/** Heading and position for unloading at a station (facing the nearest piste). */
export function exitPoint(l: LiftRuntime, stationIdx: number, upward: boolean, world: World) {
  const st = l.stations[stationIdx]
  const side = upward ? 1 : -1
  const lat = new THREE.Vector3(-st.dir.z, 0, st.dir.x).multiplyScalar(side)
  const pos = st.pos.clone().addScaledVector(lat, 16).addScaledVector(st.dir, upward ? 6 : -6)
  // aim towards the nearest piste start around this station
  let heading = Math.atan2(-st.dir.x, -st.dir.z)
  let bestD = 150
  for (const p of PISTES) {
    const pts = resample(p.points, 10)
    for (let k = 0; k < Math.min(pts.length - 4, 30); k++) {
      const d = Math.hypot(pts[k][0] - pos.x, pts[k][1] - pos.z)
      if (d < bestD) {
        bestD = d
        const tgt = pts[Math.min(pts.length - 1, k + 4)]
        heading = Math.atan2(tgt[0] - pos.x, tgt[1] - pos.z)
      }
    }
  }
  pos.y = world.height(pos.x, pos.z)
  return { pos, heading }
}
