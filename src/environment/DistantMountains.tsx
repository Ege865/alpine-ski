/**
 * Distant mountain backdrop: a panorama ring built from two photographed ranges
 * (assets/environment/mountains → public/assets/environment/mountains/distant-mountains.webp, made by
 * tools/build_mountain_backdrop.py).
 *
 * - One cylinder band (one draw call, one 1024×512 texture loaded once) 30 km from the resort
 *   centre: well outside the 26 km far-terrain ring and the play area, with no collision of any kind.
 *   It is fixed in the world, so moving through the resort gives true (small) parallax and climbing
 *   lowers the ranges against the horizon, as real distant mountains do.
 * - Rendered at the far plane after the opaque pass with depth test, so it only fills sky pixels:
 *   real terrain (resort and far ranges) always occludes it and it can never cover anything.
 * - Eight photo segments (both strips, mirrored and with two band heights) go round the ring;
 *   neighbours overlap by a few degrees and are cross-faded with complementary weights, and the
 *   mirrored pairs meet on identical ridge heights, so there is no seam, cut-off or gap.
 * - The photos' baked sunset light is neutralised (partly desaturated) and relit from the current
 *   sun/skylight; aerial perspective uses the live fog density and colour (denser low down, where
 *   the photos have their valley fog), plus forward scattering towards the sun. In snow or fog the
 *   ranges disappear into the murk exactly like the far terrain does.
 */
import { useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { atmosphere } from './atmosphere'

const BACKDROP_URL = `${import.meta.env.BASE_URL}assets/environment/mountains/distant-mountains.webp`

/** ring radius (m) and the altitude the band's elevation angles are defined from */
const RADIUS = 30000
const Y_REF = 2100
/** band bottom elevation (deg, seen from Y_REF) and the angular height of a full-size strip */
const E0 = -3.5
const STRIP_DEG = 14
/** cross-fade overlap between neighbouring segments (deg) */
const OVERLAP = 4

/** atlas strips: width/height of the photographed band (from the build script) */
const STRIPS = [
  { aspect: 3.971 }, // 0 photo 28722: wide range with the big peak
  { aspect: 3.056 }, // 1 photo 28721
  { aspect: 3.333 }, // 2 collage 1: lone pyramid over a cloud sea
  { aspect: 4.72 }, // 3 collage 1: long range over a foggy valley
  { aspect: 3.294 }, // 4 collage 2: big glaciated peak
  { aspect: 2.624 }, // 5 collage 2: massif out of cloud
  { aspect: 2.267 }, // 6 collage 3: sharp peak
  { aspect: 5.412 }, // 7 collage 3: wide range with a central spire
]
const N_ROWS = STRIPS.length

interface Seg {
  strip: number
  mirror: boolean
  /** vertical scale of the band (1 = STRIP_DEG) */
  height: number
}
// every segment is a different photograph, alternating big peaks and long ranges, so the ring
// never repeats; mirrored use is kept for a strip whose light then matches its neighbours
const SEGMENTS: Seg[] = [
  { strip: 0, mirror: false, height: 1 },
  { strip: 7, mirror: false, height: 0.75 },
  { strip: 4, mirror: false, height: 0.95 },
  { strip: 1, mirror: false, height: 0.85 },
  { strip: 5, mirror: false, height: 0.95 },
  { strip: 3, mirror: false, height: 0.8 },
  { strip: 6, mirror: false, height: 0.9 },
  { strip: 2, mirror: true, height: 0.85 },
]
const N_SEG = SEGMENTS.length

/** centre azimuth / width (deg) of every segment so that the ring closes exactly */
function layout() {
  // angular width keeps each photo's proportions at its segment height
  const raw = SEGMENTS.map((s) => STRIP_DEG * STRIPS[s.strip].aspect * s.height)
  const total = raw.reduce((a, b) => a + b, 0) - N_SEG * OVERLAP
  const k = (360 + N_SEG * OVERLAP) / (total + N_SEG * OVERLAP)
  const widths = raw.map((w) => w * k)
  const centers: number[] = []
  // put the big peak of strip 0 (u ≈ 0.6) due south (+z), down the valley where the view is open
  let edge = -widths[0] * 0.4
  for (let i = 0; i < N_SEG; i++) {
    centers.push(edge + widths[i] / 2)
    edge += widths[i] - OVERLAP
  }
  return { widths, centers }
}

const VERT = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    vec4 p = projectionMatrix * viewMatrix * w;
    gl_Position = p.xyww; // far plane: only sky pixels pass the depth test
  }`

const FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec4 uSeg[${N_SEG}]; // centre deg, width deg, strip row, mirror
  uniform float uSegH[${N_SEG}]; // angular height deg
  uniform float uOverlap;
  uniform float uE0;
  uniform float uRadius;
  uniform float uYRef;
  uniform vec3 uLight;
  uniform vec3 uHazeColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform float uHaze;
  uniform float uOpacity;
  varying vec3 vWorld;

  void main() {
    float az = degrees(atan(vWorld.x, vWorld.z));            // 0 = +z, grows towards +x
    float el = degrees(atan((vWorld.y - uYRef) / uRadius));
    // screen-space derivatives taken once, outside the branches (wrap-safe for the azimuth)
    float dAx = dFdx(az), dAy = dFdy(az);
    dAx -= 360.0 * floor(dAx / 360.0 + 0.5);
    dAy -= 360.0 * floor(dAy / 360.0 + 0.5);
    float dEx = dFdx(el), dEy = dFdy(el);

    vec3 col = vec3(0.0);
    float alpha = 0.0;  // total coverage
    float fogA = 0.0;   // part of it that is the valley-fog sea under the ranges
    float vTop = 0.0;
    for (int i = 0; i < ${N_SEG}; i++) {
      vec4 s = uSeg[i];
      float d = az - s.x;
      d -= 360.0 * floor(d / 360.0 + 0.5);
      float t = 0.5 - d / s.y;                                 // +x is to the left when looking +z
      if (t < 0.0 || t > 1.0) continue;
      float w = clamp(min(t, 1.0 - t) * s.y / uOverlap, 0.0, 1.0);
      float v = (el - uE0) / uSegH[i];
      if (v > 1.0) continue;
      if (v < 0.0) { alpha += w; fogA += w; continue; }      // fog sea below the photo band
      float u = s.w > 0.5 ? 1.0 - t : t;
      float du = (s.w > 0.5 ? 1.0 : -1.0) / s.y;
      vec2 uv = vec2(clamp(u, 0.001, 0.999), 1.0 - (s.z + 1.0) / ${N_ROWS}.0 + clamp(v, 0.004, 0.996) / ${N_ROWS}.0);
      vec4 tx = textureGrad(uMap, uv, vec2(dAx * du, dEx / (${N_ROWS}.0 * uSegH[i])), vec2(dAy * du, dEy / (${N_ROWS}.0 * uSegH[i])));
      // the photos end in valley fog: dissolve their lower part into the fog sea
      float fm = 1.0 - smoothstep(0.0, 0.3, v);
      float a = tx.a * w;
      col += tx.rgb * a * (1.0 - fm);
      alpha += a;
      fogA += a * fm;
      vTop = max(vTop, v * w);
    }
    if (alpha < 0.002) discard;
    col /= max(alpha - fogA, 1e-4);

    // neutralise the photographed sunset grade, then relight with the current sun and skylight
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(lum), col, 0.38) * vec3(0.97, 1.0, 1.05);
    col *= uLight;

    // aerial perspective: thicker low down, thinner on the summits; glow towards the sun
    vec3 dir = normalize(vWorld - cameraPosition);
    float mu = max(dot(dir, uSunDir), 0.0);
    vec3 haze = uHazeColor + uSunColor * (pow(mu, 6.0) * 0.35 + pow(mu, 40.0) * 0.4);
    float h = clamp(uHaze * mix(1.0, 0.58, smoothstep(0.1, 0.85, vTop)), 0.0, 1.0);
    col = mix(col, haze, max(h, fogA / alpha));

    gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0) * uOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`

