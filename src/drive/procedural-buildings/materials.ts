import { createWindowInteriors, WINDOW_ATLAS_GLSL } from '../window-interiors';
/**
 * Material library. Every surface is procedural (no texture files):
 *
 * - surfaces: MeshStandardMaterial + world-space patterns injected with
 *   onBeforeCompile (tile grids, panel seams, ribbed shutters, corrugated
 *   metal), grime streaks, roughness breakup, bump from the pattern, and
 *   rain wetness on up-facing faces;
 * - windows: glass that reflects the environment, with mipmapped static room
 *   panels (walls, floor, ceiling lamps, furniture / people and broad shades)
 *   drawn as stable emission;
 * - neon: steady unlit HDR tubes with view-independent emission.
 *
 * Keys: "concrete", "tileA", ..., "neon:ff2a6d:2" (colour, flicker channel),
 * "emit:ffaa55:3" (colour, HDR intensity), "win", "winOffice", ...
 */
import {
  Color, Data3DTexture, RedFormat, LinearFilter, RepeatWrapping, DoubleSide, FrontSide, Material, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, ShaderMaterial,
  UniformsLib, UniformsUtils, Vector3,
} from "three";
import type { WebGLProgramParametersWithUniforms } from "three";

type TexFamily = string;

export const shared = {
  uTime: { value: 0 },
  uWet: { value: 0.8 },
  uLit: { value: 0.55 },
  uRoomBright: { value: 1.0 },
  uNeon: { value: 1.4 },
  uWind: { value: new Vector3(1.5, 0, 0.6) },
};

// Reuse one lattice for all surface materials. The texture unit interpolates the
// eight corner values for each octave, including on wet and bump-mapped faces.
const noiseSize = 128;
let surfaceNoise:Data3DTexture|undefined;
function surfaceNoiseTexture():Data3DTexture {
  if(surfaceNoise)return surfaceNoise;
  const data=new Uint8Array(noiseSize**3);
  let state=0x2c7b384d;
  for(let i=0;i<data.length;i++){
    state^=state<<13; state^=state>>>17; state^=state<<5;
    data[i]=state>>>24;
  }
  const texture=new Data3DTexture(data,noiseSize,noiseSize,noiseSize);
  texture.format=RedFormat;
  texture.minFilter=texture.magFilter=LinearFilter;
  texture.wrapS=texture.wrapT=texture.wrapR=RepeatWrapping;
  texture.needsUpdate=true;
  return surfaceNoise=texture;
}

export const GLSL_NOISE = /* glsl */ `
float cpHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float cpHash1(float n) { return fract(sin(n) * 43758.5453123); }
uniform highp sampler3D cityNoise;
float cpNoise(vec3 x) {
  vec3 f=fract(x);
  return texture(cityNoise,(floor(x)+f*f*(3.-2.*f)+.5)/${noiseSize.toFixed(1)}).r;
}
float cpFbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * cpNoise(p); p *= 2.03; a *= 0.5; } return s; }
vec3 cpPerturb(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDir) {
  vec3 vSigmaX = dFdx(surf_pos); vec3 vSigmaY = dFdy(surf_pos);
  vec3 R1 = cross(vSigmaY, surf_norm); vec3 R2 = cross(surf_norm, vSigmaX);
  float fDet = dot(vSigmaX, R1) * faceDir;
  vec3 vGrad = sign(fDet) * (dHdxy.x * R1 + dHdxy.y * R2);
  return normalize(abs(fDet) * surf_norm - vGrad);
}
`;

const VERT_PARS = /* glsl */ `
varying vec3 vCpWPos;
varying vec3 vCpSurfacePos;
varying vec3 vCpWNrm;
`;
const VERT_MAIN = /* glsl */ `
vec4 cpLocal = vec4(transformed, 1.0);
vec3 cpNormal = objectNormal;
#ifdef USE_BATCHING
  cpLocal = batchingMatrix * cpLocal;
  mat3 cpBasis = mat3(batchingMatrix);
  cpNormal = cpBasis * (cpNormal / vec3(dot(cpBasis[0],cpBasis[0]),dot(cpBasis[1],cpBasis[1]),dot(cpBasis[2],cpBasis[2])));
#endif
#ifdef USE_INSTANCING
  cpLocal = instanceMatrix * cpLocal;
  cpNormal = mat3(instanceMatrix) * (cpNormal / vec3(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz), dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz)));
#endif
vCpWPos = (modelMatrix * cpLocal).xyz;
vCpSurfacePos = cpLocal.xyz;
vCpWNrm = normalize(mat3(modelMatrix) * cpNormal);
`;

