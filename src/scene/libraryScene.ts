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
  PlacedBookTransform,
  QualityPreset,
  ShelfBayLayout,
} from '../types';
import { buildBookcase, type BookcaseAssembly } from './bookcaseBuilder';
import { buildBookDimensionsMap } from './bookDimensionsHelper';
import { buildBookAssembly, type BookAssembly } from './bookGeometry';
import { createDustMotes, type DustMotesSystem } from './dustMotes';
import { createLibraryLighting, type LibraryLighting } from './lighting';
import { createCyclesRefineController, type CyclesRefineController } from './pathTracer';
import { createPostPipeline, type PostPipeline } from './postprocessing';
import { computeSameEraDragReorder } from './shelfDragHelper';
import {
  BOOKCASE_METRICS,
  computeBayPlacement,
  computeHistoryBayPlacement,
  getBayOrigin,
  getBookcaseTotalSize,
} from './shelfLayout';

export interface SceneCallbacks {
  onHoverBook: (item: BookRecord | LessonRecord | null, screenX: number, screenY: number) => void;
  onSelectBook: (item: BookRecord | LessonRecord) => void;
  onSelectEraPlaque: (era: number) => void;
  onLayoutChanged: (layouts: ShelfBayLayout[]) => void;
  onBookHoverSound: () => void;
  onBookCloseSound: () => void;
  onCyclesSample?: (active: boolean, spp: number, label: string) => void;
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

interface AnimState {
  targetPos: THREE.Vector3;
  targetQuat: THREE.Quaternion;
  basePos: THREE.Vector3;
  baseQuat: THREE.Quaternion;
  pose: 'up' | 'face' | 'flat';
  era: number;
}

export class LibraryScene {
  public readonly container: HTMLElement;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public pbr!: PbrLibrary;

  private bookcase!: BookcaseAssembly;
  private lighting!: LibraryLighting;
  private post!: PostPipeline;
  private dust!: DustMotesSystem;
  private cyclesRefine!: CyclesRefineController;

  private scoreGroup = new THREE.Group();
  private historyGroup = new THREE.Group();
  private scoreBooks = new Map<string, BookAssembly>();
  private historyBooks = new Map<string, BookAssembly>();
  private scoreSpecs = new Map<string, PhysicalBookSpec>();
  private historySpecs = new Map<string, PhysicalBookSpec>();
  private bayPlacements: PlacedBookTransform[][] = [[], [], [], [], [], []];
  private animMap = new Map<string, AnimState>();

  // Same-Era 3D Physical Drag-and-Drop Reorder State
  private dragBook: {
    id: string;
    era: number;
    active: boolean;
    startClientX: number;
    startClientY: number;
    worldX: number;
    prevWorldX: number;
    tiltVel: number;
    changed: boolean;
  } | null = null;
  private dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -(BOOKCASE_METRICS.bayD / 2 + 0.06));
  private dragHitPoint = new THREE.Vector3();

  private activeShelfMode: 'scores' | 'history' = 'scores';
  private historyBooksBuilt = false;
  private modalPaused = false;
  private hiddenReadingBook: BookAssembly | null = null;
  private lang: 0 | 1 = 0;
  private quality: QualityPreset = 'high';
  private favorites = new Set<string>();
  private editing = false;
  private selectedEditId = '';
  private hoveredId: string | null = null;
  private focusedEra: number | null = null;

  // Dignified 26° architectural lens for full-bleed edge-to-edge library wall framing
  private camPos = new THREE.Vector3(0, 0, 2.85);
  private camLook = new THREE.Vector3(0, 0, 0);
  private camTargetPos = new THREE.Vector3(0, 0, 2.85);
  private camTargetLook = new THREE.Vector3(0, 0, 0);
  private camTransition = {
    active: false,
    elapsed: 0,
    duration: 0.55,
    startPos: new THREE.Vector3(),
    startLook: new THREE.Vector3(),
  };

  private pointerNdc = new THREE.Vector2(0, 0);
  private userZoomOffset = 0;
  private userPan = new THREE.Vector2(0, 0);
  private isPanning = false;
  private panStart = { x: 0, y: 0, panX: 0, panY: 0 };
  private pointerDownPos = { x: 0, y: 0 };
  private didDragPan = false;

  private raycaster = new THREE.Raycaster();
  private clock = new THREE.Clock();
  private rafId = 0;
  private callbacks: SceneCallbacks;
  private currentLayouts: ShelfBayLayout[] = [];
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
    container.appendChild(this.renderer.domElement);

