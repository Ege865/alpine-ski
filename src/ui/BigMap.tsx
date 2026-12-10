/** Full-screen resort map (M): pistes, lifts, POIs, discovered hidden places and the player. */
import { useEffect, useRef } from 'react'
import { useGame } from '../game/store'
import { telemetry } from '../game/runtime'
import { getMapBase, drawMapLabels, worldToMap, MAP_SIZE } from './mapRender'
import { DIFFICULTY_INFO, POIS } from '../world/layout'

export function BigMap() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const discovered = useGame((s) => s.discovered)
  const setMapOpen = useGame((s) => s.setMapOpen)

  useEffect(() => {
    const c = canvas.current!
    const scale = 2
    c.width = MAP_SIZE * scale
    c.height = MAP_SIZE * scale
    const g = c.getContext('2d')!
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.drawImage(getMapBase(), 0, 0, c.width, c.height)
      drawMapLabels(g, scale, discovered)
      const [mx, my] = worldToMap(telemetry.x, telemetry.z)
      const h = telemetry.heading
      g.save()
      g.translate(mx * scale, my * scale)
      g.rotate(Math.PI - h)
      g.fillStyle = '#ff7a1a'
      g.strokeStyle = '#fff'
      g.lineWidth = 3
      const s = 14
      g.beginPath()
      g.moveTo(0, -s * 1.3)
      g.lineTo(s, s)
      g.lineTo(0, s * 0.45)
      g.lineTo(-s, s)
      g.closePath()
      g.fill()
      g.stroke()
      g.restore()
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [discovered])

  const hiddenTotal = POIS.filter((p) => p.kind === 'hidden').length
  const hiddenFound = POIS.filter((p) => p.kind === 'hidden' && discovered.includes(p.id)).length

  return (
    <div className="bigmap" onClick={() => setMapOpen(false)}>
      <div className="bigmap-frame" onClick={(e) => e.stopPropagation()}>
        <canvas ref={canvas} />
        <div className="bigmap-legend">
          {(['green', 'blue', 'red', 'black'] as const).map((d) => (
            <div key={d}>
              <i style={{ background: DIFFICULTY_INFO[d].color }} />
              {DIFFICULTY_INFO[d].label}
            </div>
          ))}
          <div>
            <i style={{ background: '#1b1f26', height: 2 }} />
            Teleferik / telesiyej
          </div>
          <div style={{ marginTop: 6 }}>
            Gizli yerler: {hiddenFound} / {hiddenTotal}
          </div>
        </div>
        <div className="bigmap-close">
          <kbd>M</kbd> Kapat
        </div>
      </div>
    </div>
  )
}
