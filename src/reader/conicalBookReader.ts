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
  onPageChange: (detail: PageChangeDetail) => void;
  onTurnStart?: () => void;
  onClickOutside?: () => void;
  onBackdropTarget?: (blurred: boolean) => void;
  onHotspotClick?: (hotspot: PageHotspot) => void;
}

interface SheetState {
  index: number;
  isHardcover: boolean;
  mesh: THREE.Mesh;
  uniforms: Record<string, THREE.IUniform>;
  frontTex: THREE.CanvasTexture;
  backTex: THREE.CanvasTexture;
  /** Logical resting side: 0 = right side, 1 = left side */
  side: 0 | 1;
  /** Smoothly interpolated fold state (WeChat Read simulation curl!) */
  active: boolean;
  dir: 1 | -1;          // +1 = curling from right (+1) -> left (-1), -1 = left (-1) -> right (+1)
  cornerY: number;      // grabbed edge Y in [-HALF_H, +HALF_H]
  pointerX: number;     // current finger/corner target X in [-1, +1]
  pointerY: number;     // current finger/corner target Y in [-HALF_H*1.3, +HALF_H*1.3]
  targetX: number;
  targetY: number;
  /** Normalized progress in [0..1] (0 = flat on right, 1 = flat on left) */
  progress: number;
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
}

const H = PAGE_ASPECT; // ~1.320
const HALF_H = H * 0.5;
const PI = Math.PI;
const HALF_PI = Math.PI * 0.5;

function createPaperGrainTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    const chainLine = y % 6 === 0 ? -7 : 0;
    for (let x = 0; x < size; x++) {
      let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      const r = ((n ^ (n >>> 16)) >>> 0) / 4294967295;
      const v = Math.max(0, Math.min(255, Math.round(138 + (r - 0.5) * 44 + chainLine)));
      const idx = (y * size + x) * 4;
      img.data[idx] = v;
      img.data[idx + 1] = v;
      img.data[idx + 2] = v;
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Clamps finger/pointer target P=(px, py) strictly inside the physical spine-hinge reach circles
 * of grabbed edge point C=(dir, cy) so the paper NEVER stretches or detaches from spine x = 0!
 * Exact classic WeChat Read (微信读书仿真翻页) / Apple Books 2-circle geometric constraint.
 */
function clampWeChatTarget(dir: 1 | -1, cy: number, rawX: number, rawY: number): { x: number; y: number } {
  let x = rawX;
  let y = rawY;

  // Never drag past the starting outer edge
  if (dir > 0) x = Math.min(0.999, Math.max(-1.0, x));
  else x = Math.max(-0.999, Math.min(1.0, x));

  // Keep vertical pull naturally bounded by the book's top/bottom edges & ease toward horizontal
  // as the fold crosses the spine binding (prevents bottom/top paper corner jutting out past book edges!)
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

  // Spine-circle 2: distance from top spine hinge (0, +HALF_H) <= dist((dir, cy), (0, +HALF_H))
  const rTop = Math.hypot(1.0, cy - HALF_H) - 0.001;
  const dTop = Math.hypot(x, y - HALF_H);
  if (dTop > rTop) {
    const s = rTop / dTop;
    x *= s;
    y = HALF_H + (y - HALF_H) * s;
  }

  // Spine-circle 3: distance from bottom spine hinge (0, -HALF_H) <= dist((dir, cy), (0, -HALF_H))
  const rBot = Math.hypot(1.0, cy + HALF_H) - 0.001;
  const dBot = Math.hypot(x, y + HALF_H);
  if (dBot > rBot) {
    const s = rBot / dBot;
    x *= s;
    y = -HALF_H + (y + HALF_H) * s;
  }

  return { x, y };
}

/**
 * Computes exact WeChat Read cylindrical fold uniforms (fold midpoint M, unit fold normal N,
 * and isometric cylinder radius R) from grabbed corner C=(dir, cy) and clamped finger P=(px, py).
 * Guarantees:
 *   - C lands at EXACTLY P (1-to-1 finger lock!)
 *   - Spine x=0 stays 100.000% anchored with zero lift
 *   - R smoothly peaks ~0.088 mid-drag and eases cleanly to 0 at start & completion
 */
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

  const nx = vx / travel;
  const ny = vy / travel;
  const mx = (cx + px) * 0.5;
  const my = (cy + py) * 0.5;

  // Compute exact clearance of spine endpoints S_top=(0, +HALF_H) and S_bot=(0, -HALF_H) behind fold line M
  const clearTop = -((0 - mx) * nx + (HALF_H - my) * ny);
  const clearBot = -((0 - mx) * nx + (-HALF_H - my) * ny);
  const spineClearance = Math.max(0, Math.min(clearTop, clearBot));

  // Smooth cylinder radius: ramps gently on corner pick-up, peaks ~0.086, tapers cleanly to 0 before touching spine!
  const rStart = Math.min(0.086, travel * 0.28);
  const rSpine = spineClearance / HALF_PI;
  const radius = Math.max(0, Math.min(rStart, rSpine));

  return { mx, my, nx, ny, radius, travel };
}