/** pattern ids */
export const PAT = { plain: 0, concrete: 1, tile: 2, panel: 3, ribbed: 4, corrugated: 5, brushed: 6, pod: 7, brick: 8 } as const;

interface SurfaceOpts {
  color: number;
  rough: number;
  metal?: number;
  pattern?: number;
  grime?: number;
  bump?: number;
  scale?: number; // pattern cell size
  vary?: number; // albedo variation
  side?: boolean;
  envI?: number;
  /** "Improved textures": the PBR set, metres per texture tile, rotate 90 degrees (ribs across) */
  tex?: TexFamily;
  tScale?: number;
  tRot?: boolean;
  tRough?: number;
}

const SURF_FRAG_PARS = /* glsl */ `
varying vec3 vCpWPos;
varying vec3 vCpSurfacePos;
varying vec3 vCpWNrm;
uniform float uWet;
uniform float uGrime;
uniform float uBumpS;
uniform float uCell;
uniform float uVary;
#ifdef USE_TEX
uniform sampler2D tTexC;
uniform sampler2D tTexN;
uniform sampler2D tTexR;
uniform sampler2D tLeak;
uniform float uPBR;
uniform float uTexScale;
uniform float uTexRough;
uniform float uTexRot;
uniform vec3 uTexTint;
#endif
${GLSL_NOISE}
`;

