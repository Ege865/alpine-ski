/**
 * Sky dome (procedural atmosphere, sun disk, clouds, stars), sun/moon directional light with a
 * player-following stabilised shadow frustum, hemisphere fill, exponential fog, a PMREM
 * environment map regenerated from the sky when lighting changes, and the time/weather clock.
 */
import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { atmosphere } from './atmosphere'
import { focus } from '../game/runtime'
import { useGame, QUALITY_PRESETS, type WeatherType } from '../game/store'

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww;
  }`

const SKY_FRAG = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uSunColor;
  uniform vec3 uFogColor;
  uniform vec3 uGround;
  uniform float uCloudCover;
  uniform float uOvercast;
  uniform float uFogAmt;
  uniform float uNight;
  uniform float uTime;
  uniform float uSunVisible;
  varying vec3 vDir;
  float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
  float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash2(i), hash2(i + vec2(1, 0)), u.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 6; i++) { s += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
    return s;
  }
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    float hc = max(h, 0.0);
    vec3 sky = mix(uHorizon, uZenith, pow(hc, 0.5));
    sky += uHorizon * 0.12 * exp(-hc * 14.0);
    float mu = dot(d, uSunDir);
    float sunUp = smoothstep(-0.2, 0.04, uSunDir.y);
    float clear = 1.0 - uOvercast;
    sky += uSunColor * (pow(max(mu, 0.0), 5.0) * 0.22 + pow(max(mu, 0.0), 48.0) * 0.5) * sunUp * (0.35 + 0.65 * clear);
    float disk = smoothstep(0.99962, 0.9998, mu) * uSunVisible;
    sky += uSunColor * disk * 30.0 * sunUp * clear * clear;

    if (uNight > 0.01 && h > 0.0) {
      vec3 c = floor(d * 380.0);
      float r = hash(c);
      float star = step(0.9982, r) * smoothstep(0.0, 0.25, h);
      sky += vec3(0.85, 0.9, 1.0) * star * uNight * clear * (0.55 + 0.45 * sin(uTime * 2.0 + r * 300.0));
      // milky band
      sky += vec3(0.04, 0.05, 0.08) * uNight * clear * smoothstep(0.35, 0.0, abs(dot(d, normalize(vec3(0.4, 0.5, -0.7))))) * fbm(d.xz * 6.0);
    }

    if (h > 0.0) {
      vec2 uv = d.xz / (h + 0.1) * 0.8 + vec2(uTime * 0.0035, uTime * 0.0012);
      float n = fbm(uv * 1.3);
      float n2 = fbm(uv * 3.1 + 5.0);
      float cov = mix(0.66, 0.2, uCloudCover);
      float cl = smoothstep(cov, cov + 0.22, n * 0.8 + n2 * 0.25);
      float dens = smoothstep(cov, cov + 0.55, n);
      vec3 litCol = mix(uHorizon, vec3(1.0), 0.55) * (0.25 + 0.75 * sunUp);
      vec3 cloudCol = mix(litCol, litCol * vec3(0.55, 0.58, 0.64), dens);
      cloudCol += uSunColor * pow(max(mu, 0.0), 10.0) * 0.8 * sunUp * (1.0 - dens * 0.6);
      cloudCol = mix(cloudCol, uZenith * 0.9 + uHorizon * 0.2, 0.5 * uOvercast);
      float fade = smoothstep(0.0, 0.2, h);
      sky = mix(sky, cloudCol, cl * fade * 0.97);
    }
    if (h < 0.0) sky = mix(sky, uGround, smoothstep(0.0, -0.2, h));
    sky = mix(sky, uFogColor, uFogAmt * (1.0 - smoothstep(-0.05, 0.4, h)));
    gl_FragColor = vec4(sky, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`

function createSkyMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: new THREE.Vector3() },
      uZenith: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uSunColor: { value: new THREE.Color() },
      uFogColor: { value: new THREE.Color() },
      uGround: { value: new THREE.Color() },
      uCloudCover: { value: 0 },
      uOvercast: { value: 0 },
      uFogAmt: { value: 0 },
      uNight: { value: 0 },
      uTime: { value: 0 },
      uSunVisible: { value: 1 },
    },
  })
}

function syncSky(mat: THREE.ShaderMaterial, time: number) {
  const u = mat.uniforms
  u.uSunDir.value.copy(atmosphere.sunDir)
  u.uZenith.value.copy(atmosphere.skyZenith)
  u.uHorizon.value.copy(atmosphere.skyHorizon)
  u.uSunColor.value.copy(atmosphere.sunColor).multiplyScalar(atmosphere.sunDir.y > -0.05 ? 1 : 0)
  u.uFogColor.value.copy(atmosphere.fogColor)
  u.uGround.value.setRGB(0.55, 0.58, 0.62).multiplyScalar(0.12 + 0.88 * atmosphere.daylight)
  u.uCloudCover.value = atmosphere.weather.cloudCover
  u.uOvercast.value = atmosphere.weather.overcast
  u.uFogAmt.value = Math.min(1, atmosphere.weather.fogDensity * 450)
  u.uNight.value = atmosphere.night
  u.uTime.value = time
}

export function Sky() {
  const mat = useMemo(createSkyMaterial, [])
  const mesh = useRef<THREE.Mesh>(null)
  useFrame((state) => {
    syncSky(mat, state.clock.elapsedTime)
    mesh.current?.position.copy(state.camera.position)
  })
  return (
    <mesh ref={mesh} material={mat} renderOrder={-100} frustumCulled={false}>
      <sphereGeometry args={[1000, 48, 24]} />
    </mesh>
  )
}

