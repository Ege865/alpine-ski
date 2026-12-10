/**
 * Minimal in-game HUD. Per-frame values are written straight to DOM nodes from a rAF loop that
 * reads `telemetry`, so React never re-renders at frame rate.
 */
import { useEffect, useRef } from 'react'
import { telemetry } from '../game/runtime'
import { useGame } from '../game/store'
import { WEATHER_LABELS, atmosphere } from '../environment/atmosphere'
import { DIFFICULTY_INFO } from '../world/layout'
import { Minimap } from './Minimap'
import { Notices } from './Notices'

function snowQuality(weatherSnow: number): string {
  const t = telemetry
  if (t.mode === 'riding' || t.mode === 'waiting') return '—'
  const fresh = weatherSnow > 0.5
  if (t.piste && t.groomed > 0.45) return fresh ? 'Ezilmiş pist + taze kar' : 'Ezilmiş pist (kadife)'
  if (t.piste) return fresh ? 'Yumuşak pist karı' : 'Sert pist karı'
  if (t.forest > 0.35) return 'Orman içi toz kar'
  return fresh ? 'Derin taze toz kar' : 'Pist dışı – rüzgarla sertleşmiş'
}

function clock(h: number) {
  const hh = Math.floor(h)
  const mm = Math.floor((h - hh) * 60)
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

export function HUD() {
  const speedRef = useRef<HTMLSpanElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const altRef = useRef<HTMLElement>(null)
  const slopeRef = useRef<HTMLElement>(null)
  const maxRef = useRef<HTMLElement>(null)
  const distRef = useRef<HTMLElement>(null)
  const pisteBadge = useRef<HTMLSpanElement>(null)
  const pisteName = useRef<HTMLSpanElement>(null)
  const pisteDiff = useRef<HTMLSpanElement>(null)
  const timeRef = useRef<HTMLDivElement>(null)
  const weatherRef = useRef<HTMLElement>(null)
  const snowRef = useRef<HTMLElement>(null)
  const tempRef = useRef<HTMLElement>(null)
  const promptRef = useRef<HTMLDivElement>(null)
  const liftInfoRef = useRef<HTMLDivElement>(null)
  const warnRef = useRef<HTMLDivElement>(null)
  const fpsRef = useRef<HTMLDivElement>(null)
  const stateRef = useRef<HTMLElement>(null)
  const showFps = useGame((s) => s.settings.showFps)
  const cameraMode = useGame((s) => s.cameraMode)

  useEffect(() => {
    let raf = 0
    let last = ''
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const t = telemetry
      const g = useGame.getState()
      const kmh = t.speed * 3.6
      if (speedRef.current) speedRef.current.textContent = String(Math.round(kmh))
      if (barRef.current) barRef.current.style.transform = `scaleX(${Math.min(1, kmh / 120)})`
      if (altRef.current) altRef.current.textContent = `${Math.round(t.altitude)} m`
      if (slopeRef.current) slopeRef.current.textContent = `${Math.round(t.slopeDeg)}°`
      if (maxRef.current) maxRef.current.textContent = `${Math.round(t.maxSpeed * 3.6)} km/sa`
      if (distRef.current) distRef.current.textContent = t.distance >= 1000 ? `${(t.distance / 1000).toFixed(2)} km` : `${Math.round(t.distance)} m`
      if (stateRef.current) {
        const st =
          t.mode === 'riding' ? 'Teleferikte' : t.mode === 'waiting' ? 'Bekliyor' : t.mode === 'fallen' ? 'Düştü' : t.mode === 'airborne' ? 'Havada' : t.tuck ? 'Tuck' : t.braking ? 'Fren' : t.carve > 0.5 ? 'Carving' : t.skid > 0.4 ? 'Yan kayma' : 'Kayıyor'
        stateRef.current.textContent = st
      }

      // piste chip (only touch DOM when it changes)
      const p = t.piste
      const key = t.mode === 'riding' || t.mode === 'waiting' ? 'lift' : p ? `p${p.id}` : 'off'
      if (key !== last) {
        last = key
        const badge = pisteBadge.current!
        if (key === 'lift') {
          badge.className = 'badge off'
          badge.textContent = '⛀'
          pisteName.current!.textContent = 'Asansör'
          pisteDiff.current!.textContent = ''
        } else if (p) {
          badge.className = `badge ${p.difficulty}`
          badge.textContent = String(p.id)
          pisteName.current!.textContent = p.name
          pisteDiff.current!.textContent = DIFFICULTY_INFO[p.difficulty].label
        } else {
          badge.className = 'badge off'
          badge.textContent = '—'
          pisteName.current!.textContent = t.forest > 0.35 ? 'Orman rotası' : 'Pist dışı'
          pisteDiff.current!.textContent = 'İşaretsiz arazi'
        }
      }

      if (timeRef.current) timeRef.current.textContent = clock(atmosphere.time)
      if (weatherRef.current) weatherRef.current.textContent = WEATHER_LABELS[g.weather]
      if (snowRef.current) snowRef.current.textContent = snowQuality(atmosphere.weather.snowfall)
      if (tempRef.current) {
        // simple lapse-rate temperature: −6.5 °C / km, colder at night and in snow
        const base = 6 - atmosphere.night * 6 - atmosphere.weather.overcast * 3
        tempRef.current.textContent = `${Math.round(base - (t.altitude - 1200) * 0.0065)}°C`
      }
      if (promptRef.current && promptRef.current.textContent !== t.liftPrompt) promptRef.current.textContent = t.liftPrompt
      if (liftInfoRef.current && liftInfoRef.current.textContent !== t.liftInfo) liftInfoRef.current.textContent = t.liftInfo
      if (warnRef.current) warnRef.current.style.display = t.boundaryWarning ? 'block' : 'none'
      if (fpsRef.current) fpsRef.current.textContent = `${Math.round(t.fps)} FPS`
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  return (
    <div className="hud">
      <div className="hud-env">
        <div className="big tabular" ref={timeRef} />
        <div className="row2">
          <span>
            <b ref={weatherRef} />
          </span>
          <span className="tabular">
            <b ref={tempRef} />
          </span>
          <span className="tabular">
            Rakım <b ref={altRef} />
          </span>
        </div>
        <div>
          Kar: <b ref={snowRef} />
        </div>
      </div>

      <div className="hud-piste">
        <span ref={pisteBadge} className="badge off" />
        <span ref={pisteName} />
        <span ref={pisteDiff} className="diff" />
      </div>

      <div className="hud-warning" ref={warnRef} style={{ display: 'none' }}>
        Resort sınırına yaklaşıyorsunuz
      </div>

      <div className="hud-speed">
        <div>
          <span className="value tabular" ref={speedRef}>
            0
          </span>
          <span className="unit">KM/SA</span>
        </div>
        <div className="speed-bar">
          <div ref={barRef} />
        </div>
        <div className="meta tabular">
          <span>
            <b ref={stateRef} />
          </span>
          <span>
            Eğim <b ref={slopeRef} />
          </span>
          <span>
            Maks <b ref={maxRef} />
          </span>
          <span>
            Mesafe <b ref={distRef} />
          </span>
        </div>
      </div>

      <div className="hud-prompt" ref={promptRef} />
      <div className="hud-liftinfo" ref={liftInfoRef} />

      <Minimap />
      <Notices />

      {cameraMode === 'first' && <div className="crosshair-fp" />}
      <div className="hud-hint">
        <kbd>M</kbd> Harita &nbsp; <kbd>C</kbd> Kamera &nbsp; <kbd>ESC</kbd> Menü
      </div>
      {showFps && <div className="hud-fps tabular" ref={fpsRef} />}
    </div>
  )
}