/** pattern evaluation: sets cpAlb (albedo multiplier), cpH (height), cpR (roughness multiplier), cpWetM */
const SURF_FRAG_EVAL = /* glsl */ `
vec3 cpP = vCpSurfacePos;
vec3 cpN = normalize(vCpWNrm);
vec2 cpF;
float cpVert = 1.0 - smoothstep(0.55, 0.8, abs(cpN.y));
if (abs(cpN.y) > 0.7) { cpF = cpP.xz; } else { vec3 cpT = normalize(cross(vec3(0.0, 1.0, 0.0), cpN)); cpF = vec2(dot(cpP, cpT), cpP.y); }
float cpAlb = 1.0; float cpH = 0.0; float cpR = 1.0;
float cpDet = 1.0 - smoothstep(0.003, 0.02, length(fwidth(cpP)));
float cpN1 = cpFbm(cpP * 0.9);
float cpN2 = length(fwidth(cpP)) < .025 ? cpNoise(cpP * 7.0) : 0.;
cpAlb *= mix(1.0 - uVary, 1.0 + uVary, cpN1);
cpH += cpN2 * 0.15;
#if PATTERN == 1
  if (length(fwidth(cpP)) < .025) cpH += cpFbm(cpP * 3.0) * 0.4;
  float cpForm = smoothstep(0.012, 0.0, abs(fract(cpF.y / 0.75) - 0.5) * 0.75 - 0.36);
  cpAlb *= 1.0 - cpForm * 0.08;
#elif PATTERN == 2
  vec2 cpC = cpF / uCell;
  vec2 cpG = abs(fract(cpC) - 0.5);
  float cpLine = smoothstep(0.42, 0.48, max(cpG.x, cpG.y));
  float cpTileJ = cpHash(vec3(floor(cpC), 3.1));
  cpAlb *= mix(0.86 + 0.24 * cpTileJ, 0.55, cpLine);
  cpH += (1.0 - cpLine) * 0.6;
  cpR *= mix(0.75, 1.25, cpLine);
#elif PATTERN == 3 || PATTERN == 7
  vec2 cpCell = PATTERN == 7 ? vec2(uCell, uCell * 0.55) : vec2(uCell, uCell * 0.5);
  vec2 cpC = cpF / cpCell;
  cpC.x += step(1.0, mod(floor(cpC.y), 2.0)) * 0.5 * float(PATTERN == 3);
  vec2 cpG = abs(fract(cpC) - 0.5) * cpCell;
  float cpLine = smoothstep(cpCell.y * 0.5 - 0.02, cpCell.y * 0.5 - 0.008, cpG.y) + smoothstep(cpCell.x * 0.5 - 0.02, cpCell.x * 0.5 - 0.008, cpG.x);
  cpLine = clamp(cpLine, 0.0, 1.0);
  float cpPanJ = cpHash(vec3(floor(cpC), 7.7));
  cpAlb *= mix(0.9 + 0.18 * cpPanJ, 0.45, cpLine);
  cpH += (1.0 - cpLine) * 0.5;
  #if PATTERN == 7
    vec2 cpB = abs(fract(cpC) - 0.5) * cpCell - cpCell * 0.5 + 0.07;
    float cpBolt = 1.0 - smoothstep(0.012, 0.022, length(cpB));
    cpH += cpBolt * 0.6; cpAlb *= 1.0 - cpBolt * 0.3;
  #endif
#elif PATTERN == 4
  float cpRib = sin(cpF.y * 6.2831 / uCell) * cpDet;
  cpH += cpRib * 0.5;
  cpAlb *= 0.92 + 0.08 * cpRib;
#elif PATTERN == 5
  float cpRib = sin(cpF.x * 6.2831 / uCell) * cpDet;
  cpH += cpRib * 0.6;
  cpAlb *= 0.9 + 0.1 * cpRib;
#elif PATTERN == 6
  cpH += cpNoise(vec3(cpF.x * 300.0, cpF.y * 3.0, 0.0)) * 0.1;
  cpR *= 0.85 + 0.3 * cpNoise(vec3(cpF.x * 80.0, cpF.y * 2.0, 1.0));
#elif PATTERN == 8
  vec2 cpC = cpF / vec2(0.24, 0.075);
  cpC.x += step(1.0, mod(floor(cpC.y), 2.0)) * 0.5;
  vec2 cpG = abs(fract(cpC) - 0.5) * vec2(0.24, 0.075);
  float cpLine = max(smoothstep(0.029, 0.035, cpG.y), smoothstep(0.112, 0.118, cpG.x));
  cpAlb *= mix(0.8 + 0.35 * cpHash(vec3(floor(cpC), 2.0)), 0.55, cpLine);
  cpH += (1.0 - cpLine) * 0.6;
#endif
// fade fine relief once a pattern cell is only a few pixels: no glitter in the distance
float cpPix = length(fwidth(cpP));
cpH *= 1.0 - smoothstep(0.004, 0.025, cpPix);
// grime: long vertical streaks, heavier low down and under ledges
float cpStreak = cpFbm(vec3(cpF.x * 2.2, cpP.y * 0.22, 4.0 + cpF.x * 0.05));
float cpStreak2 = cpNoise(vec3(cpF.x * 9.0, cpP.y * 0.6, 1.3));
float cpG1 = smoothstep(0.42, 0.85, cpStreak) * (0.6 + 0.4 * cpStreak2);
float cpGround = 1.0 - smoothstep(0.0, 2.5, cpP.y);
float cpGrimeA = clamp((cpG1 * cpVert + cpGround * 0.5) * uGrime, 0.0, 0.85);
cpAlb *= 1.0 - cpGrimeA * 0.6;
cpR *= 1.0 + cpGrimeA * 0.2;
// rain wetness
float cpUp = clamp(cpN.y, 0.0, 1.0);
float cpWetM = uWet * clamp(mix(0.12 + 0.3 * cpStreak2 * cpG1, 1.0, cpUp), 0.0, 1.0);
`;

