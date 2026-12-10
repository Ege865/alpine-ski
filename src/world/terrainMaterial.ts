/**
 * Physically based snow/rock terrain material: extends MeshStandardMaterial with
 *  - groomed piste corduroy (direction from the surface data texture)
 *  - wind-blown snow micro relief (detail normal map, two scales)
 *  - exposed rock on steep faces with snow in the crevices
 *  - distant forest tint where individual trees are no longer drawn
 *  - view dependent snow crystal sparkle
 */
import * as THREE from 'three'
import { WORLD_HALF } from './layout'
import { makeSnowDetailNormal, makeRock } from './textures'
import { phSet } from '../assets/polyhaven'

export interface TerrainUniforms {
  uSurface: { value: THREE.Texture | null }
  uDetail: { value: THREE.Texture | null }
  /** close-range snow normal (Poly Haven scan, or the procedural relief) */
  uSnowN: { value: THREE.Texture | null }
  uRock: { value: THREE.Texture | null }
  uRockN: { value: THREE.Texture | null }
  /** layered cliff rock for steep walls (Poly Haven cliff_side; falls back to uRock) */
  uCliff: { value: THREE.Texture | null }
  uCliffN: { value: THREE.Texture | null }
  /** 1 for the distant ranges: stronger procedural crag relief, alpine snow line */
  uFar: { value: number }
  uCrag: { value: THREE.Texture | null }
  uSunDir: { value: THREE.Vector3 }
  uSunColor: { value: THREE.Color }
  uForestFade: { value: THREE.Vector2 }
  uFreshSnow: { value: number }
  uFlatten: { value: number }
}

let crag: THREE.DataTexture | null = null
/**
 * Tiling ridged relief (sharp rock ribs and gullies) stored as its normalised slope: R = d/dx,
 * G = d/dz. Sampled at three wavelengths it gives steep terrain crag detail far below the mesh
 * resolution for three texture reads instead of per-pixel noise.
 */
function cragTexture() {
  if (crag) return crag
  const N = 256
  const hash = (x: number, y: number) => {
    let h = (x * 374761393 + y * 668265263) | 0
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295
  }
  const vnoise = (x: number, y: number, period: number) => {
    const xi = Math.floor(x), yi = Math.floor(y)
    const fx = x - xi, fy = y - yi
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy)
    const w = (v: number) => ((v % period) + period) % period
    const a = hash(w(xi), w(yi)), b = hash(w(xi + 1), w(yi)), c = hash(w(xi), w(yi + 1)), d = hash(w(xi + 1), w(yi + 1))
    return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy
  }
  const h = new Float32Array(N * N)
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      let s = 0, amp = 0.5, period = 6
      for (let o = 0; o < 5; o++) {
        const n = 1 - Math.abs(vnoise((i / N) * period + o * 17, (j / N) * period + o * 5, period) * 2 - 1)
        s += amp * n * n
        amp *= 0.5
        period *= 2
      }
      h[j * N + i] = s
    }
  const g = new Float32Array(N * N * 2)
  let max = 0
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const at = (x: number, y: number) => h[((y + N) % N) * N + ((x + N) % N)]
      const gx = (at(i + 1, j) - at(i - 1, j)) * N * 0.5
      const gz = (at(i, j + 1) - at(i, j - 1)) * N * 0.5
      g[(j * N + i) * 2] = gx
      g[(j * N + i) * 2 + 1] = gz
      max = Math.max(max, Math.abs(gx), Math.abs(gz))
    }
  const data = new Uint8Array(N * N * 4)
  for (let k = 0; k < N * N; k++) {
    data[k * 4] = Math.round((0.5 + 0.5 * (g[k * 2] / max)) * 255)
    data[k * 4 + 1] = Math.round((0.5 + 0.5 * (g[k * 2 + 1] / max)) * 255)
    data[k * 4 + 2] = Math.round((h[k] / 1.0) * 255)
    data[k * 4 + 3] = 255
  }
  crag = new THREE.DataTexture(data, N, N, THREE.RGBAFormat)
  crag.wrapS = crag.wrapT = THREE.RepeatWrapping
  crag.magFilter = THREE.LinearFilter
  crag.minFilter = THREE.LinearMipmapLinearFilter
  crag.generateMipmaps = true
  crag.needsUpdate = true
  return crag
}

