/**
 * Everything inside the R3F canvas. Systems are independent components that communicate through
 * the world singleton, runtime objects (focus/telemetry/events) and the zustand store.
 */
import { useEffect } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { WorldClock, Sky, EnvironmentMap, Lighting } from '../environment/Environment'
import { DistantMountains } from '../environment/DistantMountains'
import { Terrain } from '../world/Terrain'
import { Features } from '../world/FeatureProps'
import { PisteFurniture } from '../world/PisteFurniture'
import { FarTerrain } from '../world/FarTerrain'
import { Forest } from '../world/Forest'
import { Rocks } from '../world/Rocks'
import { Village } from '../village/Village'
import { Lifts } from '../lifts/Lifts'
import { RaceCourses, RaceDriver } from '../race/RaceCourses'
import { GhostSkier } from '../race/GhostSkier'
import { NpcSkiers } from '../npc/NpcSkiers'
import { Player } from '../player/Player'
import { CameraRig } from '../camera/CameraRig'
import { SkiTracks } from '../effects/SkiTracks'
import { SnowSpray } from '../effects/SnowSpray'
import { Snowfall } from '../effects/Snowfall'
import { PostFX } from './PostFX'
import { audio } from '../audio/AudioEngine'
import { useGame, QUALITY_PRESETS } from '../game/store'
import { telemetry, focus } from '../game/runtime'
import { playerState } from '../player/Player'
import { race } from '../race/raceRuntime'
import { ghost } from '../race/ghost'

function AudioDriver() {
  useFrame((_, delta) => {
    audio.update(Math.min(0.1, delta), useGame.getState().phase === 'playing')
  })
  return null
}

/** dev-only handle for automated tests / debugging in the console */
function DebugHandle() {
  const state = useThree()
  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { __game: unknown }).__game = { state, telemetry, focus, playerState, store: useGame, race, ghost }
  }, [state])
  return null
}

function QualitySync() {
  const quality = useGame((s) => s.settings.quality)
  const setDpr = useThree((s) => s.setDpr)
  useEffect(() => {
    setDpr(Math.min(window.devicePixelRatio || 1, 2) * QUALITY_PRESETS[quality].dpr)
  }, [quality, setDpr])
  return null
}

export function GameScene() {
  return (
    <>
      <QualitySync />
      <DebugHandle />
      <WorldClock />
      <Sky />
      <EnvironmentMap />
      <Lighting />
      <Terrain />
      <Features />
      <PisteFurniture />
      <FarTerrain />
      <DistantMountains />
      <Forest />
      <Rocks />
      <Village />
      <Lifts />
      <RaceCourses />
      <RaceDriver />
      <GhostSkier />
      <SkiTracks />
      <Player />
      <NpcSkiers />
      <SnowSpray />
      <Snowfall />
      <CameraRig />
      <AudioDriver />
      <PostFX />
    </>
  )
}