let sharedTexture: THREE.Texture | null = null
let loading: Promise<THREE.Texture> | null = null
/** loads the backdrop atlas once per page; later mounts reuse the same GPU texture */
function loadBackdrop(): Promise<THREE.Texture> {
  if (sharedTexture) return Promise.resolve(sharedTexture)
  if (!loading)
    loading = new THREE.TextureLoader().loadAsync(BACKDROP_URL).then((t) => {
      t.colorSpace = THREE.SRGBColorSpace
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping
      t.anisotropy = 4
      t.generateMipmaps = true
      t.minFilter = THREE.LinearMipmapLinearFilter
      sharedTexture = t
      return t
    })
  return loading
}

export function DistantMountains() {
  const { mesh, mat } = useMemo(() => {
    const { widths, centers } = layout()
    const maxH = Math.max(...SEGMENTS.map((s) => s.height)) * STRIP_DEG
    const yBot = Y_REF + RADIUS * Math.tan(THREE.MathUtils.degToRad(E0 - 9)) // fog sea under the ranges
    const yTop = Y_REF + RADIUS * Math.tan(THREE.MathUtils.degToRad(E0 + maxH + 1))
    // open cylinder; 256 sides keep the chord error far below a pixel
    const geo = new THREE.CylinderGeometry(RADIUS, RADIUS, yTop - yBot, 256, 1, true)
    geo.translate(0, (yTop + yBot) / 2, 0)
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      fog: false,
      uniforms: {
        uMap: { value: null },
        uSeg: { value: SEGMENTS.map((s, i) => new THREE.Vector4(centers[i], widths[i], s.strip, s.mirror ? 1 : 0)) },
        uSegH: { value: SEGMENTS.map((s) => s.height * STRIP_DEG) },
        uOverlap: { value: OVERLAP },
        uE0: { value: E0 },
        uRadius: { value: RADIUS },
        uYRef: { value: Y_REF },
        uLight: { value: new THREE.Color() },
        uHazeColor: { value: new THREE.Color() },
        uSunColor: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3() },
        uHaze: { value: 0.5 },
        uOpacity: { value: 0 },
      },
    })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.frustumCulled = false
    mesh.renderOrder = -90 // first among the transparent objects
    mesh.matrixAutoUpdate = false
    mesh.visible = false
    return { mesh, mat }
  }, [])

  useEffect(() => {
    let alive = true
    loadBackdrop().then(
      (t) => {
        if (!alive) return
        mat.uniforms.uMap.value = t
        mesh.visible = true
      },
      (e) => console.warn('Distant mountain backdrop missing', e),
    )
    return () => {
      alive = false
      mesh.geometry.dispose()
      mat.dispose()
    }
  }, [mesh, mat])

  useFrame((_, delta) => {
    if (!mesh.visible) return
    const u = mat.uniforms
    u.uOpacity.value = Math.min(1, u.uOpacity.value + delta * 0.8) // fade in once loaded
    const a = atmosphere
    ;(u.uLight.value as THREE.Color)
      .copy(a.sunColor)
      .multiplyScalar(a.lightIntensity * 0.3)
      .add(_c.copy(a.hemiSky).multiplyScalar(a.hemiIntensity * 0.45))
    ;(u.uHazeColor.value as THREE.Color).copy(a.skyHorizon).lerp(a.fogColor, 0.6)
    ;(u.uSunColor.value as THREE.Color).copy(a.sunColor).multiplyScalar(a.sunDir.y > -0.05 ? Math.min(1, a.lightIntensity) : 0)
    ;(u.uSunDir.value as THREE.Vector3).copy(a.sunDir)
    // same exponential-squared law as the scene fog, evaluated ~14.5 km out, plus a little base haze
    const fd = a.weather.fogDensity * 14500
    u.uHaze.value = Math.min(1, 0.08 + 1 - Math.exp(-fd * fd))
  })

  return <primitive object={mesh} />
}

const _c = new THREE.Color()