/** Regenerates scene.environment from the sky when lighting changes. */
export function EnvironmentMap() {
  const { gl, scene } = useThree()
  const st = useMemo(() => {
    const pmrem = new THREE.PMREMGenerator(gl)
    const envScene = new THREE.Scene()
    const mat = createSkyMaterial()
    mat.uniforms.uSunVisible.value = 0.25
    const sky = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), mat)
    envScene.add(sky)
    return { pmrem, envScene, mat, version: -1, last: 0, rt: null as THREE.WebGLRenderTarget | null }
  }, [gl])

  useEffect(() => () => {
    st.rt?.dispose()
    st.pmrem.dispose()
  }, [st])

  useFrame((state) => {
    const now = state.clock.elapsedTime
    if (st.version === atmosphere.envVersion || now - st.last < 1.5) return
    st.version = atmosphere.envVersion
    st.last = now
    syncSky(st.mat, 0)
    const prev = st.rt
    st.rt = st.pmrem.fromScene(st.envScene, 0.02)
    scene.environment = st.rt.texture
    scene.environmentIntensity = 0.55 + 0.25 * atmosphere.daylight
    prev?.dispose()
  })
  return null
}

const _snap = new THREE.Vector3()

export function Lighting() {
  const { scene, gl } = useThree()
  const sun = useRef<THREE.DirectionalLight>(null)
  const hemi = useRef<THREE.HemisphereLight>(null)
  const settings = useGame((s) => s.settings)
  const quality = QUALITY_PRESETS[settings.quality]
  const target = useMemo(() => new THREE.Object3D(), [])
  const fog = useMemo(() => new THREE.FogExp2(0xb8c8da, 0.0001), [])

  useEffect(() => {
    scene.fog = fog
    scene.add(target)
    return () => {
      scene.fog = null
      scene.remove(target)
    }
  }, [scene, fog, target])

  useEffect(() => {
    const l = sun.current
    if (!l) return
    l.shadow.mapSize.set(quality.shadowMap, quality.shadowMap)
    l.shadow.map?.dispose()
    l.shadow.map = null as unknown as THREE.WebGLRenderTarget
    l.shadow.needsUpdate = true
  }, [quality.shadowMap])

  useEffect(() => {
    gl.shadowMap.enabled = settings.shadows
    gl.shadowMap.type = THREE.PCFSoftShadowMap
    scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined
      if (m) m.needsUpdate = true
    })
  }, [settings.shadows, gl, scene])

  useFrame(() => {
    const l = sun.current
    const h = hemi.current
    if (!l || !h) return
    l.color.copy(atmosphere.sunColor)
    l.intensity = atmosphere.lightIntensity
    // shadow frustum follows the skier, snapped to texels to avoid shimmering
    const size = 70
    const texel = (size * 2) / l.shadow.mapSize.x
    _snap.copy(focus.position)
    _snap.x = Math.round(_snap.x / texel) * texel
    _snap.z = Math.round(_snap.z / texel) * texel
    target.position.copy(_snap)
    l.position.copy(_snap).addScaledVector(atmosphere.lightDir, 600)
    l.target = target
    h.color.copy(atmosphere.hemiSky)
    h.groundColor.copy(atmosphere.hemiGround)
    h.intensity = atmosphere.hemiIntensity
    fog.color.copy(atmosphere.fogColor)
    fog.density = atmosphere.weather.fogDensity
    gl.toneMappingExposure = atmosphere.exposure
  })

  return (
    <>
      <directionalLight
        ref={sun}
        castShadow
        shadow-camera-left={-70}
        shadow-camera-right={70}
        shadow-camera-top={70}
        shadow-camera-bottom={-70}
        shadow-camera-near={100}
        shadow-camera-far={1200}
        shadow-bias={-0.0003}
        shadow-normalBias={0.04}
        shadow-radius={3}
      />
      <hemisphereLight ref={hemi} />
    </>
  )
}

/** Advances the clock and (optionally) the weather; drives the atmosphere model. */
export function WorldClock() {
  const local = useRef({ time: useGame.getState().timeOfDay, syncT: 0, weatherT: 240 })
  const weather = useGame((s) => s.weather)
  useEffect(() => {
    atmosphere.setTarget(weather)
  }, [weather])
  useEffect(() => {
    atmosphere.setTarget(useGame.getState().weather)
    atmosphere.snapToTarget()
  }, [])
  // external time changes (settings slider)
  useEffect(
    () =>
      useGame.subscribe((s, prev) => {
        if (Math.abs(s.timeOfDay - prev.timeOfDay) > 0.02 && Math.abs(s.timeOfDay - local.current.time) > 0.02) local.current.time = s.timeOfDay
      }),
    [],
  )
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1)
    const g = useGame.getState()
    const L = local.current
    if (g.phase === 'playing' && g.settings.dynamicTime) {
      L.time = (L.time + dt / 90) % 24 // one in-game hour every 90 s
      L.syncT += dt
      if (L.syncT > 2) {
        L.syncT = 0
        g.setTimeOfDay(L.time)
      }
    }
    if (g.phase === 'playing' && g.settings.dynamicWeather) {
      L.weatherT -= dt
      if (L.weatherT <= 0) {
        L.weatherT = 200 + Math.random() * 240
        const all: WeatherType[] = ['clear', 'cloudy', 'snow', 'fog']
        const next = all.filter((w) => w !== g.weather)[Math.floor(Math.random() * 3)]
        g.setWeather(next)
      }
    }
    atmosphere.update(dt, L.time)
  }, -3)
  return null
}