/**
 * Exact WeChat Read (微信读书 · 仿真翻页) 3D Cylindrical Fold Vertex Shader!
 * - Zero stretching (100% isometric arc-length preserving across unfolded, cylinder ridge & folded flap).
 * - Unfolded part stays flat on the book; ONLY the grabbed corner peels cleanly over along the exact
 *   diagonal bisector between grabbed corner C and cursor P, showing the back face on the folded flap!
 * - Analytic surface normals & crease factor passed to fragment shader for iconic silky paper ridge lighting!
 */
const WECHAT_FOLD_VERTEX_GLSL = /* glsl */ `
const float PAGE_H = ${H.toFixed(5)};
const float HALF_H = ${HALF_H.toFixed(5)};
const float PI_VAL = 3.14159265;
const float HALF_PI_VAL = 1.57079633;
const float NORM_EPS = 0.014;

uniform float uDir;
uniform float uFoldActive;
uniform float uRigidHinge;
uniform float uHingeAngle;
uniform vec2 uFoldM;
uniform vec2 uFoldN;
uniform float uRadius;
uniform float uBulge;
uniform float uStackZ;

vec3 evalWeChatSheet(vec2 uv, out float creaseDist, out vec3 exactNormal) {
  float x = uv.x;
  float y = (uv.y - 0.5) * PAGE_H;

  // Hardcover front & back boards swing cleanly around the spine hinge like real bound cardboard!
  if (uRigidHinge > 0.5) {
    creaseDist = -1.0;
    float ca = cos(uHingeAngle);
    float sa = sin(uHingeAngle);
    float restArch = sin(clamp(x * 1.45, 0.0, 1.0) * HALF_PI_VAL) * (1.0 - 0.35 * x) * 0.026 * uBulge;
    float flatFactor = 1.0 - sin(uHingeAngle);
    exactNormal = normalize(vec3(-sa, 0.0, ca));
    return vec3(x * ca, y, x * sa + restArch * flatFactor + uStackZ);
  }

  vec2 basePos = vec2(uDir * x, y);

  // Subtle open-book gutter curve (strictly monotonic with stack rank, and 0 when closed!)
  float restArch = sin(clamp(x * 1.45, 0.0, 1.0) * HALF_PI_VAL) * (1.0 - 0.35 * x) * 0.026 * uBulge;

  if (uFoldActive < 0.5) {
    creaseDist = -1.0;
    exactNormal = vec3(0.0, 0.0, uDir);
    return vec3(basePos, restArch + uStackZ);
  }

  float dSigned = dot(basePos - uFoldM, uFoldN);
  float u = dSigned + HALF_PI_VAL * uRadius;
  creaseDist = u;

  vec3 p;
  if (u <= 0.0) {
    // Unfolded flat region staying dead-flat on the book!
    p = vec3(basePos, restArch * (1.0 - clamp(-u * 0.25, 0.0, 0.4)));
    exactNormal = vec3(0.0, 0.0, uDir);
  } else if (uRadius > 1e-4 && u < PI_VAL * uRadius) {
    // Silky 3D cylindrical curl ridge (exact 180-deg isometric roll + exact analytic normal!)
    float theta = u / uRadius;
    vec2 xy = basePos + (uRadius * sin(theta) - u) * uFoldN;
    float z = uRadius * (1.0 - cos(theta));
    p = vec3(xy, z);
    exactNormal = normalize(vec3(-sin(theta) * uFoldN, cos(theta))) * uDir;
  } else {
    // Folded-over flap smoothly showing the back of the turning page right under your fingertip!
    vec2 xy = basePos + (PI_VAL * uRadius - 2.0 * u) * uFoldN;
    p = vec3(xy, 2.0 * uRadius);
    exactNormal = vec3(0.0, 0.0, -uDir);
  }

  p.z += uStackZ;
  return p;
}
`;

