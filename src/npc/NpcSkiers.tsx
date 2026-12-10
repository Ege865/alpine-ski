/**
 * Other skiers on the pistes. Each NPC follows a piste centreline with rhythmic carved turns
 * (lateral sine offset), a speed matched to the piste difficulty and its own skill, and is
 * rendered with the same skinned SkierModel as the player in its own colours.
 *
 * Budget: all NPCs are simulated (cheap), but only the nearest few within range get a model
 * update / draw, and only very close ones cast shadows.
 */
import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { getWorld } from '../world/World'
import { PISTES, type PisteDef, type Difficulty } from '../world/layout'
import { resample } from '../world/worldgen'
import { PARK_PISTE } from '../world/features'
import { SkierModel, type SkierLook } from '../player/SkierModel'
import { defaultPose, type SkierPose } from '../player/pose'
import { focus } from '../game/runtime'
import { useGame } from '../game/store'

const NPC_COUNT = 16
const MAX_DRAWN = 5
const DRAW_DIST = 200
const SHADOW_DIST = 70

const LOOKS: SkierLook[] = [
  { jacket: '#1f5fbf', jacketAccent: '#0f1a2c', pants: '#1b1f26', pantsAccent: '#0d0f12', gaiter: '#2b3340', helmet: '#151719', lens: '#4fc3ff' },
  { jacket: '#f2c230', jacketAccent: '#22252b', pants: '#2d3440', pantsAccent: '#15181c', gaiter: '#3d4450', helmet: '#f4f5f6', lens: '#c03cff' },
  { jacket: '#2f8f5b', jacketAccent: '#173a28', pants: '#e9e5dc', pantsAccent: '#9a958a', gaiter: '#24352c', helmet: '#2f8f5b', lens: '#ffcf33' },
  { jacket: '#e8e9eb', jacketAccent: '#c42a2a', pants: '#c42a2a', pantsAccent: '#7a1616', gaiter: '#dadde2', helmet: '#c42a2a', lens: '#7ad7ff' },
  { jacket: '#ff6a2b', jacketAccent: '#2a2e35', pants: '#3b4250', pantsAccent: '#1c2027', gaiter: '#ff6a2b', helmet: '#20242a', lens: '#ff6a2b' },
  { jacket: '#7b4bc4', jacketAccent: '#2a1846', pants: '#202329', pantsAccent: '#101215', gaiter: '#3a2a55', helmet: '#e9ecef', lens: '#33ffb4' },
  { jacket: '#0e8f9e', jacketAccent: '#f2f2f2', pants: '#17323a', pantsAccent: '#0b1a1e', gaiter: '#0e8f9e', helmet: '#f4f5f6', lens: '#ff5aa5' },
  { jacket: '#2a2e35', jacketAccent: '#e0b84a', pants: '#2a2e35', pantsAccent: '#e0b84a', gaiter: '#40464f', helmet: '#e0b84a', lens: '#ffd34d' },
]

const SPEED: Record<Difficulty, number> = { green: 7, blue: 10.5, red: 13.5, black: 15.5 }

interface Track {
  piste: PisteDef
  pts: [number, number][]
  cum: number[]
  total: number
}

interface Npc {
  rig: SkierModel | null
  look: number
  pose: SkierPose
  track: Track
  s: number
  speed: number
  skill: number
  phase: number
  turnLen: number
  amp: number
  wait: number
  x: number
  y: number
  z: number
  heading: number
  dist: number
  lastSin: number
}

function sampleTrack(t: Track, s: number, out: { x: number; z: number; dx: number; dz: number }) {
  let lo = 0, hi = t.cum.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (t.cum[mid] < s) lo = mid
    else hi = mid
  }
  const f = (s - t.cum[lo]) / Math.max(1e-6, t.cum[hi] - t.cum[lo])
  const a = t.pts[lo], b = t.pts[hi]
  out.x = a[0] + (b[0] - a[0]) * f
  out.z = a[1] + (b[1] - a[1]) * f
  const p = t.pts[Math.max(0, lo - 2)], q = t.pts[Math.min(t.pts.length - 1, hi + 2)]
  const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1
  out.dx = (q[0] - p[0]) / l
  out.dz = (q[1] - p[1]) / l
  return out
}

