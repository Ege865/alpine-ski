/**
 * 3D race furniture (gate poles with panels, start and finish arches with banners) and the per-frame
 * driver that feeds the skier position to the race timer.
 */
import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { getWorld } from '../world/World'
import { canvasTexture } from '../world/textures'
import { focus, telemetry, events } from '../game/runtime'
import { useGame } from '../game/store'
import { getCourses, DISCIPLINE_INFO, type CourseLine } from './courses'
import { race } from './raceRuntime'

const RED = new THREE.Color('#d8262c'), BLUE = new THREE.Color('#1d57c9')
const POLE_H = 1.85
const PANEL_W = 0.75

function bannerTexture(title: string, sub: string, color: string) {
  const t = canvasTexture(1024, 160, (g) => {
    g.fillStyle = color
    g.fillRect(0, 0, 1024, 160)
    g.fillStyle = 'rgba(255,255,255,0.14)'
    for (let x = -160; x < 1024; x += 64) {
      g.beginPath()
      g.moveTo(x, 160); g.lineTo(x + 40, 160); g.lineTo(x + 200, 0); g.lineTo(x + 160, 0)
      g.fill()
    }
    g.fillStyle = '#fff'
    g.textAlign = 'center'
    g.font = '800 78px Inter, Arial, sans-serif'
    g.fillText(title, 512, 88)
    g.font = '600 32px Inter, Arial, sans-serif'
    g.fillText(sub, 512, 138)
  })
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

function panelTexture() {
  const t = canvasTexture(128, 96, (g) => {
    g.fillStyle = '#fff'
    g.fillRect(0, 0, 128, 96)
    // white panel is tinted per instance; a darker band and a sponsor-like mark read as fabric print
    g.fillStyle = 'rgba(0,0,0,0.18)'
    g.fillRect(0, 70, 128, 26)
    g.fillStyle = 'rgba(255,255,255,0.9)'
    g.beginPath()
    g.moveTo(40, 58); g.lineTo(64, 18); g.lineTo(88, 58)
    g.closePath()
    g.fill()
  })
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

export function RaceCourses() {
  const world = getWorld()
  const group = useRef<THREE.Group>(null)

  const res = useMemo(() => {
    const courses = getCourses()
    const gates = courses.flatMap((c) => c.gates)
    const poleGeo = new THREE.CylinderGeometry(0.016, 0.02, POLE_H, 8)
    poleGeo.translate(0, POLE_H / 2 - 0.15, 0) // a hand-span is drilled into the snow
    const panelGeo = new THREE.PlaneGeometry(PANEL_W, 0.6)
    const poleMat = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.1 })
    const panelTex = panelTexture()
    const panelMat = new THREE.MeshStandardMaterial({ map: panelTex, side: THREE.DoubleSide, roughness: 0.75 })
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, gates.length * 4)
    const panels = new THREE.InstancedMesh(panelGeo, panelMat, gates.length * 2)
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1)
    let pi = 0, ni = 0
    for (const g of gates) {
      const col = g.color === 'red' ? RED : BLUE
      const yaw = Math.atan2(g.ax, g.az) // panel plane spans the across direction
      for (const side of [-1, 1]) {
        const inner = side * g.hw, outer = side * (g.hw + PANEL_W)
        for (const off of [inner, outer]) {
          const x = g.x + g.ax * off, z = g.z + g.az * off
          q.identity()
          m.compose(p.set(x, world.height(x, z), z), q, one)
          poles.setMatrixAt(pi, m)
          poles.setColorAt(pi++, col)
        }
        const mid = (inner + outer) / 2
        const x = g.x + g.ax * mid, z = g.z + g.az * mid
        q.setFromEuler(new THREE.Euler(0, yaw - Math.PI / 2, 0))
        m.compose(p.set(x, world.height(x, z) + 1.12, z), q, one)
        panels.setMatrixAt(ni, m)
        panels.setColorAt(ni++, col)
      }
    }
    for (const im of [poles, panels]) {
      im.castShadow = true
      im.receiveShadow = true
      im.computeBoundingSphere()
    }

    // start and finish arches
    const arches: THREE.Object3D[] = []
    const disposables: { dispose(): void }[] = [poleGeo, panelGeo, poleMat, panelMat, panelTex]
    const towerMat = new THREE.MeshStandardMaterial({ color: '#e9edf1', roughness: 0.55, metalness: 0.2 })
    disposables.push(towerMat)
    const arch = (l: CourseLine, title: string, sub: string, color: string) => {
      const o = new THREE.Group()
      const hw = l.hw + 0.5
      const yL = world.height(l.x - l.ax * hw, l.z - l.az * hw), yR = world.height(l.x + l.ax * hw, l.z + l.az * hw)
      const base = Math.min(yL, yR)
      o.position.set(l.x, base, l.z)
      o.rotation.y = Math.atan2(l.dx, l.dz)
      const top = Math.max(yL, yR) - base + 5
      for (const s of [-1, 1]) {
        const tg = new THREE.BoxGeometry(0.7, top + 1.6, 0.7)
        disposables.push(tg)
        const tower = new THREE.Mesh(tg, towerMat)
        // local +X is the across direction after the yaw above (mirrored), so place by s * hw
        tower.position.set(-s * hw, (top + 1.6) / 2 - 0.8, 0)
        tower.castShadow = tower.receiveShadow = true
        o.add(tower)
        world.addCollider({ kind: 'circle', x: l.x + l.ax * s * hw, z: l.z + l.az * s * hw, r: 0.55, top: base + top + 1, hard: true })
      }
      const tex = bannerTexture(title, sub, color)
      const bm = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, side: THREE.DoubleSide })
      const bg = new THREE.PlaneGeometry(hw * 2, (hw * 2) * (160 / 1024))
      disposables.push(tex, bm, bg)
      const banner = new THREE.Mesh(bg, bm)
      banner.position.set(0, top, 0)
      banner.rotation.y = Math.PI // readable for the approaching skier
      banner.castShadow = true
      o.add(banner)
      arches.push(o)
    }
    for (const c of courses) {
      const d = DISCIPLINE_INFO[c.discipline].label.toLocaleUpperCase('tr')
      arch(c.start, 'START', `${c.name.toLocaleUpperCase('tr')} · ${d}`, '#b3121f')
      arch(c.finish, 'BİTİŞ', c.name.toLocaleUpperCase('tr'), '#1b1f26')
    }
    return { poles, panels, arches, disposables }
  }, [world])

  useEffect(() => {
    const g = group.current!
    g.add(res.poles, res.panels, ...res.arches)
    return () => {
      g.remove(res.poles, res.panels, ...res.arches)
      res.poles.dispose()
      res.panels.dispose()
      res.disposables.forEach((d) => d.dispose())
    }
  }, [res])

  return <group ref={group} />
}

/** feeds the race timer from the skier position each frame */
export function RaceDriver() {
  const prev = useRef({ x: focus.position.x, z: focus.position.z })
  useEffect(() => {
    const off = events.on((e) => {
      if (e.type === 'reset') race.abort('başlangıç noktasına dönüldü')
    })
    return () => {
      off()
    }
  }, [])
  useFrame((_, delta) => {
    const playing = useGame.getState().phase === 'playing'
    const x = focus.position.x, z = focus.position.z
    if (playing) race.update(prev.current.x, prev.current.z, x, z, Math.min(0.1, delta), telemetry.mode === 'riding' || telemetry.mode === 'waiting')
    prev.current.x = x
    prev.current.z = z
  })
  return null
}