function createWeChatSheetMaterial(
  frontTex: THREE.Texture,
  backTex: THREE.Texture,
  grainTex: THREE.Texture,
  isHardcover: boolean
): {
  material: THREE.MeshStandardMaterial;
  depthMaterial: THREE.MeshDepthMaterial;
  uniforms: Record<string, THREE.IUniform>;
} {
  const uniforms: Record<string, THREE.IUniform> = {
    uDir: { value: 1.0 },
    uFoldActive: { value: 0.0 },
    uRigidHinge: { value: isHardcover ? 1.0 : 0.0 },
    uHingeAngle: { value: 0.0 },
    uFoldM: { value: new THREE.Vector2(1, 0) },
    uFoldN: { value: new THREE.Vector2(1, 0) },
    uRadius: { value: 0.0 },
    uBulge: { value: 0.0 },
    uStackZ: { value: 0.0 },
    uFrontTex: { value: frontTex },
    uBackTex: { value: backTex },
    uGrainTex: { value: grainTex },
  };

  const material = new THREE.MeshStandardMaterial({
    side: THREE.DoubleSide,
    roughness: isHardcover ? 0.58 : 0.78,
    metalness: isHardcover ? 0.08 : 0.03,
  });

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      `${WECHAT_FOLD_VERTEX_GLSL}\nvarying vec2 vPageUv;\nvarying float vCreaseU;\n` +
      shader.vertexShader
        .replace(
          '#include <beginnormal_vertex>',
          `#include <beginnormal_vertex>
          float cU0;
          vec3 exactN;
          vec3 cp0 = evalWeChatSheet(uv, cU0, exactN);
          objectNormal = exactN;`
        )
        .replace(
          '#include <begin_vertex>',
          `vec3 transformed = cp0;
          vPageUv = uv;
          vCreaseU = cU0;`
        );

    shader.fragmentShader =
      `uniform sampler2D uFrontTex;
      uniform sampler2D uBackTex;
      uniform sampler2D uGrainTex;
      uniform float uFoldActive;
      uniform float uRadius;
      varying vec2 vPageUv;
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
          `vec4 frontCol = texture2D(uFrontTex, vPageUv);
          vec4 backCol = texture2D(uBackTex, vec2(1.0 - vPageUv.x, vPageUv.y));
          vec4 faceCol = gl_FrontFacing ? frontCol : backCol;
          vec4 otherCol = gl_FrontFacing ? backCol : frontCol;
          float showAmt = ${isHardcover ? '0.0' : '0.030'};
          vec3 blended = faceCol.rgb * mix(vec3(1.0), otherCol.rgb, showAmt);
          float grain = texture2D(uGrainTex, vPageUv * vec2(3.6, 4.8)).r;
          blended *= mix(0.968, 1.020, grain);

          // Iconic WeChat Read silky cylindrical crease shading:
          // soft inner gutter shadow near u=0, gentle bright paper highlight on crest, subtle flap ambient shadow!
          if (uFoldActive > 0.5 && uRadius > 0.002) {
            float arcLen = 3.14159265 * uRadius;
            // Subtle shadow on flat unfolded side right approaching the curl lip
            if (vCreaseU < 0.0) {
              float approachShadow = exp(vCreaseU / max(0.03, uRadius * 1.4)) * 0.16;
              blended *= (1.0 - approachShadow);
            } else if (vCreaseU < arcLen) {
              float tCyl = vCreaseU / arcLen;
              float ridgeHighlight = sin(tCyl * 3.14159265) * 0.06;
              float innerDip = (1.0 - smoothstep(0.0, 0.28, tCyl)) * 0.14;
              blended *= (1.0 + ridgeHighlight - innerDip);
            } else {
              // Soft fold-back shadow right after the crease on the flipped-over back face
              float backDist = vCreaseU - arcLen;
              float backShade = exp(-backDist / max(0.04, uRadius * 1.9)) * 0.18;
              blended *= (1.0 - backShade);
            }
          }

          diffuseColor *= vec4(blended, 1.0);
          float inkAmt = 1.0 - dot(faceCol.rgb, vec3(0.299, 0.587, 0.114));`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor = clamp(roughnessFactor * (1.0 - inkAmt * 0.24), 0.22, 0.96);`
        );
  };
  material.customProgramCacheKey = () => `wechat-fold-sheet-${isHardcover ? 'cover' : 'paper'}`;

  const depthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    side: THREE.DoubleSide,
  });
  depthMaterial.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      `${WECHAT_FOLD_VERTEX_GLSL}\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `float cUDepth;
        vec3 depthN;
        vec3 transformed = evalWeChatSheet(uv, cUDepth, depthN);`
      );
  };
  depthMaterial.customProgramCacheKey = () => `wechat-fold-depth-${isHardcover ? 'cover' : 'paper'}`;

  return { material, depthMaterial, uniforms };
}

/**
 * Unified Single-Book 3D Reader with Authentic WeChat Read (微信读书 · 仿真翻页) Curl Physics
 * AND Direct In-Page Clickable Hotspots (Play Audio, Reference Links, Recommended Books, PPTX Download)!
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
  private hotspotHighlightMesh: THREE.Mesh;
  private shadowFloor: THREE.Mesh;
  private sunLight: THREE.DirectionalLight;
  private sheets: SheetState[] = [];
  private hotspots: PageHotspot[];
  private disposables: { dispose: () => void }[] = [];

  // Exact world-space launch & reading transforms (seamless single-book shelf <-> eye flight!)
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

  private flightMode: 'idle' | 'opening' | 'closing' = 'idle';
  private flightProgress = 1;
  private flightStart = 0;
  private flightDuration = 580;
  private coverTriggered = false;
  private flightResolve?: () => void;

  private current = 0; // 0 = closed front cover, 1 = Spread 1 (p1-p2), 2 = Spread 2 (p3-p4), ...
  private pageCount: number;
  private callbacks: {
    onPageChange: (detail: PageChangeDetail) => void;
    onTurnStart?: () => void;
    onClickOutside?: () => void;
    onBackdropTarget?: (blurred: boolean) => void;
    onHotspotClick?: (hotspot: PageHotspot) => void;
  };

  // Drag, Hover & Hotspot interaction state
  private raycaster = new THREE.Raycaster();
  private bookPlane = new THREE.Plane();
  private hitVec = new THREE.Vector3();
  private hoveredHotspot: PageHotspot | null = null;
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
  private hover: {
    active: boolean;
    sheetIdx: number;
    dir: 1 | -1;
    cornerY: number;
    peekX: number;
    peekY: number;
  } = {
    active: false,
    sheetIdx: -1,
    dir: 1,
    cornerY: -HALF_H,
    peekX: 1,
    peekY: -HALF_H,
  };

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
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 2, 2));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;cursor:grab;';
    opts.mountEl.innerHTML = '';
    opts.mountEl.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    const lp = opts.launchPose;
    const fov = lp ? lp.camFov : 30;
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

    // Warm studio reading illumination casting soft curved fold drop-shadows onto the revealed page underneath
    const hemi = new THREE.HemisphereLight('#fff8eb', '#8e6d4b', 1.66);
    this.scene.add(hemi);

    const S = this.readScale.y;
    this.sunLight = new THREE.DirectionalLight('#ffefd6', 1.52);
    const sunWorldPos = this.readCenterPos
      .clone()
      .addScaledVector(this.camRight, -1.0 * S)
      .addScaledVector(this.camUp, 1.15 * S)
      .addScaledVector(this.camForward, -3.5 * S);
    this.sunLight.position.copy(sunWorldPos);
    this.sunLight.target.position.copy(this.readCenterPos);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.left = -1.45 * S;
    this.sunLight.shadow.camera.right = 1.45 * S;
    this.sunLight.shadow.camera.top = 1.15 * S;
    this.sunLight.shadow.camera.bottom = -1.15 * S;
    this.sunLight.shadow.camera.near = 0.2 * S;
    this.sunLight.shadow.camera.far = 8.5 * S;
    this.sunLight.shadow.bias = -0.0032;
    this.sunLight.shadow.normalBias = 0.018 * S;
    this.sunLight.shadow.radius = 4.6;
    this.scene.add(this.sunLight, this.sunLight.target);

    const fill = new THREE.DirectionalLight('#ffe4ba', 0.36);
    fill.position
      .copy(this.readCenterPos)
      .addScaledVector(this.camRight, 1.8 * S)
      .addScaledVector(this.camUp, -0.6 * S)
      .addScaledVector(this.camForward, -2.2 * S);
    this.scene.add(fill);

    // Soft floating drop shadow receiver behind the hardcover book
    const shadowFloorGeo = new THREE.PlaneGeometry(4.4, 3.2);
    const shadowFloorMat = new THREE.ShadowMaterial({ opacity: 0.34 });
    this.shadowFloor = new THREE.Mesh(shadowFloorGeo, shadowFloorMat);
    this.shadowFloor.position.set(0, 0, -0.05);
    this.shadowFloor.receiveShadow = true;
    this.bookGroup.add(this.shadowFloor);
    this.disposables.push(shadowFloorGeo, shadowFloorMat);

    // Subtle warm golden in-page hover highlight quad (lights up when hovering clickable links/audio/books!)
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
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: opts.pbr.leather.rough,
      roughness: 0.62,
      metalness: 0.06,
      clearcoat: 0.14,
      clearcoatRoughness: 0.36,
    });
    const boardGeo = new THREE.BoxGeometry(1.032, H + 0.044, 0.018);
    const spineGeo = new THREE.BoxGeometry(0.056, H + 0.046, 0.020);
    this.disposables.push(boardMat, boardGeo, spineGeo);

    this.rightBoardMesh = new THREE.Mesh(boardGeo, boardMat);
    this.rightBoardMesh.position.set(0.516, 0, -0.016);
    this.rightBoardMesh.castShadow = true;
    this.rightBoardMesh.receiveShadow = true;

    this.leftBoardMesh = new THREE.Mesh(boardGeo, boardMat);
    this.leftBoardMesh.position.set(-0.516, 0, -0.016);
    this.leftBoardMesh.castShadow = true;
    this.leftBoardMesh.receiveShadow = true;

    this.spineBridgeMesh = new THREE.Mesh(spineGeo, boardMat);
    this.spineBridgeMesh.position.set(0, 0, -0.018);
    this.spineBridgeMesh.castShadow = true;

    // Closed-book physical 3D spine (exact original spine canvas!) & layered page block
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
      color: new THREE.Color('#e2d2b5'),
      roughness: 0.90,
      metalness: 0.0,
    });
    this.disposables.push(closedBlockGeo, closedBlockMat);
    this.closedBlockMesh = new THREE.Mesh(closedBlockGeo, closedBlockMat);
    this.closedBlockMesh.position.set(0.495, 0, -this.closedThickness * 0.5);

    this.bookGroup.add(
      this.rightBoardMesh,
      this.leftBoardMesh,
      this.spineBridgeMesh,
      this.closedSpineMesh,
      this.closedBlockMesh
    );
    this.scene.add(this.bookGroup);

    // High-resolution subdivided sheet geometry (88 x 116 -> razor-smooth diagonal cylindrical ridge!)
    const sheetGeo = new THREE.PlaneGeometry(1, H, 88, 116);
    sheetGeo.translate(0.5, 0, 0);
    const grainTex = createPaperGrainTexture();
    this.disposables.push(sheetGeo, grainTex);

    const maxAniso = Math.min(12, this.renderer.capabilities.getMaxAnisotropy());
    const makePageTex = (canvas: HTMLCanvasElement) => {
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = maxAniso;
      tex.needsUpdate = true;
      this.disposables.push(tex);
      return tex;
    };

    const blankCanvas = document.createElement('canvas');
    blankCanvas.width = 4;
    blankCanvas.height = 4;
    const bCtx = blankCanvas.getContext('2d')!;
    bCtx.fillStyle = '#f5eedc';
    bCtx.fillRect(0, 0, 4, 4);
    const blankTex = makePageTex(blankCanvas);

    const sheetCount = Math.ceil(opts.canvases.length / 2);
    this.current = opts.startClosed ? 0 : Math.min(1, sheetCount);

    for (let i = 0; i < sheetCount; i++) {
      const frontTex = makePageTex(opts.canvases[2 * i]);
      const backTex = opts.canvases[2 * i + 1] ? makePageTex(opts.canvases[2 * i + 1]) : blankTex;
      const isHardcover = i === 0 || i === sheetCount - 1;
      const { material, depthMaterial, uniforms } = createWeChatSheetMaterial(frontTex, backTex, grainTex, isHardcover);
      this.disposables.push(material, depthMaterial);

      const mesh = new THREE.Mesh(sheetGeo, material);
      mesh.customDepthMaterial = depthMaterial;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.bookGroup.add(mesh);

      const initialSide: 0 | 1 = i < this.current ? 1 : 0;
      this.sheets.push({
        index: i,
        isHardcover,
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
        flight: null,
      });
    }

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

    this.readCenterPos
      .copy(this.camera.position)
      .addScaledVector(this.camForward, dRead)
      .addScaledVector(this.camUp, 0.026 * visibleH);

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

  /**
   * Maps a book-plane local coordinate (x in [-1, 1], y in [-HALF_H, +HALF_H]) to any
   * directly clickable hotspot on the currently visible left or right page!
   */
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

    const canvasV = 0.5 - local.y / H; // 0 = top of page, 1 = bottom of page
    for (const hs of this.hotspots) {
      if (hs.pageIndex !== pageIdx) continue;
      if (u >= hs.x0 && u <= hs.x1 && canvasV >= hs.y0 && canvasV <= hs.y1) {
        return hs;
      }
    }
    return null;
  }

  private updateHotspotHighlight(hs: PageHotspot | null): void {
    this.hoveredHotspot = hs;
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
    this.hotspotHighlightMesh.position.set(cx, cy, 0.048);
    this.hotspotHighlightMesh.visible = true;
  }

  /**
   * Forces immediate GPU upload for a dynamically repainted page canvas (e.g., Play -> Pause icon!).
   */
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

          const dtMove = 0.016;
          this.drag.velX = (clamped.x - this.drag.lastLocalX) / dtMove;
          this.drag.lastLocalX = clamped.x;

          const fold = computeWeChatFoldUniforms(sheet.dir, sheet.cornerY, clamped.x, clamped.y);
          this.mountEl.dataset.curlState = `${this.drag.cornerTag}|px=${clamped.x.toFixed(2)},py=${clamped.y.toFixed(2)}|nx=${fold.nx.toFixed(2)},ny=${fold.ny.toFixed(2)}`;
          return;
        }

        const local = this.screenToBookLocal(e.clientX, e.clientY);
        const minX = this.current === 0 ? -0.05 : -1.06;
        const maxX = this.current >= this.sheets.length ? 0.05 : 1.06;
        if (!local || local.x < minX || local.x > maxX || Math.abs(local.y) > HALF_H + 0.08) {
          this.hover.active = false;
          this.updateHotspotHighlight(null);
          dom.style.cursor = 'default';
          return;
        }

        // Priority 1: Check directly clickable in-page hotspots (audio, links, recommended books, PPTX!)
        const hs = this.findHotspotAt(local);
        if (hs) {
          this.hover.active = false;
          this.updateHotspotHighlight(hs);
          dom.style.cursor = 'pointer';
          dom.title = hs.label;
          return;
        }
        this.updateHotspotHighlight(null);
        dom.title = '';

        // Calm pages on hover — never auto-curl until the user actually clicks or presses/drags!
        this.hover.active = false;
        const isRight = local.x >= 0;
        const canTurn = isRight ? this.current < this.sheets.length : this.current > 0;
        dom.style.cursor = canTurn ? 'grab' : 'default';
      },
      { signal: sig }
    );

    dom.addEventListener(
      'pointerleave',
      () => {
        if (!this.drag) {
          this.hover.active = false;
          this.updateHotspotHighlight(null);
        }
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

        // Check if pressing directly on an interactive in-page hotspot!
        const pressedHotspot = this.findHotspotAt(local);

        const isRight = local.x >= 0;
        const dir: 1 | -1 = isRight ? 1 : -1;
        const canTurn = isRight ? this.current < this.sheets.length : this.current > 0;

        if (!canTurn) {
          if (pressedHotspot) {
            this.callbacks.onHotspotClick?.(pressedHotspot);
          }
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
        this.hover.active = false;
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

      // Clean click on an in-page hotspot -> activate link / audio / book switch WITHOUT turning page!
      if (!d.moved && !cancelled && d.pressedHotspot) {
        sheet.active = false;
        this.callbacks.onHotspotClick?.(d.pressedHotspot);
        return;
      }

      if (!d.moved) {
        // Clean click on empty page area -> smooth WeChat Read turn starting from that clicked corner!
        if (!cancelled) {
          this.callbacks.onTurnStart?.();
          this.launchWeChatTurn(d.sheetIdx, d.dir, d.cornerY, d.dir > 0 ? 1 : 0, 560);
        } else {
          sheet.active = false;
        }
        return;
      }

      // Release after drag: commit turn if dragged > 22% across OR flicked briskly; otherwise spring cleanly back!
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
        arcY: commit ? -Math.sign(d.cornerY || -1) * 0.12 : 0,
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
      // Subtle graceful vertical arc during automated corner turn (classic WeChat Read feel, stays neatly inside book!)
      arcY: cornerY >= 0 ? -0.14 : 0.14,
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
   * Pulls THIS EXACT 3D BOOK off its walnut shelf slot -> glides up to eyes -> directly opens its front cover!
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
      this.flightDuration = 580;
      this.coverTriggered = false;
      this.flightResolve = resolve;
      this.callbacks.onBackdropTarget?.(true);
    });
  }

  /**
   * Reverse continuous single-book motion:
   * Closes pages smoothly back to front cover -> arcs THIS EXACT 3D BOOK cleanly back into its empty shelf slot!
   */
  public closeAndFlyBackToShelf(): Promise<void> {
    return new Promise((resolve) => {
      if (this.disposed) {
        resolve();
        return;
      }
      this.updateHotspotHighlight(null);
      const closeDur = this.current > 0 ? 320 : 0;
      for (let i = this.current - 1; i >= 0; i--) {
        this.launchWeChatTurn(i, -1, -HALF_H, 0, closeDur);
      }

      if (!this.hasLaunchPose) {
        this.callbacks.onBackdropTarget?.(false);
        window.setTimeout(() => resolve(), closeDur + 30);
        return;
      }

      window.setTimeout(() => {
        if (this.disposed) {
          resolve();
          return;
        }
        this.callbacks.onBackdropTarget?.(false);
        this.flightMode = 'closing';
        this.flightStart = performance.now();
        this.flightDuration = 480;
        this.flightResolve = resolve;
      }, Math.max(0, closeDur - 100));
    });
  }

  private updateBookWorldTransform(): void {
    const tRaw = THREE.MathUtils.clamp(this.flightProgress, 0, 1);
    const t = tRaw < 0.5 ? 4 * tRaw * tRaw * tRaw : 1 - Math.pow(-2 * tRaw + 2, 3) / 2;
    const omt = 1 - t;

    const coverP = this.sheets[0]?.progress ?? 0;
    const backP = this.sheets[this.sheets.length - 1]?.progress ?? 0;
    const openShiftWorld = (-0.5 * (1 - coverP) + 0.5 * backP) * this.readScale.x;
    const targetEyePos = this.readCenterPos.clone().addScaledVector(this.camRight, openShiftWorld);

    this.bookGroup.position
      .copy(this.shelfPos)
      .multiplyScalar(omt * omt)
      .addScaledVector(this.pullPos, 2 * omt * t)
      .addScaledVector(targetEyePos, t * t);

    this.bookGroup.quaternion.copy(this.shelfQuat).slerp(this.readQuat, t);
    const midArc = Math.sin(t * PI);
    if (midArc > 0.001 && this.hasLaunchPose) {
      const carry = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0.06 * midArc, 0.14 * midArc, -0.04 * midArc)
      );
      this.bookGroup.quaternion.multiply(carry);
    }

    this.bookGroup.scale.lerpVectors(this.shelfScale, this.readScale, t);
    (this.shadowFloor.material as THREE.ShadowMaterial).opacity = 0.34 * t * t;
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
    } else if (this.flightMode === 'closing') {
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
    const smoothHover = 1 - Math.exp(-dt * 12);
    const maxRank = Math.max(1, this.sheets.length - 1);

    // First pass: update each sheet's pointer/flight state & normalized progress
    for (const s of this.sheets) {
      if (s.flight) {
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
      } else {
        const isHovered = this.flightMode === 'idle' && this.hover.active && this.hover.sheetIdx === s.index && !this.drag;
        if (isHovered) {
          if (!s.active) {
            s.active = true;
            s.dir = this.hover.dir;
            s.cornerY = this.hover.cornerY;
            s.pointerX = this.hover.dir * 0.995;
            s.pointerY = this.hover.cornerY;
          }
          s.dir = this.hover.dir;
          s.cornerY = this.hover.cornerY;
          s.pointerX += (this.hover.peekX - s.pointerX) * smoothHover;
          s.pointerY += (this.hover.peekY - s.pointerY) * smoothHover;
          s.progress = THREE.MathUtils.clamp((1.0 - s.pointerX) * 0.5, 0, 1);
        } else if (s.active) {
          // Relax gently back to flat rest side
          const restX = s.side === 1 ? -1.0 : 1.0;
          s.pointerX += (restX - s.pointerX) * smoothHover;
          s.pointerY += (s.cornerY - s.pointerY) * smoothHover;
          s.progress = THREE.MathUtils.clamp((1.0 - s.pointerX) * 0.5, 0, 1);
          if (Math.hypot(restX - s.pointerX, s.cornerY - s.pointerY) < 0.008) {
            s.active = false;
            s.progress = s.side;
          }
        } else {
          s.progress = s.side;
        }
      }
    }

    // Open factor: 0 when closed on cover (ZERO bulge -> front cover stays strictly flat on top!),
    // 1 when open in two-page spread!
    const coverP = this.sheets[0]?.progress ?? 1;
    const backP = this.sheets[this.sheets.length - 1]?.progress ?? 0;
    const openBulgeEnv = THREE.MathUtils.clamp(coverP * (1 - backP) * 2.4, 0, 1);

    // Second pass: push exact strictly-monotonic Z & WeChat Read fold uniforms!
    for (const s of this.sheets) {
      const leftRank = s.index; // sheet 0 at bottom of left pile, higher indices above
      const rightRank = this.sheets.length - 1 - s.index; // sheet 0 (FRONT COVER!) strictly highest on right pile!
      const stackRank = THREE.MathUtils.lerp(rightRank, leftRank, s.progress);
      const stackFrac = stackRank / maxRank;

      // Strictly monotonic Z AND strictly monotonic bulge -> an underlying page (like Page 02)
      // can NEVER poke upward through the Front Cover or any sheet above it!!
      const activeLift = s.active ? 0.006 : 0.0;
      const stackZ = 0.002 + stackRank * 0.0046 + activeLift;
      const bulge = openBulgeEnv * (0.35 + 0.65 * stackFrac);

      const u = s.uniforms;
      u.uStackZ.value = stackZ;
      u.uBulge.value = bulge;

      if (s.isHardcover) {
        // Hardcover Front & Back boards hinge cleanly as solid bound covers (never fold like tissue paper!)
        u.uRigidHinge.value = 1.0;
        u.uHingeAngle.value = s.progress * PI;
        u.uFoldActive.value = 0.0;
        u.uRadius.value = 0.0;
        s.mesh.renderOrder = s.active ? 55 + s.index : Math.round(stackRank);
      } else if (s.active) {
        const fold = computeWeChatFoldUniforms(s.dir, s.cornerY, s.pointerX, s.pointerY);
        u.uRigidHinge.value = 0.0;
        u.uDir.value = s.dir;
        u.uFoldActive.value = 1.0;
        u.uFoldM.value.set(fold.mx, fold.my);
        u.uFoldN.value.set(fold.nx, fold.ny);
        u.uRadius.value = fold.radius;
        s.mesh.renderOrder = 50 + s.index;
      } else {
        // Resting flat interior page: uDir = +1 on right side (front face visible), -1 on left side (back face visible)
        u.uRigidHinge.value = 0.0;
        u.uDir.value = s.side === 1 ? -1.0 : 1.0;
        u.uFoldActive.value = 0.0;
        u.uRadius.value = 0.0;
        s.mesh.renderOrder = Math.round(stackRank);
      }
    }

    // Morph closed 3D spine & block cleanly into open spread hardcover boards!
    // CRITICAL: leftBoardMesh ONLY appears once the rigid front cover (Sheet 0) has actually landed on the left (>90%),
    // so NO blank board EVER sticks out into empty air on the left while the front cover is opening!
    const closedFrac = THREE.MathUtils.clamp(1 - coverP * 2.2, 0, 1);

    this.closedSpineMesh.visible = closedFrac > 0.02;
    this.closedSpineMesh.scale.set(1, 1, Math.max(0.05, closedFrac));
    this.closedSpineMesh.position.z = -this.closedThickness * 0.5 * closedFrac;

    this.closedBlockMesh.visible = closedFrac > 0.02;
    this.closedBlockMesh.scale.set(1, 1, Math.max(0.05, closedFrac));
    this.closedBlockMesh.position.z = -this.closedThickness * 0.5 * closedFrac;

    this.rightBoardMesh.visible = backP < 0.10;
    this.rightBoardMesh.scale.x = 1.0;
    this.rightBoardMesh.position.x = 0.516;
    this.rightBoardMesh.position.z = THREE.MathUtils.lerp(-0.016, -this.closedThickness, closedFrac);

    this.leftBoardMesh.visible = coverP > 0.90;
    this.leftBoardMesh.scale.x = 1.0;
    this.leftBoardMesh.position.x = -0.516;

    this.spineBridgeMesh.visible = closedFrac < 0.85;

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

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.abort.abort();
    this.resizeObs.disconnect();
    for (const d of this.disposables) d.dispose();
    this.renderer.dispose();
    this.mountEl.innerHTML = '';
  }
}
