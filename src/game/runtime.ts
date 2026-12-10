/**
 * Mutable per-frame runtime state shared between systems (no React re-renders).
 */
import * as THREE from 'three'
import type { PisteDef } from '../world/layout'

/** The point of interest for LOD/streaming (the skier). */
export const focus = {
  position: new THREE.Vector3(0, 1500, 1300),
  velocity: new THREE.Vector3(),
  heading: 0,
}

export type SkierMode = 'skiing' | 'airborne' | 'fallen' | 'riding' | 'waiting'

/** Values the HUD and audio read every frame. */
export const telemetry = {
  speed: 0, // m/s
  maxSpeed: 0,
  distance: 0,
  altitude: 0,
  slopeDeg: 0,
  piste: null as PisteDef | null,
  offPiste: true,
  groomed: 0,
  forest: 0,
  mode: 'skiing' as SkierMode,
  carve: 0, // 0..1 how much the skis are carving
  skid: 0, // 0..1 skidding intensity
  edge: 0, // signed edge angle (rad)
  airTime: 0,
  lastAirTime: 0,
  /** last completed jump: air time (s), distance (m), max height above ground (m), clock (ms) */
  jump: { air: 0, dist: 0, height: 0, at: -1e9, clean: true },
  tuck: false,
  braking: false,
  landingImpact: 0, // set on landing, decays
  collisionImpact: 0,
  liftPrompt: '' as string,
  liftInfo: '' as string,
  fps: 0,
  boundaryWarning: false,
  heading: 0,
  x: 0,
  z: 0,
}

/** Events raised by gameplay systems (consumed by audio/UI). */
type Listener = (e: GameEvent) => void
export type GameEvent =
  | { type: 'land'; impact: number }
  | { type: 'fall'; reason: string }
  | { type: 'jump' }
  | { type: 'collide'; speed: number }
  | { type: 'liftBoard' }
  | { type: 'liftExit' }
  | { type: 'towerPass' }
  | { type: 'reset' }

const listeners = new Set<Listener>()
export const events = {
  on(l: Listener) {
    listeners.add(l)
    return () => listeners.delete(l)
  },
  emit(e: GameEvent) {
    for (const l of listeners) l(e)
  },
}
