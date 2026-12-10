/**
 * Atmosphere & weather model. Converts time-of-day + weather type into smoothly interpolated
 * lighting/sky/fog parameters, shared by sky, lights, materials, particles and audio.
 */
import * as THREE from 'three'
import type { WeatherType } from '../game/store'

export interface WeatherParams {
  cloudCover: number
  overcast: number
  fogDensity: number
  snowfall: number
  wind: number
}

export const WEATHER_PRESETS: Record<WeatherType, WeatherParams> = {
  clear: { cloudCover: 0.18, overcast: 0, fogDensity: 0.000055, snowfall: 0, wind: 0.25 },
  cloudy: { cloudCover: 0.72, overcast: 0.5, fogDensity: 0.00011, snowfall: 0, wind: 0.5 },
  snow: { cloudCover: 0.95, overcast: 0.88, fogDensity: 0.0011, snowfall: 1, wind: 0.65 },
  fog: { cloudCover: 0.55, overcast: 0.72, fogDensity: 0.0042, snowfall: 0.06, wind: 0.12 },
}

export const WEATHER_LABELS: Record<WeatherType, string> = {
  clear: 'Açık',
  cloudy: 'Bulutlu',
  snow: 'Kar yağışlı',
  fog: 'Sisli',
}

const c = (r: number, g: number, b: number) => new THREE.Color(r, g, b)

class Atmosphere {
  time = 10.5
  weather: WeatherParams = { ...WEATHER_PRESETS.clear }
  target: WeatherParams = { ...WEATHER_PRESETS.clear }
  sunDir = new THREE.Vector3(0.4, 0.6, 0.3).normalize()
  /** direction of the main light (sun by day, moon by night) */
  lightDir = new THREE.Vector3()
  sunColor = new THREE.Color()
  lightIntensity = 3
  skyZenith = new THREE.Color()
  skyHorizon = new THREE.Color()
  fogColor = new THREE.Color()
  hemiSky = new THREE.Color()
  hemiGround = new THREE.Color()
  hemiIntensity = 1
  daylight = 1
  night = 0
  windDir = new THREE.Vector2(0.8, 0.3).normalize()
  exposure = 1
  /** increments when the environment map should be regenerated */
  envVersion = 0
  private lastEnvKey = ''

  setTarget(w: WeatherType) {
    this.target = { ...WEATHER_PRESETS[w] }
  }

  snapToTarget() {
    this.weather = { ...this.target }
  }

  update(dt: number, timeOfDay: number) {
    this.time = timeOfDay
    const k = 1 - Math.exp(-dt * 0.35)
    const w = this.weather
    const t = this.target
    w.cloudCover += (t.cloudCover - w.cloudCover) * k
    w.overcast += (t.overcast - w.overcast) * k
    w.fogDensity += (t.fogDensity - w.fogDensity) * k
    w.snowfall += (t.snowfall - w.snowfall) * k
    w.wind += (t.wind - w.wind) * k

    // sun position: rises in the east (+x), sets west, peaks south (+z is the valley/south)
    const dayAngle = ((timeOfDay - 6) / 12) * Math.PI // 0 at 6:00, PI at 18:00
    const elev = Math.sin(dayAngle) * 0.92 - 0.06
    const az = dayAngle
    this.sunDir.set(Math.cos(az) * Math.cos(Math.asin(Math.max(-1, Math.min(1, elev)))), elev, 0.55).normalize()

    const sunH = this.sunDir.y
    const day = smooth(-0.08, 0.22, sunH)
    const golden = (1 - smooth(0.05, 0.35, sunH)) * smooth(-0.1, 0.02, sunH)
    this.daylight = day
    this.night = 1 - smooth(-0.18, 0.02, sunH)
    const oc = w.overcast

    // sky colours
    const zenithDay = c(0.17, 0.37, 0.78), horizonDay = c(0.64, 0.79, 0.95)
    const zenithGold = c(0.2, 0.25, 0.5), horizonGold = c(1.0, 0.58, 0.32)
    const zenithNight = c(0.008, 0.014, 0.04), horizonNight = c(0.035, 0.05, 0.1)
    const grey = c(0.6, 0.64, 0.7)

    this.skyZenith.copy(zenithNight).lerp(zenithDay, day).lerp(zenithGold, golden * 0.6)
    this.skyHorizon.copy(horizonNight).lerp(horizonDay, day).lerp(horizonGold, golden * 0.85)
    const greyLit = grey.clone().multiplyScalar(0.08 + 0.92 * day)
    this.skyZenith.lerp(greyLit, oc * 0.85)
    this.skyHorizon.lerp(greyLit.clone().multiplyScalar(1.05), oc * 0.9)

    // fog colour blends towards the horizon colour
    this.fogColor.copy(this.skyHorizon).lerp(c(0.82, 0.85, 0.9).multiplyScalar(0.1 + 0.9 * day), Math.min(1, w.fogDensity * 300))

    // main light: sun or moon
    if (sunH > -0.04) {
      this.lightDir.copy(this.sunDir)
      const warm = c(1.0, 0.55, 0.3), white = c(1.0, 0.96, 0.9)
      this.sunColor.copy(warm).lerp(white, smooth(0.0, 0.4, sunH))
      this.lightIntensity = (0.35 + 2.75 * smooth(-0.04, 0.3, sunH)) * (1 - oc * 0.82)
    } else {
      // moon opposite-ish, dim blue
      this.lightDir.set(-this.sunDir.x * 0.6, 0.55, -0.4).normalize()
      this.sunColor.set(0.55, 0.65, 0.95)
      this.lightIntensity = 0.22 * (1 - oc * 0.8)
    }
    // skylight: shadowed snow at altitude is bright and distinctly blue
    this.hemiSky.copy(this.skyZenith).lerp(this.skyHorizon, 0.3)
    this.hemiGround.copy(this.sunColor).multiplyScalar(0.35 + 0.15 * day).lerp(c(0.75, 0.78, 0.82), oc)
    this.hemiIntensity = 0.22 + 1.45 * day + oc * 0.35 * day
    // ACES in three.js multiplies by 1/0.6 internally; ~0.62 keeps sunlit snow just below white
    this.exposure = 0.64 + this.night * 0.25 + oc * 0.06

    // regenerate environment map when lighting changed noticeably
    const key = [Math.round(timeOfDay * 4), Math.round(oc * 6), Math.round(w.fogDensity * 4000)].join(':')
    if (key !== this.lastEnvKey) {
      this.lastEnvKey = key
      this.envVersion++
    }
  }
}

function smooth(e0: number, e1: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

export const atmosphere = new Atmosphere()
