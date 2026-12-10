/**
 * Animation-independent description of the skier's body state. Any rig (the built-in procedural
 * model or a skinned glTF character) can consume this to drive its skeleton.
 */
export interface SkierPose {
  crouch: number // 0 tall … 1 deep
  tuck: number // 0..1 aerodynamic tuck
  edge: number // signed inclination (rad), + = leaning left
  skidAngle: number // ski yaw offset from heading (rad)
  plough: number // 0..1 snowplough wedge
  push: number // 0..1 pole push / skating intensity
  pushPhase: number // radians, cycles while pushing
  polePlant: number // 0..1 pulse at turn initiation
  plantSide: number // -1 right, +1 left
  air: number // 0..1 airborne blend
  fallen: number // 0..1 lying on the snow
  fallSide: number
  sitting: number // 0..1 riding a chairlift / gondola
  slopePitch: number // surface pitch along the skis (rad, + = downhill ahead)
  slopeRoll: number // surface roll across the skis (rad)
  speed: number
  time: number
}

export function defaultPose(): SkierPose {
  return {
    crouch: 0.3, tuck: 0, edge: 0, skidAngle: 0, plough: 0, push: 0, pushPhase: 0, polePlant: 0, plantSide: 1,
    air: 0, fallen: 0, fallSide: 1, sitting: 0, slopePitch: 0, slopeRoll: 0, speed: 0, time: 0,
  }
}

/**
 * A rig renders a skier for a pose. Root space: +Z forward (ski direction), +X left, +Y up,
 * origin between the boots on the snow surface.
 */
export interface SkierRig {
  readonly object: import('three').Object3D
  update(pose: SkierPose, dt: number): void
  setFirstPerson(fp: boolean): void
  /** world-space head (eye) position helper, in root space */
  readonly eye: import('three').Vector3
  /** ski tail positions in root space (for tracks / spray) */
  readonly skiTails: [import('three').Vector3, import('three').Vector3]
  dispose(): void
}
