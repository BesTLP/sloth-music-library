import * as THREE from 'three';
import {
  bookById,
  books,
  favKey,
  lessonById,
  lessons,
} from '../data/library';
import { loadPbrLibrary, type PbrLibrary } from '../materials/pbrLibrary';
import type {
  BookRecord,
  LessonRecord,
  PhysicalBookSpec,
  QualityPreset,
  ShelfBayLayout,
} from '../types';
import { buildBookDimensionsMap } from './bookDimensionsHelper';
import { buildBookAssembly, type BookAssembly } from './bookGeometry';
import { createDustMotes, type DustMotesSystem } from './dustMotes';
import { createLibraryLighting, type LibraryLighting } from './lighting';
import { createCyclesRefineController, type CyclesRefineController } from './pathTracer';
import { createPostPipeline, type PostPipeline } from './postprocessing';

export interface SceneCallbacks {
  onHoverBook: (item: BookRecord | LessonRecord | null, screenX: number, screenY: number) => void;
  onSelectBook: (item: BookRecord | LessonRecord) => void;
  onSelectEraPlaque: (era: number) => void;
  onLayoutChanged: (layouts: ShelfBayLayout[]) => void;
  onBookHoverSound: () => void;
  onBookCloseSound: () => void;
  onCyclesSample?: (active: boolean, spp: number, label: string) => void;
  onFocusBook?: (item: BookRecord | LessonRecord) => void;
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
  item: BookRecord | LessonRecord;
  spec: PhysicalBookSpec;
  assembly: BookAssembly;
  /** Precomputed angular slot around [0, 2*PI) based on physical inner-edge thickness */
  angle: number;
  /** Book center radius = ringInnerRadius + spec.depth * 0.5 */
  radius: number;
  hoverLift: number;
  focusPull: number;
}

interface RingMetrics {
  innerRadius: number;
  centerRadius: number;
  outerRadius: number;
}

const INNER_BOOK_GAP = 0.0055; // Guaranteed 5.5 mm clearance at inner edge -> ZERO corner clipping!
const TWO_PI = Math.PI * 2;
const ZOOM_MIN = 0.45;
const ZOOM_MAX = 1.75;

