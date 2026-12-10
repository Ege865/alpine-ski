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
  uSunDir: { value: THREE.Vector3 }
  uSunColor: { value: THREE.Color }
  uForestFade: { value: THREE.Vector2 }
  uFreshSnow: { value: number }
  uFlatten: { value: number }
}

export function createTerrainMaterial(surface: THREE.Texture, opts: { flatten?: boolean } = {}) {
  // real scanned rock / snow (CC0, Poly Haven) when available, procedural otherwise
  const phRock = phSet('dry_riverbed_rock')
  const phSnow = phSet('snow_02')
  const rock = phRock ?? makeRock()
  const detail = makeSnowDetailNormal()
  const uniforms: TerrainUniforms = {
    uSurface: { value: surface },
    uDetail: { value: detail },
    uSnowN: { value: phSnow ? phSnow.normalMap : detail },
    uRock: { value: rock.map },
    uRockN: { value: rock.normalMap },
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
        // shared terrain shading terms
        float gRock; float gGroom; float gRough; vec3 gDetailN; float gDist;`,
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
          // rock shows on steep faces, snow sticks in hollows; never on groomed runs
          float rockT = slope + (n1 - 0.5) * 0.16 + (n2 - 0.5) * 0.07 - uFreshSnow * 0.06;
          gRock = smoothstep(0.30, 0.40, rockT) * (1.0 - gGroom);

          // snow albedo: cool white with subtle large-scale variation (wind crust / drifts)
          vec3 snow = vec3(0.90, 0.93, 0.97);
          snow *= 0.94 + 0.07 * n3 + 0.03 * n2;
          // slightly warmer/whiter groomed snow
          snow = mix(snow, vec3(0.93, 0.95, 0.975), gGroom * 0.8);

          // triplanar-ish rock (xz-aligned walls)
          vec3 an = abs(wn);
          vec2 ruv = (an.x > an.z ? vWPos.zy : vWPos.xy) * 0.11;
          vec3 rockCol = texture2D(uRock, ruv).rgb * vec3(0.85, 0.83, 0.82);
          rockCol = mix(rockCol, texture2D(uRock, vWPos.xz * 0.05).rgb, 0.3);
          // alpine granite: cool grey (the scanned riverbed rock is warmer)
          rockCol = mix(rockCol, vec3(dot(rockCol, vec3(0.3, 0.55, 0.15))), 0.62) * vec3(0.93, 0.96, 1.02);
          // snow dusting on the rock
          float dust = smoothstep(0.55, 0.85, texture2D(uRock, ruv * 1.7).r + wn.y * 0.6 - 0.25);
          rockCol = mix(rockCol, snow, dust * 0.65);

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
          gRough = mix(mix(0.86, 0.74, gGroom), 0.92, gRock);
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
          // perturb the world normal with snow / rock detail, then move to view space
          vec3 wn = normalize(vWNormal);
          vec3 Tr = vec3(1.0, 0.0, 0.0) - wn * wn.x;
          vec3 T = dot(Tr, Tr) > 1e-6 ? normalize(Tr) : vec3(0.0, 0.0, 1.0);
          vec3 B = normalize(cross(T, wn));
          vec3 an = abs(wn);
          vec2 ruv = (an.x > an.z ? vWPos.zy : vWPos.xy) * 0.11;
          vec3 rn = texture2D(uRockN, ruv).xyz * 2.0 - 1.0;
          vec2 pert = mix(gDetailN.xy, rn.xy * 1.4, gRock);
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
  mat.customProgramCacheKey = () => 'alpine-terrain-v3'
  return { material: mat, uniforms }
}