const PBR_COLOR = /* glsl */ `
#ifdef USE_TEX
  // Improved textures: project the PBR set along the wall (u along the facade, v up) or on the ground plane
  vec3 cpTN = vec3(0.0, 0.0, 1.0);
  float cpTR = 1.0;
  vec3 cpTT = vec3(1.0, 0.0, 0.0);
  vec3 cpTB = vec3(0.0, 1.0, 0.0);
  bool cpPbrOn = uPBR > 0.5;
  if (cpPbrOn) {
    vec2 cpUV;
    if (cpVert > 0.5) { cpTT = normalize(cross(vec3(0.0, 1.0, 0.0), cpN)); cpTB = vec3(0.0, 1.0, 0.0); cpUV = cpF; }
    else { float sy = cpN.y >= 0.0 ? 1.0 : -1.0; cpTT = vec3(1.0, 0.0, 0.0); cpTB = vec3(0.0, 0.0, -sy); cpUV = vec2(cpP.x, -cpP.z * sy); }
    if (uTexRot > 0.5) { cpUV = vec2(cpUV.y, -cpUV.x); vec3 t0 = cpTT; cpTT = cpTB; cpTB = -t0; }
    cpUV /= uTexScale;
    vec3 cpTC = texture2D(tTexC, cpUV).rgb;
    // rain-streak grime, scattered down the walls
    float cpLeak = 0.0;
    if (cpVert > 0.5) {
      vec2 lu = cpF / vec2(1.4, 4.5);
      vec2 lc = floor(lu);
      float lh = cpHash(vec3(lc, 9.0));
      cpLeak = step(0.5, lh) * texture2D(tLeak, vec2(fract(lu.x + lh * 0.3), fract(lu.y))).r;
    }
    diffuseColor.rgb = cpTC * uTexTint * (1.0 - cpGrimeA * 0.45) * (1.0 - cpLeak * 0.6 * min(uGrime, 1.0)) * mix(1.0, 0.5, cpWetM * 0.8);
    cpTR = texture2D(tTexR, cpUV).r;
    cpTN = texture2D(tTexN, cpUV).xyz * 2.0 - 1.0;
  }
#endif
`;

function surface(o: SurfaceOpts): MeshStandardMaterial {
  const m = new MeshStandardMaterial({
    color: o.color,
    roughness: o.rough,
    metalness: o.metal ?? 0,
    side: o.side ? DoubleSide : FrontSide,
    envMapIntensity: o.envI ?? 1,
  });
  const pattern = o.pattern ?? PAT.plain;
  m.userData.citySurface = {grime:o.grime??.6,bump:o.bump??.012,cell:o.scale??1,vary:o.vary??.18,pattern};
  (m as MeshStandardMaterial & { defines: Record<string, number> }).defines = { PATTERN: pattern };
  m.onBeforeCompile = (s: WebGLProgramParametersWithUniforms) => {
    s.uniforms.uWet = shared.uWet;
    s.uniforms.cityNoise = { value: surfaceNoiseTexture() };
    s.uniforms.uGrime = { value: o.grime ?? 0.6 };
    s.uniforms.uBumpS = { value: o.bump ?? 0.012 };
    s.uniforms.uCell = { value: o.scale ?? 1 };
    s.uniforms.uVary = { value: o.vary ?? 0.18 };

    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\n" + VERT_PARS)
      .replace("#include <project_vertex>", "#include <project_vertex>\n" + VERT_MAIN);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\n" + SURF_FRAG_PARS)
      .replace("#include <color_fragment>", "#include <color_fragment>\n" + SURF_FRAG_EVAL +
        "diffuseColor.rgb *= cpAlb;\n diffuseColor.rgb *= mix(1.0, 0.5, cpWetM * 0.8);" + PBR_COLOR)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n" +
        "roughnessFactor = clamp(roughnessFactor * cpR, 0.04, 1.0);\n roughnessFactor = mix(roughnessFactor, 0.1, cpWetM * 0.85);" +
        "\n#ifdef USE_TEX\n if (cpPbrOn) roughnessFactor = mix(clamp(cpTR * uTexRough, 0.04, 1.0), 0.1, cpWetM * 0.85);\n#endif\n")
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n" +
        "normal = cpPerturb(-vViewPosition, normal, vec2(dFdx(cpH), dFdy(cpH)) * uBumpS * 60.0, faceDirection);" +
        "\n#ifdef USE_TEX\n if (cpPbrOn) { vec3 cpWN = normalize(cpTT * cpTN.x + cpTB * cpTN.y + cpN * max(cpTN.z, 0.05)); normal = normalize((viewMatrix * vec4(cpWN, 0.0)).xyz) * faceDirection; }\n#endif\n");
  };
  m.customProgramCacheKey = () => `city-surface-${pattern}`;
  return m;
}

