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

interface CarouselNode {
  id: string;
  era: number;
  isLesson: boolean;
  item: BookRecord | LessonRecord;
  spec: PhysicalBookSpec;
  assembly: BookAssembly;
  focusBlend: number;
  hoverLift: number;
}

const BOOK_GAP = 0.0045; // Crisp 4.5 mm breathing gap between spines

/**
 * Bookcase-free Single-Row Continuous Infinite-Looping 3D Library Carousel:
 *  - Preserves 100% of the warm classical studio lighting, vivid leather/cloth hardcovers,
 *    varied physical heights & thicknesses, raised spine bands, headbands & satin ribbons
 *  - Removes the 3×2 wooden bookcase wall completely; books stand in ONE infinite continuous row
 *    casting soft contact shadows onto a seamless warm studio ground plane
 *  - Centered hero book gently parts neighbors, pulls forward & pivots 90° to display its front cover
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
  private floorGroup = new THREE.Group();
  private floorDisposables: { dispose: () => void }[] = [];

  private scoreGroup = new THREE.Group();
  private historyGroup = new THREE.Group();
  private scoreBooks = new Map<string, BookAssembly>();
  private historyBooks = new Map<string, BookAssembly>();
  private scoreNodes: CarouselNode[] = [];
  private historyNodes: CarouselNode[] = [];
  private scoreSpecs = new Map<string, PhysicalBookSpec>();
  private historySpecs = new Map<string, PhysicalBookSpec>();

  // Continuous infinite-loop scroll state per mode (wraps seamlessly modulo N!)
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

  // Close-up architectural lens (26° FOV)
  private camPos = new THREE.Vector3(0, 0.18, 1.32);
  private camLook = new THREE.Vector3(0, 0.142, 0.02);
  private camTargetPos = new THREE.Vector3(0, 0.18, 1.32);
  private camTargetLook = new THREE.Vector3(0, 0.142, 0.02);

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
    this.camera = new THREE.PerspectiveCamera(26, w / Math.max(1, h), 0.04, 24);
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

    this.floorGroup.name = 'studio-shadow-floor';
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
    this.buildSeamlessShadowFloor();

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

    // Start centered on Mozart (or index 0 fallback)
    const mozartIdx = books.findIndex((b) => b.id === 'mozart');
    const startIdx = mozartIdx >= 0 ? mozartIdx : 0;
    this.scrollState.scores = { pos: startIdx, target: startIdx, vel: 0, activeIndex: startIdx };
    if (this.scoreNodes[startIdx]) {
      this.scoreNodes[startIdx].focusBlend = 1;
      this.scoreNodes[startIdx].assembly.upgradeCoverToHero();
    }

    const tBooks = performance.now();

    this.computeShelfOverviewCamera();
    this.camPos.copy(this.camTargetPos);
    this.camLook.copy(this.camTargetLook);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    this.layoutCarouselBooks(1);
    this.bindEvents();
    this.post.render(0.016);
    const tRender = performance.now();
    document.documentElement.dataset.loadTiming = `pbr=${Math.round(tPbr - t0)}ms stage=${Math.round(tStage - tPbr)}ms books=${Math.round(tBooks - tStage)}ms render1=${Math.round(tRender - tBooks)}ms initTotal=${Math.round(tRender - t0)}ms pageTotal=${Math.round(tRender)}ms`;
    onProgress?.(100, '书房就绪');

    if (this.scoreNodes[startIdx]) {
      this.callbacks.onFocusBook?.(this.scoreNodes[startIdx].item);
    }

    this.startLoop();

    // Silently build History PPT volumes after first paint
    window.setTimeout(() => {
      if (!this.disposed && !this.historyBooksBuilt) {
        this.ensureHistoryBooksBuilt();
      }
    }, 1500);
  }

  /**
   * Seamless bookcase-free shadow catcher + subtle warm studio spotlight pool beneath the standing books,
   * fading completely into the warm #190c06 background at its edges (ZERO shelf/cabinet geometry!).
   */
  private buildSeamlessShadowFloor(): void {
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = 512;
    glowCanvas.height = 512;
    const ctx = glowCanvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(256, 256, 12, 256, 256, 250);
    grad.addColorStop(0, 'rgba(66, 36, 18, 0.52)');
    grad.addColorStop(0.45, 'rgba(42, 22, 11, 0.28)');
    grad.addColorStop(0.82, 'rgba(25, 12, 6, 0.08)');
    grad.addColorStop(1, 'rgba(25, 12, 6, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);

    const glowTex = new THREE.CanvasTexture(glowCanvas);
    glowTex.colorSpace = THREE.SRGBColorSpace;
    const poolGeo = new THREE.PlaneGeometry(5.6, 1.8);
    poolGeo.rotateX(-Math.PI / 2);
    const poolMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      transparent: true,
      depthWrite: false,
    });
    const poolMesh = new THREE.Mesh(poolGeo, poolMat);
    poolMesh.position.set(0, -0.001, 0.04);

    const shadowGeo = new THREE.PlaneGeometry(9.0, 3.2);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.ShadowMaterial({ opacity: 0.46 });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.position.set(0, 0.0002, 0.04);
    shadowMesh.receiveShadow = true;

    this.floorGroup.add(poolMesh, shadowMesh);
    this.floorDisposables.push(glowTex, poolGeo, poolMat, shadowGeo, shadowMat);
  }

  private ensureHistoryBooksBuilt(): void {
    if (this.historyBooksBuilt) return;
    this.historyBooksBuilt = true;
    this.buildAllHistoryBooks();
    if (this.historyNodes[0]) {
      this.historyNodes[0].focusBlend = 1;
      this.historyNodes[0].assembly.upgradeCoverToHero();
    }
    if (this.activeShelfMode === 'history') {
      this.layoutCarouselBooks(1);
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
        focusBlend: 0,
        hoverLift: 0,
      });
    }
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
        focusBlend: 0,
        hoverLift: 0,
      });
    }
  }

  // Kept as no-op signature compatibility with app.ts
  public applyScoreLayouts(_layouts: ShelfBayLayout[], _instant = false): void {}

  private getActiveNodes(): CarouselNode[] {
    return this.activeShelfMode === 'scores' ? this.scoreNodes : this.historyNodes;
  }

  private getActiveScroll() {
    return this.scrollState[this.activeShelfMode];
  }

  private wrapMod(v: number, n: number): number {
    return ((v % n) + n) % n;
  }

  private shortestDelta(index: number, center: number, n: number): number {
    let d = index - center;
    const half = n * 0.5;
    while (d > half) d -= n;
    while (d < -half) d += n;
    return d;
  }

  public computeShelfOverviewCamera(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const aspect = w / Math.max(1, h);
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);

    const mastEl = document.querySelector<HTMLElement>('.mast');
    const timelineEl = document.querySelector<HTMLElement>('.timeline');
    const topChrome = mastEl ? mastEl.getBoundingClientRect().height || 66 : 66;
    const botChrome =
      timelineEl && !timelineEl.hidden ? timelineEl.getBoundingClientRect().height || 92 : 92;
    const visibleFracH = Math.max(0.58, (h - topChrome - botChrome) / Math.max(1, h));

    // Close-up framing: standing books (~0.29–0.34 m tall) fill ~66% of the clear stage cleanly!
    const desiredVisibleH = (aspect < 1.25 ? 0.54 : 0.455) / visibleFracH;
    const camZ = (desiredVisibleH * 0.5) / Math.tan(vFov * 0.5) + 0.14;
    const chromeShiftY = ((botChrome - topChrome) / Math.max(1, h)) * desiredVisibleH * 0.32;
    const lookY = 0.152 - chromeShiftY;

    this.camTargetPos.set(0, lookY + 0.042, camZ);
    this.camTargetLook.set(0, lookY, 0.02);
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
   * Captures the exact 3D world-space camera & clicked book transform so ConicalBookReader
   * lifts THIS EXACT hardcover book straight off the single row with ZERO jump!
   */
  public getBookWorldLaunchPose(bookId: string, isLessonBook: boolean): BookLaunchPose | null {
    if (isLessonBook) this.ensureHistoryBooksBuilt();
    const map = isLessonBook ? this.historyBooks : this.scoreBooks;
    const asm = map.get(bookId);
    if (!asm) return null;

    // If opened from Search/Bookmarks while off-screen in the infinite row, snap it into center focus first!
    if (!asm.group.visible) {
      const targetMode: 'scores' | 'history' = isLessonBook ? 'history' : 'scores';
      if (this.activeShelfMode !== targetMode) {
        this.setShelfMode(targetMode);
      }
      this.focusBook(bookId, true);
      const nodes = this.getActiveNodes();
      const idx = nodes.findIndex((n) => n.id === bookId);
      if (idx >= 0) {
        nodes[idx].focusBlend = 1;
      }
      this.layoutCarouselBooks(1);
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
    this.layoutCarouselBooks(1);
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
        node.focusBlend > 0.3,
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
          node.focusBlend > 0.3,
          false
        );
        fresh.setEaselVisible(false);
        fresh.setSpineOrientation(false);
        node.assembly = fresh;
        this.historyBooks.set(node.id, fresh);
        this.historyGroup.add(fresh.group);
      }
    }

    this.layoutCarouselBooks(1);
  }

  private layoutCarouselBooks(dt: number): void {
    const nodes = this.getActiveNodes();
    const n = nodes.length;
    if (!n) return;

    const st = this.getActiveScroll();
    const smoothPos = dt >= 1 ? 1 : 1 - Math.exp(-dt * 10.5);
    const smoothFocus = dt >= 1 ? 1 : 1 - Math.exp(-dt * 9.0);

    // Smooth inertia coasting after drag release, then crisp snap onto nearest book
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

    const centerMod = this.wrapMod(st.pos, n);
    const nearestIdx = this.wrapMod(Math.round(st.pos), n);

    if (nearestIdx !== st.activeIndex) {
      st.activeIndex = nearestIdx;
      const focusedNode = nodes[nearestIdx];
      if (focusedNode) {
        focusedNode.assembly.upgradeCoverToHero();
        this.callbacks.onFocusBook?.(focusedNode.item);
      }
    }

    // Upgrade hero cover textures lazily for focused book and immediate neighbors
    nodes[nearestIdx]?.assembly.upgradeCoverToHero();
    nodes[this.wrapMod(nearestIdx - 1, n)]?.assembly.upgradeCoverToHero();
    nodes[this.wrapMod(nearestIdx + 1, n)]?.assembly.upgradeCoverToHero();

    const speedFrac = THREE.MathUtils.clamp(Math.abs(st.target - st.pos) * 0.85, 0, 1);
    for (let i = 0; i < n; i++) {
      const node = nodes[i];
      const d = Math.abs(this.shortestDelta(i, centerMod, n));
      const wantFocus = d < 0.42 ? (1 - d / 0.42) * (1 - speedFrac * 0.55) : 0;
      node.focusBlend += (wantFocus - node.focusBlend) * smoothFocus;

      const wantHover = !this.pointerDown && this.hoveredId === node.id && node.focusBlend < 0.5 ? 1 : 0;
      node.hoverLift += (wantHover - node.hoverLift) * smoothFocus;
    }

    // Walk outward left & right from center book so varied real thicknesses NEVER overlap!
    const visibleHalfWindow = Math.min(18, Math.floor((n - 1) / 2));
    const xPositions = new Float32Array(n);
    const visibleFlags = new Uint8Array(n);

    const effectiveWidth = (idx: number) => {
      const node = nodes[idx];
      const spineW = node.spec.thickness;
      const coverW = node.spec.depth + 0.036;
      return THREE.MathUtils.lerp(spineW, coverW, node.focusBlend);
    };

    const centerIdx = nearestIdx;
    const fracOffset = this.shortestDelta(centerIdx, centerMod, n);
    const centerW = effectiveWidth(centerIdx);
    xPositions[centerIdx] = fracOffset * (centerW + BOOK_GAP);
    visibleFlags[centerIdx] = 1;

    // Walk right (+1 .. +visibleHalfWindow)
    let cursorRight = xPositions[centerIdx] + centerW * 0.5;
    for (let step = 1; step <= visibleHalfWindow; step++) {
      const idx = this.wrapMod(centerIdx + step, n);
      const w = effectiveWidth(idx);
      xPositions[idx] = cursorRight + BOOK_GAP + w * 0.5;
      cursorRight = xPositions[idx] + w * 0.5;
      visibleFlags[idx] = 1;
    }

    // Walk left (-1 .. -visibleHalfWindow)
    let cursorLeft = xPositions[centerIdx] - centerW * 0.5;
    for (let step = 1; step <= visibleHalfWindow; step++) {
      const idx = this.wrapMod(centerIdx - step, n);
      const w = effectiveWidth(idx);
      xPositions[idx] = cursorLeft - BOOK_GAP - w * 0.5;
      cursorLeft = xPositions[idx] - w * 0.5;
      visibleFlags[idx] = 1;
    }

    for (let i = 0; i < n; i++) {
      const node = nodes[i];
      const isVis = visibleFlags[i] === 1 && node.assembly !== this.hiddenReadingBook;
      node.assembly.group.visible = isVis;
      if (!isVis) continue;

      const fb = node.focusBlend;
      const easeFb = fb * fb * (3 - 2 * fb);
      const hl = node.hoverLift;

      // Focused book pulls gently forward & pivots -90° (+0.10 rad gleam) to show its vivid hero cover!
      const zPull = easeFb * 0.088 + hl * 0.030;
      const yLift = easeFb * 0.006 + hl * 0.005;
      const rotY = -easeFb * (Math.PI * 0.5 - 0.10);

      node.assembly.group.position.set(xPositions[i], yLift, zPull);
      node.assembly.group.rotation.set(0, rotY, 0);
    }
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
          const pxPerBook = Math.max(46, (this.container.clientWidth || 1280) / 14);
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
          const nodes = this.getActiveNodes();
          const idx = nodes.findIndex((n) => n.id === hit.bookId);
          if (idx >= 0) {
            const node = nodes[idx];
            if (idx === st.activeIndex && node.focusBlend > 0.60) {
              // Clicking the centered hero cover -> launch 3D single-book open!
              this.callbacks.onSelectBook(node.item);
            } else {
              // Clicking any side spine -> smoothly glide it into center hero cover view!
              this.scrollToIndex(idx);
              this.callbacks.onBookHoverSound();
            }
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
      const st = this.getActiveScroll();
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      st.target += delta * 0.0042;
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

      const parallaxX = !this.cyclesRefine.active ? this.pointerNdc.x * 0.028 : 0;
      const parallaxY = !this.cyclesRefine.active ? this.pointerNdc.y * 0.014 : 0;

      const desiredPos = this.camTargetPos.clone();
      desiredPos.x += parallaxX;
      desiredPos.y += parallaxY;

      this.camPos.lerp(desiredPos, smooth);
      this.camLook.lerp(this.camTargetLook, smooth);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);

      this.layoutCarouselBooks(dt);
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
