import * as THREE from 'three';
import { computeComposerBookSpec } from '../data/composers';
import { favKey, lessonById, lessons } from '../data/library';
import { loadPbrLibrary, type PbrLibrary } from '../materials/pbrLibrary';
import type {
  ComposerProfile,
  LessonRecord,
  PhysicalBookSpec,
  QualityPreset,
} from '../types';
import { buildBookDimensionsMap } from './bookDimensionsHelper';
import { buildBookAssembly, buildComposerBookAssembly, type BookAssembly } from './bookGeometry';
import { createDustMotes, type DustMotesSystem } from './dustMotes';
import { createLibraryLighting, type LibraryLighting } from './lighting';
import { createCyclesRefineController, type CyclesRefineController } from './pathTracer';
import { createPostPipeline, type PostPipeline } from './postprocessing';

export type RingEntry = ComposerProfile | LessonRecord;

export interface SceneCallbacks {
  onHoverEntry: (item: RingEntry | null, screenX: number, screenY: number) => void;
  onSelectEntry: (item: RingEntry) => void;
  onBookHoverSound: () => void;
  onBookCloseSound: () => void;
  onCyclesSample?: (active: boolean, spp: number, label: string) => void;
  onFocusEntry?: (item: RingEntry, index: number, total: number) => void;
  onZoomChange?: (zoom: number) => void;
}

export interface BookLaunchPose {
  camPos: THREE.Vector3;
  camQuat: THREE.Quaternion;
  camFov: number;
  bookPos: THREE.Vector3;
  bookQuat: THREE.Quaternion;
  spec: PhysicalBookSpec;
  spineTexture: THREE.CanvasTexture;
}

interface RingNode {
  id: string;
  era: number;
  isLesson: boolean;
  item: RingEntry;
  spec: PhysicalBookSpec;
  assembly: BookAssembly;
  angle: number;
  radius: number;
  hoverLift: number;
  focusPull: number;
}

interface RingMetrics {
  innerRadius: number;
  centerRadius: number;
  outerRadius: number;
}

const INNER_BOOK_GAP = 0.0055; // Guaranteed inner-edge clearance -> zero clipping
const TWO_PI = Math.PI * 2;
const ZOOM_MIN = 0.45;
const ZOOM_MAX = 1.75;

/**
 * Minimalist Gallery Bookcase-Free Front-180° 3D Circular Ring:
 *  - Displays Composers (Portrait Medallion + Composer Name + Birth Year) in `scores` mode
 *    and 38 Historical Lectures in `history` mode
 *  - Uniform cohesive height (~27.4–28.6 cm), clear thickness differentiation driven by score count
 *  - Strictly shows front 180° arc (|theta| <= 90°); back 180° is 100% invisible with smooth edge fog
 *  - Books stand upright spine-forward (NO 90° horizontal cover pivot); single-click opens directly!
 *  - Top-right view zoom controls (45%–175%)
 */
export class LibraryScene {
  public readonly container: HTMLElement;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public pbr!: PbrLibrary;

  private lighting!: LibraryLighting;
  private post!: PostPipeline;
  private dust!: DustMotesSystem;
  private cyclesRefine!: CyclesRefineController;
  private ringFog = new THREE.Fog('#0b0a0e', 1.5, 2.5);
  private floorGroup = new THREE.Group();
  private floorDisposables: { dispose: () => void }[] = [];

  private scoreGroup = new THREE.Group();
  private historyGroup = new THREE.Group();
  private composers: ComposerProfile[] = [];
  private composerById = new Map<string, ComposerProfile>();
  private scoreBooks = new Map<string, BookAssembly>();
  private historyBooks = new Map<string, BookAssembly>();
  private scoreNodes: RingNode[] = [];
  private historyNodes: RingNode[] = [];
  private scoreRing: RingMetrics = { innerRadius: 0.56, centerRadius: 0.66, outerRadius: 0.77 };
  private historyRing: RingMetrics = { innerRadius: 0.52, centerRadius: 0.62, outerRadius: 0.72 };
  private composerSpecs = new Map<string, PhysicalBookSpec>();
  private historySpecs = new Map<string, PhysicalBookSpec>();

  private scrollState: Record<'scores' | 'history', { pos: number; target: number; vel: number; activeIndex: number }> = {
    scores: { pos: 0, target: 0, vel: 0, activeIndex: 0 },
    history: { pos: 0, target: 0, vel: 0, activeIndex: 0 },
  };

