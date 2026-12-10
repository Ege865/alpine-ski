/**
 * Procedural audio (Web Audio API, no sample files): every sound is synthesised and driven by the
 * simulation – snow hiss and carve "zip" from speed/edge, crunchy skids, speed wind with whistle,
 * weather ambience with gusts, birds on calm days, lift hum and tower clatter, impacts, UI ticks.
 */
import { telemetry, events, type GameEvent } from '../game/runtime'
import { atmosphere } from '../environment/atmosphere'

interface Layer {
  src: AudioBufferSourceNode
  filter: BiquadFilterNode
  gain: GainNode
}

class AudioEngine {
  ctx: AudioContext | null = null
  private master!: GainNode
  private sfx!: GainNode
  private amb!: GainNode
  private white!: AudioBuffer
  private brown!: AudioBuffer
  private hiss!: Layer
  private carve!: Layer
  private skid!: Layer
  private wind!: Layer
  private whistle!: Layer
  private ambWind!: Layer
  private ambLow!: BiquadFilterNode
  private liftHum!: { osc: OscillatorNode; gain: GainNode }
  private gust = 0
  private gustT = 0
  private birdT = 4
  private skidMod = 0
  private unsub: (() => void) | null = null
  volumes = { master: 0.8, sfx: 0.9, amb: 0.7 }
  muted = false