    this.scoreGroup.name = 'score-books-group';
    this.historyGroup.name = 'history-books-group';
    this.historyGroup.visible = false;
    this.scene.add(this.scoreGroup);
    this.scene.add(this.historyGroup);
  }

  public getSpec(item: BookRecord | LessonRecord): PhysicalBookSpec {
    return 'slides' in item ? this.historySpecs.get(item.id)! : this.scoreSpecs.get(item.id)!;
  }

  public async init(
    layouts: ShelfBayLayout[],
    favorites: Set<string>,
    lang: 0 | 1,
    quality: QualityPreset,
    onProgress?: (pct: number, label: string) => void
  ): Promise<void> {
    this.currentLayouts = layouts;
    this.favorites = new Set(favorites);
    this.lang = lang;
    this.quality = quality;

    const t0 = performance.now();
    this.pbr = await loadPbrLibrary(this.renderer, (pct, msg) => onProgress?.(Math.round(pct * 0.65), msg));
    const tPbr = performance.now();

    onProgress?.(72, '建造嵌入式胡桃木书墙与拉丝黄铜时代铭牌...');
    this.bookcase = buildBookcase(this.pbr, lang);
    this.scene.add(this.bookcase.group);

    onProgress?.(78, '搭建午后窗棂 4K 软阴影、N8AO 与 ACES 电影光影管线...');
    this.lighting = createLibraryLighting(this.scene, this.pbr);
    this.lighting.setQuality(quality);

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

    this.buildAllScoreBooks(layouts);
    this.applyScoreLayouts(layouts, true);
    const tBooks = performance.now();

    this.computeShelfOverviewCamera();
    this.camPos.copy(this.camTargetPos);
    this.camLook.copy(this.camTargetLook);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    this.bindEvents();
    this.post.render(0.016);
    const tRender = performance.now();
    document.documentElement.dataset.loadTiming = `pbr=${Math.round(tPbr - t0)}ms stage=${Math.round(tStage - tPbr)}ms books=${Math.round(tBooks - tStage)}ms render1=${Math.round(tRender - tBooks)}ms initTotal=${Math.round(tRender - t0)}ms pageTotal=${Math.round(tRender)}ms`;
    onProgress?.(100, '书房就绪');
    this.startLoop();

    // Defer building the 38 hidden History PPT books silently until after initial paint is smooth
    window.setTimeout(() => {
      if (!this.disposed && !this.historyBooksBuilt) {
        this.ensureHistoryBooksBuilt();
      }
    }, 1800);
  }

  private ensureHistoryBooksBuilt(): void {
    if (this.historyBooksBuilt) return;
    this.historyBooksBuilt = true;
    this.buildAllHistoryBooks();
    this.applyHistoryLayout(true);
  }

  private buildAllScoreBooks(layouts: ShelfBayLayout[]) {
    const faceSet = new Set(layouts.map((g) => g.face).filter(Boolean));
    const flatSet = new Set(layouts.flatMap((g) => g.stack));
    for (const book of books) {
      const spec = this.scoreSpecs.get(book.id)!;
      const asm = buildBookAssembly(
        book,
        spec,
        this.pbr,
        this.lang,
        this.favorites.has(favKey(book)),
        faceSet.has(book.id),
        flatSet.has(book.id)
      );
      this.scoreBooks.set(book.id, asm);
      this.scoreGroup.add(asm.group);
    }
  }

  private buildAllHistoryBooks() {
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
      this.historyBooks.set(lesson.id, asm);
      this.historyGroup.add(asm.group);
    }
  }

  public applyScoreLayouts(layouts: ShelfBayLayout[], instant = false) {
    this.currentLayouts = layouts;
    for (let era = 0; era < 6; era++) {
      const placements = computeBayPlacement(era, layouts[era], this.scoreSpecs);
      this.bayPlacements[era] = placements;
      this.assignPlacements(placements, this.scoreBooks, instant);
    }
  }

  private applyHistoryLayout(instant = false) {
    for (let era = 0; era < 6; era++) {
      const eraLessons = lessons.filter((l) => l.era === era).map((l) => l.id);
      const placements = computeHistoryBayPlacement(era, eraLessons, this.historySpecs);
      this.assignPlacements(placements, this.historyBooks, instant);
    }
  }

  private assignPlacements(
    placements: PlacedBookTransform[],
    map: Map<string, BookAssembly>,
    instant: boolean
  ) {
    for (const p of placements) {
      const asm = map.get(p.id);
      if (!asm) continue;
      asm.setEaselVisible(p.pose === 'face');
      asm.setSpineOrientation(p.pose === 'flat');
      if (p.pose === 'face') asm.upgradeCoverToHero();

      const pos = new THREE.Vector3(...p.position);
      const euler = new THREE.Euler(p.rotation[0], p.rotation[1], p.rotation[2], 'XYZ');
      const quat = new THREE.Quaternion().setFromEuler(euler);

      const state: AnimState = {
        targetPos: pos.clone(),
        targetQuat: quat.clone(),
        basePos: pos.clone(),
        baseQuat: quat.clone(),
        pose: p.pose,
        era: p.era,
      };
      this.animMap.set(asm.group.name, state);

      if (instant) {
        asm.group.position.copy(pos);
        asm.group.quaternion.copy(quat);
      }
    }
  }

  public computeShelfOverviewCamera(): void {
    const { totalW, totalH } = getBookcaseTotalSize();
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const aspect = w / Math.max(1, h);
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);

    const mastEl = document.querySelector<HTMLElement>('.mast');
    const timelineEl = document.querySelector<HTMLElement>('.timeline');
    const topChrome = mastEl ? mastEl.getBoundingClientRect().height || 84 : 84;
    const botChrome =
      timelineEl && !timelineEl.hidden ? timelineEl.getBoundingClientRect().height || 112 : 112;
    const visibleFracH = Math.max(0.55, (h - topChrome - botChrome) / Math.max(1, h));
    const centerBiasY = ((botChrome - topChrome) / 2 / Math.max(1, h)) * totalH * 1.15;

    const distH = (totalH * 0.505) / (Math.tan(vFov / 2) * visibleFracH);
    const distW = (totalW * 0.498) / (Math.tan(vFov / 2) * aspect);
    const baseDist = Math.max(distH, distW) + BOOKCASE_METRICS.bayD * 0.48;

    if (this.focusedEra !== null) {
      const bay = getBayOrigin(this.focusedEra);
      const bayDistW = (BOOKCASE_METRICS.bayW * 0.53) / (Math.tan(vFov / 2) * aspect);
      const bayDistH = (BOOKCASE_METRICS.bayH * 0.60) / (Math.tan(vFov / 2) * visibleFracH);
      const bayDist = Math.max(bayDistW, bayDistH, 1.32) + BOOKCASE_METRICS.bayD * 0.45;
      const focusY = bay.floorY + BOOKCASE_METRICS.bayH * 0.48 - centerBiasY * 0.25;
      this.camTargetPos.set(
        bay.cx + this.userPan.x * 0.35,
        focusY + this.userPan.y * 0.25,
        THREE.MathUtils.clamp(bayDist + this.userZoomOffset, 0.85, 3.2)
      );
      this.camTargetLook.set(
        bay.cx + this.userPan.x * 0.30,
        focusY + this.userPan.y * 0.22,
        0.04
      );
    } else {
      const z = THREE.MathUtils.clamp(baseDist + this.userZoomOffset, 1.15, 4.8);
      this.camTargetPos.set(this.userPan.x, -centerBiasY + this.userPan.y, z);
      this.camTargetLook.set(this.userPan.x * 0.85, -centerBiasY + this.userPan.y * 0.85, 0);
    }
  }

  private startCameraTransition(durationSec = 0.55): void {
    this.camTransition.active = true;
    this.camTransition.elapsed = 0;
    this.camTransition.duration = durationSec;
    this.camTransition.startPos.copy(this.camPos);
    this.camTransition.startLook.copy(this.camLook);
  }

  public setModalPaused(paused: boolean): void {
    this.modalPaused = paused;
    if (paused) {
      this.stopCyclesRefine();
      this.hoveredId = null;
      this.dragBook = null;
      this.isPanning = false;
      this.callbacks.onHoverBook(null, 0, 0);
    } else {
      // Reset delta clock so returning from paused reading never produces a huge dt jump!
      this.clock.getDelta();
    }
  }

  /**
   * Captures the exact 3D world-space camera & clicked book transform so the unified foreground
   * ConicalBookReader spawns on top of the exact shelf book pixel with ZERO swap or jump!
   */
  public getBookWorldLaunchPose(bookId: string, isLessonBook: boolean): BookLaunchPose | null {
    if (isLessonBook) this.ensureHistoryBooksBuilt();
    const map = isLessonBook ? this.historyBooks : this.scoreBooks;
    const asm = map.get(bookId);
    if (!asm) return null;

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

  /**
   * Hides the clicked shelf book (and immediately renders 1 clean frame!) so the blurred
   * background walnut shelf shows the authentic EMPTY SLOT instead of a frozen duplicate book!
   */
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
    // Render one clean frame right now so the empty shelf gap (or restored book) updates immediately!
    this.post.render(0.016);
  }

  public focusEra(era: number | null): void {
    this.stopCyclesRefine();
    this.focusedEra = era;
    this.userPan.set(0, 0);
    this.userZoomOffset = 0;
    if (era !== null) this.bookcase.setActiveEraPlaque(era);
    this.computeShelfOverviewCamera();
    this.startCameraTransition(0.55);
  }

  public focusBook(bookId: string): void {
    const book = bookById.get(bookId);
    if (!book) return;
    this.bookcase.setActiveEraPlaque(book.era);
    this.hoveredId = bookId;
    if (this.focusedEra !== null && this.focusedEra !== book.era) {
      this.focusEra(book.era);
    }
  }

  public setShelfMode(mode: 'scores' | 'history'): void {
    this.stopCyclesRefine();
    if (mode === 'history') this.ensureHistoryBooksBuilt();
    this.activeShelfMode = mode;
    this.scoreGroup.visible = mode === 'scores';
    this.historyGroup.visible = mode === 'history';
    this.hoveredId = null;
    this.callbacks.onHoverBook(null, 0, 0);
  }

  public setEditing(editing: boolean, selectedId = ''): void {
    this.editing = editing;
    this.selectedEditId = selectedId;
    if (editing) this.stopCyclesRefine();
  }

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
    this.bookcase.updatePlaqueLabels(lang);

    const faceSet = new Set(this.currentLayouts.map((g) => g.face).filter(Boolean));
    const flatSet = new Set(this.currentLayouts.flatMap((g) => g.stack));
    for (const [id, asm] of this.scoreBooks) {
      this.scoreGroup.remove(asm.group);
      asm.dispose();
      const book = bookById.get(id)!;
      const spec = this.scoreSpecs.get(id)!;
      const fresh = buildBookAssembly(
        book,
        spec,
        this.pbr,
        lang,
        this.favorites.has(id),
        faceSet.has(id),
        flatSet.has(id)
      );
      this.scoreBooks.set(id, fresh);
      this.scoreGroup.add(fresh.group);
    }
    this.applyScoreLayouts(this.currentLayouts, true);

    if (this.historyBooksBuilt) {
      for (const [id, asm] of this.historyBooks) {
        this.historyGroup.remove(asm.group);
        asm.dispose();
        const lesson = lessonById.get(id)!;
        const spec = this.historySpecs.get(id)!;
        const fresh = buildBookAssembly(lesson, spec, this.pbr, lang, this.favorites.has('l' + id), false, false);
        this.historyBooks.set(id, fresh);
        this.historyGroup.add(fresh.group);
      }
      this.applyHistoryLayout(true);
    }
  }

  private getRaycastHit(clientX: number, clientY: number): { bookId?: string; isLesson?: boolean; eraPlaque?: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);

    const targets: THREE.Object3D[] = [
      this.activeShelfMode === 'scores' ? this.scoreGroup : this.historyGroup,
      ...this.bookcase.plaqueMeshes,
    ];
    const hits = this.raycaster.intersectObjects(targets, true);
    for (const h of hits) {
      let cur: THREE.Object3D | null = h.object;
      while (cur) {
        if (cur.userData?.bookId) {
          return { bookId: cur.userData.bookId, isLesson: cur.userData.isLesson };
        }
        if (typeof cur.userData?.eraPlaque === 'number') {
          return { eraPlaque: cur.userData.eraPlaque };
        }
        cur = cur.parent;
      }
    }
    return null;
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;

    const onPointerMove = (e: PointerEvent) => {
      if (this.modalPaused || this.hiddenReadingBook) return;

      const rect = dom.getBoundingClientRect();
      this.pointerNdc.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );

      if (this.dragBook) {
        const dx = e.clientX - this.dragBook.startClientX;
        const dy = e.clientY - this.dragBook.startClientY;
        if (!this.dragBook.active && Math.hypot(dx, dy) > 8) {
          this.dragBook.active = true;
          this.stopCyclesRefine();
          this.callbacks.onHoverBook(null, 0, 0);
          this.callbacks.onBookHoverSound();
        }
        if (this.dragBook.active) {
          dom.style.cursor = 'grabbing';
          this.raycaster.setFromCamera(this.pointerNdc, this.camera);
          if (this.raycaster.ray.intersectPlane(this.dragPlane, this.dragHitPoint)) {
            const bay = getBayOrigin(this.dragBook.era);
            const halfSpan = BOOKCASE_METRICS.bayW / 2 - 0.045;
            const clampedX = THREE.MathUtils.clamp(this.dragHitPoint.x, bay.cx - halfSpan, bay.cx + halfSpan);
            this.dragBook.tiltVel = clampedX - this.dragBook.prevWorldX;
            this.dragBook.prevWorldX = clampedX;
            this.dragBook.worldX = clampedX;

            const era = this.dragBook.era;
            const res = computeSameEraDragReorder(
              this.currentLayouts[era],
              this.bayPlacements[era],
              this.dragBook.id,
              clampedX
            );
            if (res.changed) {
              this.currentLayouts[era] = res.nextLayout;
              const nextPlacements = computeBayPlacement(era, res.nextLayout, this.scoreSpecs);
              this.bayPlacements[era] = nextPlacements;
              this.assignPlacements(nextPlacements, this.scoreBooks, false);
              this.dragBook.changed = true;
              this.callbacks.onBookHoverSound();
            }
          }
        }
        return;
      }

      if (this.isPanning) {
        const dx = e.clientX - this.panStart.x;
        const dy = e.clientY - this.panStart.y;
        if (Math.hypot(dx, dy) > 5) {
          this.didDragPan = true;
          this.stopCyclesRefine();
        }
        const panScale = 0.0022 * Math.max(0.6, this.camPos.z / 2.2);
        this.userPan.set(
          THREE.MathUtils.clamp(this.panStart.panX - dx * panScale, -1.25, 1.25),
          THREE.MathUtils.clamp(this.panStart.panY + dy * panScale, -0.75, 0.75)
        );
        this.computeShelfOverviewCamera();
        dom.style.cursor = 'grabbing';
        return;
      }

      const hit = this.getRaycastHit(e.clientX, e.clientY);
      if (hit?.bookId) {
        dom.style.cursor = this.editing ? 'grab' : 'pointer';
        if (this.hoveredId !== hit.bookId) {
          this.hoveredId = hit.bookId;
          this.callbacks.onBookHoverSound();
        }
        const rec = hit.isLesson ? lessonById.get(hit.bookId) : bookById.get(hit.bookId);
        this.callbacks.onHoverBook(rec || null, e.clientX, e.clientY);
      } else if (typeof hit?.eraPlaque === 'number') {
        dom.style.cursor = 'pointer';
        this.hoveredId = null;
        this.callbacks.onHoverBook(null, 0, 0);
      } else {
        dom.style.cursor = 'default';
        if (this.hoveredId !== null) {
          this.hoveredId = null;
          this.callbacks.onHoverBook(null, 0, 0);
        }
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || this.modalPaused || this.hiddenReadingBook) return;
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      this.didDragPan = false;

      const hit = this.getRaycastHit(e.clientX, e.clientY);
      if (hit?.bookId && !hit.isLesson && this.activeShelfMode === 'scores') {
        const book = bookById.get(hit.bookId);
        const asm = this.scoreBooks.get(hit.bookId);
        if (book && asm) {
          this.dragBook = {
            id: book.id,
            era: book.era,
            active: false,
            startClientX: e.clientX,
            startClientY: e.clientY,
            worldX: asm.group.position.x,
            prevWorldX: asm.group.position.x,
            tiltVel: 0,
            changed: false,
          };
          this.isPanning = false;
          return;
        }
      }

      this.isPanning = true;
      this.panStart = { x: e.clientX, y: e.clientY, panX: this.userPan.x, panY: this.userPan.y };
    };

    const onPointerUp = (e: PointerEvent) => {
      if (this.modalPaused) return;

      if (this.dragBook) {
        const finished = this.dragBook;
        this.dragBook = null;
        dom.style.cursor = 'pointer';
        if (finished.active) {
          const placements = computeBayPlacement(finished.era, this.currentLayouts[finished.era], this.scoreSpecs);
          this.bayPlacements[finished.era] = placements;
          this.assignPlacements(placements, this.scoreBooks, false);
          if (finished.changed) {
            this.callbacks.onLayoutChanged(this.currentLayouts);
          }
          this.callbacks.onBookCloseSound();
          return;
        }
        const rec = bookById.get(finished.id);
        if (rec) this.callbacks.onSelectBook(rec);
        return;
      }

      this.isPanning = false;
      const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      if (this.didDragPan || dist > 6) return;

      const hit = this.getRaycastHit(e.clientX, e.clientY);
      if (hit?.bookId) {
        const rec = hit.isLesson ? lessonById.get(hit.bookId) : bookById.get(hit.bookId);
        if (rec) this.callbacks.onSelectBook(rec);
      } else if (typeof hit?.eraPlaque === 'number') {
        this.callbacks.onSelectEraPlaque(hit.eraPlaque);
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (this.modalPaused) return;
      e.preventDefault();
      this.stopCyclesRefine();
      this.userZoomOffset = THREE.MathUtils.clamp(this.userZoomOffset + e.deltaY * 0.0014, -1.65, 1.15);
      this.computeShelfOverviewCamera();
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

    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', onResize);
  }

  private startLoop(): void {
    const step = () => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(step);

      // Pause 3D bookcase GPU rendering cleanly while the floating LeafThrough book overlay is open!
      if (this.modalPaused) return;

      const dt = Math.min(0.05, this.clock.getDelta());
      const elapsed = this.clock.elapsedTime;
      const smooth = 1 - Math.exp(-dt * 7.5);
      const bookSmooth = 1 - Math.exp(-dt * 11.5);

      const parallaxX = !this.cyclesRefine.active ? this.pointerNdc.x * 0.042 : 0;
      const parallaxY = !this.cyclesRefine.active ? this.pointerNdc.y * 0.022 : 0;

      const desiredPos = this.camTargetPos.clone();
      desiredPos.x += parallaxX;
      desiredPos.y += parallaxY;

      if (this.camTransition.active) {
        this.camTransition.elapsed += dt;
        const u = Math.min(1, this.camTransition.elapsed / this.camTransition.duration);
        const eased = 1 - Math.pow(1 - u, 3);
        this.camPos.lerpVectors(this.camTransition.startPos, desiredPos, eased);
        this.camLook.lerpVectors(this.camTransition.startLook, this.camTargetLook, eased);
        if (u >= 1) this.camTransition.active = false;
      } else {
        this.camPos.lerp(desiredPos, smooth);
        this.camLook.lerp(this.camTargetLook, smooth);
      }
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);

      const activeMap = this.activeShelfMode === 'scores' ? this.scoreBooks : this.historyBooks;
      for (const [id, asm] of activeMap) {
        const st = this.animMap.get(asm.group.name);
        if (!st) continue;

        const isDragged = Boolean(this.dragBook?.active && this.dragBook.id === id);
        const isHovered = !this.dragBook?.active && this.hoveredId === id;
        const isPicked = this.editing && this.selectedEditId === id;

        st.targetPos.copy(st.basePos);
        st.targetQuat.copy(st.baseQuat);

        if (isDragged && this.dragBook) {
          const bay = getBayOrigin(this.dragBook.era);
          st.targetPos.set(this.dragBook.worldX, bay.floorY + 0.022, bay.zFront + 0.088);
          const carryTilt = THREE.MathUtils.clamp(-this.dragBook.tiltVel * 5.2, -0.15, 0.15);
          this.dragBook.tiltVel *= 0.82;
          st.targetQuat.setFromEuler(new THREE.Euler(0.06, 0, carryTilt, 'XYZ'));
        } else if (isPicked) {
          st.targetPos.z += 0.062;
          st.targetPos.y += 0.012;
        } else if (isHovered) {
          st.targetPos.z += st.pose === 'face' ? 0.032 : 0.044;
          st.targetPos.y += st.pose === 'flat' ? 0.004 : 0.005;
          if (st.pose === 'up') {
            const slightTip = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.045, 0.02, 0));
            st.targetQuat.multiply(slightTip);
          }
        }

        const lerpAlpha = isDragged ? 1 - Math.exp(-dt * 24) : bookSmooth;
        asm.group.position.lerp(st.targetPos, lerpAlpha);
        asm.group.quaternion.slerp(st.targetQuat, lerpAlpha);
      }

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
    this.cyclesRefine?.dispose();
    this.dust?.dispose();
    this.lighting?.dispose();
    this.post?.dispose();
    this.bookcase?.dispose();
    for (const a of this.scoreBooks.values()) a.dispose();
    for (const a of this.historyBooks.values()) a.dispose();
    this.renderer.dispose();
  }
}