  private activeShelfMode: 'scores' | 'history' = 'scores';
  private historyBooksBuilt = false;
  private modalPaused = false;
  private hiddenReadingBook: BookAssembly | null = null;
  private lang: 0 | 1 = 0;
  private quality: QualityPreset = 'high';
  private favorites = new Set<string>();
  private hoveredId: string | null = null;

  private zoomLevel = 1.0;

  private camPos = new THREE.Vector3(0, 0.42, 1.38);
  private camLook = new THREE.Vector3(0, 0.145, -0.20);
  private camTargetPos = new THREE.Vector3(0, 0.42, 1.38);
  private camTargetLook = new THREE.Vector3(0, 0.145, -0.20);

  private pointerNdc = new THREE.Vector2(0, 0);
  private pointerDown = false;
  private pointerMoved = false;
  private dragStartX = 0;
  private dragStartScroll = 0;
  private lastDragX = 0;
  private lastDragTime = 0;
  private wheelSnapTimer = 0;

  private raycaster = new THREE.Raycaster();
  private clock = new THREE.Clock();
  private rafId = 0;
  private callbacks: SceneCallbacks;
  private disposed = false;

  constructor(container: HTMLElement, callbacks: SceneCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(28, w / Math.max(1, h), 0.04, 24);
    this.camera.position.copy(this.camPos);

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    this.floorGroup.name = 'studio-ring-floor';
    this.scoreGroup.name = 'composer-books-group';
    this.historyGroup.name = 'history-books-group';
    this.historyGroup.visible = false;
    this.scene.add(this.floorGroup);
    this.scene.add(this.scoreGroup);
    this.scene.add(this.historyGroup);
  }

  public getComposerSpec(composer: ComposerProfile): PhysicalBookSpec {
    return this.composerSpecs.get(composer.id) ?? computeComposerBookSpec(composer);
  }

  public getLessonSpec(lesson: LessonRecord): PhysicalBookSpec {
    return this.historySpecs.get(lesson.id)!;
  }

  public async init(
    composers: ComposerProfile[],
    favorites: Set<string>,
    lang: 0 | 1,
    quality: QualityPreset,
    initialComposerId = 'bach',
    onProgress?: (pct: number, label: string) => void
  ): Promise<void> {
    this.composers = composers;
    this.composerById = new Map(composers.map((c) => [c.id, c]));
    this.favorites = new Set(favorites);
    this.lang = lang;
    this.quality = quality;

    const t0 = performance.now();
    this.pbr = await loadPbrLibrary(this.renderer, (pct, msg) => onProgress?.(Math.round(pct * 0.65), msg));
    const tPbr = performance.now();

    onProgress?.(74, '搭建中性画廊光源、4K 软阴影与 N8AO 管线...');
    this.lighting = createLibraryLighting(this.scene, this.pbr);
    this.lighting.setQuality(quality);
    this.scene.fog = this.ringFog;

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.post = createPostPipeline(this.renderer, this.scene, this.camera, w, h, quality);

    this.dust = createDustMotes(100);
    this.scene.add(this.dust.points);

    this.cyclesRefine = createCyclesRefineController((hqFallback) => {
      if (hqFallback) {
        this.lighting.setQuality('ultra');
        this.post.setQuality('ultra');
        this.post.n8aoPass.configuration.aoSamples = 32;
        this.post.n8aoPass.configuration.denoiseSamples = 10;
      } else {
        this.lighting.setQuality(this.quality);
        this.post.setQuality(this.quality);
      }
    });
    const tStage = performance.now();

    onProgress?.(84, `装帧 ${composers.length} 位作曲家精装谱例典籍...`);
    const { historySpecs } = buildBookDimensionsMap();
    this.historySpecs = historySpecs;

    this.buildAllComposerBooks();
    this.buildCircularShadowFloor();

    const initIdx = composers.findIndex((c) => c.id === initialComposerId);
    const startIdx = initIdx >= 0 ? initIdx : Math.floor(composers.length * 0.5);
    this.scrollState.scores = { pos: startIdx, target: startIdx, vel: 0, activeIndex: startIdx };

    const tBooks = performance.now();

    this.computeShelfOverviewCamera();
    this.camPos.copy(this.camTargetPos);
    this.camLook.copy(this.camTargetLook);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    this.layoutRingBooks(1);
    this.bindEvents();
    this.post.render(0.016);
    const tRender = performance.now();
    document.documentElement.dataset.loadTiming = `pbr=${Math.round(tPbr - t0)}ms stage=${Math.round(tStage - tPbr)}ms books=${Math.round(tBooks - tStage)}ms render1=${Math.round(tRender - tBooks)}ms initTotal=${Math.round(tRender - t0)}ms`;
    onProgress?.(100, '展台就绪');

    if (this.scoreNodes[startIdx]) {
      this.callbacks.onFocusEntry?.(this.scoreNodes[startIdx].item, startIdx, this.scoreNodes.length);
    }
    this.callbacks.onZoomChange?.(this.zoomLevel);

    this.startLoop();

    window.setTimeout(() => {
      if (!this.disposed && !this.historyBooksBuilt) {
        this.ensureHistoryBooksBuilt();
      }
    }, 1500);
  }

