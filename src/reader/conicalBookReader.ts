import * as THREE from 'three';
import type { PageChangeDetail } from 'leafthrough';
import type { PbrLibrary } from '../materials/pbrLibrary';
import type { BookLaunchPose } from '../scene/libraryScene';
import { PAGE_ASPECT, type PageHotspot } from './pageCanvasRenderer';

export interface ConicalBookOptions {
  mountEl: HTMLElement;
  canvases: HTMLCanvasElement[];
  hotspots: PageHotspot[];
  coverColor: string;
  pbr: PbrLibrary;
  launchPose?: BookLaunchPose | null;
  startClosed?: boolean;
  openOffsetX?: number;
  onPageChange: (detail: PageChangeDetail) => void;
  onTurnStart?: () => void;
  onClickOutside?: () => void;
  onBackdropTarget?: (blurred: boolean) => void;
  onHotspotClick?: (hotspot: PageHotspot) => void;
}

interface SheetState {
  index: number;
  isHardcover: boolean;
  frontIsCover: boolean;
  backIsCover: boolean;
  mesh: THREE.Mesh;
  uniforms: Record<string, THREE.IUniform>;
  frontTex: THREE.CanvasTexture;
  backTex: THREE.CanvasTexture;
  /** Logical resting side: 0 = right side, 1 = left side */
  side: 0 | 1;
  /** Active WeChat Read finger-locked corner-peel fold state */
  active: boolean;
  dir: 1 | -1; // +1 = right (+1) -> left (-1), -1 = left (-1) -> right (+1)
  cornerY: number;
  pointerX: number;
  pointerY: number;
  targetX: number;
  targetY: number;
  /** Normalized progress in [0..1] (0 = flat on right, 1 = flat on left) */
  progress: number;
  liftBase: number;
  liftSpan: number;
  /** Active WeChat Read corner-turn animation */
  flight: {
    dir: 1 | -1;
    cornerY: number;
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    commitSide: 0 | 1;
    arcY: number;
    start: number;
    duration: number;
  } | null;
  /** Rigid hinge close animation (used when closing the whole book cleanly back to shelf!) */
  rigidClose: {
    from: number;
    to: number;
    start: number;
    duration: number;
  } | null;
}

const H = PAGE_ASPECT; // ~1.320
const HALF_H = H * 0.5;
const PI = Math.PI;
const HALF_PI = Math.PI * 0.5;
const NORMAL_EPSILON = 0.03;
const WRINKLE_SCALE = 1.2;
const WRINKLE_SEED = 46;
const SHEET_GAP = 0.0012;

// ---------------------------------------------------------------------------
// Authentic LeafThrough-grade Paper Fiber Pattern Generator (384x384 cached)
// Correlated 4x4 Gaussian fiber kernel + periodic paper-pulp cloud + quantile curve
// ---------------------------------------------------------------------------
const PAPER_SIZE = 384;
const PAPER_KERNEL = [
  [1, 0.108, -0.049, 0.022],
  [0.131, 0.016, -0.014, 0.008],
  [-0.039, -0.018, 0, 0.009],
  [0.021, 0.005, 0.004, 0.009],
];
const PAPER_LEVELS: [number, number][] = [
  [0, 0.537],
  [0.001, 0.624],
  [0.01, 0.675],
  [0.05, 0.714],
  [0.1, 0.733],
  [0.25, 0.761],
  [0.5, 0.788],
  [0.75, 0.816],
  [0.9, 0.835],
  [0.95, 0.847],
  [0.99, 0.867],
  [0.999, 0.89],
  [1, 0.914],
];

let cachedPaperPatternCanvas: HTMLCanvasElement | null = null;

function periodicNoise2D(period: number, random: () => number): (x: number, y: number) => number {
  const grid = new Float32Array(period * period);
  for (let i = 0; i < grid.length; i++) grid[i] = random();
  const at = (x: number, y: number) =>
    grid[((y % period) + period) % period * period + ((x % period) + period) % period];
  return (x: number, y: number) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * sx;
    const b = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * sx;
    return a + (b - a) * sy;
  };
}

function stdDev(values: Float32Array): number {
  let mean = 0;
  for (let i = 0; i < values.length; i++) mean += values[i];
  mean /= values.length;
  let variance = 0;
  for (let i = 0; i < values.length; i++) {
    const d = values[i] - mean;
    variance += d * d;
  }
  return Math.sqrt(variance / values.length) || 1;
}

function getPaperPatternCanvas(): HTMLCanvasElement {
  if (cachedPaperPatternCanvas) return cachedPaperPatternCanvas;
  let s = 7;
  const random = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);

  const noise = new Float32Array(PAPER_SIZE * PAPER_SIZE);
  for (let i = 0; i < noise.length; i++) {
    noise[i] = Math.sqrt(-2 * Math.log(Math.max(1e-7, 1 - random()))) * Math.cos(2 * PI * random());
  }
  const at = (x: number, y: number) =>
    noise[((y + PAPER_SIZE) % PAPER_SIZE) * PAPER_SIZE + ((x + PAPER_SIZE) % PAPER_SIZE)];

  const reach = PAPER_KERNEL.length - 1;
  const grain = new Float32Array(PAPER_SIZE * PAPER_SIZE);
  for (let y = 0; y < PAPER_SIZE; y++) {
    for (let x = 0; x < PAPER_SIZE; x++) {
      let v = 0;
      for (let dy = -reach; dy <= reach; dy++) {
        const row = PAPER_KERNEL[Math.abs(dy)];
        for (let dx = -reach; dx <= reach; dx++) {
          v += row[Math.abs(dx)] * at(x + dx, y + dy);
        }
      }
      grain[y * PAPER_SIZE + x] = v;
    }
  }

  const cloudPeriod = 32;
  const cloudNoise = periodicNoise2D(cloudPeriod, random);
  const cloud = new Float32Array(PAPER_SIZE * PAPER_SIZE);
  for (let y = 0; y < PAPER_SIZE; y++) {
    for (let x = 0; x < PAPER_SIZE; x++) {
      cloud[y * PAPER_SIZE + x] = cloudNoise((x / PAPER_SIZE) * cloudPeriod, (y / PAPER_SIZE) * cloudPeriod);
    }
  }

  const cloudScale = (0.07 * stdDev(grain)) / stdDev(cloud);
  for (let i = 0; i < grain.length; i++) grain[i] += cloud[i] * cloudScale;

  const order = Array.from({ length: grain.length }, (_, i) => i).sort((a, b) => grain[a] - grain[b]);
  const c = document.createElement('canvas');
  c.width = c.height = PAPER_SIZE;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(PAPER_SIZE, PAPER_SIZE);
  let level = 1;
  const maxRank = order.length - 1;
  for (let rank = 0; rank < order.length; rank++) {
    const pixel = order[rank];
    const share = rank / maxRank;
    while (level < PAPER_LEVELS.length - 1 && PAPER_LEVELS[level][0] < share) level++;
    const [fromShare, from] = PAPER_LEVELS[level - 1];
    const [toShare, to] = PAPER_LEVELS[level];
    const g = Math.round(255 * (from + ((to - from) * (share - fromShare)) / Math.max(1e-6, toShare - fromShare)));
    const o = pixel * 4;
    img.data[o] = g;
    img.data[o + 1] = g;
    img.data[o + 2] = g;
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  cachedPaperPatternCanvas = c;
  return c;
}

function createPaperPatternTexture(renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(getPaperPatternCanvas());
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// 3-Octave Organic Paper Wrinkle Noise (baked per vertex for resting LeafThrough feel)
// ---------------------------------------------------------------------------
function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function valueNoise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2(xi, yi) + (hash2(xi + 1, yi) - hash2(xi, yi)) * sx;
  const b = hash2(xi, yi + 1) + (hash2(xi + 1, yi + 1) - hash2(xi, yi + 1)) * sx;
  return a + (b - a) * sy;
}

function wrinkleNoise(u: number, v: number): number {
  let x = u / WRINKLE_SCALE + WRINKLE_SEED * 13.37;
  let y = ((v - 0.5) * H) / WRINKLE_SCALE + WRINKLE_SEED * 7.77;
  let value = 0;
  let amp = 0.5;
  for (let oct = 0; oct < 3; oct++) {
    value += amp * valueNoise(x, y);
    amp *= 0.5;
    x *= 2;
    y *= 2;
  }
  return value;
}

function createHighResSheetGeometry(): THREE.PlaneGeometry {
  // High-density 96 x 126 mesh -> razor-smooth diagonal WeChat Read cylindrical ridge + lush resting paper dome!
  const geo = new THREE.PlaneGeometry(1, H, 96, 126);
  const uv = geo.attributes.uv;
  const noise = new Float32Array(uv.count * 3);
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    noise[i * 3] = wrinkleNoise(u, v);
    noise[i * 3 + 1] = wrinkleNoise(u + NORMAL_EPSILON, v);
    noise[i * 3 + 2] = wrinkleNoise(u, v + NORMAL_EPSILON / H);
  }
  geo.setAttribute('aNoise', new THREE.BufferAttribute(noise, 3));
  return geo;
}

// ---------------------------------------------------------------------------
// Vogel-Disk + Interleaved Gradient Noise Soft Shadow Patch (LeafThrough shadow quality!)
// ---------------------------------------------------------------------------
function closingEndif(chunk: string, from: number): number {
  const directive = /^[ \t]*#\s*(if|ifdef|ifndef|endif)\b/gm;
  directive.lastIndex = from;
  let depth = 0;
  for (let match = directive.exec(chunk); match; match = directive.exec(chunk)) {
    if (match[1] !== 'endif') depth++;
    else if (depth-- === 0) return match.index;
  }
  return -1;
}