// ---------------------------------------------------------------- windows

export const GLSL_INTERIOR = /* glsl */ `
uniform float uTime;
uniform float uLit;
uniform float uRoomBright;
vec3 cpH3(float n) { return fract(sin(vec3(n, n + 1.7, n + 3.1)) * vec3(43758.5453, 22578.1459, 19642.3490)); }

// style: 0 home, 1 shop, 2 office, 3 stairwell/dim, 4 pod (round)
vec3 cpRoomLight(float seed, float style) {
  vec3 h = cpH3(seed * 7.13 + 1.0);
  vec3 c;
  if (style > 1.5 && style < 2.5) {
    c = mix(vec3(0.75, 0.88, 1.0), vec3(1.0, 0.92, 0.8), step(0.7, h.x));
    if (h.y > 0.88) c = vec3(0.3, 0.8, 1.0);
  } else if (style > 0.5 && style < 1.5) {
    c = h.x < 0.5 ? vec3(1.0, 0.95, 0.85) : (h.x < 0.75 ? vec3(0.85, 0.95, 1.0) : vec3(1.0, 0.75, 0.5));
  } else {
    if (h.x < 0.38) c = vec3(1.0, 0.6, 0.3);          // tungsten
    else if (h.x < 0.6) c = vec3(0.78, 0.92, 1.0);    // fluorescent
    else if (h.x < 0.72) c = vec3(1.0, 0.25, 0.75);   // magenta LED
    else if (h.x < 0.84) c = vec3(0.2, 0.85, 1.0);    // cyan LED
    else if (h.x < 0.92) c = vec3(0.55, 0.35, 1.0);   // violet
    else c = vec3(1.0, 0.82, 0.55);
  }
  return c;
}

${WINDOW_ATLAS_GLSL}

`;

let roomInteriors:ReturnType<typeof createWindowInteriors>|undefined;
function windowMat(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0x050608, roughness: 0.24, metalness: 0.05, envMapIntensity: 0.7, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  // Room identity is constant per pane; interpolating a hash seed amplifies rounding into visible noise.
  m.onBeforeCompile = (s: WebGLProgramParametersWithUniforms) => {
    s.uniforms.uTime = shared.uTime;
    s.uniforms.uLit = shared.uLit;
    s.uniforms.uRoomBright = shared.uRoomBright;
    s.uniforms.tRoomInteriors = {value:roomInteriors??=createWindowInteriors()};
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\n attribute vec4 aWin; attribute vec2 aFrame;\n flat varying vec4 vWin; flat varying vec2 vFrame;\n varying vec2 vWinUv;\n" + VERT_PARS)
      .replace("#include <project_vertex>", "#include <project_vertex>\n vWin = aWin; vFrame=aFrame; vWinUv = uv;\n" + VERT_MAIN);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\n flat varying vec4 vWin; flat varying vec2 vFrame;\n varying vec2 vWinUv;\n varying vec3 vCpWPos;\n varying vec3 vCpWNrm;\n" + GLSL_INTERIOR)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        vec2 cpUv = vWinUv;
        if (vWin.w > 3.5) { float r = length(cpUv - 0.5); if (r > 0.5) discard; }
        vec2 frameCell=cpUv*vFrame,frameIndex=floor(frameCell+.5);
        vec2 frameWidth=.018*vFrame/max(vWin.yz,vec2(.1));
        vec2 framePixel=max(fwidth(frameCell),vec2(.00001));
        vec2 frameCoverage=clamp((min(frameCell+framePixel*.5,frameIndex+frameWidth)-max(frameCell-framePixel*.5,frameIndex-frameWidth))/framePixel,0.,1.);
        frameCoverage*=step(vec2(.5),frameIndex)*step(frameIndex,vFrame-.5);
        float mullion=max(frameCoverage.x,frameCoverage.y);
        totalEmissiveRadiance += cpInterior(cpUv, vWin)*(1.-mullion*.92);`);
  };
  m.customProgramCacheKey = () => "win-mipmapped-interior-v5";
  return m;
}

// ---------------------------------------------------------------- neon

const NEON_VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
varying vec3 vN;
varying vec3 vV;
varying vec3 vW;
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mvPosition.xyz);
  vW = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

export const GLSL_FLICKER = /* glsl */ `
// All city lighting is steady. Keep the shared helper for imported sign compatibility.
float cpFlicker(float ch, float t) { return 1.0; }

`;

const NEON_FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform vec3 uColor;
uniform float uIntensity;
uniform float uCh;
uniform float uTime;
uniform float uNeon;
uniform float uChase;
varying vec3 vN;
varying vec3 vV;
varying vec3 vW;
${GLSL_FLICKER}
void main() {
  // Emission is independent of the moving eye and the original broken-tube/chaser channels.
  vec3 c = uColor + vec3(0.18) * length(uColor);
  gl_FragColor = vec4(c * uIntensity * uNeon, 1.0);
  #include <fog_fragment>
}`;

function neonMat(hex: string, ch: number, intensity = 5, chase = false): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: UniformsUtils.merge([
      UniformsLib.fog,
      { uColor: { value: new Color("#" + hex) }, uIntensity: { value: intensity }, uCh: { value: ch }, uChase: { value: chase ? 1 : 0 } },
    ]) as Record<string, { value: unknown }>,
    vertexShader: NEON_VERT,
    fragmentShader: NEON_FRAG,
    fog: true,
  });
}