export function createTerrainMaterial(surface: THREE.Texture, opts: { flatten?: boolean } = {}) {
  // real scanned rock / snow (CC0, Poly Haven) when available, procedural otherwise
  const phRock = phSet('dry_riverbed_rock')
  const phSnow = phSet('snow_02')
  const rock = phRock ?? makeRock()
  const cliff = phSet('cliff_side') ?? rock
  const detail = makeSnowDetailNormal()
  const uniforms: TerrainUniforms = {
    uSurface: { value: surface },
    uDetail: { value: detail },
    uSnowN: { value: phSnow ? phSnow.normalMap : detail },
    uRock: { value: rock.map },
    uRockN: { value: rock.normalMap },
    uCliff: { value: cliff.map },
    uCliffN: { value: cliff.normalMap },
    uFar: { value: 0 },
    uCrag: { value: cragTexture() },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color(1, 1, 1) },
    uForestFade: { value: new THREE.Vector2(700, 1100) },
    uFreshSnow: { value: 0 },
    uFlatten: { value: opts.flatten ? 1 : 0 },
  }

  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0 })
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.uniforms.uWorldHalf = { value: WORLD_HALF }

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWPos;
        varying vec3 vWNormal;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      )

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWPos;
        varying vec3 vWNormal;
        uniform sampler2D uSurface;
        uniform sampler2D uDetail;
        uniform sampler2D uSnowN;
        uniform sampler2D uRock;
        uniform sampler2D uRockN;
        uniform sampler2D uCliff;
        uniform sampler2D uCliffN;
        uniform float uFar;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec2 uForestFade;
        uniform float uWorldHalf;
        uniform float uFreshSnow;
        float tHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        vec3 tHash3(vec3 p) {
          p = fract(p * vec3(0.1031, 0.1030, 0.0973));
          p += dot(p, p.yxz + 33.33);
          return fract((p.xxy + p.yxx) * p.zyx);
        }
        float tNoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(tHash(i), tHash(i + vec2(1,0)), u.x), mix(tHash(i + vec2(0,1)), tHash(i + vec2(1,1)), u.x), u.y);
        }
        uniform sampler2D uCrag;
        // slope (dh/dx, dh/dz) of a tiling ridged relief of the given wavelength (metres)
        vec2 crag(vec2 p, float scale) { return texture2D(uCrag, p / scale).rg * 2.0 - 1.0; }
        // shared terrain shading terms
        float gRock; float gGroom; float gRough; vec3 gDetailN; float gDist; vec3 gPN;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec2 suv = (vWPos.xz + uWorldHalf) / (2.0 * uWorldHalf);
          vec4 surf = texture2D(uSurface, suv);
          gDist = length(vWPos - cameraPosition);
          vec3 wn = normalize(vWNormal);
          float slope = 1.0 - wn.y;
          float n1 = tNoise(vWPos.xz * 0.045);
          float n2 = tNoise(vWPos.xz * 0.21 + 13.0);
          float n3 = tNoise(vWPos.xz * 0.012 + 7.0);

          gGroom = surf.r;

          // crag relief: ribs, gullies and buttresses far below the mesh resolution. Faded in with
          // distance (near the skier the real geometry and the scanned normal maps carry the detail)
          // and only on steep ground, so pistes and meadows stay smooth.
          float steep = smoothstep(0.08, 0.32, slope);
          float cragW = steep * mix(smoothstep(40.0, 260.0, gDist), 1.0, uFar) * (1.0 - gGroom);
          vec2 g = crag(vWPos.xz, 520.0) * 0.9 + crag(vWPos.xz + 31.0, 150.0) * 0.55;
          g += crag(vWPos.xz - 17.0, 41.0) * 0.35 * (1.0 - smoothstep(700.0, 2500.0, gDist));
          vec3 mN = normalize(wn - vec3(g.x, 0.0, g.y) * cragW * (0.55 + 0.35 * uFar));

          // rock where the (relief-perturbed) ground is too steep to hold snow; the distant ranges
          // hold snow a little steeper (wind-packed faces), groomed runs are never rock
          float mslope = 1.0 - mN.y;
          // rock ribs stay bare, gullies and couloirs between them fill with snow
          float rib = texture2D(uCrag, vWPos.xz / 150.0 + 0.21).b - 0.45;
          float rockT = mslope + (n1 - 0.5) * 0.16 + (n2 - 0.5) * 0.07 - uFreshSnow * 0.06 - uFar * 0.09
                      + rib * cragW * 0.35;
          gRock = smoothstep(0.30, 0.40, rockT) * (1.0 - gGroom);

          // snow albedo: cool white with subtle large-scale variation (wind crust / drifts)
          vec3 snow = vec3(0.90, 0.93, 0.97);
          snow *= 0.94 + 0.07 * n3 + 0.03 * n2;
          // slightly warmer/whiter groomed snow
          snow = mix(snow, vec3(0.93, 0.95, 0.975), gGroom * 0.8);

          // triplanar rock: layered cliff rock on the walls, riverbed rock on ledges, two scales each
          vec3 tw = pow(abs(mN), vec3(4.0));
          tw /= tw.x + tw.y + tw.z;
          vec3 P = vWPos;
          vec3 cliffA = texture2D(uCliff, P.zy * 0.06).rgb * tw.x + texture2D(uCliff, P.xy * 0.06).rgb * tw.z
                      + texture2D(uRock, P.xz * 0.07).rgb * tw.y;
          // the large scale uses the unlayered rock: tiled cliff strata would read as contour lines
          vec3 cliffB = texture2D(uRock, P.zy * 0.011 + 0.3).rgb * tw.x + texture2D(uRock, P.xy * 0.011 + 0.6).rgb * tw.z
                      + texture2D(uRock, P.xz * 0.016).rgb * tw.y;
          vec3 rockCol = mix(cliffA, cliffB, mix(0.4, 0.92, smoothstep(120.0, 700.0, gDist)));
          // alpine limestone / gneiss: mostly grey with a faint warm cast, lighter than the scans
          float rl = dot(rockCol, vec3(0.3, 0.55, 0.15));
          rockCol = mix(vec3(rl), rockCol, 0.14) * vec3(0.99, 1.0, 1.02);
          rockCol = rockCol * 1.25 + 0.03;
          // strata and large tonal patches (sunlit buttresses vs. darker wet streaks)
          // (fine strata fade out before they would alias into stripes)
          float strataFine = tNoise(vec2(vWPos.y * 0.09 + n3 * 4.0, n1 * 2.0)) - 0.5;
          float strataBig = tNoise(vec2(vWPos.y * 0.013 + dot(vWPos.xz, vec2(0.0031, -0.0022)) + n3 * 2.5, n1 * 3.0)) - 0.5;
          float patchN = tNoise(vWPos.xz * 0.004 + vWPos.y * 0.002);
          rockCol *= 0.93 + 0.22 * strataFine * (1.0 - smoothstep(150.0, 700.0, gDist)) + 0.08 * strataBig + 0.24 * (patchN - 0.5);
          // snow caught on ledges and in cracks: wherever the detailed surface turns upwards
          float ledge = smoothstep(0.62, 0.86, mN.y + (cliffA.r - 0.35) * 0.9 + (n2 - 0.5) * 0.25 + uFreshSnow * 0.1);
          float dust = max(ledge, smoothstep(0.55, 0.85, texture2D(uRock, P.xz * 0.19).r + wn.y * 0.6 - 0.25) * 0.7);
          rockCol = mix(rockCol, snow * 0.97, dust * 0.85);
          gPN = mN;

          vec3 albedo = mix(snow, rockCol, gRock);

          // distant forest canopy (individual trees fade out there)
          float forestFar = smoothstep(uForestFade.x, uForestFade.y, gDist) * surf.a;
          vec3 canopy = mix(vec3(0.075, 0.11, 0.09), vec3(0.55, 0.6, 0.62), 0.32 + 0.25 * n2);
          albedo = mix(albedo, canopy, forestFar * 0.88);

          diffuseColor.rgb = albedo;

          // detail normal (two octaves, faded by distance)
          float dfade = 1.0 - smoothstep(60.0, 420.0, gDist);
          vec3 d0 = texture2D(uSnowN, vWPos.xz * 0.42).xyz * 2.0 - 1.0; // ~2.4 m scanned snow surface
          vec3 d1 = texture2D(uDetail, vWPos.xz * 0.11).xyz * 2.0 - 1.0;
          vec3 d2 = texture2D(uDetail, vWPos.xz * 0.023 + 0.37).xyz * 2.0 - 1.0;
          float nearFade = 1.0 - smoothstep(12.0, 70.0, gDist);
          gDetailN = vec3((d0.xy * 0.6 * nearFade + d1.xy * 0.45 * dfade + d2.xy * 0.75) * (1.0 - gGroom * 0.55), 1.0);

          // corduroy on groomed pistes: ridges across the fall-line direction
          vec2 dir2 = surf.gb * 2.0 - 1.0;
          // atan(0,0) is undefined (NaN on some GPUs) off-piste where no direction is stored
          if (dot(dir2, dir2) < 1e-4) dir2 = vec2(1.0, 0.0);
          float ang = atan(dir2.y, dir2.x) * 0.5;
          vec2 along = vec2(cos(ang), sin(ang));
          vec2 across = vec2(-along.y, along.x);
          float cw = dot(vWPos.xz, across) / 0.32;
          float aa = clamp(fwidth(cw) * 1.5, 0.0, 1.0);
          float cord = sin(cw * 6.2831) * (1.0 - aa) * (1.0 - smoothstep(25.0, 140.0, gDist));
          float groomVis = gGroom * (1.0 - uFreshSnow * 0.7);
          gDetailN.xy += across * cord * 0.22 * groomVis;
          diffuseColor.rgb *= 1.0 - 0.025 * cord * groomVis;
          gRough = mix(mix(0.86, 0.74, gGroom), 0.9, gRock);
          gRough = mix(gRough, 0.95, forestFar);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = gRough;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `{
          // perturb the (crag-relief) world normal with snow / rock detail, then move to view space
          vec3 wn = gPN;
          vec3 Tr = vec3(1.0, 0.0, 0.0) - wn * wn.x;
          vec3 T = dot(Tr, Tr) > 1e-6 ? normalize(Tr) : vec3(0.0, 0.0, 1.0);
          vec3 B = normalize(cross(T, wn));
          vec3 an = abs(wn);
          vec3 rn;
          if (an.y > max(an.x, an.z)) rn = texture2D(uRockN, vWPos.xz * 0.07).xyz * 2.0 - 1.0;
          else rn = texture2D(uCliffN, (an.x > an.z ? vWPos.zy : vWPos.xy) * 0.06).xyz * 2.0 - 1.0;
          float rfade = 1.0 - 0.6 * smoothstep(150.0, 900.0, gDist);
          vec2 pert = mix(gDetailN.xy, rn.xy * 1.5 * rfade, gRock);
          vec3 pn = normalize(wn + T * pert.x * 0.35 + B * pert.y * 0.35);
          normal = normalize((viewMatrix * vec4(pn, 0.0)).xyz);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          // snow crystal glints: sparse random micro facets reflecting the sun
          vec3 V = normalize(cameraPosition - vWPos);
          vec3 cell = floor(vWPos * 9.0);
          vec3 r = tHash3(cell);
          float spark = 0.0;
          if (r.x > 0.86 && gDist < 90.0) {
            vec3 fn = normalize(normalize(vWNormal) + (tHash3(cell + 3.1) - 0.5) * 1.3 + vec3(0.0, 1e-3, 0.0));
            vec3 H = normalize(uSunDir + V);
            float s = pow(max(dot(fn, H), 0.0), 900.0);
            spark = s * (1.0 - gRock) * (1.0 - smoothstep(30.0, 90.0, gDist)) * step(0.0, uSunDir.y);
          }
          totalEmissiveRadiance += uSunColor * spark * 6.0;
        }`,
      )
  }
  mat.customProgramCacheKey = () => 'alpine-terrain-v4'
  return { material: mat, uniforms }
}

/** One terrain material shared by the LOD terrain and the built features (kickers, drops). */
let shared: { surface: THREE.Texture; mat: ReturnType<typeof createTerrainMaterial>; users: number } | null = null
export function acquireTerrainMaterial(surface: THREE.Texture) {
  if (!shared || shared.surface !== surface) shared = { surface, mat: createTerrainMaterial(surface), users: 0 }
  shared.users++
  return shared.mat
}
export function releaseTerrainMaterial(m: ReturnType<typeof createTerrainMaterial>) {
  if (shared && shared.mat === m && --shared.users <= 0) {
    m.material.dispose()
    shared = null
  }
}
