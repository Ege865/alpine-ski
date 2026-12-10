/**
 * Snow spray particles kicked up by the skis (carving rooster tails, skid/hockey-stop sprays,
 * powder plumes, landing and crash bursts). CPU simulated pool rendered as lit soft sprites.
 */
import { useEffect, useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { atmosphere } from '../environment/atmosphere'

const MAX = 5000

interface Emitter {
  pos: THREE.Vector3
  vel: THREE.Vector3
  spread: number
  size: number
  life: number
}

const queue: Emitter[] = []
/** request `count` particles around a point */
export function emitSnow(count: number, pos: THREE.Vector3, vel: THREE.Vector3, spread = 1, size = 0.25, life = 1) {
  for (let i = 0; i < count; i++) queue.push({ pos: pos.clone(), vel: vel.clone(), spread, size, life })
}

export function SnowSpray() {
  const { gl } = useThree()
  const { geo, mat, sim } = useMemo(() => {
    const geo = new THREE.BufferGeometry()
    const pos = new Float32Array(MAX * 3)
    const size = new Float32Array(MAX)
    const alpha = new Float32Array(MAX)
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage))
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage))
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage))
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6)
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uScale: { value: 800 },
        uSun: { value: new THREE.Color() },
        uAmb: { value: new THREE.Color() },
        uFogColor: { value: new THREE.Color() },
        uFogDensity: { value: 0 },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        uniform float uScale;
        varying float vAlpha;
        varying float vFog;
        uniform float uFogDensity;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uScale / max(0.1, -mv.z);
          vAlpha = aAlpha;
          float d = -mv.z;
          vFog = 1.0 - exp(-uFogDensity * uFogDensity * d * d);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun;
        uniform vec3 uAmb;
        uniform vec3 uFogColor;
        varying float vAlpha;
        varying float vFog;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float r = length(c);
          if (r > 0.5) discard;
          float soft = smoothstep(0.5, 0.0, r);
          // fake spherical lighting: brighter on the top-left of each puff
          float lit = 0.75 + 0.25 * clamp(-c.y * 2.0 - c.x * 0.5, -1.0, 1.0);
          vec3 col = (uAmb + uSun * lit) * vec3(0.96, 0.98, 1.0);
          col = mix(col, uFogColor, vFog);
          gl_FragColor = vec4(col, soft * vAlpha * 0.85);
        }`,
    })
    const sim = {
      pos, size, alpha,
      vel: new Float32Array(MAX * 3),
      life: new Float32Array(MAX),
      maxLife: new Float32Array(MAX),
      baseSize: new Float32Array(MAX),
      next: 0,
    }
    return { geo, mat, sim }
  }, [])

  useEffect(() => () => {
    geo.dispose()
    mat.dispose()
  }, [geo, mat])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05)
    mat.uniforms.uScale.value = (gl.domElement.height / 2) / Math.tan(((state.camera as THREE.PerspectiveCamera).fov * Math.PI) / 360)
    mat.uniforms.uSun.value.copy(atmosphere.sunColor).multiplyScalar(Math.min(1.3, atmosphere.lightIntensity * 0.35))
    mat.uniforms.uAmb.value.copy(atmosphere.hemiSky).multiplyScalar(0.35 + 0.4 * atmosphere.hemiIntensity)
    const fog = state.scene.fog as THREE.FogExp2 | null
    if (fog) {
      mat.uniforms.uFogColor.value.copy(fog.color)
      mat.uniforms.uFogDensity.value = fog.density
    }
    // spawn
    while (queue.length) {
      const e = queue.pop()!
      const i = sim.next
      sim.next = (sim.next + 1) % MAX
      sim.pos[i * 3] = e.pos.x + (Math.random() - 0.5) * 0.2
      sim.pos[i * 3 + 1] = e.pos.y + Math.random() * 0.1
      sim.pos[i * 3 + 2] = e.pos.z + (Math.random() - 0.5) * 0.2
      sim.vel[i * 3] = e.vel.x + (Math.random() - 0.5) * e.spread
      sim.vel[i * 3 + 1] = e.vel.y + Math.random() * e.spread * 0.8
      sim.vel[i * 3 + 2] = e.vel.z + (Math.random() - 0.5) * e.spread
      sim.maxLife[i] = e.life * (0.6 + Math.random() * 0.7)
      sim.life[i] = sim.maxLife[i]
      sim.baseSize[i] = e.size * (0.6 + Math.random() * 0.8)
    }
    // integrate
    const drag = Math.exp(-dt * 2.2)
    const wind = atmosphere.weather.wind
    for (let i = 0; i < MAX; i++) {
      if (sim.life[i] <= 0) {
        if (sim.alpha[i] !== 0) sim.alpha[i] = 0
        continue
      }
      sim.life[i] -= dt
      const k = i * 3
      sim.vel[k] = sim.vel[k] * drag + atmosphere.windDir.x * wind * dt * 2
      sim.vel[k + 1] = sim.vel[k + 1] * drag - 6.5 * dt
      sim.vel[k + 2] = sim.vel[k + 2] * drag + atmosphere.windDir.y * wind * dt * 2
      sim.pos[k] += sim.vel[k] * dt
      sim.pos[k + 1] += sim.vel[k + 1] * dt
      sim.pos[k + 2] += sim.vel[k + 2] * dt
      const t = 1 - sim.life[i] / sim.maxLife[i]
      sim.size[i] = sim.baseSize[i] * (0.5 + t * 1.8)
      sim.alpha[i] = Math.sin(Math.min(1, t * 4) * Math.PI * 0.5) * (1 - t) * (1 - t)
    }
    geo.getAttribute('position').needsUpdate = true
    geo.getAttribute('aSize').needsUpdate = true
    geo.getAttribute('aAlpha').needsUpdate = true
  })

  return <points geometry={geo} material={mat} frustumCulled={false} renderOrder={3} />
}