function bindShared(m: ShaderMaterial): ShaderMaterial {
  m.uniforms.uTime = shared.uTime;
  m.uniforms.uNeon = shared.uNeon;
  return m;
}

// ---------------------------------------------------------------- library

const SURFACES: Record<string, SurfaceOpts> = {
  concrete: { color: 0x55534f, rough: 0.9, pattern: PAT.concrete, grime: 0.9, vary: 0.22, tex: "concrete", tScale: 2.4 },
  concreteDark: { color: 0x34343a, rough: 0.9, pattern: PAT.concrete, grime: 0.8, tex: "concrete", tScale: 2.4 },
  concreteLight: { color: 0x8a857c, rough: 0.85, pattern: PAT.concrete, grime: 1.0, vary: 0.2, tex: "concrete", tScale: 2.4 },
  slab: { color: 0x4a4844, rough: 0.9, pattern: PAT.concrete, grime: 1.2, tex: "concrete", tScale: 2.0 },
  tileA: { color: 0x6f8784, rough: 0.55, pattern: PAT.tile, scale: 0.11, grime: 0.9, tex: "tiles", tScale: 0.9 },
  tileB: { color: 0x9a8f7a, rough: 0.55, pattern: PAT.tile, scale: 0.11, grime: 1.0, tex: "tiles", tScale: 0.9 },
  tileC: { color: 0x8a6e72, rough: 0.55, pattern: PAT.tile, scale: 0.11, grime: 0.9, tex: "tiles", tScale: 0.9 },
  tileD: { color: 0x5d6a80, rough: 0.5, pattern: PAT.tile, scale: 0.15, grime: 0.8, tex: "tiles", tScale: 1.2 },
  tileE: { color: 0xb0aca2, rough: 0.5, pattern: PAT.tile, scale: 0.09, grime: 1.1, tex: "tiles", tScale: 0.7 },
  brick: { color: 0x6a4038, rough: 0.85, pattern: PAT.brick, grime: 0.9, tex: "bricks", tScale: 1.6 },
  plaster: { color: 0x7d786d, rough: 0.9, pattern: PAT.plain, grime: 1.1, vary: 0.3, tex: "plaster", tScale: 2.0 },
  plasterBlue: { color: 0x4a6070, rough: 0.9, pattern: PAT.plain, grime: 1.1, vary: 0.3, tex: "plaster", tScale: 2.0 },
  metal: { color: 0x2b2e33, rough: 0.5, metal: 0.65, pattern: PAT.panel, scale: 1.6, grime: 0.5, tex: "metalDark", tScale: 1.6 },
  metalPanel: { color: 0x3a3e45, rough: 0.42, metal: 0.7, pattern: PAT.panel, scale: 1.2, grime: 0.35, tex: "metalDark", tScale: 1.4 },
  metalBare: { color: 0x8c9096, rough: 0.38, metal: 0.9, pattern: PAT.brushed, grime: 0.4, tex: "brushed", tScale: 1.0 },
  metalDark: { color: 0x141518, rough: 0.45, metal: 0.7, pattern: PAT.plain, grime: 0.2, tex: "metalDark", tScale: 1.6 },
  frame: { color: 0x1c1d20, rough: 0.4, metal: 0.8, pattern: PAT.plain, grime: 0.2, vary: 0.05, tex: "metalDark", tScale: 1.0 },
  frameLight: { color: 0x9a9da2, rough: 0.35, metal: 0.85, pattern: PAT.plain, grime: 0.3, vary: 0.05, tex: "brushed", tScale: 1.0 },
  rust: { color: 0x5c3a26, rough: 0.85, metal: 0.3, pattern: PAT.plain, grime: 0.8, vary: 0.4, tex: "rusty", tScale: 1.4 },
  corrugated: { color: 0x6b6e70, rough: 0.5, metal: 0.75, pattern: PAT.corrugated, scale: 0.09, grime: 0.8, tex: "corrugated", tScale: 1.4 },
  corrugatedRust: { color: 0x6a4a36, rough: 0.7, metal: 0.5, pattern: PAT.corrugated, scale: 0.09, grime: 0.9, vary: 0.35, tex: "rusty", tScale: 1.6 },
  shutter: { color: 0x7a7c80, rough: 0.5, metal: 0.7, pattern: PAT.ribbed, scale: 0.075, grime: 0.9, tex: "corrugated", tScale: 1.2, tRot: true },
  acUnit: { color: 0xb7b3a8, rough: 0.55, metal: 0.2, pattern: PAT.panel, scale: 0.5, grime: 1.1, vary: 0.12, tex: "painted", tScale: 1.0 },
  grille: { color: 0x0e0f11, rough: 0.6, metal: 0.4, pattern: PAT.plain, grime: 0.1 },
  rubber: { color: 0x09090a, rough: 0.75, pattern: PAT.plain, grime: 0 },
  pipe: { color: 0x7d8086, rough: 0.45, metal: 0.8, pattern: PAT.plain, grime: 0.9, vary: 0.3, tex: "brushed", tScale: 1.0 },
  pipePVC: { color: 0x9c9a90, rough: 0.6, metal: 0.0, pattern: PAT.plain, grime: 1.0, vary: 0.2 },
  pod: { color: 0xbab6aa, rough: 0.45, metal: 0.35, pattern: PAT.pod, scale: 1.2, grime: 0.9, vary: 0.12, tex: "painted", tScale: 1.8 },
  podDark: { color: 0x3c4046, rough: 0.4, metal: 0.6, pattern: PAT.pod, scale: 1.2, grime: 0.6, tex: "painted", tScale: 1.8 },
  glassSpandrel: { color: 0x07090c, rough: 0.07, metal: 0.9, pattern: PAT.plain, grime: 0.15, vary: 0.05, envI: 1.4 },
  roof: { color: 0x2c2b2a, rough: 0.95, pattern: PAT.concrete, grime: 0.6, tex: "concrete", tScale: 3.0 },
  roofTile: { color: 0x3a3836, rough: 0.8, pattern: PAT.tile, scale: 0.5, grime: 0.6 },
  wood: { color: 0x4a3426, rough: 0.8, pattern: PAT.plain, grime: 0.6, vary: 0.35 },
  plant: { color: 0x1f3a1c, rough: 0.8, pattern: PAT.plain, grime: 0, vary: 0.4 },
  pot: { color: 0x7a4a32, rough: 0.8, pattern: PAT.plain, grime: 0.5 },
  awningRed: { color: 0x7a1418, rough: 0.8, pattern: PAT.plain, grime: 0.8, side: true },
  awningTeal: { color: 0x0f4a4c, rough: 0.8, pattern: PAT.plain, grime: 0.8, side: true },
  awningYellow: { color: 0x8a6a10, rough: 0.8, pattern: PAT.plain, grime: 0.8, side: true },
  awningBlue: { color: 0x1a2a6a, rough: 0.8, pattern: PAT.plain, grime: 0.8, side: true },
  cloth0: { color: 0xc23a3a, rough: 0.9, side: true, grime: 0 },
  cloth1: { color: 0x2a5ab0, rough: 0.9, side: true, grime: 0 },
  cloth2: { color: 0xd8d4c8, rough: 0.9, side: true, grime: 0 },
  cloth3: { color: 0x3a8a4a, rough: 0.9, side: true, grime: 0 },
  cloth4: { color: 0xd0a030, rough: 0.9, side: true, grime: 0 },
  cloth5: { color: 0x7a3aa0, rough: 0.9, side: true, grime: 0 },
  paintRed: { color: 0x8a1a1a, rough: 0.5, metal: 0.3, grime: 0.5, tex: "painted", tScale: 1.2 },
  paintYellow: { color: 0xb08a10, rough: 0.5, metal: 0.3, grime: 0.6, tex: "painted", tScale: 1.2 },
  paintWhite: { color: 0xd0cec8, rough: 0.5, metal: 0.2, grime: 0.6, tex: "painted", tScale: 1.2 },
  vending: { color: 0xb8bcc2, rough: 0.35, metal: 0.4, grime: 0.4, tex: "painted", tScale: 1.2 },
  trash: { color: 0x101012, rough: 0.35, metal: 0.0, grime: 0 },
  sidewalkCurb: { color: 0x6a6864, rough: 0.8, pattern: PAT.concrete, grime: 0.8, tex: "concrete", tScale: 1.5 },
};