/**
 * Bookcase-free 3D Circular Ring Library Carousel:
 *  - Preserves 100% of the warm classical studio lighting, vivid leather/cloth hardcovers,
 *    varied physical heights & thicknesses, raised spine bands, headbands & satin ribbons
 *  - Arranges all standing volumes along a genuine 360° 3D circle with spines facing radially outward
 *    (NO 90° horizontal cover pivot — books stay upright spine-out, single-click opens directly!)
 *  - Supports smooth top-right view zoom (45% full 360° ring overview <-> 175% spine close-up)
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
  private ringFog = new THREE.Fog('#101114', 1.5, 2.5);
  private floorGroup = new THREE.Group();
  private floorDisposables: { dispose: () => void }[] = [];

  private scoreGroup = new THREE.Group();
  private historyGroup = new THREE.Group();
  private scoreBooks = new Map<string, BookAssembly>();
  private historyBooks = new Map<string, BookAssembly>();
  private scoreNodes: RingNode[] = [];
  private historyNodes: RingNode[] = [];
  private scoreRing: RingMetrics = { innerRadius: 0.65, centerRadius: 0.75, outerRadius: 0.86 };
  private historyRing: RingMetrics = { innerRadius: 0.56, centerRadius: 0.66, outerRadius: 0.76 };
  private scoreSpecs = new Map<string, PhysicalBookSpec>();
  private historySpecs = new Map<string, PhysicalBookSpec>();

  // Continuous infinite-loop rotation state per mode (in book-index units, wraps seamlessly modulo N!)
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

  // View Zoom (controlled cleanly from top-right toolbar, keyboard +/-/0, or Ctrl+Wheel)
  private zoomLevel = 1.0;

  // Camera state (gracefully elevated slightly to show the curved 3D circular ring & top gilt edges!)
  private camPos = new THREE.Vector3(0, 0.44, 1.38);
  private camLook = new THREE.Vector3(0, 0.14, -0.22);
  private camTargetPos = new THREE.Vector3(0, 0.44, 1.38);
  private camTargetLook = new THREE.Vector3(0, 0.14, -0.22);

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
    this.scoreGroup.name = 'score-books-group';
    this.historyGroup.name = 'history-books-group';
    this.historyGroup.visible = false;
    this.scene.add(this.floorGroup);
    this.scene.add(this.scoreGroup);
    this.scene.add(this.historyGroup);
  }

  public getSpec(item: BookRecord | LessonRecord): PhysicalBookSpec {
    return 'slides' in item ? this.historySpecs.get(item.id)! : this.scoreSpecs.get(item.id)!;
  }

  public async init(
    _layouts: ShelfBayLayout[],
    favorites: Set<string>,
    lang: 0 | 1,
    quality: QualityPreset,
    onProgress?: (pct: number, label: string) => void
  ): Promise<void> {
    this.favorites = new Set(favorites);
    this.lang = lang;
    this.quality = quality;

    const t0 = performance.now();
    this.pbr = await loadPbrLibrary(this.renderer, (pct, msg) => onProgress?.(Math.round(pct * 0.65), msg));
    const tPbr = performance.now();

    onProgress?.(74, '搭建午后窗棂 4K 软阴影、N8AO 与 ACES 电影光影管线...');
    this.lighting = createLibraryLighting(this.scene, this.pbr);
    this.lighting.setQuality(quality);
    this.scene.fog = this.ringFog;

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.post = createPostPipeline(this.renderer, this.scene, this.camera, w, h, quality);

    this.dust = createDustMotes(120);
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

    onProgress?.(84, '装帧 96 册古典乐谱精装典籍...');
    const { scoreSpecs, historySpecs } = buildBookDimensionsMap();
    this.scoreSpecs = scoreSpecs;
    this.historySpecs = historySpecs;

    this.buildAllScoreBooks();
    this.buildCircularShadowFloor();

    // Start centered on Mozart (spine-forward in front of camera)
    const mozartIdx = books.findIndex((b) => b.id === 'mozart');
    const startIdx = mozartIdx >= 0 ? mozartIdx : 0;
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
    document.documentElement.dataset.loadTiming = `pbr=${Math.round(tPbr - t0)}ms stage=${Math.round(tStage - tPbr)}ms books=${Math.round(tBooks - tStage)}ms render1=${Math.round(tRender - tBooks)}ms initTotal=${Math.round(tRender - t0)}ms pageTotal=${Math.round(tRender)}ms`;
    onProgress?.(100, '书房就绪');

    if (this.scoreNodes[startIdx]) {
      this.callbacks.onFocusBook?.(this.scoreNodes[startIdx].item);
    }
    this.callbacks.onZoomChange?.(this.zoomLevel);

    this.startLoop();

    // Silently build History PPT volumes after first paint
    window.setTimeout(() => {
      if (!this.disposed && !this.historyBooksBuilt) {
        this.ensureHistoryBooksBuilt();
      }
    }, 1500);
  }

  /**
   * Computes exact circular ring geometry from inner-edge book thicknesses so every book around the
   * full 360° circle has guaranteed breathing room with ZERO inner-edge clipping!
   */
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

  /**
   * Seamless circular shadow-catching floor centered right under the 3D book ring (NO bookcase!),
   * paired with a whisper-soft warm radial spotlight pool matching the studio atmosphere.
   */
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
    grad.addColorStop(0, 'rgba(30, 33, 40, 0.18)');
    grad.addColorStop(0.55, 'rgba(46, 50, 58, 0.34)');
    grad.addColorStop(0.76, 'rgba(28, 30, 36, 0.18)');
    grad.addColorStop(1, 'rgba(16, 17, 20, 0)');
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

  private buildAllScoreBooks(): void {
    this.scoreNodes = [];
    for (const book of books) {
      const spec = this.scoreSpecs.get(book.id)!;
      const asm = buildBookAssembly(
        book,
        spec,
        this.pbr,
        this.lang,
        this.favorites.has(favKey(book)),
        false,
        false
      );
      asm.setEaselVisible(false);
      asm.setSpineOrientation(false);
      this.scoreBooks.set(book.id, asm);
      this.scoreGroup.add(asm.group);
      this.scoreNodes.push({
        id: book.id,
        era: book.era,
        isLesson: false,
        item: book,
        spec,
        assembly: asm,
        angle: 0,
        radius: 0.75,
        hoverLift: 0,
        focusPull: 0,
      });
    }
    this.scoreRing = this.assignRingAngles(this.scoreNodes, 0.62);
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
        radius: 0.66,
        hoverLift: 0,
        focusPull: 0,
      });
    }
    this.historyRing = this.assignRingAngles(this.historyNodes, 0.52);
  }

  public applyScoreLayouts(_layouts: ShelfBayLayout[], _instant = false): void {}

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

  /**
   * Computes smooth ring angle for any continuous floating-point scroll index `pos`.
   */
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

  // -------------------------------------------------------------------------
  // Top-Right View Zoom API (45% full 360° ring overview <-> 175% spine close-up)
  // -------------------------------------------------------------------------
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

    // Base distance shows the curved front arc heroically (~16-22 spines curving smoothly in 3D!).
    // Zooming OUT (< 1.0) glides back & elevates gently to admire the entire 360° circular ring!
    // Zooming IN (> 1.0) glides closer & lower to read every spine detail up close!
    const baseVisibleH = (aspect < 1.25 ? 0.68 : 0.56) / visibleFracH;
    const baseDist = (baseVisibleH * 0.5) / Math.tan(vFov * 0.5) + 0.12;
    const dist = baseDist / this.zoomLevel;

    // Smooth elevation curve: ~0.46m at 100% zoom (clearly shows ring curvature & gilt top edges),
    // rises smoothly toward ~1.18m when zoomed out to 45%, lowers toward ~0.26m when zoomed in to 175%!
    const zoomOutFactor = THREE.MathUtils.clamp((1.0 - this.zoomLevel) / (1.0 - ZOOM_MIN), 0, 1);
    const zoomInFactor = THREE.MathUtils.clamp((this.zoomLevel - 1.0) / (ZOOM_MAX - 1.0), 0, 1);

    const camY = 0.42 + zoomOutFactor * 0.56 - zoomInFactor * 0.16;
    // Frame the visible front 180° semicircle gracefully (never centering on the hidden back 180°!)
    const lookZ = THREE.MathUtils.lerp(-ring.centerRadius * 0.28, -ring.centerRadius * 0.54, zoomOutFactor);
    const chromeShiftY = ((botChrome - topChrome) / Math.max(1, h)) * (baseVisibleH / this.zoomLevel) * 0.18;
    const lookY = 0.145 - chromeShiftY - zoomOutFactor * 0.03;

    this.camTargetPos.set(0, camY, dist);
    this.camTargetLook.set(0, lookY, lookZ);
  }

  /**
   * Keeps warm studio atmospheric falloff synced to the ±90° tips of the front semicircle so books
   * stay 100% vivid across the front arc and dissolve gently into darkness right as they reach ±90°!
   */
  private updateRingEdgeFog(): void {
    const ring = this.getActiveRingMetrics();
    const frontDist = Math.hypot(this.camPos.y - 0.14, this.camPos.z - 0.0);
    const sideDist = Math.hypot(ring.centerRadius, this.camPos.y - 0.14, this.camPos.z + ring.centerRadius);
    const span = Math.max(0.25, sideDist - frontDist);
    this.ringFog.near = frontDist + span * 0.58;
    this.ringFog.far = sideDist + 0.06;
  }

  public getFocusedItem(): BookRecord | LessonRecord | null {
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
      this.callbacks.onHoverBook(null, 0, 0);
    } else {
      this.clock.getDelta();
    }
  }

  /**
   * Captures the exact 3D world-space camera & clicked book transform on the circular ring so
   * ConicalBookReader lifts THIS EXACT hardcover straight out of its angular slot with ZERO jump!
   */
  public getBookWorldLaunchPose(bookId: string, isLessonBook: boolean): BookLaunchPose | null {
    if (isLessonBook) this.ensureHistoryBooksBuilt();
    const map = isLessonBook ? this.historyBooks : this.scoreBooks;
    const asm = map.get(bookId);
    if (!asm) return null;

    const targetMode: 'scores' | 'history' = isLessonBook ? 'history' : 'scores';
    if (this.activeShelfMode !== targetMode) {
      this.setShelfMode(targetMode);
    }

    // If opened from Search/Bookmarks while on the back half of the ring, bring it to the front first!
    const nodes = this.getActiveNodes();
    const idx = nodes.findIndex((n) => n.id === bookId);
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

  public setShelfBookTaken(bookId: string | null, isLessonBook = false): void {
    if (this.hiddenReadingBook) {
      this.hiddenReadingBook.group.visible = true;
      this.hiddenReadingBook = null;
    }
    if (bookId) {
      if (isLessonBook) this.ensureHistoryBooksBuilt();
      const map = isLessonBook ? this.historyBooks : this.scoreBooks;
      const asm = map.get(bookId);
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

  public focusBook(bookId: string, instant = false): void {
    const nodes = this.getActiveNodes();
    const idx = nodes.findIndex((n) => n.id === bookId);
    if (idx >= 0) this.scrollToIndex(idx, instant);
  }

  public setShelfMode(mode: 'scores' | 'history'): void {
    this.stopCyclesRefine();
    if (mode === 'history') this.ensureHistoryBooksBuilt();
    this.activeShelfMode = mode;
    this.scoreGroup.visible = mode === 'scores';
    this.historyGroup.visible = mode === 'history';
    this.hoveredId = null;
    this.callbacks.onHoverBook(null, 0, 0);
    this.buildCircularShadowFloor();
    this.computeShelfOverviewCamera();
    this.layoutRingBooks(1);
    const focused = this.getFocusedItem();
    if (focused) this.callbacks.onFocusBook?.(focused);
  }

  public setEditing(_editing: boolean, _selectedId = ''): void {}

  public setFavorites(favs: Set<string>): void {
    this.favorites = new Set(favs);
    for (const [id, asm] of this.scoreBooks) {
      asm.setRibbonVisible(this.favorites.has(id));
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

    for (const node of this.scoreNodes) {
      this.scoreGroup.remove(node.assembly.group);
      node.assembly.dispose();
      const book = bookById.get(node.id)!;
      const fresh = buildBookAssembly(
        book,
        node.spec,
        this.pbr,
        lang,
        this.favorites.has(node.id),
        false,
        false
      );
      fresh.setEaselVisible(false);
      fresh.setSpineOrientation(false);
      node.assembly = fresh;
      this.scoreBooks.set(node.id, fresh);
      this.scoreGroup.add(fresh.group);
    }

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
    }

    this.layoutRingBooks(1);
  }

  /**
   * Positions every volume cleanly around the 360° 3D circular ring (spines facing radially outward,
   * NEVER pivoting 90° horizontally!). Hovered books slide gently outward radially like pulling a book
   * by its spine; clicking any book opens it immediately!
   */
  private layoutRingBooks(dt: number): void {
    const nodes = this.getActiveNodes();
    const n = nodes.length;
    if (!n) return;

    const ring = this.getActiveRingMetrics();
    const st = this.getActiveScroll();
    const smoothPos = dt >= 1 ? 1 : 1 - Math.exp(-dt * 10.5);
    const smoothHover = dt >= 1 ? 1 : 1 - Math.exp(-dt * 11.0);

    // Smooth inertia coasting after drag release, then gentle settle onto nearest book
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
        this.callbacks.onFocusBook?.(focusedNode.item);
      }
    }

    const scrollAngle = this.sampleScrollAngle(nodes, st.pos);
    const centerZ = -ring.centerRadius;

    for (let i = 0; i < n; i++) {
      const node = nodes[i];
      const theta = this.wrapAngle(node.angle - scrollAngle);
      // Strictly show ONLY the front 180° arc (|theta| <= 90°); the far/back 180° is 100% invisible!
      const inFrontHalf = Math.abs(theta) <= Math.PI * 0.5;
      const isVis = inFrontHalf && node.assembly !== this.hiddenReadingBook;
      node.assembly.group.visible = isVis;
      if (!isVis) continue;

      const isHovered = !this.pointerDown && this.hoveredId === node.id;
      const isFrontCenter = i === nearestIdx && !this.pointerDown;

      node.hoverLift += ((isHovered ? 1 : 0) - node.hoverLift) * smoothHover;
      node.focusPull += ((isFrontCenter ? 1 : 0) - node.focusPull) * smoothHover;

      // Subtle tactile radial pull outward (NO 90° sideways pivot!)
      const radialPull = node.hoverLift * 0.044 + node.focusPull * 0.012;
      const yLift = node.hoverLift * 0.007;
      const r = node.radius + radialPull;

      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      const x = r * sinT;
      const z = centerZ + r * cosT;

      // Spine (+Z_local) faces radially outward along (sinT, 0, cosT)!
      // Slight gentle pitch on hover for authentic tactile shelf pull feel.
      node.assembly.group.position.set(x, yLift, z);
      node.assembly.group.rotation.set(node.hoverLift * 0.045, theta, 0);
    }
    this.updateRingEdgeFog();
  }

  private getRaycastHit(clientX: number, clientY: number): { bookId: string; isLesson: boolean } | null {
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
          return { bookId: cur.userData.bookId, isLesson: Boolean(cur.userData.isLesson) };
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
          this.callbacks.onHoverBook(null, 0, 0);
        }
        if (this.pointerMoved) {
          const st = this.getActiveScroll();
          // Drag sensitivity scales gently with zoom so both close-up and zoomed-out ring spin feel natural!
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
      if (hit?.bookId) {
        dom.style.cursor = 'pointer';
        if (this.hoveredId !== hit.bookId) {
          this.hoveredId = hit.bookId;
          this.callbacks.onBookHoverSound();
        }
        const rec = hit.isLesson ? lessonById.get(hit.bookId) : bookById.get(hit.bookId);
        this.callbacks.onHoverBook(rec || null, e.clientX, e.clientY);
      } else {
        dom.style.cursor = 'grab';
        if (this.hoveredId !== null) {
          this.hoveredId = null;
          this.callbacks.onHoverBook(null, 0, 0);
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
        if (hit?.bookId) {
          const rec = hit.isLesson ? lessonById.get(hit.bookId) : bookById.get(hit.bookId);
          if (rec) {
            // Direct single-click opens the clicked book cleanly straight from the ring!
            this.callbacks.onSelectBook(rec);
          }
        }
      } else if (Math.abs(st.vel) < 0.25) {
        st.target = Math.round(st.target);
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (this.modalPaused || this.hiddenReadingBook) return;
      e.preventDefault();
      this.stopCyclesRefine();

      // Ctrl/Meta + Wheel zooms the view smoothly; standard wheel spins the 3D circular ring!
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
