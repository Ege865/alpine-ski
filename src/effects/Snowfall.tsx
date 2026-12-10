/**
 * GPU snowfall: flakes live in a wrapping box around the camera and are animated entirely in the
 * vertex shader (fall speed, wind drift, flutter). Count, size and streaking follow the weather.
 */
import { useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { atmosphere } from '../environment/atmosphere'
import { useGame, QUALITY_PRESETS } from '../game/store'

const BOX = 70

export function Snowfall() {
  const quality = useGame((s) => s.settings.quality)
  const max = QUALITY_PRESETS.ultra.snowflakes
  const { geo, mat } = useMemo(() => {
    const geo = new THREE.BufferGeometry()
    const base = new Float32Array(max * 3)
    const rnd = new Float32Array(max)
    for (let i = 0; i < max; i++) {
      base[i * 3] = Math.random()
      base[i * 3 + 1] = Math.random()
      base[i * 3 + 2] = Math.random()
      rnd[i] = Math.random()
    }
    geo.setAttribute('position', new THREE.BufferAttribute(base, 3))
    geo.setAttribute('aRnd', new THREE.BufferAttribute(rnd, 1))
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6)
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uCam: { value: new THREE.Vector3() },
        uWind: { value: new THREE.Vector3() },
        uBox: { value: BOX },
        uScale: { value: 800 },
        uColor: { value: new THREE.Color() },
        uIntensity: { value: 0 },
        uFall: { value: 1.3 },
      },
      vertexShader: /* glsl */ `
        attribute float aRnd;
        uniform float uTime;
        uniform vec3 uCam;
        uniform vec3 uWind;
        uniform float uBox;
        uniform float uScale;
        uniform float uIntensity;
        uniform float uFall;
        varying float vAlpha;
        void main() {
          // hide flakes beyond the current intensity
          float on = step(aRnd, uIntensity);
          float speed = uFall * (0.7 + aRnd * 0.6);
          vec3 drift = vec3(uWind.x, -speed, uWind.z) * uTime;
          drift.x += sin(uTime * (0.8 + aRnd) + aRnd * 40.0) * 0.6;
          drift.z += cos(uTime * (0.7 + aRnd) + aRnd * 17.0) * 0.6;
          vec3 p = position * uBox + drift;
          // wrap inside a box centred on the camera
          p = mod(p - uCam + uBox * 0.5, uBox) - uBox * 0.5 + uCam;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float d = -mv.z;
          // flakes are drawn slightly larger than life (no motion blur), never thinner than ~1.6 px
          gl_PointSize = on * max(1.6, (0.05 + aRnd * 0.06) * uScale / max(0.2, d));
          vAlpha = on * smoothstep(uBox * 0.5, uBox * 0.25, d) * smoothstep(0.3, 1.5, d);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          float r = length(gl_PointCoord - 0.5);
          if (r > 0.5) discard;
          gl_FragColor = vec4(uColor, smoothstep(0.5, 0.1, r) * vAlpha * 0.9);
        }`,
    })
    return { geo, mat }
  }, [max])

  useFrame((state, delta) => {
    const u = mat.uniforms
    u.uTime.value += Math.min(delta, 0.05)
    u.uCam.value.copy(state.camera.position)
    const w = atmosphere.weather
    const windSpeed = 1 + w.wind * 6
    u.uWind.value.set(atmosphere.windDir.x * windSpeed, 0, atmosphere.windDir.y * windSpeed)
    const density = QUALITY_PRESETS[quality].snowflakes / max
    u.uIntensity.value = Math.min(1, w.snowfall) * density
    u.uFall.value = 1.1 + w.wind * 0.8
    const h = state.gl.domElement.height
    u.uScale.value = h / 2 / Math.tan(((state.camera as THREE.PerspectiveCamera).fov * Math.PI) / 360)
    u.uColor.value.copy(atmosphere.hemiSky).multiplyScalar(0.7).add(_white.copy(atmosphere.sunColor).multiplyScalar(0.25 + atmosphere.daylight * 0.55)).addScalar(0.45 * atmosphere.daylight)
  })

  return <points geometry={geo} material={mat} frustumCulled={false} renderOrder={4} />
}

const _white = new THREE.Color()
