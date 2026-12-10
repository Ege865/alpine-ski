import type { ReactNode } from 'react'
import { useGame, type Quality, type WeatherType } from '../game/store'
import { audio } from '../audio/AudioEngine'
import { WEATHER_LABELS } from '../environment/atmosphere'

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className={`toggle ${on ? 'on' : ''}`}
      onClick={() => {
        audio.uiClick()
        onChange(!on)
      }}
    />
  )
}

function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="radiogroup">
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={v === value}
          className={v === value ? 'on' : ''}
          onClick={() => {
            audio.uiClick()
            onChange(v)
          }}
        >
          {l}
        </button>
      ))}
    </div>
  )
}

function Range({ value, min, max, step, onChange, fmt }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; fmt: (v: number) => string }) {
  return (
    <div className="range-wrap">
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="tabular">{fmt(value)}</span>
    </div>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="row">
      <label>
        {label}
        {hint && <span className="hint">{hint}</span>}
      </label>
      {children}
    </div>
  )
}

const pct = (v: number) => `${Math.round(v * 100)}%`

export function SettingsPanel({ onBack }: { onBack: () => void }) {
  const s = useGame((st) => st.settings)
  const update = useGame((st) => st.updateSettings)
  const weather = useGame((st) => st.weather)
  const setWeather = useGame((st) => st.setWeather)
  const time = useGame((st) => st.timeOfDay)
  const setTime = useGame((st) => st.setTimeOfDay)

  return (
    <div className="menu-panel">
      <h2>Ayarlar</h2>

      <h3>Grafik</h3>
      <Row label="Kalite" hint="Arazi detayı, ağaç mesafesi, gölge çözünürlüğü">
        <Seg<Quality>
          value={s.quality}
          options={[
            ['low', 'Düşük'],
            ['medium', 'Orta'],
            ['high', 'Yüksek'],
            ['ultra', 'Ultra'],
          ]}
          onChange={(quality) => update({ quality })}
        />
      </Row>
      <Row label="Gölgeler">
        <Toggle on={s.shadows} onChange={(shadows) => update({ shadows })} />
      </Row>
      <Row label="Ortam kapatma (AO)" hint="Ekran uzayı ambient occlusion">
        <Toggle on={s.ambientOcclusion} onChange={(ambientOcclusion) => update({ ambientOcclusion })} />
      </Row>
      <Row label="Bloom / parlama">
        <Toggle on={s.bloom} onChange={(bloom) => update({ bloom })} />
      </Row>
      <Row label="Görüş alanı (FOV)">
        <Range value={s.fov} min={50} max={85} step={1} onChange={(fov) => update({ fov })} fmt={(v) => `${v}°`} />
      </Row>
      <Row label="FPS göstergesi">
        <Toggle on={s.showFps} onChange={(showFps) => update({ showFps })} />
      </Row>

      <h3>Dünya</h3>
      <Row label="Hava durumu">
        <Seg<WeatherType>
          value={weather}
          options={(['clear', 'cloudy', 'snow', 'fog'] as WeatherType[]).map((w) => [w, WEATHER_LABELS[w]])}
          onChange={setWeather}
        />
      </Row>
      <Row label="Dinamik hava" hint="Hava birkaç dakikada bir kendiliğinden değişir">
        <Toggle on={s.dynamicWeather} onChange={(dynamicWeather) => update({ dynamicWeather })} />
      </Row>
      <Row label="Günün saati">
        <Range
          value={Math.round(time * 4) / 4}
          min={5}
          max={21}
          step={0.25}
          onChange={setTime}
          fmt={(v) => `${String(Math.floor(v)).padStart(2, '0')}:${String(Math.round((v % 1) * 60)).padStart(2, '0')}`}
        />
      </Row>
      <Row label="Dinamik zaman" hint="1 oyun saati ≈ 90 saniye">
        <Toggle on={s.dynamicTime} onChange={(dynamicTime) => update({ dynamicTime })} />
      </Row>

      <h3>Ses</h3>
      <Row label="Ana ses">
        <Range value={s.masterVolume} min={0} max={1} step={0.05} onChange={(masterVolume) => update({ masterVolume })} fmt={pct} />
      </Row>
      <Row label="Efektler">
        <Range value={s.sfxVolume} min={0} max={1} step={0.05} onChange={(sfxVolume) => update({ sfxVolume })} fmt={pct} />
      </Row>
      <Row label="Ortam sesleri">
        <Range value={s.ambienceVolume} min={0} max={1} step={0.05} onChange={(ambienceVolume) => update({ ambienceVolume })} fmt={pct} />
      </Row>

      <h3>Kontrol</h3>
      <Row label="Fare hassasiyeti">
        <Range value={s.mouseSensitivity} min={0.3} max={2.5} step={0.1} onChange={(mouseSensitivity) => update({ mouseSensitivity })} fmt={(v) => v.toFixed(1)} />
      </Row>
      <Row label="Mini harita yöne dönsün">
        <Toggle on={s.minimapRotate} onChange={(minimapRotate) => update({ minimapRotate })} />
      </Row>

      <button type="button" className="back-btn" onClick={onBack}>
        Geri dön
      </button>
    </div>
  )
}
