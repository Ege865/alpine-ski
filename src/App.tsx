import { useEffect, useState } from 'react'
import { Canvas } from '@react-three/fiber'
import * as THREE from 'three'
import { GameScene } from './scene/GameScene'
import { HUD } from './ui/HUD'
import { BigMap } from './ui/BigMap'
import { LoadingScreen, MainMenu, PauseMenu } from './ui/Menus'
import { useGame, QUALITY_PRESETS } from './game/store'
import { loadWorld } from './world/loadWorld'
import { preloadPolyHaven } from './assets/polyhaven'
import { liftRuntime } from './lifts/liftRuntime'
import { input } from './game/input'
import { audio } from './audio/AudioEngine'

export default function App() {
  const phase = useGame((s) => s.phase)
  const mapOpen = useGame((s) => s.mapOpen)
  const [ready, setReady] = useState(false)

  // world generation (web worker) → lifts → menu
  useEffect(() => {
    let alive = true
    input.attach()
    const g = useGame.getState()
    // real CC0 textures / scanned rocks load in parallel with world generation
    let worldP = 0, assetsP = 0, label = 'Dünya oluşturuluyor'
    const report = () => g.setLoad((worldP * 0.75 + assetsP * 0.25) * 0.94, label)
    const assets = preloadPolyHaven((p) => {
      assetsP = p
      report()
    })
    Promise.all([
      loadWorld((p, l) => {
        worldP = p
        label = l
        report()
      }),
      assets,
    ])
      .then(([world]) => {
        if (!alive) return
        g.setLoad(0.95, 'Asansörler kuruluyor')
        liftRuntime.init(world)
        g.setLoad(1, 'Hazır')
        setReady(true)
        // give the first frames (shader compile) a moment behind the loading screen
        setTimeout(() => useGame.getState().setPhase('menu'), 900)
      })
      .catch((e) => {
        console.error(e)
        g.setLoad(0, 'Dünya oluşturulamadı: ' + String(e?.message ?? e))
      })
    return () => {
      alive = false
    }
  }, [])

  // ESC: pause / resume / close panels
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Escape' && e.code !== 'KeyP') return
      const g = useGame.getState()
      if (g.phase === 'playing') {
        if (g.mapOpen && e.code === 'Escape') g.setMapOpen(false)
        else g.setPhase('paused')
      } else if (g.phase === 'paused') {
        if (g.pauseScreen !== 'main') g.setPauseScreen('main')
        else {
          input.flush()
          g.setPhase('playing')
        }
      } else if (g.phase === 'menu' && e.code === 'Escape') {
        g.setMenuScreen('main')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // audio volumes follow settings
  useEffect(() => {
    const apply = () => {
      const s = useGame.getState().settings
      audio.setVolumes(s.masterVolume, s.sfxVolume, s.ambienceVolume)
    }
    apply()
    return useGame.subscribe((s, p) => {
      if (s.settings !== p.settings) apply()
    })
  }, [])

  const settings = useGame.getState().settings
  return (
    <div className="app">
      {ready && (
        <Canvas
          shadows
          dpr={Math.min(window.devicePixelRatio || 1, 2) * QUALITY_PRESETS[settings.quality].dpr}
          gl={{ antialias: false, powerPreference: 'high-performance', stencil: false }}
          camera={{ fov: settings.fov, near: 0.2, far: 32000, position: [0, 1600, 1500] }}
          onCreated={({ gl }) => {
            gl.toneMapping = THREE.ACESFilmicToneMapping
            gl.outputColorSpace = THREE.SRGBColorSpace
          }}
        >
          <GameScene />
        </Canvas>
      )}
      <div className="ui-layer">
        {phase === 'playing' && <HUD />}
        {phase === 'playing' && mapOpen && <BigMap />}
        {phase === 'menu' && <MainMenu />}
        {phase === 'paused' && <PauseMenu />}
      </div>
      <LoadingScreen />
    </div>
  )
}
