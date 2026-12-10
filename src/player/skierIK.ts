/**
 * Skier body solver: turns a SkierPose into joint positions (root space: +Z forward, +X left,
 * +Y up, origin between the boots on the snow). Legs and arms use analytic two-bone IK so the
 * skis stay planted while the body angulates, crouches, tucks, plants poles, sits and skates.
 * Independent of any visual model.
 */
import * as THREE from 'three'
import type { SkierPose } from './pose'

// segment lengths (m) – adult of ~1.78 m
export const THIGH = 0.45
export const SHIN = 0.44
export const UPPER_ARM = 0.29
export const FOREARM = 0.27
export const POLE = 1.18
export const SKI_LEN = 1.72

/** distances along the torso (m) */
export const WAIST_UP = 0.12 // pelvis → waist pivot
export const CHEST_UP = 0.3 // waist → shoulder line
export const NECK_UP = 0.41 // waist → neck base
export const HEAD_UP = 0.13 // neck → head centre
export const SHOULDER_W = 0.2
export const HIP_W = 0.1

type V3 = THREE.Vector3
const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)

export interface Joints {
  pelvis: V3
  hipsUp: V3 // pelvis orientation (up axis)
  waist: V3
  spine: V3 // upper body up axis
  fwd: V3
  left: V3
  chest: V3
  neck: V3
  head: V3
  hipL: V3
  hipR: V3
  kneeL: V3
  kneeR: V3
  ankleL: V3
  ankleR: V3
  shL: V3
  shR: V3
  elL: V3
  elR: V3
  handL: V3
  handR: V3
  tipL: V3
  tipR: V3
  headTilt: THREE.Euler
}

export function createJoints(): Joints {
  return {
    pelvis: v(), hipsUp: v(0, 1, 0), waist: v(), spine: v(0, 1, 0), fwd: v(0, 0, 1), left: v(1, 0, 0),
    chest: v(), neck: v(), head: v(), hipL: v(), hipR: v(), kneeL: v(), kneeR: v(), ankleL: v(), ankleR: v(),
    shL: v(), shR: v(), elL: v(), elR: v(), handL: v(), handR: v(), tipL: v(), tipR: v(), headTilt: new THREE.Euler(),
  }
}

/** Upright reference pose used to bind the skinned model (arms hanging, legs straight). */
export function restJoints(): Joints {
  const J = createJoints()
  J.pelvis.set(0, 0.95, 0)
  J.waist.set(0, 0.95 + WAIST_UP, 0)
  J.chest.set(0, J.waist.y + CHEST_UP, 0)
  J.neck.set(0, J.waist.y + NECK_UP, 0)
  J.head.set(0, J.neck.y + HEAD_UP, 0)
  J.hipL.set(HIP_W, 0.92, 0)
  J.hipR.set(-HIP_W, 0.92, 0)
  J.kneeL.set(HIP_W, 0.92 - THIGH, 0)
  J.kneeR.set(-HIP_W, 0.92 - THIGH, 0)
  J.ankleL.set(HIP_W, 0.92 - THIGH - SHIN, 0)
  J.ankleR.set(-HIP_W, 0.92 - THIGH - SHIN, 0)
  J.shL.set(SHOULDER_W, J.chest.y + 0.02, 0)
  J.shR.set(-SHOULDER_W, J.chest.y + 0.02, 0)
  J.elL.set(SHOULDER_W, J.shL.y - UPPER_ARM, 0)
  J.elR.set(-SHOULDER_W, J.shR.y - UPPER_ARM, 0)
  J.handL.set(SHOULDER_W, J.elL.y - FOREARM, 0)
  J.handR.set(-SHOULDER_W, J.elR.y - FOREARM, 0)
  return J
}