  /**
   * Live-rebuilds the composer ring when an admin creates a new composer or uploads a score
   * (updating chronological order & score-count thickness seamlessly!).
   */
  public refreshComposers(composers: ComposerProfile[], focusComposerId?: string): void {
    const keepId = focusComposerId ?? this.scoreNodes[this.scrollState.scores.activeIndex]?.id;
    this.composers = composers;
    this.composerById = new Map(composers.map((c) => [c.id, c]));

    for (const asm of this.scoreBooks.values()) {
      this.scoreGroup.remove(asm.group);
      asm.dispose();
    }
    this.scoreBooks.clear();
    this.scoreNodes = [];
    this.composerSpecs.clear();

    this.buildAllComposerBooks();
    this.buildCircularShadowFloor();
    this.computeShelfOverviewCamera();

    const targetIdx = keepId ? composers.findIndex((c) => c.id === keepId) : this.scrollState.scores.activeIndex;
    const clampedIdx = targetIdx >= 0 ? targetIdx : Math.min(this.scrollState.scores.activeIndex, Math.max(0, composers.length - 1));
    this.scrollState.scores = {
      pos: clampedIdx,
      target: clampedIdx,
      vel: 0,
      activeIndex: clampedIdx,
    };

    this.layoutRingBooks(1);
    if (this.activeShelfMode === 'scores' && this.scoreNodes[clampedIdx]) {
      this.callbacks.onFocusEntry?.(this.scoreNodes[clampedIdx].item, clampedIdx, this.scoreNodes.length);
    }
    this.post.render(0.016);
  }

  private assignRingAngles(nodes: RingNode[], minInnerRadius: number): RingMetrics {
    const arcs = nodes.map((n) => n.spec.thickness + INNER_BOOK_GAP);
    const totalInnerCirc = arcs.reduce((acc, v) => acc + v, 0);
    const innerRadius = Math.max(minInnerRadius, totalInnerCirc / TWO_PI);
    const actualCirc = innerRadius * TWO_PI;
    const extraGapPerBook = Math.max(0, (actualCirc - totalInnerCirc) / Math.max(1, nodes.length));

    let cursor = 0;
    let maxDepth = 0;
    let avgDepth = 0;
    for (let i = 0; i < nodes.length; i++) {
      const span = arcs[i] + extraGapPerBook;
      const midArc = cursor + span * 0.5;
      nodes[i].angle = (midArc / actualCirc) * TWO_PI;
      nodes[i].radius = innerRadius + nodes[i].spec.depth * 0.5;
      cursor += span;
      maxDepth = Math.max(maxDepth, nodes[i].spec.depth);
      avgDepth += nodes[i].spec.depth;
    }
    avgDepth /= Math.max(1, nodes.length);

    return {
      innerRadius,
      centerRadius: innerRadius + avgDepth * 0.5,
      outerRadius: innerRadius + maxDepth,
    };
  }

  private buildCircularShadowFloor(): void {
    for (const d of this.floorDisposables) d.dispose();
    this.floorDisposables = [];
    this.floorGroup.clear();

    const ring = this.getActiveRingMetrics();
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = 512;
    glowCanvas.height = 512;
    const ctx = glowCanvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(256, 256, 40, 256, 256, 252);
    grad.addColorStop(0, 'rgba(30, 26, 22, 0.16)');
    grad.addColorStop(0.54, 'rgba(56, 44, 28, 0.30)');
    grad.addColorStop(0.76, 'rgba(26, 22, 18, 0.16)');
    grad.addColorStop(1, 'rgba(11, 10, 14, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);

    const glowTex = new THREE.CanvasTexture(glowCanvas);
    glowTex.colorSpace = THREE.SRGBColorSpace;
    const discSize = ring.outerRadius * 3.4;
    const poolGeo = new THREE.PlaneGeometry(discSize, discSize);
    poolGeo.rotateX(-Math.PI / 2);
    const poolMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      transparent: true,
      depthWrite: false,
    });
    const poolMesh = new THREE.Mesh(poolGeo, poolMat);
    poolMesh.position.set(0, -0.001, -ring.centerRadius);