function buildSoftBasicShadowChunk(): string | null {
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  if (!chunk.includes('sampler2DShadow')) return null;
  const start = chunk.search(/#else\s+float\s+getShadow\(\s*sampler2D\s+shadowMap\b/);
  const end = start < 0 ? -1 : closingEndif(chunk, start);
  if (end < 0) return null;
  const basic = /* glsl */ `#else
    float interleavedGradientNoise( vec2 position ) {
      return fract( 52.9829189 * fract( dot( position, vec2( 0.06711056, 0.00583715 ) ) ) );
    }
    vec2 vogelDiskSample( int sampleIndex, int samplesCount, float phi ) {
      const float goldenAngle = 2.399963229728653;
      float r = sqrt( ( float( sampleIndex ) + 0.5 ) / float( samplesCount ) );
      float theta = float( sampleIndex ) * goldenAngle + phi;
      return vec2( cos( theta ), sin( theta ) ) * r;
    }
    float shadowTexelLit( sampler2D shadowMap, ivec2 texel, ivec2 last, float depth ) {
      float stored = texelFetch( shadowMap, clamp( texel, ivec2( 0 ), last ), 0 ).r;
      #ifdef USE_REVERSED_DEPTH_BUFFER
        return step( stored, depth );
      #else
        return step( depth, stored );
      #endif
    }
    float shadowBilinearLit( sampler2D shadowMap, vec2 shadowMapSize, vec2 uv, float depth ) {
      vec2 p = uv * shadowMapSize - 0.5;
      ivec2 texel = ivec2( floor( p ) );
      ivec2 last = ivec2( shadowMapSize ) - 1;
      vec2 f = fract( p );
      return mix(
        mix( shadowTexelLit( shadowMap, texel, last, depth ), shadowTexelLit( shadowMap, texel + ivec2( 1, 0 ), last, depth ), f.x ),
        mix( shadowTexelLit( shadowMap, texel + ivec2( 0, 1 ), last, depth ), shadowTexelLit( shadowMap, texel + ivec2( 1, 1 ), last, depth ), f.x ),
        f.y );
    }
    float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
      float shadow = 1.0;
      shadowCoord.xyz /= shadowCoord.w;
      #ifdef USE_REVERSED_DEPTH_BUFFER
        shadowCoord.z -= shadowBias;
      #else
        shadowCoord.z += shadowBias;
      #endif
      bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
      if ( inFrustum && shadowCoord.z <= 1.0 ) {
        vec2 radius = shadowRadius / shadowMapSize;
        float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
        shadow = 0.0;
        for ( int i = 0; i < 5; i ++ ) {
          shadow += shadowBilinearLit( shadowMap, shadowMapSize, shadowCoord.xy + vogelDiskSample( i, 5, phi ) * radius, shadowCoord.z );
        }
        shadow *= 0.2;
      }
      return mix( 1.0, shadow, shadowIntensity );
    }
  `;
  return chunk.slice(0, start) + basic + chunk.slice(end);
}

const SOFT_BASIC_SHADOW_CHUNK = buildSoftBasicShadowChunk();

function patchSoftBasicShadows(fs: string): string {
  return SOFT_BASIC_SHADOW_CHUNK ? fs.replace('#include <shadowmap_pars_fragment>', SOFT_BASIC_SHADOW_CHUNK) : fs;
}

// ---------------------------------------------------------------------------
// Custom WeChat Read Finger-Locked 3D Cylindrical Curl Kinematics
// Upgraded with Spine-Taut Angle Relaxation so radius NEVER collapses diagonally -> ZERO sawtooth jaggies!
// ---------------------------------------------------------------------------
function clampWeChatTarget(dir: 1 | -1, cy: number, rawX: number, rawY: number): { x: number; y: number } {
  let x = rawX;
  let y = rawY;

  if (dir > 0) x = Math.min(0.999, Math.max(-1.0, x));
  else x = Math.max(-0.999, Math.min(1.0, x));

  const acrossFrac = dir > 0 ? THREE.MathUtils.clamp((1.0 - x) * 0.5, 0, 1) : THREE.MathUtils.clamp((x + 1.0) * 0.5, 0, 1);
  const maxVerticalDelta = HALF_H * 0.85 * Math.pow(1.0 - acrossFrac, 0.45);
  y = THREE.MathUtils.clamp(y, cy - maxVerticalDelta, cy + maxVerticalDelta);
  y = THREE.MathUtils.clamp(y, -HALF_H, HALF_H);

  // Spine-circle 1: distance from (0, cy) <= 1.0
  const dMid = Math.hypot(x, y - cy);
  if (dMid > 0.999) {
    const s = 0.999 / dMid;
    x *= s;
    y = cy + (y - cy) * s;
  }

  // Spine-circle 2: distance from top spine hinge (0, +HALF_H)
  const rTop = Math.hypot(1.0, cy - HALF_H) - 0.001;
  const dTop = Math.hypot(x, y - HALF_H);
  if (dTop > rTop) {
    const s = rTop / dTop;
    x *= s;
    y = HALF_H + (y - HALF_H) * s;
  }

  // Spine-circle 3: distance from bottom spine hinge (0, -HALF_H)
  const rBot = Math.hypot(1.0, cy + HALF_H) - 0.001;
  const dBot = Math.hypot(x, y + HALF_H);
  if (dBot > rBot) {
    const s = rBot / dBot;
    x *= s;
    y = -HALF_H + (y + HALF_H) * s;
  }

  return { x, y };
}

function computeWeChatFoldUniforms(dir: 1 | -1, cy: number, px: number, py: number): {
  mx: number;
  my: number;
  nx: number;
  ny: number;
  radius: number;
  travel: number;
} {
  const cx = dir;
  const vx = cx - px;
  const vy = cy - py;
  const travel = Math.hypot(vx, vy);

  if (travel < 1e-4) {
    return { mx: cx, my: cy, nx: dir, ny: 0, radius: 0, travel: 0 };
  }

  let nx = vx / travel;
  let ny = vy / travel;
  const mx = (cx + px) * 0.5;
  const my = (cy + py) * 0.5;

  // Lush silky curl cylinder radius (~0.092 mid-turn -> spans 8-9 mesh segments, casts deep LeafThrough-grade 3D shadow!)
  const desiredR = Math.min(0.095, travel * 0.34);
  const reqClear = HALF_PI * desiredR + 0.008;

  const spineClearanceFor = (testNx: number, testNy: number) => {
    const clearTop = mx * testNx + (my - HALF_H) * testNy;
    const clearBot = mx * testNx + (my + HALF_H) * testNy;
    return Math.min(clearTop, clearBot);
  };

  let clearance = spineClearanceFor(nx, ny);

  // SPINE-TAUT ANGLE RELAXATION:
  // If a steep diagonal pull brings the crease too close to a top/bottom spine corner,
  // smoothly relax ny -> 0 (just as real bound paper pulls taut against the binding!)
  // so the cylinder radius NEVER collapses to zero along a diagonal -> 100% ZERO sawtooth jaggies!
  if (clearance < reqClear && Math.abs(ny) > 1e-4) {
    const vertClear = spineClearanceFor(dir, 0); // = mx * dir >= 0
    if (vertClear >= reqClear) {
      let lo = 0;
      let hi = 1;
      for (let iter = 0; iter < 10; iter++) {
        const mid = (lo + hi) * 0.5;
        const tNy = ny * mid;
        const tNx = dir * Math.sqrt(Math.max(0, 1 - tNy * tNy));
        if (spineClearanceFor(tNx, tNy) >= reqClear) lo = mid;
        else hi = mid;
      }
      ny *= lo;
      nx = dir * Math.sqrt(Math.max(0, 1 - ny * ny));
      clearance = spineClearanceFor(nx, ny);
    } else {
      // Near final spine crossing (last ~14% of turn): fold is purely vertical (aligned with grid columns!)
      // so tapering radius cleanly to 0 produces a razor-straight vertical crease with ZERO jaggies!
      nx = dir;
      ny = 0;
      clearance = vertClear;
    }
  }

  const rSpine = Math.max(0, (clearance - 0.002) / HALF_PI);
  const radius = Math.max(0, Math.min(desiredR, rSpine));

  return { mx, my, nx, ny, radius, travel };
}

// ---------------------------------------------------------------------------
// Unified Vertex + Fragment Shader:
//  - Resting open pages: 100% LeafThrough 4-zone arch + 3-octave FBM wrinkles + cotton-rag fiber grain + ink gloss
//  - Active interior turn: Custom WeChat Read finger-locked 3D cylindrical corner-peel + lush ridge/flap shadow!
//  - Hardcover & Closing: Clean rigid spine-hinge rotation with ZERO interior bleed-through!
// ---------------------------------------------------------------------------
const HYBRID_BOOK_VERTEX_GLSL = /* glsl */ `
const float SHEET_ASPECT = ${H.toFixed(5)};
const float HALF_H = ${HALF_H.toFixed(5)};
const float PI_VAL = 3.14159265;
const float HALF_PI_VAL = 1.57079633;
const float NORMAL_EPSILON = ${NORMAL_EPSILON.toFixed(4)};
const float SHADOW_OFFSET_X = 0.004;

// LeafThrough resting arch profile (generous luminous dome + deep gutter valley!)
const float LIFT_MAX_X = 0.14;
const float LIFT_MAX_Z = 0.050;
const float LIFT_DIP_X = 0.56;
const float LIFT_DIP_Z = 0.041;
const float LIFT_MID_X = 0.72;
const float LIFT_MID_Z = 0.048;
const float LIFT_EDGE_Z = 0.033;
const float WRINKLE_AMP = 0.045;

uniform float uDir;
uniform float uFoldActive;
uniform float uRigidHinge;
uniform float uHingeAngle;
uniform vec2 uFoldM;
uniform vec2 uFoldN;
uniform float uRadius;
uniform float uBulgeScale;
uniform float uWrinkleScale;
uniform float uWrinkleSide;
uniform float uFlipProgress;
uniform float uStackLift;
uniform float uStackGap;

attribute vec3 aNoise;

float sheetRestingLift(float x) {
  if (x <= LIFT_MAX_X) return LIFT_MAX_Z * sin((x / LIFT_MAX_X) * HALF_PI_VAL);
  if (x <= LIFT_DIP_X) return mix(LIFT_MAX_Z, LIFT_DIP_Z, smoothstep(LIFT_MAX_X, LIFT_DIP_X, x));
  if (x <= LIFT_MID_X) return mix(LIFT_DIP_Z, LIFT_MID_Z, smoothstep(LIFT_DIP_X, LIFT_MID_X, x));
  float t = (x - LIFT_MID_X) / (1.0 - LIFT_MID_X);
  return mix(LIFT_MID_Z, LIFT_EDGE_Z, 1.0 - cos(t * HALF_PI_VAL));
}

vec3 evalBookSheet(vec2 uv, float noise, out float creaseU, out vec3 analyticN) {
  float x = uv.x;
  float y = (uv.y - 0.5) * SHEET_ASPECT;

  float lift = sheetRestingLift(x) * uBulgeScale * uStackLift;
  float wrinkle = uWrinkleSide * (mix(noise, 1.0 - noise, uFlipProgress) - 0.5) * smoothstep(0.0, 0.35, x) * WRINKLE_AMP * uWrinkleScale * uStackLift;

  // Mode 1: Rigid hardcover hinge (Front/Back boards & monotonic closing sequence)
  if (uRigidHinge > 0.5) {
    creaseU = -1.0;
    float ca = cos(uHingeAngle);
    float sa = sin(uHingeAngle);
    float flatFactor = 1.0 - sin(uHingeAngle);
    analyticN = normalize(vec3(-sa, 0.0, ca));
    return vec3(x * ca, y, x * sa + (lift + wrinkle) * flatFactor + uStackGap);
  }

  vec2 basePos = vec2(uDir * x, y);

  // Mode 2: Resting open interior page (exact LeafThrough resting arch + organic FBM wrinkles!)
  if (uFoldActive < 0.5) {
    creaseU = -1.0;
    analyticN = vec3(0.0, 0.0, uDir);
    return vec3(basePos, lift + wrinkle + uStackGap);
  }

  // Mode 3: Custom WeChat Read finger-locked 3D cylindrical curl!
  float dSigned = dot(basePos - uFoldM, uFoldN);
  float u = dSigned + HALF_PI_VAL * uRadius;
  creaseU = u;

  // CRITICAL Z-SEPARATION FIX:
  // Ride the unfolded sheet, cylindrical roll, and folded flap strictly ABOVE the max resting dome + wrinkle
  // of every stationary sheet underneath -> 100% ZERO underlying page slice-through at every curl angle!
  float baseZ = max(lift + wrinkle, lift + 0.018);

  vec3 p;
  if (u <= 0.0) {
    p = vec3(basePos, baseZ);
    analyticN = vec3(0.0, 0.0, uDir);
  } else if (uRadius > 1e-4 && u < PI_VAL * uRadius) {
    float theta = u / uRadius;
    float frac = theta / PI_VAL;
    vec2 xy = basePos + (uRadius * sin(theta) - u) * uFoldN;
    float destDomeZ = sheetRestingLift(clamp(abs(xy.x), 0.0, 1.0)) * uBulgeScale + 0.022;
    float supportZ = mix(baseZ, max(baseZ, destDomeZ), smoothstep(0.0, 0.60, frac));
    float flapPad = 0.004 * smoothstep(0.60, 1.0, frac);
    float z = supportZ + uRadius * (1.0 - cos(theta)) + flapPad;
    p = vec3(xy, z);
    analyticN = normalize(vec3(-sin(theta) * uFoldN, cos(theta))) * uDir;
  } else {
    vec2 xy = basePos + (PI_VAL * uRadius - 2.0 * u) * uFoldN;
    float destDomeZ = sheetRestingLift(clamp(abs(xy.x), 0.0, 1.0)) * uBulgeScale + 0.022;
    float supportZ = max(baseZ, destDomeZ);
    float z = supportZ + 2.0 * uRadius + 0.004;
    p = vec3(xy, z);
    analyticN = vec3(0.0, 0.0, -uDir);
  }

  p.z += uStackGap;
  return p;
}
`;

function createHybridSheetMaterial(
  frontTex: THREE.Texture,
  backTex: THREE.Texture,
  patternTex: THREE.Texture,
  frontIsCover: boolean,
  backIsCover: boolean
): {
  material: THREE.MeshStandardMaterial;
  depthMaterial: THREE.MeshDepthMaterial;
  uniforms: Record<string, THREE.IUniform>;
} {
  const uniforms: Record<string, THREE.IUniform> = {
    uDir: { value: 1.0 },
    uFoldActive: { value: 0.0 },
    uRigidHinge: { value: frontIsCover || backIsCover ? 1.0 : 0.0 },
    uHingeAngle: { value: 0.0 },
    uFoldM: { value: new THREE.Vector2(1, 0) },
    uFoldN: { value: new THREE.Vector2(1, 0) },
    uRadius: { value: 0.0 },
    uBulgeScale: { value: 0.0 },
    uWrinkleScale: { value: 0.0 },
    uWrinkleSide: { value: -1.0 },
    uFlipProgress: { value: 0.0 },
    uStackLift: { value: 1.0 },
    uStackGap: { value: 0.0 },
    uFrontIsCover: { value: frontIsCover ? 1.0 : 0.0 },
    uBackIsCover: { value: backIsCover ? 1.0 : 0.0 },
    uFront: { value: frontTex },
    uBack: { value: backTex },
    uPattern: { value: patternTex },
  };

  // Exact LeafThrough editorial paper PBR balance (silky arch sheen + tactile cotton tooth!)
  const material = new THREE.MeshStandardMaterial({
    side: THREE.DoubleSide,
    roughness: 0.50,
    metalness: 0.17,
  });

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      `${HYBRID_BOOK_VERTEX_GLSL}\nvarying vec2 vSheetUv;\nvarying float vCreaseU;\n` +
      shader.vertexShader
        .replace(
          '#include <beginnormal_vertex>',
          `#include <beginnormal_vertex>
          float cU0, cUx, cUy;
          vec3 aN0, aNx, aNy;
          vec3 sheetP = evalBookSheet(uv, aNoise.x, cU0, aN0);
          if (uFoldActive > 0.5 && cU0 >= 0.0) {
            // Exact smooth analytic cylinder normal across the curling ridge & flap (zero stair-stepping!)
            objectNormal = aN0;
          } else {
            // Exact LeafThrough finite-difference normal across the resting page dome & subtle FBM wrinkles!
            vec2 sheetStep = vec2(NORMAL_EPSILON, NORMAL_EPSILON / SHEET_ASPECT);
            vec3 sheetPx = evalBookSheet(uv + vec2(sheetStep.x, 0.0), aNoise.y, cUx, aNx);
            vec3 sheetPy = evalBookSheet(uv + vec2(0.0, sheetStep.y), aNoise.z, cUy, aNy);
            vec3 fdN = normalize(cross(sheetPx - sheetP, sheetPy - sheetP));
            objectNormal = uFoldActive > 0.5
              ? normalize(mix(fdN, aN0, smoothstep(-0.05, 0.0, cU0)))
              : fdN;
          }`
        )
        .replace(
          '#include <begin_vertex>',
          `vec3 transformed = sheetP;
          vSheetUv = uv;
          vCreaseU = cU0;`
        );

    shader.fragmentShader =
      `const float SHEET_ASPECT = ${H.toFixed(5)};
      const float PATTERN_SIZE = 1.46;
      const float PATTERN_ROUGHNESS = 0.33;
      const float INK_GLOSS = 0.33;
      uniform sampler2D uFront;
      uniform sampler2D uBack;
      uniform sampler2D uPattern;
      uniform float uFrontIsCover;
      uniform float uBackIsCover;
      uniform float uFoldActive;
      uniform float uRadius;
      varying vec2 vSheetUv;
      varying float vCreaseU;\n` +
      shader.fragmentShader
        .replace(
          '#include <normal_fragment_begin>',
          `vec3 normal = normalize(vNormal);
          normal *= gl_FrontFacing ? 1.0 : -1.0;
          vec3 nonPerturbedNormal = normal;`
        )
        .replace(
          '#include <map_fragment>',
          `vec4 frontColor = texture2D(uFront, vSheetUv);
          vec4 backColor = texture2D(uBack, vec2(1.0 - vSheetUv.x, vSheetUv.y));
          vec4 faceColor = gl_FrontFacing ? frontColor : backColor;
          vec4 otherColor = gl_FrontFacing ? backColor : frontColor;
          float isCoverFace = gl_FrontFacing ? uFrontIsCover : uBackIsCover;
          float isHardcoverSheet = max(uFrontIsCover, uBackIsCover);
          float showThrough = (1.0 - isHardcoverSheet) * 0.042;
          vec3 sheetRgb = faceColor.rgb * mix(vec3(1.0), otherColor.rgb, showThrough);

          // Subtle physical self-occlusion inside the cylindrical curl valley (enhances 3D roll depth alongside real shadow map!)
          if (uFoldActive > 0.5 && uRadius > 0.002) {
            float arcLen = 3.14159265 * uRadius;
            if (vCreaseU < 0.0) {
              float approachAO = exp(vCreaseU / max(0.035, uRadius * 1.4)) * 0.12;
              sheetRgb *= (1.0 - approachAO);
            } else if (vCreaseU < arcLen) {
              float tCyl = vCreaseU / arcLen;
              float innerValley = (1.0 - smoothstep(0.0, 0.25, tCyl)) * 0.11;
              sheetRgb *= (1.0 - innerValley);
            } else {
              float backDist = vCreaseU - arcLen;
              float flapValley = exp(-backDist / max(0.04, uRadius * 1.7)) * 0.13;
              sheetRgb *= (1.0 - flapValley);
            }
          }

          diffuseColor *= vec4(sheetRgb, 1.0);
          float inkAmount = 1.0 - dot(faceColor.rgb, vec3(0.299, 0.587, 0.114));`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor *= 1.0 - inkAmount * INK_GLOSS;
          float paperPattern = texture2D(uPattern, vSheetUv * PATTERN_SIZE * vec2(1.0, SHEET_ASPECT)).r;
          paperPattern = 2.0 * pow(paperPattern, 7.0);
          float patRough = mix(PATTERN_ROUGHNESS, 0.08, isCoverFace);
          roughnessFactor = clamp(mix(roughnessFactor, 1.0, clamp(paperPattern * patRough, 0.0, 1.0)), 0.0, 1.0);`
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `#include <metalnessmap_fragment>
          metalnessFactor = mix(metalnessFactor, 0.02, isCoverFace);`
        )
        .replace(
          '#include <opaque_fragment>',
          `#include <opaque_fragment>
          float patDarken = mix(0.17, 0.0, isCoverFace);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.0), paperPattern * patDarken);`
        );

    shader.fragmentShader = patchSoftBasicShadows(shader.fragmentShader);
  };
  material.customProgramCacheKey = () => 'hybrid-leaf-wechat-sheet-v1';

  const depthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    side: THREE.DoubleSide,
  });
  depthMaterial.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      `${HYBRID_BOOK_VERTEX_GLSL}\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `float dCu;
        vec3 dAn;
        vec3 transformed = evalBookSheet(uv, aNoise.x, dCu, dAn) - vec3(SHADOW_OFFSET_X, 0.0, 0.0);`
      );
  };
  depthMaterial.customProgramCacheKey = () => 'hybrid-leaf-wechat-depth-v1';

  return { material, depthMaterial, uniforms };
}

