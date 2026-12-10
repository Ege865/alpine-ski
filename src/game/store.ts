/**
 * Reactive game state (UI-facing). Per-frame simulation data lives in `telemetry` / runtime objects
 * instead, so React only re-renders on meaningful changes.
 */
import { create } from 'zustand'

export type Phase = 'loading' | 'menu' | 'playing' | 'paused'
export type WeatherType = 'clear' | 'cloudy' | 'snow' | 'fog'
export type Quality = 'low' | 'medium' | 'high' | 'ultra'
export type CameraMode = 'third' | 'first'
export type MenuScreen = 'main' | 'settings' | 'about' | 'controls'

export interface Settings {
  quality: Quality
  shadows: boolean
  ambientOcclusion: boolean
  bloom: boolean
  fov: number
  masterVolume: number
  sfxVolume: number
  ambienceVolume: number
  mouseSensitivity: number
  dynamicTime: boolean
  dynamicWeather: boolean
  showFps: boolean
  minimapRotate: boolean
}

export interface Notice {
  id: number
  title: string
  text: string
  kind: 'discovery' | 'info' | 'warning'
}

const SETTINGS_KEY = 'alpenglow.settings.v1'

function loadSettings(): Settings {
  const defaults: Settings = {
    quality: 'high',
    shadows: true,
    ambientOcclusion: true,
    bloom: true,
    fov: 62,
    masterVolume: 0.8,
    sfxVolume: 0.9,
    ambienceVolume: 0.7,
    mouseSensitivity: 1,
    dynamicTime: true,
    dynamicWeather: false,
    showFps: false,
    minimapRotate: true,
  }
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (raw) return { ...defaults, ...JSON.parse(raw) }
  } catch {
    /* ignore */
  }
  return defaults
}

interface GameState {
  phase: Phase
  menuScreen: MenuScreen
  pauseScreen: 'main' | 'settings' | 'controls'
  loadProgress: number
  loadLabel: string
  settings: Settings
  weather: WeatherType
  timeOfDay: number // hours 0..24
  cameraMode: CameraMode
  mapOpen: boolean
  discovered: string[]
  notices: Notice[]
  sessionId: number

  setPhase: (p: Phase) => void
  setMenuScreen: (s: MenuScreen) => void
  setPauseScreen: (s: 'main' | 'settings' | 'controls') => void
  setLoad: (p: number, label: string) => void
  updateSettings: (s: Partial<Settings>) => void
  setWeather: (w: WeatherType) => void
  setTimeOfDay: (t: number) => void
  toggleCamera: () => void
  setMapOpen: (v: boolean) => void
  discover: (id: string) => boolean
  notify: (n: Omit<Notice, 'id'>) => void
  dismissNotice: (id: number) => void
  newSession: () => void
}

let noticeId = 1

export const useGame = create<GameState>((set, get) => ({
  phase: 'loading',
  menuScreen: 'main',
  pauseScreen: 'main',
  loadProgress: 0,
  loadLabel: 'Başlatılıyor',
  settings: loadSettings(),
  weather: 'clear',
  timeOfDay: 10.5,
  cameraMode: 'third',
  mapOpen: false,
  discovered: [],
  notices: [],
  sessionId: 0,

  setPhase: (phase) => set({ phase, pauseScreen: 'main' }),
  setMenuScreen: (menuScreen) => set({ menuScreen }),
  setPauseScreen: (pauseScreen) => set({ pauseScreen }),
  setLoad: (loadProgress, loadLabel) => set({ loadProgress, loadLabel }),
  updateSettings: (s) => {
    const settings = { ...get().settings, ...s }
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
    } catch {
      /* ignore */
    }
    set({ settings })
  },
  setWeather: (weather) => set({ weather }),
  setTimeOfDay: (timeOfDay) => set({ timeOfDay: ((timeOfDay % 24) + 24) % 24 }),
  toggleCamera: () => set({ cameraMode: get().cameraMode === 'third' ? 'first' : 'third' }),
  setMapOpen: (mapOpen) => set({ mapOpen }),
  discover: (id) => {
    if (get().discovered.includes(id)) return false
    set({ discovered: [...get().discovered, id] })
    return true
  },
  notify: (n) => {
    const id = noticeId++
    set({ notices: [...get().notices.slice(-3), { ...n, id }] })
    setTimeout(() => get().dismissNotice(id), 5200)
  },
  dismissNotice: (id) => set({ notices: get().notices.filter((n) => n.id !== id) }),
  newSession: () => set({ sessionId: get().sessionId + 1, discovered: [], mapOpen: false }),
}))

export const QUALITY_PRESETS: Record<Quality, { dpr: number; shadowMap: number; treeHiDist: number; treeFarDist: number; terrainDetail: number; snowflakes: number }> = {
  low: { dpr: 0.75, shadowMap: 1024, treeHiDist: 110, treeFarDist: 650, terrainDetail: 1.1, snowflakes: 5000 },
  medium: { dpr: 1, shadowMap: 2048, treeHiDist: 170, treeFarDist: 900, terrainDetail: 1.45, snowflakes: 9000 },
  high: { dpr: 1, shadowMap: 2048, treeHiDist: 240, treeFarDist: 1150, terrainDetail: 1.85, snowflakes: 14000 },
  ultra: { dpr: 1.5, shadowMap: 4096, treeHiDist: 320, treeFarDist: 1400, terrainDetail: 2.3, snowflakes: 20000 },
}
