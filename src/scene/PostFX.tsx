/**
 * Post-processing chain: ambient occlusion, bloom, ACES tone mapping (exposure comes from
 * renderer.toneMappingExposure, driven by the atmosphere), subtle vignette and SMAA.
 */
import { EffectComposer, N8AO, Bloom, ToneMapping, SMAA, Vignette } from '@react-three/postprocessing'
import { ToneMappingMode } from 'postprocessing'
import { HalfFloatType } from 'three'
import { useGame } from '../game/store'

export function PostFX() {
  const ao = useGame((s) => s.settings.ambientOcclusion)
  const bloom = useGame((s) => s.settings.bloom)
  const quality = useGame((s) => s.settings.quality)
  const aoQuality = quality === 'ultra' ? 'high' : quality === 'high' ? 'medium' : 'performance'
  return (
    <EffectComposer multisampling={0} frameBufferType={HalfFloatType} enableNormalPass={false}>
      <>
        {ao && quality !== 'low' && (
          <N8AO aoRadius={2.2} distanceFalloff={1.2} intensity={2.4} quality={aoQuality} halfRes={quality !== 'ultra'} color="#1c2430" />
        )}
        {bloom && <Bloom mipmapBlur intensity={0.32} luminanceThreshold={1.05} luminanceSmoothing={0.25} radius={0.7} />}
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        <Vignette offset={0.32} darkness={0.42} />
        <SMAA />
      </>
    </EffectComposer>
  )
}