function stackLift(index: number, count: number, progress: number): number {
  if (count <= 1) return 1;
  return 0.31 + (0.69 * (index + (count - 1 - 2 * index) * (1 - progress))) / (count - 1);
}

function sheetsUnder(index: number, count: number, progress: number): number {
  const t = THREE.MathUtils.clamp((progress - 0.25) / 0.5, 0, 1);
  return count - 1 - index + (2 * index - count + 1) * t * t * (3 - 2 * t);
}

/**
 * Unified Single-Book 3D Reader combining:
 *  - Custom WeChat Read (微信读书仿真翻页) 1-to-1 finger-locked 3D corner-peel cylindrical curl (with zero sawtooth jaggies!)
 *  - Authentic LeafThrough cotton-rag paper texture, resting page dome, organic FBM wrinkles, ink gloss & 2048px Vogel-disk soft cast shadows
 *  - Seamless single-book 3D shelf flight & strictly monotonic cover-outside closing (plus solid 180° flip close from Back Cover!)
 *  - Direct in-page clickable hotspots & calm hover behavior (only turns on click or press/drag!)
 */
export class ConicalBookReader {
  private mountEl: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private bookGroup = new THREE.Group();
  private leftBoardMesh: THREE.Mesh;
  private rightBoardMesh: THREE.Mesh;
  private spineBridgeMesh: THREE.Mesh;
  private closedSpineMesh: THREE.Mesh;
  private closedBlockMesh: THREE.Mesh;
  private closedBackMesh: THREE.Mesh;
  private hotspotHighlightMesh: THREE.Mesh;
  private shadowFloor: THREE.Mesh;
  private sunLight: THREE.DirectionalLight;
  private sheets: SheetState[] = [];
  private hotspots: PageHotspot[];
  private disposables: { dispose: () => void }[] = [];
  private sheetDisposables: { dispose: () => void }[] = [];
  private sheetGeo!: THREE.PlaneGeometry;
  private patternTex!: THREE.CanvasTexture;
  private blankTex!: THREE.CanvasTexture;
  private openOffsetX = 0;

