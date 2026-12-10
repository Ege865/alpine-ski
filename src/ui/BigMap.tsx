/** Full-screen resort map (M): pistes, lifts, POIs, discovered hidden places and the player. */
import { useEffect, useRef } from 'react'
import { useGame } from '../game/store'
import { telemetry } from '../game/runtime'
import { getMapBase, drawMapLabels, worldToMap, MAP_SIZE } from './mapRender'
import { DIFFICULTY_INFO, POIS } from '../world/layout'
import { getWorld } from '../world/World'
import { PARK_PISTE_NAME } from '../world/features'
import { getCourses, startSpot, formatTime, DISCIPLINE_INFO } from '../race/courses'
import { race } from '../race/raceRuntime'
import { playerState } from '../player/Player'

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
      // race courses: dotted gate line, start flag and finish
      for (const c of getCourses()) {
        g.fillStyle = 'rgba(20,24,30,0.75)'
        for (const gt of c.gates) {
          const [gx, gy] = worldToMap(gt.x, gt.z)
          g.beginPath()
          g.arc(gx * scale, gy * scale, 2.2, 0, Math.PI * 2)
          g.fill()
        }
        const [sx, sy] = worldToMap(c.start.x, c.start.z)
        g.save()
        g.translate(sx * scale, sy * scale)
        g.fillStyle = '#fff'
        g.strokeStyle = '#1b1f26'
        g.lineWidth = 2
        g.beginPath()
        g.moveTo(0, 0)
        g.lineTo(0, -22)
        g.stroke()
        g.fillStyle = '#b3121f'
        g.fillRect(0, -22, 16, 11)
        g.strokeRect(0, -22, 16, 11)
        g.restore()
      }
      // snowpark kickers (blue wedge) and cliff drops (yellow warning triangle pointing downhill)
      const F = getWorld().features
      for (const f of [...F.kickers, ...F.drops]) {
        const [fx, fy] = worldToMap(f.x + f.dx * 4, f.z + f.dz * 4)
        g.save()
        g.translate(fx * scale, fy * scale)
        g.rotate(Math.atan2(f.dz, f.dx) - Math.PI / 2)
        g.fillStyle = f.kind === 'drop' ? '#ffcc11' : '#2b63d9'
        g.strokeStyle = '#111'
        g.lineWidth = 1.5
        g.beginPath()
        g.moveTo(-7, -5)
        g.lineTo(7, -5)
        g.lineTo(0, 8)
        g.closePath()
        g.fill()
        g.stroke()
        g.restore()
      }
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
        <div className="bigmap-races bigmap-jumps">
          <div className="title">Rampalar ve droplar</div>
          {jumpSpots().map((j) => (
            <div className="race-row" key={j.id}>
              <i className={`jump-icon ${j.kind}`} />
              <div className="info">
                <b>{j.name}</b>
                <span>{j.info}</span>
              </div>
              <button
                onClick={() => {
                  race.abort('ışınlanıldı')
                  playerState.teleport = j.spot
                  setMapOpen(false)
                }}
              >
                Git
              </button>
            </div>
          ))}
        </div>
        <div className="bigmap-races">
          <div className="title">Yarış parkurları</div>
          {getCourses().map((c) => {
            const best = race.best(c.id)
            return (
              <div className="race-row" key={c.id}>
                <i className={`badge ${c.piste.difficulty}`}>{c.piste.id}</i>
                <div className="info">
                  <b>{c.name}</b>
                  <span>
                    {DISCIPLINE_INFO[c.discipline].label} · {c.gates.length} kapı · {(c.length / 1000).toFixed(1).replace('.', ',')} km
                    {best !== null && <> · Rekor {formatTime(best)}</>}
                  </span>
                </div>
                <button
                  onClick={() => {
                    race.abort('yeni parkura geçildi')
                    playerState.teleport = startSpot(c)
                    setMapOpen(false)
                  }}
                >
                  Başlangıca git
                </button>
              </div>
            )
          })}
        </div>
        <div className="bigmap-close">
          <kbd>M</kbd> Kapat
        </div>
      </div>
    </div>
  )
}

/** jump areas listed on the map, with a spawn point uphill of each */
function jumpSpots() {
  const F = getWorld().features
  const out: { id: string; kind: string; name: string; info: string; spot: { x: number; z: number; heading: number } }[] = []
  const k0 = F.kickers[0]
  if (k0) {
    const [x, z] = F.toWorld(k0, -45, 0)
    out.push({
      id: 'park', kind: 'kicker', name: `Snowpark · ${PARK_PISTE_NAME}`,
      info: `${F.kickers.length} masa rampa (${F.kickers.map((k) => k.size).join(' · ')}), dudak ${F.kickers.map((k) => k.H.toFixed(1).replace('.', ',')).join(' / ')} m`,
      spot: { x, z, heading: Math.atan2(k0.dx, k0.dz) },
    })
  }
  const r0 = F.rollers[0]
  if (r0) {
    const [x, z] = F.toWorld(r0, -35, 0)
    out.push({ id: 'rollers', kind: 'roller', name: 'Dalgalar · Bağlantı', info: `${r0.count} dalga, ${r0.A.toFixed(1).replace('.', ',')} m`, spot: { x, z, heading: Math.atan2(r0.dx, r0.dz) } })
  }
  for (const d of F.drops) {
    const [x, z] = F.toWorld(d, -d.L - 6, 0)
    out.push({ id: d.id, kind: 'drop', name: `${d.name}`, info: `Drop ${String(d.H).replace('.', ',')} m · iniş ${Math.round(d.slopeDeg)}°`, spot: { x, z, heading: Math.atan2(d.dx, d.dz) } })
  }
  return out
}
