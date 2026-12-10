/**
 * Lift runtime: advances all lifts and implements the rider state machine
 * (approach station → queue for the next carrier → ride → unload at the chosen station).
 */
import * as THREE from 'three'
import { buildLifts, carrierState, carrierU, exitPoint, loopPoint, type CarrierState, type LiftRuntime } from './liftSystem'
import type { World } from '../world/World'

export interface BoardOption {
  lift: LiftRuntime
  station: number
  upward: boolean
  label: string
}

export interface RideState {
  lift: LiftRuntime
  carrier: number
  upward: boolean
  phase: 'waiting' | 'riding'
  boardU: number
  boardStation: number
  exitAtNext: boolean
  lastS: number
  seat: THREE.Vector3 // seat offset in carrier space
  waitPos: THREE.Vector3
  waitHeading: number
}

const _cs: CarrierState = { pos: new THREE.Vector3(), dir: new THREE.Vector3(), upward: true, s: 0 }

class LiftRuntimeManager {
  lifts: LiftRuntime[] = []
  timeScale = 1
  private towerMarks = new Map<string, number>()

  init(world: World) {
    this.lifts = buildLifts(world)
  }

  update(dt: number) {
    for (const l of this.lifts) l.phase += l.def.speed * dt * this.timeScale
  }

  /** boarding options near a position */
  options(pos: THREE.Vector3): BoardOption[] {
    const out: BoardOption[] = []
    for (const l of this.lifts) {
      l.stations.forEach((st, i) => {
        const d = Math.hypot(st.pos.x - pos.x, st.pos.z - pos.z)
        if (d > 22) return
        if (i < l.stations.length - 1) out.push({ lift: l, station: i, upward: true, label: `${l.def.name} → ${l.stations[l.stations.length - 1].name}` })
        if (l.def.bidirectional && i > 0) out.push({ lift: l, station: i, upward: false, label: `${l.def.name} → ${l.stations[0].name} (iniş)` })
      })
    }
    return out
  }

  startBoarding(opt: BoardOption): RideState {
    const l = opt.lift
    const st = l.stations[opt.station]
    const loop = l.length * 2
    // at a terminal, carriers are picked up on the straight just ahead of the bullwheel
    const boardS = boardingS(l, opt.station, opt.upward)
    const boardU = opt.upward ? boardS : loop - boardS
    const waitPos = loopPoint(l, opt.upward ? boardS - 2.5 : boardS + 2.5, opt.upward, new THREE.Vector3())
    // choose the first carrier still to arrive
    let best = 0, bd = Infinity
    for (let i = 0; i < l.carrierCount; i++) {
      const d = (((boardU - carrierU(l, i)) % loop) + loop) % loop
      if (d > 3 && d < bd) { bd = d; best = i }
    }
    const kind = l.def.kind
    return {
      lift: l,
      carrier: best,
      upward: opt.upward,
      phase: 'waiting',
      boardU,
      boardStation: opt.station,
      exitAtNext: false,
      lastS: boardS,
      seat: kind === 'gondola' ? new THREE.Vector3(0, -3.03, -0.5) : new THREE.Vector3(0.38, -4.56, 0.1),
      waitPos,
      waitHeading: Math.atan2(st.dir.x, st.dir.z) + (opt.upward ? 0 : Math.PI),
    }
  }

  /** seconds until the queued carrier arrives */
  waitSeconds(r: RideState) {
    const l = r.lift
    const loop = l.length * 2
    const d = (((r.boardU - carrierU(l, r.carrier)) % loop) + loop) % loop
    return d / (l.def.speed * this.timeScale)
  }