export class MaterialLib {
  private cache = new Map<string, Material>();

  get(key: string): Material {
    let m = this.cache.get(key);
    if (m) return m;
    m = this.create(key);
    m.name = key;
    this.cache.set(key, m);
    return m;
  }

  private create(key: string): Material {
    if (key.startsWith("win")) return windowMat();
    const parts = key.split(":");
    if (parts[0] === "neon" || parts[0] === "chase") {
      return bindShared(neonMat(parts[1], Number(parts[2] ?? 0), Number(parts[3] ?? 5), parts[0] === "chase"));
    }
    if (parts[0] === "emit") {
      const c = new Color("#" + parts[1]).multiplyScalar(Number(parts[2] ?? 2));
      return new MeshBasicMaterial({ color: c });
    }
    if (parts[0] === "glass") {
      // clear glass for shafts / canopies
      return new MeshPhysicalMaterial({
        color: 0x9ab0c0, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.18, depthWrite: false,
        envMapIntensity: 1.5, side: DoubleSide,
      });
    }
    const name = parts[0] === "uv" ? parts[1] : key;
    const o = SURFACES[name];
    if (!o) {
      console.warn("unknown material", key);
      return surface({ color: 0xff00ff, rough: 0.5 });
    }
    return surface(o);
  }

  dispose(): void {
    for (const m of this.cache.values()) m.dispose();
    this.cache.clear();
  }
}

export const PALETTES = {
  Kabukicho: ["ff2a6d", "05d9e8", "ff6ec7", "ffd23f", "7b61ff", "ff9e3d"],
  Toxic: ["39ff14", "ff00a0", "00ffd5", "d4ff00", "b026ff", "ff3864"],
  Amber: ["ff8c1a", "00e5ff", "ffb000", "ff3b3b", "1de9b6", "ffd166"],
  Vapor: ["b967ff", "01cdfe", "ff71ce", "05ffa1", "fffb96", "6a5cff"],
} as const;
export type PaletteName = keyof typeof PALETTES;