  // Exact world-space launch & reading transforms
  private hasLaunchPose: boolean;
  private shelfPos = new THREE.Vector3();
  private shelfQuat = new THREE.Quaternion();
  private shelfScale = new THREE.Vector3(1, 1, 1);
  private pullPos = new THREE.Vector3();
  private readCenterPos = new THREE.Vector3();
  private readQuat = new THREE.Quaternion();
  private readScale = new THREE.Vector3(1, 1, 1);
  private camForward = new THREE.Vector3(0, 0, -1);
  private camUp = new THREE.Vector3(0, 1, 0);
  private camRight = new THREE.Vector3(1, 0, 0);
  private closedThickness = 0.20;

  private flightMode: 'idle' | 'opening' | 'closing-pages' | 'closing-fly' = 'idle';
  private flightProgress = 1;
  private flightStart = 0;
  private flightDuration = 560;
  private coverTriggered = false;
  private closingFromBack = false;
  private openEnvSmooth = 0;
  private flightResolve?: () => void;

  private current = 0;
  private pageCount: number;
  private callbacks: {
    onPageChange: (detail: PageChangeDetail) => void;
    onTurnStart?: () => void;
    onClickOutside?: () => void;
    onBackdropTarget?: (blurred: boolean) => void;
    onHotspotClick?: (hotspot: PageHotspot) => void;
  };

  // Drag & Hotspot state (calm on hover — never auto-curls!)
  private raycaster = new THREE.Raycaster();
  private bookPlane = new THREE.Plane();
  private hitVec = new THREE.Vector3();
  private drag: {
    pointerId: number;
    sheetIdx: number;
    dir: 1 | -1;
    cornerY: number;
    startClientX: number;
    startClientY: number;
    lastLocalX: number;
    velX: number;
    moved: boolean;
    pressedHotspot: PageHotspot | null;
    cornerTag: string;
  } | null = null;

  private rafId = 0;
  private lastNow = 0;
  private resizeObs: ResizeObserver;
  private abort = new AbortController();
  private disposed = false;
  private lastNotifiedKey = '';

  constructor(opts: ConicalBookOptions) {
    this.mountEl = opts.mountEl;
    this.pageCount = opts.canvases.length;
    this.hotspots = opts.hotspots;
    this.hasLaunchPose = Boolean(opts.launchPose);
    this.openOffsetX = opts.openOffsetX ?? 0;
    this.callbacks = {
      onPageChange: opts.onPageChange,
      onTurnStart: opts.onTurnStart,
      onClickOutside: opts.onClickOutside,
      onBackdropTarget: opts.onBackdropTarget,
      onHotspotClick: opts.onHotspotClick,
    };

    const w = Math.max(320, opts.mountEl.clientWidth || window.innerWidth);
    const h = Math.max(240, opts.mountEl.clientHeight || window.innerHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 2, 2.5));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Authentic LeafThrough luminous archival paper tonality (zero muddy ACES gray crush!)
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = SOFT_BASIC_SHADOW_CHUNK ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;cursor:grab;';
    opts.mountEl.innerHTML = '';
    opts.mountEl.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    const lp = opts.launchPose;
    const fov = lp ? lp.camFov : 32;
    this.camera = new THREE.PerspectiveCamera(fov, w / h, 0.04, 25);
    if (lp) {
      this.camera.position.copy(lp.camPos);
      this.camera.quaternion.copy(lp.camQuat);
      this.camera.updateMatrixWorld();
      this.closedThickness = THREE.MathUtils.clamp(lp.spec.thickness / lp.spec.depth, 0.12, 0.34);
    } else {
      this.camera.position.set(0, 0, 3.6);
      this.camera.lookAt(0, 0, 0);
      this.camera.updateMatrixWorld();
    }

    this.camForward.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    this.camUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();
    this.camRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();

    this.computeReadingAndShelfPoses(w, h, lp ?? null);

    // Authentic LeafThrough studio lighting: luminous sky bounce + raking side sun (-3.5, 1.3, 4.1)
    // Produces sweeping silky arch highlights, deep gutter depth, and crisp soft shadows under the curled flap!
    const hemi = new THREE.HemisphereLight('#fffdf9', '#a69d94', 1.46);
    this.scene.add(hemi);

    const S = this.readScale.y;
    this.sunLight = new THREE.DirectionalLight('#fffbf4', 2.02);
    const sunWorldPos = this.readCenterPos
      .clone()
      .addScaledVector(this.camRight, -3.5 * S)
      .addScaledVector(this.camUp, 1.3 * S)
      .addScaledVector(this.camForward, -4.1 * S);
    this.sunLight.position.copy(sunWorldPos);
    this.sunLight.target.position.copy(this.readCenterPos);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.left = -1.25 * S;
    this.sunLight.shadow.camera.right = 1.35 * S;
    this.sunLight.shadow.camera.top = 1.08 * S;
    this.sunLight.shadow.camera.bottom = -1.18 * S;
    this.sunLight.shadow.camera.near = 0.4 * S;
    this.sunLight.shadow.camera.far = 12.0 * S;
    this.sunLight.shadow.bias = -0.001;
    this.sunLight.shadow.radius = 2.6;
    this.scene.add(this.sunLight, this.sunLight.target);

    // Soft floating drop shadow receiver directly behind the book (Vogel-disk filtered!)
    const shadowFloorGeo = new THREE.PlaneGeometry(5.2, 3.8);
    const shadowFloorMat = new THREE.ShadowMaterial({ opacity: 0.24 });
    shadowFloorMat.onBeforeCompile = (program) => {
      program.fragmentShader = patchSoftBasicShadows(program.fragmentShader);
    };
    this.shadowFloor = new THREE.Mesh(shadowFloorGeo, shadowFloorMat);
    this.shadowFloor.position.set(0, 0, -0.022);
    this.shadowFloor.receiveShadow = true;
    this.bookGroup.add(this.shadowFloor);
    this.disposables.push(shadowFloorGeo, shadowFloorMat);