    const shadowGeo = new THREE.PlaneGeometry(ring.outerRadius * 4.4, ring.outerRadius * 4.4);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.ShadowMaterial({ opacity: 0.46 });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.position.set(0, 0.0002, -ring.centerRadius);
    shadowMesh.receiveShadow = true;

    this.floorGroup.add(poolMesh, shadowMesh);
    this.floorDisposables.push(glowTex, poolGeo, poolMat, shadowGeo, shadowMat);
  }

  private ensureHistoryBooksBuilt(): void {
    if (this.historyBooksBuilt) return;
    this.historyBooksBuilt = true;
    this.buildAllHistoryBooks();
    if (this.activeShelfMode === 'history') {
      this.buildCircularShadowFloor();
      this.computeShelfOverviewCamera();
      this.layoutRingBooks(1);
    }
  }

  private buildAllComposerBooks(): void {
    this.scoreNodes = [];
    for (const composer of this.composers) {
      const spec = computeComposerBookSpec(composer);
      this.composerSpecs.set(composer.id, spec);
      const asm = buildComposerBookAssembly(
        composer,
        spec,
        this.pbr,
        this.lang,
        this.favorites.has(`c:${composer.id}`)
      );
      this.scoreBooks.set(composer.id, asm);
      this.scoreGroup.add(asm.group);
      this.scoreNodes.push({
        id: composer.id,
        era: composer.era,
        isLesson: false,
        item: composer,
        spec,
        assembly: asm,
        angle: 0,
        radius: 0.66,
        hoverLift: 0,
        focusPull: 0,
      });
    }
    this.scoreRing = this.assignRingAngles(this.scoreNodes, 0.56);
  }

  private buildAllHistoryBooks(): void {
    this.historyNodes = [];
    for (const lesson of lessons) {
      const spec = this.historySpecs.get(lesson.id)!;
      const asm = buildBookAssembly(
        lesson,
        spec,
        this.pbr,
        this.lang,
        this.favorites.has(favKey(lesson)),
        false,
        false
      );
      asm.setEaselVisible(false);
      asm.setSpineOrientation(false);
      this.historyBooks.set(lesson.id, asm);
      this.historyGroup.add(asm.group);
      this.historyNodes.push({
        id: lesson.id,
        era: lesson.era,
        isLesson: true,
        item: lesson,
        spec,
        assembly: asm,
        angle: 0,
        radius: 0.62,
        hoverLift: 0,
        focusPull: 0,
      });
    }
    this.historyRing = this.assignRingAngles(this.historyNodes, 0.50);
  }

  private getActiveNodes(): RingNode[] {
    return this.activeShelfMode === 'scores' ? this.scoreNodes : this.historyNodes;
  }

  private getActiveRingMetrics(): RingMetrics {
    return this.activeShelfMode === 'scores' ? this.scoreRing : this.historyRing;
  }

  private getActiveScroll() {
    return this.scrollState[this.activeShelfMode];
  }

  private wrapMod(v: number, n: number): number {
    return ((v % n) + n) % n;
  }

  private wrapAngle(a: number): number {
    let r = a % TWO_PI;
    if (r > Math.PI) r -= TWO_PI;
    if (r < -Math.PI) r += TWO_PI;
    return r;
  }

  private sampleScrollAngle(nodes: RingNode[], pos: number): number {
    const n = nodes.length;
    if (!n) return 0;
    const wrapped = this.wrapMod(pos, n);
    const i0 = Math.floor(wrapped) % n;
    const i1 = (i0 + 1) % n;
    const frac = wrapped - Math.floor(wrapped);
    const a0 = nodes[i0].angle;
    let diff = nodes[i1].angle - a0;
    if (diff < 0) diff += TWO_PI;
    return a0 + diff * frac;
  }

  public getZoom(): number {
    return this.zoomLevel;
  }

  public setZoom(next: number): void {
    const clamped = Math.round(THREE.MathUtils.clamp(next, ZOOM_MIN, ZOOM_MAX) * 100) / 100;
    if (Math.abs(clamped - this.zoomLevel) < 0.001) return;
    this.stopCyclesRefine();
    this.zoomLevel = clamped;
    this.computeShelfOverviewCamera();
    this.callbacks.onZoomChange?.(this.zoomLevel);
  }

  public zoomIn(): void {
    this.setZoom(this.zoomLevel + 0.15);
  }

  public zoomOut(): void {
    this.setZoom(this.zoomLevel - 0.15);
  }

  public resetZoom(): void {
    this.setZoom(1.0);
  }

  public computeShelfOverviewCamera(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const aspect = w / Math.max(1, h);
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const ring = this.getActiveRingMetrics();

    const mastEl = document.querySelector<HTMLElement>('.mast');
    const timelineEl = document.querySelector<HTMLElement>('.timeline');
    const topChrome = mastEl ? mastEl.getBoundingClientRect().height || 68 : 68;
    const botChrome =
      timelineEl && !timelineEl.hidden ? timelineEl.getBoundingClientRect().height || 94 : 94;
    const visibleFracH = Math.max(0.56, (h - topChrome - botChrome) / Math.max(1, h));

    const baseVisibleH = (aspect < 1.25 ? 0.68 : 0.56) / visibleFracH;
    const baseDist = (baseVisibleH * 0.5) / Math.tan(vFov * 0.5) + 0.12;
    const dist = baseDist / this.zoomLevel;

    const zoomOutFactor = THREE.MathUtils.clamp((1.0 - this.zoomLevel) / (1.0 - ZOOM_MIN), 0, 1);
    const zoomInFactor = THREE.MathUtils.clamp((this.zoomLevel - 1.0) / (ZOOM_MAX - 1.0), 0, 1);

    const camY = 0.42 + zoomOutFactor * 0.56 - zoomInFactor * 0.16;
    const lookZ = THREE.MathUtils.lerp(-ring.centerRadius * 0.28, -ring.centerRadius * 0.54, zoomOutFactor);
    const chromeShiftY = ((botChrome - topChrome) / Math.max(1, h)) * (baseVisibleH / this.zoomLevel) * 0.18;
    const lookY = 0.145 - chromeShiftY - zoomOutFactor * 0.03;

    this.camTargetPos.set(0, camY, dist);
    this.camTargetLook.set(0, lookY, lookZ);
  }

  private updateRingEdgeFog(): void {
    const ring = this.getActiveRingMetrics();
    const frontDist = Math.hypot(this.camPos.y - 0.14, this.camPos.z - 0.0);
    const sideDist = Math.hypot(ring.centerRadius, this.camPos.y - 0.14, this.camPos.z + ring.centerRadius);
    const span = Math.max(0.25, sideDist - frontDist);
    this.ringFog.near = frontDist + span * 0.58;
    this.ringFog.far = sideDist + 0.06;
  }

  public getFocusedEntry(): RingEntry | null {
    const nodes = this.getActiveNodes();
    const st = this.getActiveScroll();
    return nodes[st.activeIndex]?.item ?? null;
  }

  public stepCarousel(delta: number): void {
    this.stopCyclesRefine();
    const st = this.getActiveScroll();
    st.target = Math.round(st.target) + delta;
    st.vel = 0;
  }

  public scrollToIndex(idx: number, instant = false): void {
    const nodes = this.getActiveNodes();
    const n = nodes.length;
    if (!n) return;
    this.stopCyclesRefine();
    const st = this.getActiveScroll();
    const targetMod = this.wrapMod(idx, n);
    if (instant) {
      st.pos = targetMod;
      st.target = targetMod;
      st.vel = 0;
      return;
    }
    const curMod = this.wrapMod(st.target, n);
    let delta = targetMod - curMod;
    if (delta > n * 0.5) delta -= n;
    if (delta < -n * 0.5) delta += n;
    st.target += delta;
    st.vel = 0;
  }

  public setModalPaused(paused: boolean): void {
    this.modalPaused = paused;
    if (paused) {
      this.stopCyclesRefine();
      this.hoveredId = null;
      this.pointerDown = false;
      this.callbacks.onHoverEntry(null, 0, 0);
    } else {
      this.clock.getDelta();
    }
  }

  public getBookWorldLaunchPose(id: string, isLessonBook: boolean): BookLaunchPose | null {
    if (isLessonBook) this.ensureHistoryBooksBuilt();
    const map = isLessonBook ? this.historyBooks : this.scoreBooks;
    const asm = map.get(id);
    if (!asm) return null;

    const targetMode: 'scores' | 'history' = isLessonBook ? 'history' : 'scores';
    if (this.activeShelfMode !== targetMode) {
      this.setShelfMode(targetMode);
    }

    const nodes = this.getActiveNodes();
    const idx = nodes.findIndex((n) => n.id === id);
    if (idx >= 0) {
      const scrollAng = this.sampleScrollAngle(nodes, this.getActiveScroll().pos);
      const relAng = Math.abs(this.wrapAngle(nodes[idx].angle - scrollAng));
      if (relAng > Math.PI * 0.42) {
        this.scrollToIndex(idx, true);
        this.layoutRingBooks(1);
      }
    }

    asm.upgradeCoverToHero();
    this.camera.updateMatrixWorld();
    asm.group.updateWorldMatrix(true, false);

    return {
      camPos: this.camera.position.clone(),
      camQuat: this.camera.quaternion.clone(),
      camFov: this.camera.fov,
      bookPos: asm.group.position.clone(),
      bookQuat: asm.group.quaternion.clone(),
      spec: asm.spec,
      spineTexture: asm.getSpineTexture(),
    };
  }

  public setShelfBookTaken(id: string | null, isLessonBook = false): void {
    if (this.hiddenReadingBook) {
      this.hiddenReadingBook.group.visible = true;
      this.hiddenReadingBook = null;
    }
    if (id) {
      if (isLessonBook) this.ensureHistoryBooksBuilt();
      const map = isLessonBook ? this.historyBooks : this.scoreBooks;
      const asm = map.get(id);
      if (asm) {
        asm.group.visible = false;
        this.hiddenReadingBook = asm;
      }
    }
    this.post.render(0.016);
  }

  public focusEra(era: number | null): void {
    if (era === null) return;
    const nodes = this.getActiveNodes();
    const idx = nodes.findIndex((n) => n.era === era);
    if (idx >= 0) this.scrollToIndex(idx);
  }

  public focusEntry(id: string, instant = false): void {
    const nodes = this.getActiveNodes();
    const idx = nodes.findIndex((n) => n.id === id);
    if (idx >= 0) this.scrollToIndex(idx, instant);
  }

  public setShelfMode(mode: 'scores' | 'history'): void {
    this.stopCyclesRefine();
    if (mode === 'history') this.ensureHistoryBooksBuilt();
    this.activeShelfMode = mode;
    this.scoreGroup.visible = mode === 'scores';
    this.historyGroup.visible = mode === 'history';
    this.hoveredId = null;
    this.callbacks.onHoverEntry(null, 0, 0);
    this.buildCircularShadowFloor();
    this.computeShelfOverviewCamera();
    this.layoutRingBooks(1);
    const nodes = this.getActiveNodes();
    const st = this.getActiveScroll();
    if (nodes[st.activeIndex]) {
      this.callbacks.onFocusEntry?.(nodes[st.activeIndex].item, st.activeIndex, nodes.length);
    }
  }

  public setFavorites(favs: Set<string>): void {
    this.favorites = new Set(favs);
    for (const [id, asm] of this.scoreBooks) {
      asm.setRibbonVisible(this.favorites.has(`c:${id}`));
    }
    for (const [id, asm] of this.historyBooks) {
      asm.setRibbonVisible(this.favorites.has('l' + id));
    }
  }

  public setQuality(preset: QualityPreset): void {
    this.quality = preset;
    this.lighting.setQuality(preset);
    this.post.setQuality(preset);
  }

  public async toggleCyclesRefine(): Promise<boolean> {
    if (this.modalPaused) return false;
    if (this.cyclesRefine.active) {
      this.stopCyclesRefine();
      return false;
    }
    await this.cyclesRefine.start(
      this.container,
      this.scene,
      this.camera,
      this.pbr.rawHdr,
      (spp, label) => {
        this.callbacks.onCyclesSample?.(true, spp, label);
      }
    );
    return true;
  }

  public stopCyclesRefine(): void {
    if (this.cyclesRefine?.active) {
      this.cyclesRefine.stop();
      this.renderer.resetState();
      this.post.render(0.016);
      this.callbacks.onCyclesSample?.(false, 0, '');
    }
  }

  public rebuildLanguageTextures(lang: 0 | 1): void {
    this.lang = lang;
    this.refreshComposers(this.composers);

    if (this.historyBooksBuilt) {
      for (const node of this.historyNodes) {
        this.historyGroup.remove(node.assembly.group);
        node.assembly.dispose();
        const lesson = lessonById.get(node.id)!;
        const fresh = buildBookAssembly(
          lesson,
          node.spec,
          this.pbr,
          lang,
          this.favorites.has('l' + node.id),
          false,
          false
        );
        fresh.setEaselVisible(false);
        fresh.setSpineOrientation(false);
        node.assembly = fresh;
        this.historyBooks.set(node.id, fresh);
        this.historyGroup.add(fresh.group);
      }
      this.layoutRingBooks(1);
    }
  }

  private layoutRingBooks(dt: number): void {
    const nodes = this.getActiveNodes();
    const n = nodes.length;
    if (!n) return;

    const ring = this.getActiveRingMetrics();
    const st = this.getActiveScroll();
    const smoothPos = dt >= 1 ? 1 : 1 - Math.exp(-dt * 10.5);
    const smoothHover = dt >= 1 ? 1 : 1 - Math.exp(-dt * 11.0);

    if (!this.pointerDown) {
      if (Math.abs(st.vel) > 0.02) {
        st.target += st.vel * dt;
        st.vel *= Math.exp(-dt * 5.2);
        if (Math.abs(st.vel) <= 0.08) {
          st.target = Math.round(st.target);
          st.vel = 0;
        }
      }
    }
    st.pos += (st.target - st.pos) * smoothPos;

    const nearestIdx = this.wrapMod(Math.round(st.pos), n);
    if (nearestIdx !== st.activeIndex) {
      st.activeIndex = nearestIdx;
      const focusedNode = nodes[nearestIdx];
      if (focusedNode) {
        this.callbacks.onFocusEntry?.(focusedNode.item, nearestIdx, n);
      }
    }

    const scrollAngle = this.sampleScrollAngle(nodes, st.pos);
    const centerZ = -ring.centerRadius;

    for (let i = 0; i < n; i++) {
      const node = nodes[i];
      const theta = this.wrapAngle(node.angle - scrollAngle);
      // Strictly show ONLY front 180° arc (|theta| <= 90°); far 180° is 100% invisible!
      const inFrontHalf = Math.abs(theta) <= Math.PI * 0.5;
      const isVis = inFrontHalf && node.assembly !== this.hiddenReadingBook;
      node.assembly.group.visible = isVis;
      if (!isVis) continue;

      const isHovered = !this.pointerDown && this.hoveredId === node.id;
      const isFrontCenter = i === nearestIdx && !this.pointerDown;

      node.hoverLift += ((isHovered ? 1 : 0) - node.hoverLift) * smoothHover;
      node.focusPull += ((isFrontCenter ? 1 : 0) - node.focusPull) * smoothHover;

      const radialPull = node.hoverLift * 0.044 + node.focusPull * 0.012;
      const yLift = node.hoverLift * 0.007;
      const r = node.radius + radialPull;

      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      const x = r * sinT;
      const z = centerZ + r * cosT;

      node.assembly.group.position.set(x, yLift, z);
      node.assembly.group.rotation.set(node.hoverLift * 0.045, theta, 0);
    }
    this.updateRingEdgeFog();
  }

  private getRaycastHit(clientX: number, clientY: number): { id: string; isLesson: boolean } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);

    const target = this.activeShelfMode === 'scores' ? this.scoreGroup : this.historyGroup;
    const hits = this.raycaster.intersectObjects(target.children, true);
    for (const h of hits) {
      let cur: THREE.Object3D | null = h.object;
      while (cur) {
        if (cur.userData?.bookId) {
          return { id: cur.userData.bookId, isLesson: Boolean(cur.userData.isLesson) };
        }
        cur = cur.parent;
      }
    }
    return null;
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || this.modalPaused || this.hiddenReadingBook) return;
      this.pointerDown = true;
      this.pointerMoved = false;
      this.dragStartX = e.clientX;
      this.lastDragX = e.clientX;
      this.lastDragTime = performance.now();
      const st = this.getActiveScroll();
      this.dragStartScroll = st.target;
      st.vel = 0;
      dom.style.cursor = 'grabbing';
      try {
        dom.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (this.modalPaused || this.hiddenReadingBook) return;

      const rect = dom.getBoundingClientRect();
      this.pointerNdc.set(
        ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
        -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1
      );

      if (this.pointerDown) {
        const dx = e.clientX - this.dragStartX;
        if (!this.pointerMoved && Math.abs(dx) > 6) {
          this.pointerMoved = true;
          this.stopCyclesRefine();
          this.callbacks.onHoverEntry(null, 0, 0);
        }
        if (this.pointerMoved) {
          const st = this.getActiveScroll();
          const pxPerBook = Math.max(28, ((this.container.clientWidth || 1280) / 16) * this.zoomLevel);
          st.target = this.dragStartScroll - dx / pxPerBook;
          const now = performance.now();
          const dtMs = Math.max(8, now - this.lastDragTime);
          st.vel = -((e.clientX - this.lastDragX) / pxPerBook) / (dtMs / 1000);
          this.lastDragX = e.clientX;
          this.lastDragTime = now;
        }
        return;
      }

      const hit = this.getRaycastHit(e.clientX, e.clientY);
      if (hit?.id) {
        dom.style.cursor = 'pointer';
        if (this.hoveredId !== hit.id) {
          this.hoveredId = hit.id;
          this.callbacks.onBookHoverSound();
        }
        const rec: RingEntry | undefined = hit.isLesson
          ? lessonById.get(hit.id)
          : this.composerById.get(hit.id);
        this.callbacks.onHoverEntry(rec || null, e.clientX, e.clientY);
      } else {
        dom.style.cursor = 'grab';
        if (this.hoveredId !== null) {
          this.hoveredId = null;
          this.callbacks.onHoverEntry(null, 0, 0);
        }
      }
    };

    const finishPointer = (e: PointerEvent) => {
      if (!this.pointerDown) return;
      this.pointerDown = false;
      dom.style.cursor = 'grab';
      try {
        dom.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }

      const st = this.getActiveScroll();
      if (!this.pointerMoved && e.type === 'pointerup') {
        const hit = this.getRaycastHit(e.clientX, e.clientY);
        if (hit?.id) {
          const rec: RingEntry | undefined = hit.isLesson
            ? lessonById.get(hit.id)
            : this.composerById.get(hit.id);
          if (rec) this.callbacks.onSelectEntry(rec);
        }
      } else if (Math.abs(st.vel) < 0.25) {
        st.target = Math.round(st.target);
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (this.modalPaused || this.hiddenReadingBook) return;
      e.preventDefault();
      this.stopCyclesRefine();

      if (e.ctrlKey || e.metaKey) {
        this.setZoom(this.zoomLevel - e.deltaY * 0.0016);
        return;
      }

      const st = this.getActiveScroll();
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      st.target += delta * 0.0046;
      st.vel = 0;
      window.clearTimeout(this.wheelSnapTimer);
      this.wheelSnapTimer = window.setTimeout(() => {
        if (!this.pointerDown) {
          st.target = Math.round(st.target);
        }
      }, 160);
    };

    const onResize = () => {
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      this.camera.aspect = w / Math.max(1, h);
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      this.post.setSize(w, h);
      this.computeShelfOverviewCamera();
    };

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', finishPointer);
    dom.addEventListener('pointercancel', finishPointer);
    dom.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', onResize);
  }

  private startLoop(): void {
    const step = () => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(step);

      if (this.modalPaused) return;

      const dt = Math.min(0.05, this.clock.getDelta());
      const elapsed = this.clock.elapsedTime;
      const smooth = 1 - Math.exp(-dt * 7.5);

      const parallaxX = !this.cyclesRefine.active ? this.pointerNdc.x * 0.026 : 0;
      const parallaxY = !this.cyclesRefine.active ? this.pointerNdc.y * 0.014 : 0;

      const desiredPos = this.camTargetPos.clone();
      desiredPos.x += parallaxX;
      desiredPos.y += parallaxY;

      this.camPos.lerp(desiredPos, smooth);
      this.camLook.lerp(this.camTargetLook, smooth);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);

      this.layoutRingBooks(dt);
      this.dust.update(elapsed);

      if (!this.cyclesRefine.active || this.cyclesRefine.modeLabel !== 'WebGPU Cycles Path Tracing') {
        this.post.render(dt);
      }
    };

    this.rafId = requestAnimationFrame(step);
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.clearTimeout(this.wheelSnapTimer);
    this.cyclesRefine?.dispose();
    this.dust?.dispose();
    this.lighting?.dispose();
    this.post?.dispose();
    for (const d of this.floorDisposables) d.dispose();
    for (const a of this.scoreBooks.values()) a.dispose();
    for (const a of this.historyBooks.values()) a.dispose();
    this.renderer.dispose();
  }
}
