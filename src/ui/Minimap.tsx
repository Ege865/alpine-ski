/**
 * Round minimap: crops the pre-rendered resort map around the skier (optionally heading-up) and
 * draws the player arrow, nearby points of interest and a north marker.
 */
import { useEffect, useRef } from 'react'
import { telemetry } from '../game/runtime'
import { useGame } from '../game/store'
import { getMapBase, worldToMap, MAP_SIZE } from './mapRender'
import { POIS, WORLD_HALF } from '../world/layout'

const SIZE = 210
const DPR = Math.min(2, window.devicePixelRatio || 1)
/** world metres visible across the minimap */
const SPAN = 900

export function Minimap() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const label = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const c = canvas.current!
    c.width = SIZE * DPR
    c.height = SIZE * DPR
    const g = c.getContext('2d')!
    const base = getMapBase()
    let raf = 0
    let frame = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      if (frame++ % 2) return // 30 Hz is plenty
      const st = useGame.getState()
      const rotate = st.settings.minimapRotate
      const discovered = st.discovered
      const W = c.width
      const pxPerMap = W / ((SPAN / (WORLD_HALF * 2)) * MAP_SIZE)
      const [mx, my] = worldToMap(telemetry.x, telemetry.z)
      // heading convention: forward = (sin h, cos h) in (x, z); map y grows with z
      const h = telemetry.heading
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.fillStyle = '#c9d1da'
      g.fillRect(0, 0, W, W)
      g.save()
      g.translate(W / 2, W / 2)
      // rotate so travel direction points up: forward vector in map space is (sin h, cos h)
      const rot = rotate ? Math.PI + h : 0
      g.rotate(rot)
      g.scale(pxPerMap, pxPerMap)
      g.translate(-mx, -my)
      g.imageSmoothingEnabled = true
      g.drawImage(base, 0, 0)
      // POIs
      for (const p of POIS) {
        if (p.kind === 'hidden' && !discovered.includes(p.id)) continue
        const [px, py] = worldToMap(p.pos[0], p.pos[1])
        g.fillStyle = p.kind === 'hidden' ? '#c47f12' : '#1b1f26'
        g.beginPath()
        g.arc(px, py, 3.2 / pxPerMap * DPR, 0, Math.PI * 2)
        g.fill()
      }
      g.restore()

      // player arrow
      g.save()
      g.translate(W / 2, W / 2)
      g.rotate(rotate ? 0 : -(Math.PI + h))
      const s = 7 * DPR
      g.fillStyle = '#ff7a1a'
      g.strokeStyle = '#fff'
      g.lineWidth = 1.5 * DPR
      g.beginPath()
      g.moveTo(0, -s * 1.3)
      g.lineTo(s, s)
      g.lineTo(0, s * 0.45)
      g.lineTo(-s, s)
      g.closePath()
      g.fill()
      g.stroke()
      g.restore()

      // north marker on the rim (world −z is north / up on the map)
      const northAng = rot - Math.PI / 2
      const r = W / 2 - 12 * DPR
      g.fillStyle = '#fff'
      g.font = `600 ${11 * DPR}px Inter, system-ui, sans-serif`
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillText('K', W / 2 + Math.cos(northAng) * r, W / 2 + Math.sin(northAng) * r)

      // vignette ring
      const grad = g.createRadialGradient(W / 2, W / 2, W * 0.36, W / 2, W / 2, W / 2)
      grad.addColorStop(0, 'rgba(0,0,0,0)')
      grad.addColorStop(1, 'rgba(10,14,20,0.45)')
      g.fillStyle = grad
      g.fillRect(0, 0, W, W)

      if (label.current) {
        const deg = ((((-h * 180) / Math.PI + 180) % 360) + 360) % 360
        const dirs = ['K', 'KD', 'D', 'GD', 'G', 'GB', 'B', 'KB']
        label.current.textContent = `Yön ${dirs[Math.round(deg / 45) % 8]} · ${Math.round(deg)}°`
      }
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])

  return (
    <>
      <div className="minimap">
        <canvas ref={canvas} />
      </div>
      <div className="minimap-label tabular" ref={label} />
    </>
  )
}
