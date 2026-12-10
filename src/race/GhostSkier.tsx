/**
 * Translucent replay of the best run on the current course (see ghost.ts). Uses the same skinned
 * skier rig as the player with one shared see-through material; it fades out when the player skis
 * through it so it never hides the course, and keeps going past the line if it is behind.
 */
import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { SkierModel } from '../player/SkierModel'
import { defaultPose } from '../player/pose'
import { getWorld } from '../world/World'
import { focus } from '../game/runtime'
import { race } from './raceRuntime'
import { ghost, type GhostFrame } from './ghost'

const _n = new THREE.Vector3()

export function GhostSkier() {
  const world = getWorld()
  const { model, mat } = useMemo(() => {
    const model = new SkierModel()
    const mat = new THREE.MeshStandardMaterial({
      color: 0x7cc2ff,
      emissive: 0x2a6fb0,
      emissiveIntensity: 0.8,
      roughness: 0.4,
      metalness: 0,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    })
    model.object.traverse((o) => {
      const m = o as THREE.Mesh
      if (m.isMesh) {
        m.material = mat
        m.castShadow = false
        m.receiveShadow = false
        m.renderOrder = 5
      }
    })
    model.object.visible = false
    return { model, mat }
  }, [])
  const pose = useMemo(() => defaultPose(), [])
  const st = useRef({ t: 0, frame: { x: 0, y: 0, z: 0, heading: 0 } as GhostFrame })

  useEffect(
    () => () => {
      model.dispose()
      mat.dispose()
    },
    [model, mat],
  )

  useFrame((_, delta) => {
    const dt = Math.min(0.1, delta)
    const s = st.current
    // follow the race clock; after the player finishes the ghost carries on to its own finish
    if (race.state === 'running') s.t = race.time
    else if (race.state === 'finished' && ghost.play) s.t += dt
    else {
      model.object.visible = false
      return
    }
    const f = s.frame
    if (!ghost.sample(s.t, f, pose)) {
      model.object.visible = false
      return
    }
    pose.time += dt
    const nn = world.normal(f.x, f.z, _n)
    const fx = Math.sin(f.heading), fz = Math.cos(f.heading)
    const lx = Math.cos(f.heading), lz = -Math.sin(f.heading)
    pose.slopePitch = Math.atan2(nn.x * fx + nn.z * fz, nn.y)
    pose.slopeRoll = -Math.atan2(nn.x * lx + nn.z * lz, nn.y)
    model.object.position.set(f.x, f.y, f.z)
    model.object.rotation.set(0, f.heading, 0)
    model.object.visible = true
    model.update(pose, dt)
    // see-through, and almost invisible when overlapping the player
    const d = Math.hypot(f.x - focus.position.x, f.z - focus.position.z)
    mat.opacity = 0.08 + 0.3 * THREE.MathUtils.smoothstep(d, 1.2, 6)
  })

  return <primitive object={model.object} />
}