export function NpcSkiers() {
  const world = getWorld()
  const group = useRef<THREE.Group>(null)

  const sim = useMemo(() => {
    // the snowpark run (kickers) is left to the player: NPCs only cruise the other pistes
    const tracks: Track[] = PISTES.filter((p) => p.id !== PARK_PISTE).map((piste) => {
      const pts = resample(piste.points, 4)
      const cum = [0]
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
      return { piste, pts, cum, total: cum[cum.length - 1] }
    })
    let seed = 9137
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    const npcs: Npc[] = []
    const spawn = (n: Npc, anywhere: boolean) => {
      n.track = tracks[Math.floor(rnd() * tracks.length)]
      n.s = anywhere ? rnd() * n.track.total * 0.85 : 5 + rnd() * 20
      n.skill = 0.75 + rnd() * 0.45
      n.speed = SPEED[n.track.piste.difficulty] * n.skill * 0.6
      n.turnLen = (n.track.piste.difficulty === 'green' ? 11 : 14) + rnd() * 10 * n.skill
      n.amp = Math.min(n.track.piste.width * 0.5 - 4, 3 + rnd() * 6)
      n.phase = rnd() * Math.PI * 2
      n.wait = 0
    }
    for (let i = 0; i < NPC_COUNT; i++) {
      const n: Npc = {
        rig: null, look: i % LOOKS.length, pose: defaultPose(), track: tracks[0], s: 0, speed: 0, skill: 1, phase: 0,
        turnLen: 15, amp: 5, wait: 0, x: 0, y: 0, z: 0, heading: 0, dist: Infinity, lastSin: 0,
      }
      spawn(n, true)
      npcs.push(n)
    }
    return { npcs, spawn }
  }, [])

  // a small pool of models, handed to whichever NPCs are nearest
  const pool = useMemo(() => {
    const roots: THREE.Group[] = []
    const rigs: SkierModel[] = []
    for (let i = 0; i < MAX_DRAWN; i++) {
      const rig = new SkierModel(LOOKS[i % LOOKS.length])
      const root = new THREE.Group()
      root.add(rig.object)
      root.visible = false
      roots.push(root)
      rigs.push(rig)
    }
    return { roots, rigs, owner: new Array<Npc | null>(MAX_DRAWN).fill(null) }
  }, [])

  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { __npcs: unknown }).__npcs = sim.npcs
  }, [sim])

  useEffect(() => {
    const g = group.current!
    g.add(...pool.roots)
    return () => {
      g.remove(...pool.roots)
      pool.rigs.forEach((r) => r.dispose())
    }
  }, [pool])

  const tmp = useMemo(() => ({ p: { x: 0, z: 0, dx: 0, dz: 1 }, n: new THREE.Vector3() }), [])

  useFrame((_, delta) => {
    const phase = useGame.getState().phase
    const dt = Math.min(0.05, delta) * (phase === 'paused' ? 0 : 1)
    const cam = focus.position
    for (const n of sim.npcs) {
      const t = n.track
      if (n.wait > 0) {
        // stopped at the bottom: respawn once nobody is watching closely
        n.wait -= dt
        n.speed = Math.max(0, n.speed - dt * 6)
        if (n.wait <= 0 && n.dist > 120) sim.spawn(n, false)
        else if (n.wait <= 0) n.wait = 1
      } else {
        const target = SPEED[t.piste.difficulty] * n.skill
        n.speed += (target - n.speed) * Math.min(1, dt * 0.6)
        n.s += n.speed * dt * 0.97
        n.phase += (Math.PI * n.speed * dt) / n.turnLen
        if (n.s > t.total - 25) {
          n.s = t.total - 25
          n.wait = 4 + Math.random() * 6
        }
      }
      const p = sampleTrack(t, n.s, tmp.p)
      const sinP = Math.sin(n.phase), cosP = Math.cos(n.phase)
      const k = Math.PI / n.turnLen
      const amp = n.wait > 0 ? n.amp * 0.3 : n.amp
      const lat = amp * sinP
      const ax = -p.dz, az = p.dx // skier's right
      n.x = p.x + ax * lat
      n.z = p.z + az * lat
      n.y = world.height(n.x, n.z)
      // heading follows the path tangent incl. the lateral swing
      const dl = amp * cosP * k
      n.heading = Math.atan2(p.dx + ax * dl, p.dz + az * dl)
      n.dist = Math.hypot(n.x - cam.x, n.z - cam.z)

      const pose = n.pose
      pose.time += dt
      const curv = -amp * k * k * sinP // lateral acceleration per v² (towards the right)
      const edge = THREE.MathUtils.clamp(-Math.atan((n.speed * n.speed * curv) / 9.81), -0.95, 0.95)
      pose.edge += (edge - pose.edge) * Math.min(1, dt * 5)
      pose.crouch = 0.28 + Math.abs(pose.edge) * 0.3
      pose.speed = n.speed
      pose.skidAngle = 0.12 * Math.max(0, 1 - n.skill) * Math.sign(pose.edge)
      pose.plough = t.piste.difficulty === 'green' && n.skill < 0.85 ? 0.5 : 0
      if (Math.sign(sinP) !== Math.sign(n.lastSin) && n.speed > 3) {
        pose.polePlant = 1
        pose.plantSide = sinP > 0 ? 1 : -1
      }
      pose.polePlant = Math.max(0, pose.polePlant - dt * 2.5)
      n.lastSin = sinP
      const nn = world.normal(n.x, n.z, tmp.n)
      const fx = Math.sin(n.heading), fz = Math.cos(n.heading)
      const lx = Math.cos(n.heading), lz = -Math.sin(n.heading)
      pose.slopePitch = Math.atan2(nn.x * fx + nn.z * fz, nn.y)
      pose.slopeRoll = -Math.atan2(nn.x * lx + nn.z * lz, nn.y)
    }

    // assign pooled models to the nearest NPCs in range
    const near = sim.npcs.filter((n) => n.dist < DRAW_DIST).sort((a, b) => a.dist - b.dist).slice(0, MAX_DRAWN)
    for (let i = 0; i < MAX_DRAWN; i++) {
      const o = pool.owner[i]
      if (o && !near.includes(o)) {
        pool.owner[i] = null
        o.rig = null
      }
    }
    for (const n of near) {
      if (n.rig) continue
      const i = pool.owner.indexOf(null)
      if (i < 0) break
      pool.owner[i] = n
      n.rig = pool.rigs[i]
    }
    for (let i = 0; i < MAX_DRAWN; i++) {
      const n = pool.owner[i]
      const root = pool.roots[i]
      root.visible = !!n
      if (!n) continue
      root.position.set(n.x, n.y, n.z)
      root.rotation.set(0, n.heading, 0)
      const shadows = n.dist < SHADOW_DIST
      if (root.userData.shadows !== shadows) {
        root.userData.shadows = shadows
        root.traverse((o) => ((o as THREE.Mesh).isMesh ? (o.castShadow = shadows) : null))
      }
      pool.rigs[i].update(n.pose, Math.min(0.05, delta))
    }
  })

  return <group ref={group} />
}
