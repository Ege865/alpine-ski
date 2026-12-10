/**
 * Ski camera: third-person chase camera (speed dependent distance/height/FOV, turn roll, terrain
 * avoidance, mouse orbit, landing shake) and a first-person helmet camera, with smooth blending
 * between them. Also frames the skier while riding lifts.
 */
import { useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { focus, telemetry } from '../game/runtime'
import { useGame } from '../game/store'
import { input } from '../game/input'
import { playerState } from '../player/Player'
import { getWorld } from '../world/World'
import { lerpAngle } from '../physics/skiPhysics'
import { STATIONS } from '../world/layout'

const _target = new THREE.Vector3()
const _desired = new THREE.Vector3()
const _tp = new THREE.Vector3()
const _fp = new THREE.Vector3()
const _tq = new THREE.Quaternion()
const _fq = new THREE.Quaternion()
const _m = new THREE.Matrix4()
const _e = new THREE.Euler()
const _up = new THREE.Vector3(0, 1, 0)
const _look = new THREE.Vector3()
/** the main menu frames the summit ridge */
const MENU_LOOK = STATIONS.summit

export function CameraRig() {
  const { camera } = useThree()
  const world = getWorld()
  const st = useRef({
    yaw: 0,
    offset: new THREE.Vector3(0, 2, -5),
    orbitYaw: 0,
    orbitPitch: 0,
    orbitIdle: 0,
    zoom: 0,
    blend: 0, // 0 = third person, 1 = first person
    fpYaw: 0,
    fpPitch: 0,
    fpRoll: 0,
    roll: 0,
    fov: 62,
    init: false,
    shake: 0,
  })

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1)
    const s = st.current
    const g = useGame.getState()
    const cam = camera as THREE.PerspectiveCamera
    // dev-only fixed camera for automated screenshots: window.__camOverride = { pos: [x,y,z], look: [x,y,z] }
    if (import.meta.env.DEV) {
      const o = (window as unknown as { __camOverride?: { pos: number[]; look: number[] } }).__camOverride
      if (o) {
        cam.position.set(o.pos[0], o.pos[1], o.pos[2])
        cam.lookAt(o.look[0], o.look[1], o.look[2])
        return
      }
    }
    const ride = playerState.ride
    const speed = focus.velocity.length()

    // ------------------------------------------------------------------ mouse orbit & zoom
    const [mx, my] = input.takeMouse()
    const sens = g.settings.mouseSensitivity
    if (g.phase === 'playing' || g.phase === 'menu') {
      if (mx || my) {
        s.orbitYaw -= mx * 0.005 * sens
        s.orbitPitch = THREE.MathUtils.clamp(s.orbitPitch + my * 0.004 * sens, -0.5, 1.0)
        s.orbitIdle = 0
      } else {
        s.orbitIdle += dt
        if (s.orbitIdle > 1.2 && !input.dragging) {
          const k = 1 - Math.exp(-dt * 1.6)
          s.orbitYaw += (0 - s.orbitYaw) * k
          s.orbitPitch += (0 - s.orbitPitch) * k
        }
      }
      s.zoom = THREE.MathUtils.clamp(s.zoom + input.takeWheel() * 0.7, -2.5, 10)
    }
    if (g.phase === 'menu') s.orbitYaw += dt * 0.05

    // ------------------------------------------------------------------ third person
    const velYaw = Math.atan2(focus.velocity.x, focus.velocity.z)
    // on lifts, look from a 3/4 angle so the haul rope does not split the frame
    let yawTarget = focus.heading + (ride ? 0.42 : 0)
    if (!ride && speed > 2.5 && telemetry.mode !== 'fallen') yawTarget = lerpAngle(focus.heading, velYaw, Math.min(0.7, (speed - 2.5) / 8))
    if (!s.init) {
      s.yaw = yawTarget
    }
    s.yaw = lerpAngle(s.yaw, yawTarget, 1 - Math.exp(-dt * (ride ? 2 : 3.2)))
    const yaw = s.yaw + s.orbitYaw + (g.phase === 'menu' ? 2.6 : 0)

    let dist: number, height: number
    if (ride) {
      const gondola = ride.lift.def.kind === 'gondola'
      dist = (gondola ? 8.5 : 6.5) + s.zoom
      height = gondola ? 1.2 : 1.6
      _target.copy(focus.position).addScaledVector(_up, gondola ? 1.0 : 1.2)
    } else {
      dist = Math.min(8.5, 4.3 + speed * 0.075) + s.zoom
      height = 1.55 + Math.min(1.2, speed * 0.02) + (telemetry.mode === 'fallen' ? 0.8 : 0)
      _target.copy(focus.position).addScaledVector(_up, 1.15)
    }
    if (g.phase === 'menu') {
      dist = 9
      height = 2.2
    }
    const pitch = 0.18 + s.orbitPitch
    _desired.set(-Math.sin(yaw) * Math.cos(pitch) * dist, height + Math.sin(pitch) * dist * 0.6, -Math.cos(yaw) * Math.cos(pitch) * dist)
    if (!s.init) s.offset.copy(_desired)
    s.offset.lerp(_desired, 1 - Math.exp(-dt * 6))
    _tp.copy(_target).add(s.offset)

    // terrain avoidance: keep above ground and keep line of sight
    const groundAt = world.height(_tp.x, _tp.z)
    if (_tp.y < groundAt + 0.9) _tp.y = groundAt + 0.9
    for (let i = 1; i <= 8; i++) {
      const t = i / 9
      const x = _target.x + (_tp.x - _target.x) * t
      const z = _target.z + (_tp.z - _target.z) * t
      const y = _target.y + (_tp.y - _target.y) * t
      const gh = world.height(x, z) + 0.5
      if (y < gh) _tp.y += (gh - y) / t
    }
    _look.copy(_target).addScaledVector(focus.velocity, ride ? 0 : 0.12)
    _m.lookAt(_tp, _look, _up)
    _tq.setFromRotationMatrix(_m)
    // roll into turns
    s.roll += (-playerState.lean * 0.1 - s.roll) * (1 - Math.exp(-dt * 4))
    _tq.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), s.roll))

    // ------------------------------------------------------------------ first person
    _fp.copy(playerState.eyeWorld)
    const fpYawT = focus.heading + s.orbitYaw * 0.6
    s.fpYaw = lerpAngle(s.fpYaw, fpYawT, 1 - Math.exp(-dt * 10))
    const n = world.normal(focus.position.x, focus.position.z, new THREE.Vector3())
    const slopePitch = ride ? 0 : Math.atan2(n.x * Math.sin(focus.heading) + n.z * Math.cos(focus.heading), n.y)
    const fpPitchT = -0.12 - slopePitch * 0.6 - s.orbitPitch * 0.6 - (telemetry.tuck ? 0.05 : 0)
    s.fpPitch += (fpPitchT - s.fpPitch) * (1 - Math.exp(-dt * 6))
    s.fpRoll += (-playerState.lean * 0.35 - s.fpRoll) * (1 - Math.exp(-dt * 6))
    _e.set(s.fpPitch, s.fpYaw + Math.PI, s.fpRoll, 'YXZ')
    _fq.setFromEuler(_e)

    // ------------------------------------------------------------------ main-menu cinematic
    if (g.phase === 'menu') {
      // slow drifting shot from behind the skier towards the summit, mountains filling the frame
      const t = performance.now() * 0.001
      const look = Math.atan2(MENU_LOOK[0] - focus.position.x, MENU_LOOK[1] - focus.position.z) + Math.sin(t * 0.045) * 0.32 + s.orbitYaw * 0.3
      const r = 15 + Math.sin(t * 0.07) * 3
      _tp.set(focus.position.x - Math.sin(look) * r + Math.cos(look) * 4, 0, focus.position.z - Math.cos(look) * r - Math.sin(look) * 4)
      _tp.y = Math.max(world.height(_tp.x, _tp.z), focus.position.y) + 4.5 + Math.sin(t * 0.05) * 1.2
      _look.set(focus.position.x + Math.sin(look) * 400, focus.position.y + 95, focus.position.z + Math.cos(look) * 400)
      _m.lookAt(_tp, _look, _up)
      _tq.setFromRotationMatrix(_m)
    }

    // ------------------------------------------------------------------ blend & effects
    const wantFP = g.cameraMode === 'first' && g.phase !== 'menu' ? 1 : 0
    s.blend += (wantFP - s.blend) * (1 - Math.exp(-dt * 5))
    if (Math.abs(s.blend - wantFP) < 0.002) s.blend = wantFP
    const b = s.blend * s.blend * (3 - 2 * s.blend)
    camera.position.lerpVectors(_tp, _fp, b)
    camera.quaternion.slerpQuaternions(_tq, _fq, b)

    // speed / impact shake
    const shakeAmt = Math.max(0, speed - 18) * 0.0009 + telemetry.landingImpact * 0.04 + telemetry.collisionImpact * 0.05
    if (shakeAmt > 0 && g.phase === 'playing') {
      const t = performance.now() * 0.001
      camera.position.x += Math.sin(t * 37.1) * shakeAmt
      camera.position.y += Math.sin(t * 41.7 + 1) * shakeAmt
      camera.position.z += Math.sin(t * 33.3 + 2) * shakeAmt
    }

    // FOV: wider at speed
    const fovT = g.settings.fov + Math.min(14, speed * 0.32) * (1 - b * 0.4) - (ride ? 4 : 0)
    s.fov += (fovT - s.fov) * (1 - Math.exp(-dt * 3))
    const near = b > 0.5 ? 0.08 : 0.2
    if (Math.abs(cam.fov - s.fov) > 0.01 || cam.near !== near) {
      cam.fov = s.fov
      cam.near = near
      cam.updateProjectionMatrix()
    }
    s.init = true
  }, -1)

  return null
}