  /** must be called from a user gesture */
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume()
      return
    }
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new Ctx()
    this.ctx = ctx
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = -14
    comp.ratio.value = 3
    comp.connect(ctx.destination)
    this.master = ctx.createGain()
    this.master.connect(comp)
    this.sfx = ctx.createGain()
    this.sfx.connect(this.master)
    this.ambLow = ctx.createBiquadFilter()
    this.ambLow.type = 'lowpass'
    this.ambLow.frequency.value = 8000
    this.ambLow.connect(this.master)
    this.amb = ctx.createGain()
    this.amb.connect(this.ambLow)
    this.white = this.noiseBuffer('white')
    this.brown = this.noiseBuffer('brown')

    this.hiss = this.layer(this.white, 'bandpass', 2200, 0.6, this.sfx)
    this.carve = this.layer(this.white, 'bandpass', 4200, 2.2, this.sfx)
    this.skid = this.layer(this.brown, 'lowpass', 1100, 0.9, this.sfx)
    this.wind = this.layer(this.brown, 'lowpass', 400, 0.5, this.sfx)
    this.whistle = this.layer(this.white, 'bandpass', 900, 12, this.sfx)
    this.ambWind = this.layer(this.brown, 'lowpass', 500, 0.6, this.amb)

    const osc = ctx.createOscillator()
    osc.type = 'sawtooth'
    osc.frequency.value = 52
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 180
    const g = ctx.createGain()
    g.gain.value = 0
    osc.connect(lp).connect(g).connect(this.sfx)
    osc.start()
    this.liftHum = { osc, gain: g }

    this.unsub = events.on((e) => this.onEvent(e))
    this.applyVolumes()
  }

  dispose() {
    this.unsub?.()
    void this.ctx?.close()
    this.ctx = null
  }

  setVolumes(master: number, sfx: number, amb: number) {
    this.volumes = { master, sfx, amb }
    this.applyVolumes()
  }

  private applyVolumes() {
    if (!this.ctx) return
    const t = this.ctx.currentTime
    this.master.gain.setTargetAtTime(this.muted ? 0 : this.volumes.master, t, 0.1)
    this.sfx.gain.setTargetAtTime(this.volumes.sfx, t, 0.1)
    this.amb.gain.setTargetAtTime(this.volumes.amb, t, 0.1)
  }

  setPaused(p: boolean) {
    if (!this.ctx) return
    const t = this.ctx.currentTime
    this.sfx.gain.setTargetAtTime(p ? 0 : this.volumes.sfx, t, 0.15)
    this.ambLow.frequency.setTargetAtTime(p ? 600 : 8000, t, 0.2)
  }

  private noiseBuffer(kind: 'white' | 'brown') {
    const ctx = this.ctx!
    const len = ctx.sampleRate * 4
    const buf = ctx.createBuffer(1, len, ctx.sampleRate)
    const d = buf.getChannelData(0)
    let last = 0
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1
      if (kind === 'white') d[i] = w
      else {
        last = (last + 0.02 * w) / 1.02
        d[i] = last * 3.5
      }
    }
    return buf
  }

  private layer(buf: AudioBuffer, type: BiquadFilterType, freq: number, q: number, out: AudioNode): Layer {
    const ctx = this.ctx!
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.loop = true
    src.playbackRate.value = 0.9 + Math.random() * 0.2
    const filter = ctx.createBiquadFilter()
    filter.type = type
    filter.frequency.value = freq
    filter.Q.value = q
    const gain = ctx.createGain()
    gain.gain.value = 0
    src.connect(filter).connect(gain).connect(out)
    src.start(0, Math.random() * 3)
    return { src, filter, gain }
  }

  /** per-frame update from the simulation */
  update(dt: number, playing: boolean) {
    const ctx = this.ctx
    if (!ctx) return
    const t = ctx.currentTime
    const sp = telemetry.speed
    const onSnow = playing && (telemetry.mode === 'skiing') ? 1 : 0
    const riding = telemetry.mode === 'riding'
    const powder = 1 - telemetry.groomed
    const k = 0.06

    // snow contact
    const hissG = onSnow * Math.min(1, sp / 18) * (0.18 + powder * 0.1)
    this.hiss.gain.gain.setTargetAtTime(hissG, t, k)
    this.hiss.filter.frequency.setTargetAtTime(1400 + sp * 60 - powder * 500, t, k)
    const carveG = onSnow * telemetry.carve * Math.min(1, sp / 15) * 0.22 * (1 - powder * 0.6)
    this.carve.gain.gain.setTargetAtTime(carveG, t, k)
    this.carve.filter.frequency.setTargetAtTime(3000 + sp * 80, t, k)
    // skid crunch with random amplitude modulation (scraping grains)
    this.skidMod += dt * 30
    const crunch = 0.6 + 0.4 * Math.sin(this.skidMod * (1 + Math.random() * 0.4))
    const skidG = onSnow * Math.max(telemetry.skid, telemetry.braking ? 0.4 * Math.min(1, sp / 6) : 0) * Math.min(1, sp / 5) * 0.55 * crunch
    this.skid.gain.gain.setTargetAtTime(skidG, t, 0.03)
    this.skid.filter.frequency.setTargetAtTime(700 + sp * 40 + powder * -250, t, k)

    // speed wind (in the ears)
    const speedWind = playing && !riding ? Math.min(1, (sp * sp) / 900) : 0
    this.wind.gain.gain.setTargetAtTime(speedWind * 0.55, t, 0.15)
    this.wind.filter.frequency.setTargetAtTime(250 + sp * 25, t, 0.15)
    this.whistle.gain.gain.setTargetAtTime(speedWind * 0.05 * (telemetry.tuck ? 0.5 : 1), t, 0.2)
    this.whistle.filter.frequency.setTargetAtTime(500 + sp * 22, t, 0.3)

    // weather ambience with gusts; louder high up
    this.gustT -= dt
    if (this.gustT <= 0) {
      this.gustT = 1.5 + Math.random() * 4
      this.gust = Math.random()
    }
    const w = atmosphere.weather
    const alt = Math.min(1, Math.max(0, (telemetry.altitude - 1300) / 1400))
    const ambG = (0.05 + w.wind * 0.22 + alt * 0.1) * (0.6 + 0.6 * this.gust)
    this.ambWind.gain.gain.setTargetAtTime(ambG, t, 1.2)
    this.ambWind.filter.frequency.setTargetAtTime(300 + this.gust * 500 + w.wind * 300, t, 1.5)
    // falling snow muffles the world
    this.ambLow.frequency.setTargetAtTime(8000 - w.snowfall * 5000 - Math.min(1, w.fogDensity * 300) * 2000, t, 1)

    // lift drive
    this.liftHum.gain.gain.setTargetAtTime(riding ? 0.05 : 0, t, 0.3)

    // birds on calm, bright days near the forest
    this.birdT -= dt
    if (this.birdT <= 0) {
      this.birdT = 3 + Math.random() * 9
      if (playing && atmosphere.daylight > 0.6 && w.snowfall < 0.2 && telemetry.forest > 0.15 && telemetry.altitude < 2100) this.bird()
    }
  }

  private onEvent(e: GameEvent) {
    switch (e.type) {
      case 'land':
        this.thump(Math.min(1, e.impact / 8))
        break
      case 'fall':
        this.thump(1)
        this.burst(0.5, 600, 0.6)
        break
      case 'collide':
        this.thump(Math.min(1, e.speed / 6))
        this.burst(Math.min(0.4, e.speed / 15), 1200, 0.25)
        break
      case 'jump':
        this.burst(0.08, 2500, 0.12)
        break
      case 'towerPass':
        this.clatter()
        break
      case 'liftBoard':
      case 'liftExit':
        this.clatter()
        break
      default:
        break
    }
  }

  private thump(s: number) {
    const ctx = this.ctx!
    const t = ctx.currentTime
    const o = ctx.createOscillator()
    o.frequency.setValueAtTime(110, t)
    o.frequency.exponentialRampToValueAtTime(40, t + 0.25)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(0.5 * s + 0.02, t + 0.01)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35)
    o.connect(g).connect(this.sfx)
    o.start(t)
    o.stop(t + 0.4)
    this.burst(0.25 * s, 900, 0.3)
  }

  private burst(gain: number, freq: number, dur: number) {
    const ctx = this.ctx!
    const t = ctx.currentTime
    const src = ctx.createBufferSource()
    src.buffer = this.white
    const f = ctx.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.value = freq
    const g = ctx.createGain()
    g.gain.setValueAtTime(gain, t)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    src.connect(f).connect(g).connect(this.sfx)
    src.start(t, Math.random() * 3)
    src.stop(t + dur + 0.05)
  }

  private clatter() {
    const ctx = this.ctx!
    const t = ctx.currentTime
    for (let i = 0; i < 3; i++) {
      const tt = t + i * 0.09
      for (const f of [420, 1130, 2380]) {
        const o = ctx.createOscillator()
        o.type = 'triangle'
        o.frequency.value = f * (0.97 + Math.random() * 0.06)
        const g = ctx.createGain()
        g.gain.setValueAtTime(0.0001, tt)
        g.gain.exponentialRampToValueAtTime(0.05, tt + 0.005)
        g.gain.exponentialRampToValueAtTime(0.0001, tt + 0.22)
        o.connect(g).connect(this.sfx)
        o.start(tt)
        o.stop(tt + 0.25)
      }
    }
  }

  private bird() {
    const ctx = this.ctx!
    let t = ctx.currentTime + 0.05
    const base = 2600 + Math.random() * 1800
    const notes = 2 + Math.floor(Math.random() * 4)
    const pan = ctx.createStereoPanner()
    pan.pan.value = Math.random() * 1.6 - 0.8
    pan.connect(this.amb)
    for (let i = 0; i < notes; i++) {
      const o = ctx.createOscillator()
      o.type = 'sine'
      o.frequency.setValueAtTime(base, t)
      o.frequency.exponentialRampToValueAtTime(base * (1.2 + Math.random() * 0.5), t + 0.07)
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(0.025, t + 0.01)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1)
      o.connect(g).connect(pan)
      o.start(t)
      o.stop(t + 0.12)
      t += 0.12 + Math.random() * 0.08
    }
  }

  uiHover() {
    if (!this.ctx) return
    this.tone(1500, 0.025, 0.03)
  }

  uiClick() {
    if (!this.ctx) return
    this.tone(880, 0.06, 0.05)
    setTimeout(() => this.tone(1320, 0.05, 0.04), 45)
  }

  private tone(f: number, dur: number, vol: number) {
    const ctx = this.ctx!
    const t = ctx.currentTime
    const o = ctx.createOscillator()
    o.type = 'sine'
    o.frequency.value = f
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(vol, t + 0.005)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    o.connect(g).connect(this.master)
    o.start(t)
    o.stop(t + dur + 0.02)
  }
}

export const audio = new AudioEngine()