  /**
   * Advance the ride. Returns 'exit' with a placement when the rider leaves the lift.
   * Writes the seat transform into outPos / outYaw.
   */
  updateRide(r: RideState, world: World, outPos: THREE.Vector3, out: { yaw: number; swing: number }):
    | { type: 'ride' }
    | { type: 'waiting'; seconds: number }
    | { type: 'exit'; pos: THREE.Vector3; heading: number } {
    const l = r.lift
    const loop = l.length * 2
    if (r.phase === 'waiting') {
      const d = (((r.boardU - carrierU(l, r.carrier)) % loop) + loop) % loop
      if (d < 1.5 || d > loop - 6) {
        r.phase = 'riding'
        r.lastS = boardingS(l, r.boardStation, r.upward)
      } else {
        outPos.copy(r.waitPos)
        outPos.y = world.height(outPos.x, outPos.z)
        out.yaw = r.waitHeading
        out.swing = 0
        return { type: 'waiting', seconds: d / (l.def.speed * this.timeScale) }
      }
    }
    carrierState(l, r.carrier, _cs)
    const yaw = Math.atan2(_cs.dir.x, _cs.dir.z)
    out.yaw = yaw
    out.swing = Math.sin(_cs.s * 0.05 + r.carrier) * 0.025
    outPos.copy(r.seat).applyAxisAngle(_up, yaw).add(_cs.pos)

    // tower clatter for audio
    const key = l.def.id
    const tIdx = Math.floor(_cs.s / l.def.towerSpacing)
    if (this.towerMarks.get(key) !== tIdx) {
      this.towerMarks.set(key, tIdx)
    }

    // station passing
    const sNow = _cs.s
    const travelledUp = _cs.upward
    if (travelledUp !== r.upward) {
      // went around the bullwheel: must have reached the terminal
      const st = r.upward ? l.stations.length - 1 : 0
      return { type: 'exit', ...exitPoint(l, st, r.upward, world) }
    }
    for (let i = 0; i < l.stations.length; i++) {
      if (i === r.boardStation) continue
      const ss = l.stations[i].s
      const terminal = r.upward ? i === l.stations.length - 1 : i === 0
      // unload on the straight before the bullwheel
      const m = terminal ? l.offset + 1.5 : 0.5
      const crossed = r.upward ? r.lastS < ss - m && sNow >= ss - m : r.lastS > ss + m && sNow <= ss + m
      if (crossed && (terminal || r.exitAtNext)) {
        return { type: 'exit', ...exitPoint(l, i, r.upward, world) }
      }
    }
    r.lastS = sNow
    return { type: 'ride' }
  }

  nextStationName(r: RideState): string {
    const l = r.lift
    carrierState(l, r.carrier, _cs)
    if (r.upward) {
      for (let i = 0; i < l.stations.length; i++) if (l.stations[i].s > _cs.s + 0.5 && i !== r.boardStation) return l.stations[i].name
      return l.stations[l.stations.length - 1].name
    }
    for (let i = l.stations.length - 1; i >= 0; i--) if (l.stations[i].s < _cs.s - 0.5 && i !== r.boardStation) return l.stations[i].name
    return l.stations[0].name
  }

  isNextTerminal(r: RideState): boolean {
    const l = r.lift
    carrierState(l, r.carrier, _cs)
    if (r.upward) {
      const next = l.stations.findIndex((s, i) => s.s > _cs.s + 0.5 && i !== r.boardStation)
      return next === -1 || next === l.stations.length - 1
    }
    let next = -1
    for (let i = l.stations.length - 1; i >= 0; i--) if (l.stations[i].s < _cs.s - 0.5 && i !== r.boardStation) { next = i; break }
    return next <= 0
  }

  /** progress 0..1 of the current ride */
  rideProgress(r: RideState): number {
    carrierState(r.lift, r.carrier, _cs)
    return r.upward ? _cs.s / r.lift.length : 1 - _cs.s / r.lift.length
  }
}

const _up = new THREE.Vector3(0, 1, 0)

/** arc length where riders board at a station (ahead of the bullwheel at a terminal) */
function boardingS(l: LiftRuntime, station: number, upward: boolean) {
  const st = l.stations[station]
  if (station === 0 && upward) return st.s + l.offset + 3.5
  if (station === l.stations.length - 1 && !upward) return st.s - l.offset - 3.5
  return st.s
}

export const liftRuntime = new LiftRuntimeManager()