/** analytic two-bone IK: returns the middle joint (knee/elbow) */
export function solveIK(root: V3, target: V3, l1: number, l2: number, hint: V3, out: V3): V3 {
  const d = _d.subVectors(target, root)
  let dist = d.length()
  const maxD = (l1 + l2) * 0.999
  if (dist > maxD) {
    d.multiplyScalar(maxD / dist)
    target.copy(root).add(d)
    dist = maxD
  }
  dist = Math.max(dist, Math.abs(l1 - l2) + 1e-3)
  const dir = d.normalize()
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist)
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a))
  const bend = _e.copy(hint).addScaledVector(dir, -hint.dot(dir)).normalize()
  return out.copy(root).addScaledVector(dir, a).addScaledVector(bend, h)
}

/** compute all joints for a pose */
export function solveSkier(p: SkierPose, J: Joints) {
  const tuck = p.tuck * (1 - p.sitting)
  const crouch = Math.max(p.crouch, tuck * 0.9)
  const lean = p.edge * (1 - p.sitting)
  const plough = p.plough

  // --- ankles on the skis -----------------------------------------------------------------------
  const stance = 0.11 + plough * 0.13 + p.air * 0.02
  J.ankleL.set(stance, 0.1, 0.02)
  J.ankleR.set(-stance, 0.1, 0.02)
  if (p.push > 0.05 && p.speed > 1.5) {
    // skating: alternate ankles outward
    const s = Math.sin(p.pushPhase)
    J.ankleL.x += Math.max(0, s) * 0.12 * p.push
    J.ankleR.x -= Math.max(0, -s) * 0.12 * p.push
  }
  J.ankleL.y += J.ankleL.x * Math.tan(p.slopeRoll)
  J.ankleR.y += J.ankleR.x * Math.tan(p.slopeRoll)
  // angulation: knees and ankles move into the turn
  J.ankleL.x += Math.sin(lean) * 0.03
  J.ankleR.x += Math.sin(lean) * 0.03

  // --- pelvis -----------------------------------------------------------------------------------
  const hipH = 0.95 - crouch * 0.33 - tuck * 0.08 + p.air * 0.02
  const baseY = (J.ankleL.y + J.ankleR.y) / 2 - 0.1
  J.pelvis.set(Math.sin(lean) * hipH * 0.82, baseY + Math.cos(lean) * hipH, -0.05 - crouch * 0.13 - tuck * 0.06 + p.slopePitch * 0.15)
  J.pelvis.z += Math.sin(p.pushPhase) * p.push * 0.04
  if (p.sitting > 0) {
    const s = p.sitting
    J.pelvis.lerp(_t1.set(0, 0.12, 0), s)
    J.ankleL.lerp(_t1.set(0.13, -0.36, 0.46), s)
    J.ankleR.lerp(_t1.set(-0.13, -0.36, 0.46), s)
  }

  // --- upper body frame --------------------------------------------------------------------------
  const torsoPitch = 0.18 + crouch * 0.42 + tuck * 0.72 - p.sitting * 0.3 + p.push * 0.25 * (0.5 + 0.5 * Math.sin(p.pushPhase))
  const torsoRoll = lean * 0.4
  J.spine.set(Math.sin(torsoRoll), Math.cos(torsoPitch) * Math.cos(torsoRoll), Math.sin(torsoPitch)).normalize()
  J.fwd.set(0, 0, 1).addScaledVector(J.spine, -J.spine.z).normalize()
  J.left.crossVectors(J.spine, J.fwd).normalize()
  // the pelvis tilts about half as much as the chest (lumbar flexion takes the rest)
  const pelvisPitch = torsoPitch * 0.55 + p.sitting * 0.45
  J.hipsUp.set(Math.sin(torsoRoll * 0.7), Math.cos(pelvisPitch), Math.sin(pelvisPitch)).normalize()
  J.hipL.copy(J.pelvis).addScaledVector(J.left, HIP_W).addScaledVector(J.hipsUp, -0.03)
  J.hipR.copy(J.pelvis).addScaledVector(J.left, -HIP_W).addScaledVector(J.hipsUp, -0.03)
  J.waist.copy(J.pelvis).addScaledVector(J.hipsUp, WAIST_UP)
  J.chest.copy(J.waist).addScaledVector(J.spine, CHEST_UP)
  J.neck.copy(J.waist).addScaledVector(J.spine, NECK_UP)
  // head stays upright and looks ahead
  const headDir = _t3.copy(J.spine).multiplyScalar(0.35).add(_t1.set(0, 0.85, 0.18 + tuck * 0.4)).normalize()
  J.head.copy(J.neck).addScaledVector(headDir, HEAD_UP)
  J.headTilt.set(-0.1 - tuck * 0.25, 0, -p.edge * 0.15 * (1 - p.sitting))
  J.shL.copy(J.chest).addScaledVector(J.left, SHOULDER_W).addScaledVector(J.spine, 0.02)
  J.shR.copy(J.chest).addScaledVector(J.left, -SHOULDER_W).addScaledVector(J.spine, 0.02)

  // --- knees ------------------------------------------------------------------------------------
  const kneeHint = _t3.set(0, 0.1, 1)
  solveIK(J.hipL, J.ankleL, THIGH, SHIN, _t4.copy(kneeHint).add(_t1.set(-0.15 + Math.sin(lean) * 0.4, 0, 0)), J.kneeL)
  solveIK(J.hipR, J.ankleR, THIGH, SHIN, _t4.copy(kneeHint).add(_t1.set(0.15 + Math.sin(lean) * 0.4, 0, 0)), J.kneeR)

  // --- hands ------------------------------------------------------------------------------------
  const handBase = (side: number, out: V3) => {
    out.copy(J.pelvis).add(_t1.set(side * 0.31, 0.1 + crouch * 0.08, 0.36 + crouch * 0.05))
    out.lerp(_t1.set(side * 0.1, J.pelvis.y + 0.02, J.pelvis.z + 0.58), tuck) // fists in front of the knees
    out.x += side * 0.14 * p.air // arms out for balance in the air
    out.y += 0.12 * p.air
    const plant = p.polePlant * (side === p.plantSide ? 1 : 0.15) * (1 - tuck)
    out.z += 0.16 * plant
    out.y -= 0.08 * plant
    const ps = Math.sin(p.pushPhase)
    out.z += p.push * ps * 0.22
    out.y += p.push * (0.12 * ps)
    if (p.sitting > 0) out.lerp(_t1.set(side * 0.18, 0.32, 0.36), p.sitting)
    return out
  }
  handBase(1, J.handL)
  handBase(-1, J.handR)
  solveIK(J.shL, J.handL, UPPER_ARM, FOREARM, _t3.set(0.7, -0.25, -0.6), J.elL)
  solveIK(J.shR, J.handR, UPPER_ARM, FOREARM, _t3.set(-0.7, -0.25, -0.6), J.elR)

  // --- pole tips --------------------------------------------------------------------------------
  const poleDir = (side: number, out: V3) => {
    out.set(side * 0.16, -1, -0.62)
    const plant = p.polePlant * (side === p.plantSide ? 1 : 0)
    out.lerp(_t1.set(side * 0.2, -1, 0.42), plant)
    const ps = Math.sin(p.pushPhase)
    out.lerp(_t1.set(side * 0.18, -1, ps > 0 ? 0.25 : -0.9), p.push * 0.9)
    out.lerp(_t1.set(side * 0.08, -0.12, -1), tuck)
    out.lerp(_t1.set(side * 0.25, -0.3, -1), p.air * 0.6)
    if (p.sitting > 0) out.lerp(_t1.set(side * 0.1, -1, 0.15), p.sitting)
    return out.normalize()
  }
  J.tipL.copy(J.handL).addScaledVector(poleDir(1, _t4), POLE)
  J.tipR.copy(J.handR).addScaledVector(poleDir(-1, _t4), POLE)
}

const _d = v(), _e = v(), _t1 = v(), _t3 = v(), _t4 = v()