    // Subtle warm golden in-page hover highlight quad
    const hlGeo = new THREE.PlaneGeometry(1, 1);
    const hlMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#c88b32'),
      transparent: true,
      opacity: 0.16,
      depthTest: false,
      depthWrite: false,
    });
    this.hotspotHighlightMesh = new THREE.Mesh(hlGeo, hlMat);
    this.hotspotHighlightMesh.visible = false;
    this.hotspotHighlightMesh.renderOrder = 200;
    this.bookGroup.add(this.hotspotHighlightMesh);
    this.disposables.push(hlGeo, hlMat);

    // 3D Hardcover cloth/leather boards framing the open pages
    const boardMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(opts.coverColor),
      normalMap: opts.pbr.leather.nor,
      normalScale: new THREE.Vector2(0.42, 0.42),
      roughnessMap: opts.pbr.leather.rough,
      roughness: 0.60,
      metalness: 0.06,
      clearcoat: 0.12,
      clearcoatRoughness: 0.36,
    });
    const boardGeo = new THREE.BoxGeometry(1.028, H + 0.036, 0.016);
    const spineGeo = new THREE.BoxGeometry(0.050, H + 0.038, 0.018);
    this.disposables.push(boardMat, boardGeo, spineGeo);

    this.rightBoardMesh = new THREE.Mesh(boardGeo, boardMat);
    this.rightBoardMesh.position.set(0.514, 0, -0.014);
    this.rightBoardMesh.castShadow = true;
    this.rightBoardMesh.receiveShadow = true;

    this.leftBoardMesh = new THREE.Mesh(boardGeo, boardMat);
    this.leftBoardMesh.position.set(-0.514, 0, -0.014);
    this.leftBoardMesh.castShadow = true;
    this.leftBoardMesh.receiveShadow = true;

    this.spineBridgeMesh = new THREE.Mesh(spineGeo, boardMat);
    this.spineBridgeMesh.position.set(0, 0, -0.016);
    this.spineBridgeMesh.castShadow = true;

    // Closed-book physical 3D spine, layered page block & solid Back Cover
    const closedSpineGeo = new THREE.PlaneGeometry(this.closedThickness, H);
    closedSpineGeo.rotateY(-Math.PI / 2);
    let spineShellMat: THREE.MeshStandardMaterial;
    if (lp?.spineTexture?.image) {
      const spineCopyTex = new THREE.CanvasTexture(lp.spineTexture.image as HTMLCanvasElement);
      spineCopyTex.colorSpace = THREE.SRGBColorSpace;
      spineCopyTex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      spineCopyTex.needsUpdate = true;
      this.disposables.push(spineCopyTex);
      spineShellMat = new THREE.MeshStandardMaterial({
        map: spineCopyTex,
        normalMap: opts.pbr.leather.nor,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughness: 0.62,
        metalness: 0.06,
      });
    } else {
      spineShellMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(opts.coverColor),
        roughness: 0.62,
      });
    }
    this.disposables.push(closedSpineGeo, spineShellMat);
    this.closedSpineMesh = new THREE.Mesh(closedSpineGeo, spineShellMat);
    this.closedSpineMesh.position.set(-0.004, 0, -this.closedThickness * 0.5);
    this.closedSpineMesh.castShadow = true;

    const closedBlockGeo = new THREE.BoxGeometry(0.985, H - 0.02, this.closedThickness - 0.012);
    const closedBlockMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#e8dec9'),
      roughness: 0.88,
      metalness: 0.0,
    });
    this.disposables.push(closedBlockGeo, closedBlockMat);
    this.closedBlockMesh = new THREE.Mesh(closedBlockGeo, closedBlockMat);
    this.closedBlockMesh.position.set(0.495, 0, -this.closedThickness * 0.5);

    const closedBackGeo = new THREE.PlaneGeometry(1, H);
    closedBackGeo.rotateY(Math.PI);
    const closedBackTex = new THREE.CanvasTexture(opts.canvases[opts.canvases.length - 1]);
    closedBackTex.colorSpace = THREE.SRGBColorSpace;
    closedBackTex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    closedBackTex.needsUpdate = true;
    const closedBackMat = new THREE.MeshStandardMaterial({
      map: closedBackTex,
      roughness: 0.56,
      metalness: 0.08,
    });
    this.disposables.push(closedBackGeo, closedBackTex, closedBackMat);
    this.closedBackMesh = new THREE.Mesh(closedBackGeo, closedBackMat);
    this.closedBackMesh.position.set(0.5, 0, -this.closedThickness - 0.010);
    this.closedBackMesh.castShadow = true;

    this.bookGroup.add(
      this.rightBoardMesh,
      this.leftBoardMesh,
      this.spineBridgeMesh,
      this.closedSpineMesh,
      this.closedBlockMesh,
      this.closedBackMesh
    );
    this.scene.add(this.bookGroup);

    this.sheetGeo = createHighResSheetGeometry();
    this.patternTex = createPaperPatternTexture(this.renderer);
    this.disposables.push(this.sheetGeo, this.patternTex);

    const blankCanvas = document.createElement('canvas');
    blankCanvas.width = 4;
    blankCanvas.height = 4;
    const bCtx = blankCanvas.getContext('2d')!;
    bCtx.fillStyle = '#f8f4eb';
    bCtx.fillRect(0, 0, 4, 4);
    this.blankTex = new THREE.CanvasTexture(blankCanvas);
    this.blankTex.colorSpace = THREE.SRGBColorSpace;
    this.blankTex.needsUpdate = true;
    this.disposables.push(this.blankTex);

    const sheetCount = Math.ceil(opts.canvases.length / 2);
    this.current = opts.startClosed ? 0 : Math.min(1, sheetCount);
    this.rebuildSheetMeshes(opts.canvases, this.current);

    this.flightProgress = this.hasLaunchPose ? 0 : 1;
    this.updateAllSheets(0.016, performance.now());
    this.renderer.render(this.scene, this.camera);
    this.bindInput();

    this.resizeObs = new ResizeObserver(() => {
      if (this.disposed) return;
      const rw = Math.max(320, this.mountEl.clientWidth);
      const rh = Math.max(240, this.mountEl.clientHeight);
      this.renderer.setSize(rw, rh);
      this.camera.aspect = rw / rh;
      this.camera.updateProjectionMatrix();
      this.computeReadingAndShelfPoses(rw, rh, lp ?? null);
    });
    this.resizeObs.observe(this.mountEl);

    this.emitPageDetail();
    this.lastNow = performance.now();
    this.loop(this.lastNow);
  }

  private computeReadingAndShelfPoses(w: number, h: number, lp: BookLaunchPose | null): void {
    const aspect = w / Math.max(1, h);
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const tanHalf = Math.tan(vFov * 0.5);

    const S = lp ? lp.spec.height / H : 1.0;
    this.readScale.set(S, S, S);
    this.readQuat.copy(this.camera.quaternion);

    const fitW = 2.46 * S;
    const fitH = 1.40 * H * S;
    const dRead = Math.max((fitH * 0.5) / tanHalf, (fitW * 0.5) / (tanHalf * aspect));
    const visibleH = 2 * dRead * tanHalf;
    const visibleW = visibleH * aspect;

    this.readCenterPos
      .copy(this.camera.position)
      .addScaledVector(this.camForward, dRead)
      .addScaledVector(this.camRight, this.openOffsetX * visibleW)
      .addScaledVector(this.camUp, 0.022 * visibleH);

    if (lp) {
      const qAlign = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
      this.shelfQuat.copy(lp.bookQuat).multiply(qAlign);
      const localAnchor = new THREE.Vector3(
        lp.spec.thickness * 0.5,
        lp.spec.height * 0.5,
        lp.spec.depth * 0.5
      ).applyQuaternion(lp.bookQuat);
      this.shelfPos.copy(lp.bookPos).add(localAnchor);
      this.shelfScale.set(lp.spec.depth, lp.spec.height / H, lp.spec.depth);

      this.pullPos
        .copy(this.shelfPos)
        .lerp(this.readCenterPos, 0.36)
        .addScaledVector(this.camForward, -0.26);
    } else {
      this.shelfPos.copy(this.readCenterPos);
      this.shelfQuat.copy(this.readQuat);
      this.shelfScale.copy(this.readScale);
      this.pullPos.copy(this.readCenterPos);
    }
  }

  private screenToBookLocal(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);

    const planeNormal = this.camForward.clone().negate();
    this.bookPlane.setFromNormalAndCoplanarPoint(planeNormal, this.bookGroup.position);
    if (!this.raycaster.ray.intersectPlane(this.bookPlane, this.hitVec)) return null;
    this.bookGroup.updateMatrixWorld();
    return this.bookGroup.worldToLocal(this.hitVec.clone());
  }

  private findHotspotAt(local: THREE.Vector3): PageHotspot | null {
    if (this.flightMode !== 'idle' || this.drag) return null;
    if (Math.abs(local.y) > HALF_H) return null;

    let pageIdx = -1;
    let u = 0;
    if (local.x >= 0 && local.x <= 1) {
      if (this.current < this.sheets.length) {
        pageIdx = 2 * this.current;
        u = local.x;
      }
    } else if (local.x < 0 && local.x >= -1) {
      if (this.current > 0) {
        pageIdx = 2 * this.current - 1;
        u = local.x + 1.0;
      }
    }
    if (pageIdx < 0) return null;

    const canvasV = 0.5 - local.y / H;
    for (const hs of this.hotspots) {
      if (hs.pageIndex !== pageIdx) continue;
      if (u >= hs.x0 && u <= hs.x1 && canvasV >= hs.y0 && canvasV <= hs.y1) {
        return hs;
      }
    }
    return null;
  }

  private updateHotspotHighlight(hs: PageHotspot | null): void {
    if (!hs) {
      this.hotspotHighlightMesh.visible = false;
      return;
    }
    const isLeft = hs.pageIndex % 2 === 1;
    const xBase = isLeft ? -1.0 : 0.0;
    const cx = xBase + (hs.x0 + hs.x1) * 0.5;
    const cy = (0.5 - (hs.y0 + hs.y1) * 0.5) * H;
    const bw = hs.x1 - hs.x0;
    const bh = (hs.y1 - hs.y0) * H;
    this.hotspotHighlightMesh.scale.set(bw, bh, 1);
    this.hotspotHighlightMesh.position.set(cx, cy, 0.068);
    this.hotspotHighlightMesh.visible = true;
  }

  public refreshPageTexture(pageIndex: number): void {
    const sheet = this.sheets[pageIndex >> 1];
    if (!sheet) return;
    if (pageIndex % 2 === 0) sheet.frontTex.needsUpdate = true;
    else sheet.backTex.needsUpdate = true;
  }

  private bindInput(): void {
    const dom = this.renderer.domElement;
    const sig = this.abort.signal;

    dom.addEventListener(
      'pointermove',
      (e) => {
        if (this.flightMode !== 'idle') return;

        if (this.drag && e.pointerId === this.drag.pointerId) {
          const local = this.screenToBookLocal(e.clientX, e.clientY);
          if (!local) return;
          const dx = e.clientX - this.drag.startClientX;
          const dy = e.clientY - this.drag.startClientY;
          if (!this.drag.moved && dx * dx + dy * dy > 36) {
            this.drag.moved = true;
            this.drag.pressedHotspot = null;
            this.updateHotspotHighlight(null);
            this.callbacks.onTurnStart?.();
          }
          if (!this.drag.moved) return;

          const sheet = this.sheets[this.drag.sheetIdx];
          if (!sheet) return;

          const clamped = clampWeChatTarget(this.drag.dir, this.drag.cornerY, local.x, local.y);
          sheet.active = true;
          sheet.dir = this.drag.dir;
          sheet.cornerY = this.drag.cornerY;
          sheet.targetX = clamped.x;
          sheet.targetY = clamped.y;

          this.drag.velX = (clamped.x - this.drag.lastLocalX) / 0.016;
          this.drag.lastLocalX = clamped.x;

          const fold = computeWeChatFoldUniforms(sheet.dir, sheet.cornerY, clamped.x, clamped.y);
          this.mountEl.dataset.curlState = `${this.drag.cornerTag}|px=${clamped.x.toFixed(2)},py=${clamped.y.toFixed(2)}|nx=${fold.nx.toFixed(2)},ny=${fold.ny.toFixed(2)}|r=${fold.radius.toFixed(3)}`;
          return;
        }

        const local = this.screenToBookLocal(e.clientX, e.clientY);
        const minX = this.current === 0 ? -0.05 : -1.06;
        const maxX = this.current >= this.sheets.length ? 0.05 : 1.06;
        if (!local || local.x < minX || local.x > maxX || Math.abs(local.y) > HALF_H + 0.08) {
          this.updateHotspotHighlight(null);
          dom.style.cursor = 'default';
          return;
        }

        const hs = this.findHotspotAt(local);
        if (hs) {
          this.updateHotspotHighlight(hs);
          dom.style.cursor = 'pointer';
          dom.title = hs.label;
          return;
        }
        this.updateHotspotHighlight(null);
        dom.title = '';

        // Calm pages on hover — never auto-curl until the user clicks or presses/drags!
        const isRight = local.x >= 0;
        const canTurn = isRight ? this.current < this.sheets.length : this.current > 0;
        dom.style.cursor = canTurn ? 'grab' : 'default';
      },
      { signal: sig }
    );

    dom.addEventListener(
      'pointerleave',
      () => {
        if (!this.drag) this.updateHotspotHighlight(null);
      },
      { signal: sig }
    );

    dom.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0 || this.drag || this.flightMode !== 'idle') return;
        const local = this.screenToBookLocal(e.clientX, e.clientY);
        const minX = this.current === 0 ? -0.05 : -1.08;
        const maxX = this.current >= this.sheets.length ? 0.05 : 1.08;
        if (!local || local.x < minX || local.x > maxX || Math.abs(local.y) > HALF_H + 0.10) {
          this.callbacks.onClickOutside?.();
          return;
        }

        const pressedHotspot = this.findHotspotAt(local);
        const isRight = local.x >= 0;
        const dir: 1 | -1 = isRight ? 1 : -1;
        const canTurn = isRight ? this.current < this.sheets.length : this.current > 0;

        if (!canTurn) {
          if (pressedHotspot) this.callbacks.onHotspotClick?.(pressedHotspot);
          return;
        }

        const sheetIdx = isRight ? this.current : this.current - 1;
        const sheet = this.sheets[sheetIdx];
        if (!sheet) return;

        // Snap grabbed corner cleanly to Top Corner, Bottom Corner, or exact Middle-Edge Y
        const yNorm = local.y / HALF_H;
        const cornerY = yNorm > 0.28 ? HALF_H : yNorm < -0.28 ? -HALF_H : THREE.MathUtils.clamp(local.y, -HALF_H, HALF_H);
        const vTag = yNorm > 0.28 ? 'top' : yNorm < -0.28 ? 'bottom' : 'middle';
        const hTag = isRight ? 'right' : 'left';

        sheet.flight = null;
        sheet.rigidClose = null;
        if (!sheet.active) {
          sheet.dir = dir;
          sheet.cornerY = cornerY;
          sheet.pointerX = dir * 0.995;
          sheet.pointerY = cornerY;
          sheet.targetX = dir * 0.995;
          sheet.targetY = cornerY;
        }

        this.drag = {
          pointerId: e.pointerId,
          sheetIdx,
          dir,
          cornerY,
          startClientX: e.clientX,
          startClientY: e.clientY,
          lastLocalX: dir,
          velX: 0,
          moved: false,
          pressedHotspot,
          cornerTag: `${vTag}-${hTag}`,
        };

        dom.style.cursor = pressedHotspot ? 'pointer' : 'grabbing';
        try {
          dom.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      },
      { signal: sig }
    );

    const finishDrag = (e: PointerEvent) => {
      if (!this.drag || e.pointerId !== this.drag.pointerId) return;
      const d = this.drag;
      this.drag = null;
      dom.style.cursor = 'grab';
      try {
        dom.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }

      const sheet = this.sheets[d.sheetIdx];
      if (!sheet) return;

      const cancelled = e.type !== 'pointerup';

      // Clean click on an in-page hotspot -> activate without turning!
      if (!d.moved && !cancelled && d.pressedHotspot) {
        sheet.active = false;
        this.callbacks.onHotspotClick?.(d.pressedHotspot);
        return;
      }

      if (!d.moved) {
        if (!cancelled) {
          this.callbacks.onTurnStart?.();
          this.launchWeChatTurn(d.sheetIdx, d.dir, d.cornerY, d.dir > 0 ? 1 : 0, 560);
        } else {
          sheet.active = false;
        }
        return;
      }

      // Release after drag: commit turn if dragged > 20% across OR flicked briskly; otherwise spring cleanly back!
      const draggedFrac = d.dir > 0 ? (1.0 - sheet.pointerX) * 0.5 : (sheet.pointerX + 1.0) * 0.5;
      const flickCommit = d.dir > 0 ? d.velX < -1.8 : d.velX > 1.8;
      const commit = !cancelled && (draggedFrac >= 0.20 || flickCommit);
      const targetSide: 0 | 1 = d.dir > 0 ? (commit ? 1 : 0) : commit ? 0 : 1;
      const toX = targetSide === 1 ? -1.0 : 1.0;
      const toY = d.cornerY;
      const rem = Math.hypot(toX - sheet.pointerX, toY - sheet.pointerY);
      const dur = 180 + Math.sqrt(Math.max(0.05, rem)) * 270;

      sheet.flight = {
        dir: d.dir,
        cornerY: d.cornerY,
        fromX: sheet.pointerX,
        fromY: sheet.pointerY,
        toX,
        toY,
        commitSide: targetSide,
        arcY: commit ? -Math.sign(d.cornerY || -1) * 0.14 : 0,
        start: performance.now(),
        duration: dur,
      };
      this.commitSheetSide(d.sheetIdx, targetSide);
    };

    dom.addEventListener('pointerup', finishDrag, { signal: sig });
    dom.addEventListener('pointercancel', finishDrag, { signal: sig });
  }

  private commitSheetSide(sheetIdx: number, targetSide: 0 | 1): void {
    if (targetSide === 1 && sheetIdx >= this.current) {
      this.current = sheetIdx + 1;
      this.emitPageDetail();
    } else if (targetSide === 0 && sheetIdx < this.current) {
      this.current = sheetIdx;
      this.emitPageDetail();
    }
  }

  private launchWeChatTurn(
    sheetIdx: number,
    dir: 1 | -1,
    cornerY: number,
    targetSide: 0 | 1,
    durationMs = 560
  ): void {
    const sheet = this.sheets[sheetIdx];
    if (!sheet) return;
    const fromX = sheet.active ? sheet.pointerX : dir * 0.995;
    const fromY = sheet.active ? sheet.pointerY : cornerY;
    const toX = targetSide === 1 ? -1.0 : 1.0;
    const toY = cornerY;

    sheet.rigidClose = null;
    sheet.active = true;
    sheet.dir = dir;
    sheet.cornerY = cornerY;
    sheet.pointerX = fromX;
    sheet.pointerY = fromY;
    sheet.targetX = fromX;
    sheet.targetY = fromY;
    sheet.flight = {
      dir,
      cornerY,
      fromX,
      fromY,
      toX,
      toY,
      commitSide: targetSide,
      arcY: cornerY >= 0 ? -0.15 : 0.15,
      start: performance.now(),
      duration: Math.max(180, durationMs),
    };
    this.commitSheetSide(sheetIdx, targetSide);
  }

  public getDetail(): PageChangeDetail {
    const visiblePages: number[] = [];
    if (this.current === 0) {
      visiblePages.push(0);
    } else if (this.current >= this.sheets.length) {
      visiblePages.push(this.pageCount - 1);
    } else {
      const left = 2 * this.current - 1;
      const right = 2 * this.current;
      if (left >= 0 && left < this.pageCount) visiblePages.push(left);
      if (right >= 0 && right < this.pageCount) visiblePages.push(right);
    }
    return {
      page: visiblePages[0] ?? 0,
      visiblePages,
      pageCount: this.pageCount,
      layout: 'spread',
    };
  }

  private emitPageDetail(): void {
    const d = this.getDetail();
    const key = `${d.page}:${d.visiblePages.join(',')}`;
    if (key === this.lastNotifiedKey) return;
    this.lastNotifiedKey = key;
    this.callbacks.onPageChange(d);
  }

  public next(): boolean {
    if (this.flightMode !== 'idle' || this.current >= this.sheets.length) return false;
    this.callbacks.onTurnStart?.();
    this.launchWeChatTurn(this.current, 1, -HALF_H, 1, 560);
    return true;
  }

  public prev(): boolean {
    if (this.flightMode !== 'idle' || this.current <= 0) return false;
    this.callbacks.onTurnStart?.();
    this.launchWeChatTurn(this.current - 1, -1, -HALF_H, 0, 560);
    return true;
  }

  public goTo(page: number, animate = true): void {
    const targetPos = THREE.MathUtils.clamp(Math.ceil(page / 2), 0, this.sheets.length);
    if (!animate) {
      this.current = targetPos;
      for (const s of this.sheets) {
        s.flight = null;
        s.rigidClose = null;
        s.active = false;
        s.side = s.index < targetPos ? 1 : 0;
        s.progress = s.side;
      }
      this.emitPageDetail();
      return;
    }
    if (targetPos > this.current) {
      let delay = 0;
      for (let i = this.current; i < targetPos; i++) {
        window.setTimeout(() => {
          if (!this.disposed) this.launchWeChatTurn(i, 1, -HALF_H, 1, 480);
        }, delay);
        delay += 110;
      }
    } else if (targetPos < this.current) {
      let delay = 0;
      for (let i = this.current - 1; i >= targetPos; i--) {
        window.setTimeout(() => {
          if (!this.disposed) this.launchWeChatTurn(i, -1, -HALF_H, 0, 480);
        }, delay);
        delay += 110;
      }
    }
  }

  /**
   * ONE continuous single-book motion:
   * Pulls THIS EXACT 3D BOOK off its walnut shelf slot -> glides up to eyes -> directly opens its Front Cover!
   */
  public flyFromShelfAndOpen(): Promise<void> {
    return new Promise((resolve) => {
      if (this.disposed) {
        resolve();
        return;
      }
      if (!this.hasLaunchPose) {
        this.flightProgress = 1;
        this.flightMode = 'idle';
        this.callbacks.onBackdropTarget?.(true);
        this.launchWeChatTurn(0, 1, -HALF_H, 1, 520);
        window.setTimeout(() => resolve(), 480);
        return;
      }
      this.flightMode = 'opening';
      this.flightProgress = 0;
      this.flightStart = performance.now();
      this.flightDuration = 560;
      this.coverTriggered = false;
      this.closingFromBack = false;
      this.flightResolve = resolve;
      this.callbacks.onBackdropTarget?.(true);
    });
  }

  /**
   * Reverse continuous single-book motion (100% ZERO interior page bleed-through!):
   *  - From Back Cover: locks into solid closed hardcover rotated 180° and flips smoothly back onto the shelf!
   *  - From any Spread: closes ALL open sheets via strictly monotonic rigid hinge (innermost first, Front Cover outside!),
   *    and ONLY launches the closed-book return flight once every single sheet reaches 0!
   */
  public closeAndFlyBackToShelf(): Promise<void> {
    return new Promise((resolve) => {
      if (this.disposed) {
        resolve();
        return;
      }
      this.drag = null;
      this.updateHotspotHighlight(null);
      this.flightResolve = resolve;
      const now = performance.now();

      // Special case: book is ALREADY closed on its Back Cover!
      if (this.current >= this.sheets.length) {
        for (const s of this.sheets) {
          s.flight = null;
          s.rigidClose = null;
          s.active = false;
          s.side = 0;
          s.progress = 0;
        }
        this.current = 0;
        this.openEnvSmooth = 0;
        this.closingFromBack = true;
        this.emitPageDetail();

        if (!this.hasLaunchPose) {
          this.callbacks.onBackdropTarget?.(false);
          this.flightMode = 'idle';
          this.flightResolve = undefined;
          resolve();
          return;
        }
        this.callbacks.onBackdropTarget?.(false);
        this.flightMode = 'closing-fly';
        this.flightStart = now;
        this.flightDuration = 520;
        return;
      }

      this.closingFromBack = false;
      let anyOpen = false;
      const openTop = Math.max(0, this.current - 1);

      for (let i = this.sheets.length - 1; i >= 0; i--) {
        const s = this.sheets[i];
        s.flight = null;
        s.active = false;
        if (s.progress > 0.001) {
          anyOpen = true;
          const distFromInner = Math.max(0, openTop - i);
          const durMs = 240 + Math.min(distFromInner, 5) * 28;
          s.rigidClose = {
            from: s.progress,
            to: 0,
            start: now,
            duration: durMs,
          };
        } else {
          s.side = 0;
          s.progress = 0;
          s.rigidClose = null;
        }
      }

      this.current = 0;
      this.emitPageDetail();

      if (anyOpen) {
        this.flightMode = 'closing-pages';
      } else if (!this.hasLaunchPose) {
        this.callbacks.onBackdropTarget?.(false);
        this.flightMode = 'idle';
        this.flightResolve = undefined;
        resolve();
      } else {
        this.callbacks.onBackdropTarget?.(false);
        this.flightMode = 'closing-fly';
        this.flightStart = now;
        this.flightDuration = 460;
      }
    });
  }

  private updateBookWorldTransform(): void {
    const tRaw = THREE.MathUtils.clamp(this.flightProgress, 0, 1);
    const t = tRaw < 0.5 ? 4 * tRaw * tRaw * tRaw : 1 - Math.pow(-2 * tRaw + 2, 3) / 2;
    const omt = 1 - t;

    const coverP = this.sheets[0]?.progress ?? 0;
    const backP = this.sheets[this.sheets.length - 1]?.progress ?? 0;
    const flipAngle = this.closingFromBack ? PI * t : 0;
    const closedCenterShift = this.closingFromBack ? -0.5 * Math.cos(flipAngle) : -0.5 * (1 - coverP) + 0.5 * backP;
    const openShiftWorld = closedCenterShift * this.readScale.x;
    const targetEyePos = this.readCenterPos.clone().addScaledVector(this.camRight, openShiftWorld);

    this.bookGroup.position
      .copy(this.shelfPos)
      .multiplyScalar(omt * omt)
      .addScaledVector(this.pullPos, 2 * omt * t)
      .addScaledVector(targetEyePos, t * t);

    const startQuat = this.closingFromBack
      ? this.readQuat.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), PI))
      : this.readQuat;
    this.bookGroup.quaternion.copy(this.shelfQuat).slerp(startQuat, t);
    const midArc = Math.sin(t * PI);
    if (midArc > 0.001 && this.hasLaunchPose) {
      const carry = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0.06 * midArc, 0.14 * midArc, -0.04 * midArc)
      );
      this.bookGroup.quaternion.multiply(carry);
    }

    this.bookGroup.scale.lerpVectors(this.shelfScale, this.readScale, t);
    (this.shadowFloor.material as THREE.ShadowMaterial).opacity = 0.24 * t * t;
  }

  private updateAllSheets(dt: number, now: number): void {
    if (this.flightMode === 'opening') {
      const u = THREE.MathUtils.clamp((now - this.flightStart) / this.flightDuration, 0, 1);
      this.flightProgress = u;
      if (!this.coverTriggered && u >= 0.54) {
        this.coverTriggered = true;
        this.callbacks.onTurnStart?.();
        this.launchWeChatTurn(0, 1, -HALF_H, 1, 520);
      }
      if (u >= 1) {
        this.flightProgress = 1;
        this.flightMode = 'idle';
        const done = this.flightResolve;
        this.flightResolve = undefined;
        window.setTimeout(() => done?.(), 240);
      }
    } else if (this.flightMode === 'closing-fly') {
      const u = THREE.MathUtils.clamp((now - this.flightStart) / this.flightDuration, 0, 1);
      this.flightProgress = 1 - u;
      if (u >= 1) {
        this.flightProgress = 0;
        this.flightMode = 'idle';
        const done = this.flightResolve;
        this.flightResolve = undefined;
        done?.();
      }
    }

    const smoothDrag = 1 - Math.exp(-dt * 24);
    const smoothRelax = 1 - Math.exp(-dt * 14);

    // 1. Update each sheet's flight / drag / rigid-close progress
    for (const s of this.sheets) {
      if (s.rigidClose) {
        const rc = s.rigidClose;
        const u = THREE.MathUtils.clamp((now - rc.start) / rc.duration, 0, 1);
        const k = 0.5 * (1 - Math.cos(u * PI));
        s.progress = THREE.MathUtils.clamp(rc.from + (rc.to - rc.from) * k, 0, 1);
        if (u >= 1) {
          s.progress = rc.to;
          s.side = 0;
          s.rigidClose = null;
        }
      } else if (s.flight) {
        const f = s.flight;
        const u = THREE.MathUtils.clamp((now - f.start) / f.duration, 0, 1);
        const k = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
        const rawX = THREE.MathUtils.lerp(f.fromX, f.toX, k);
        const rawY = THREE.MathUtils.lerp(f.fromY, f.toY, k) + Math.sin(k * PI) * f.arcY;
        const clamped = clampWeChatTarget(f.dir, f.cornerY, rawX, rawY);
        s.active = true;
        s.dir = f.dir;
        s.cornerY = f.cornerY;
        s.pointerX = clamped.x;
        s.pointerY = clamped.y;
        s.progress = THREE.MathUtils.clamp((1.0 - s.pointerX) * 0.5, 0, 1);
        if (u >= 1) {
          s.side = f.commitSide;
          s.progress = f.commitSide;
          s.active = false;
          s.flight = null;
        }
      } else if (this.drag && this.drag.sheetIdx === s.index && this.drag.moved) {
        s.pointerX += (s.targetX - s.pointerX) * smoothDrag;
        s.pointerY += (s.targetY - s.pointerY) * smoothDrag;
        s.progress = THREE.MathUtils.clamp((1.0 - s.pointerX) * 0.5, 0, 1);
      } else if (s.active) {
        const restX = s.side === 1 ? -1.0 : 1.0;
        s.pointerX += (restX - s.pointerX) * smoothRelax;
        s.pointerY += (s.cornerY - s.pointerY) * smoothRelax;
        s.progress = THREE.MathUtils.clamp((1.0 - s.pointerX) * 0.5, 0, 1);
        if (Math.hypot(restX - s.pointerX, s.cornerY - s.pointerY) < 0.008) {
          s.active = false;
          s.progress = s.side;
        }
      } else {
        s.progress = s.side;
      }
    }

    // 2. STRICT CLOSING INVARIANT: every interior page stays tucked strictly INSIDE the closing Front Cover!
    if (this.flightMode === 'closing-pages') {
      const coverP = this.sheets[0]?.progress ?? 0;
      let maxProg = coverP;
      for (let i = 1; i < this.sheets.length; i++) {
        const ceiling = Math.max(0, coverP - 0.018 * i);
        if (this.sheets[i].progress > ceiling) {
          this.sheets[i].progress = ceiling;
        }
        maxProg = Math.max(maxProg, this.sheets[i].progress);
      }

      if (maxProg <= 0.002 && this.sheets.every((s) => !s.rigidClose)) {
        for (const s of this.sheets) {
          s.progress = 0;
          s.side = 0;
          s.active = false;
          s.rigidClose = null;
        }
        if (!this.hasLaunchPose) {
          this.callbacks.onBackdropTarget?.(false);
          this.flightMode = 'idle';
          const done = this.flightResolve;
          this.flightResolve = undefined;
          done?.();
        } else {
          this.callbacks.onBackdropTarget?.(false);
          this.flightMode = 'closing-fly';
          this.flightStart = now;
          this.flightDuration = 460;
        }
      }
    }

    // 3. Smooth open envelope for LeafThrough resting arch & paper wrinkles (0 when closed/closing!)
    const coverP = this.sheets[0]?.progress ?? 1;
    const backP = this.sheets[this.sheets.length - 1]?.progress ?? 0;
    const targetOpenEnv =
      this.flightMode === 'closing-pages' || this.flightMode === 'closing-fly'
        ? 0
        : THREE.MathUtils.smoothstep(coverP, 0.35, 0.92) * (1 - THREE.MathUtils.smoothstep(backP, 0.08, 0.65));
    this.openEnvSmooth += (targetOpenEnv - this.openEnvSmooth) * (1 - Math.exp(-dt * 18));
    const openEnv = this.openEnvSmooth < 0.002 ? 0 : this.openEnvSmooth;
    const fullyClosed = coverP < 0.012;
    const count = this.sheets.length;

    // 4. Push exact Hybrid LeafThrough Paper + Custom WeChat Read Curl uniforms
    for (const s of this.sheets) {
      const i = s.index;
      s.mesh.visible = fullyClosed ? i === 0 : true;

      const depth = i >= this.current ? i - this.current : this.current - 1 - i;
      const turning = s.active || s.rigidClose !== null;
      const rawLift = s.liftBase + s.liftSpan * s.progress;
      const topBoost = Math.max(0, 1 - depth * 0.28);
      const effectiveLift = Math.max(rawLift, 0.35 + 0.65 * topBoost);

      let bulgeScale = openEnv;
      let wrinkleScale = openEnv;
      if (s.frontIsCover) {
        const landedLeft = THREE.MathUtils.smoothstep(s.progress, 0.90, 1.0);
        bulgeScale = openEnv * landedLeft * 0.80;
        wrinkleScale = openEnv * landedLeft * 0.45;
      } else if (s.backIsCover) {
        const landedRight = 1 - THREE.MathUtils.smoothstep(s.progress, 0.0, 0.10);
        bulgeScale = openEnv * landedRight * 0.80;
        wrinkleScale = openEnv * landedRight * 0.45;
      }

      const u = s.uniforms;
      u.uFlipProgress.value = s.progress;
      u.uWrinkleSide.value = -Math.cos(s.progress * PI);
      u.uBulgeScale.value = bulgeScale;
      u.uWrinkleScale.value = wrinkleScale;
      u.uStackLift.value = s.active ? 1.0 : effectiveLift;
      u.uStackGap.value = s.active
        ? SHEET_GAP * count + 0.014
        : SHEET_GAP * sheetsUnder(i, count, s.progress);

      if (this.flightMode === 'closing-pages' || s.isHardcover) {
        // Hardcover Front/Back covers & closing sequence use clean rigid spine-hinge rotation!
        u.uRigidHinge.value = 1.0;
        u.uHingeAngle.value = s.progress * PI;
        u.uFoldActive.value = 0.0;
        u.uRadius.value = 0.0;
      } else if (s.active) {
        // Custom WeChat Read finger-locked 3D cylindrical corner-peel (with Spine-Taut Relaxation -> ZERO jaggies!)
        const fold = computeWeChatFoldUniforms(s.dir, s.cornerY, s.pointerX, s.pointerY);
        u.uRigidHinge.value = 0.0;
        u.uDir.value = s.dir;
        u.uFoldActive.value = 1.0;
        u.uFoldM.value.set(fold.mx, fold.my);
        u.uFoldN.value.set(fold.nx, fold.ny);
        u.uRadius.value = fold.radius;
      } else {
        // Resting open interior page: pure LeafThrough resting arch + organic FBM wrinkles!
        u.uRigidHinge.value = 0.0;
        u.uDir.value = s.side === 1 ? -1.0 : 1.0;
        u.uFoldActive.value = 0.0;
        u.uRadius.value = 0.0;
      }

      s.mesh.castShadow = s.mesh.visible && (depth < 3 || turning);
      const mat = s.mesh.material as THREE.MeshStandardMaterial;
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = 0;
      mat.polygonOffsetUnits = turning ? -(count + 4) : -(count - Math.min(depth, count));
      s.mesh.renderOrder = turning ? 50 + i : depth;
    }

    // 5. Morph closed 3D spine, page block & back cover cleanly with open hardcover boards
    const closedFrac = THREE.MathUtils.clamp(1 - coverP * 2.2, 0, 1);

    this.closedSpineMesh.visible = closedFrac > 0.02;
    this.closedSpineMesh.scale.set(1, 1, Math.max(0.05, closedFrac));
    this.closedSpineMesh.position.z = -this.closedThickness * 0.5 * closedFrac;

    this.closedBlockMesh.visible = closedFrac > 0.02;
    this.closedBlockMesh.scale.set(1, 1, Math.max(0.05, closedFrac));
    this.closedBlockMesh.position.z = -this.closedThickness * 0.5 * closedFrac;

    this.closedBackMesh.visible = closedFrac > 0.02;
    this.closedBackMesh.position.z = -this.closedThickness * closedFrac - 0.010;

    this.rightBoardMesh.visible = backP < 0.10;
    this.rightBoardMesh.position.set(0.514, 0, THREE.MathUtils.lerp(-0.014, -this.closedThickness, closedFrac));

    this.leftBoardMesh.visible = coverP > 0.90;
    this.leftBoardMesh.position.set(-0.514, 0, -0.014);

    this.spineBridgeMesh.visible = closedFrac < 0.85 && backP < 0.85;

    this.updateBookWorldTransform();
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastNow) / 1000));
    this.lastNow = now;
    this.updateAllSheets(dt, now);
    this.renderer.render(this.scene, this.camera);
  };

  private rebuildSheetMeshes(canvases: HTMLCanvasElement[], initialCurrent: number): void {
    for (const s of this.sheets) {
      this.bookGroup.remove(s.mesh);
    }
    this.sheets = [];
    for (const d of this.sheetDisposables) d.dispose();
    this.sheetDisposables = [];

    const maxAniso = Math.min(16, this.renderer.capabilities.getMaxAnisotropy());
    const makePageTex = (canvas: HTMLCanvasElement) => {
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = maxAniso;
      tex.needsUpdate = true;
      this.sheetDisposables.push(tex);
      return tex;
    };

    this.pageCount = canvases.length;
    const sheetCount = Math.ceil(canvases.length / 2);
    this.current = THREE.MathUtils.clamp(initialCurrent, 0, sheetCount);

    for (let i = 0; i < sheetCount; i++) {
      const frontTex = makePageTex(canvases[2 * i]);
      const backTex = canvases[2 * i + 1] ? makePageTex(canvases[2 * i + 1]) : this.blankTex;
      const frontIsCover = i === 0;
      const backIsCover = i === sheetCount - 1;
      const isHardcover = frontIsCover || backIsCover;
      const { material, depthMaterial, uniforms } = createHybridSheetMaterial(
        frontTex,
        backTex,
        this.patternTex,
        frontIsCover,
        backIsCover
      );
      this.sheetDisposables.push(material, depthMaterial);

      const mesh = new THREE.Mesh(this.sheetGeo, material);
      mesh.customDepthMaterial = depthMaterial;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.bookGroup.add(mesh);

      const initialSide: 0 | 1 = i < this.current ? 1 : 0;
      const lift0 = stackLift(i, sheetCount, 0);
      const lift1 = stackLift(i, sheetCount, 1);

      this.sheets.push({
        index: i,
        isHardcover,
        frontIsCover,
        backIsCover,
        mesh,
        uniforms,
        frontTex,
        backTex,
        side: initialSide,
        active: false,
        dir: initialSide === 1 ? -1 : 1,
        cornerY: -HALF_H,
        pointerX: initialSide === 1 ? -1 : 1,
        pointerY: -HALF_H,
        targetX: initialSide === 1 ? -1 : 1,
        targetY: -HALF_H,
        progress: initialSide,
        liftBase: lift0,
        liftSpan: lift1 - lift0,
        flight: null,
        rigidClose: null,
      });
    }
  }

  public replaceCanvases(
    canvases: HTMLCanvasElement[],
    hotspots: PageHotspot[],
    targetSpread = 1
  ): void {
    if (this.disposed) return;
    this.drag = null;
    this.updateHotspotHighlight(null);
    this.hotspots = hotspots;
    this.rebuildSheetMeshes(canvases, targetSpread);

    const backMat = this.closedBackMesh.material as THREE.MeshStandardMaterial;
    if (backMat.map && canvases.length > 0) {
      backMat.map.image = canvases[canvases.length - 1];
      backMat.map.needsUpdate = true;
    }

    this.lastNotifiedKey = '';
    this.emitPageDetail();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.abort.abort();
    this.resizeObs.disconnect();
    for (const d of this.sheetDisposables) d.dispose();
    for (const d of this.disposables) d.dispose();
    this.renderer.dispose();
    this.mountEl.innerHTML = '';
  }
}
