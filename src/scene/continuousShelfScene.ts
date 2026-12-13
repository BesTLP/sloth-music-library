import * as THREE from 'three';
import { computeComposerBookSpec } from '../data/composers';
import { loadPbrLibrary, type PbrLibrary } from '../materials/pbrLibrary';
import type { ComposerProfile, PhysicalBookSpec, QualityPreset } from '../types';
import { buildComposerBookAssembly, type BookAssembly } from './bookGeometry';
import { createDustMotes, type DustMotesSystem } from './dustMotes';
import { createObsidianGalleryLighting, type LibraryLighting } from './lighting';
import type { BookLaunchPose } from './libraryScene';
import { createCyclesRefineController, type CyclesRefineController } from './pathTracer';
import { createPostPipeline, type PostPipeline } from './postprocessing';

export interface ContinuousShelfCallbacks {
  onFocusComposer: (composer: ComposerProfile, index: number, total: number) => void;
  onOpenComposer: (composer: ComposerProfile) => void;
  onHoverSound?: () => void;
  onCyclesSample?: (active: boolean, samples: number, statusLabel: string) => void;
}

interface ShelfBookNode {
  composer: ComposerProfile;
  spec: PhysicalBookSpec;
  assembly: BookAssembly;
  /** Current animated pivot blend [0 = spine-facing in row, 1 = pulled forward & rotated 90° showing cover!] */
  focusBlend: number;
  hoverLift: number;
}

const SHELF_GAP = 0.0045; // Crisp 4.5 mm breathing gap between spines

/**
 * Minimalist Baldur's Gate 3 Dark-Obsidian & Antique-Gold Close-Up 3D Continuous Looping Composer Shelf!
 *  - Exact @carrabre 'The Complete Shelf' single-row continuous infinite loop
 *  - Dynamic book thickness driven by curated score count (clamped 3.4cm–7.2cm)
 *  - Close-up hero framing (books occupy ~74% of viewport height — zero wasted void!)
 *  - Non-focused books show composer portrait medallion + gold-foil name on spine
 *  - Focused composer book smoothly parts neighbors, slides forward & pivots 90° to reveal its cover!
 */
export class ContinuousShelfScene {
  private container: HTMLElement;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  private post: PostPipeline;
  private lighting!: LibraryLighting;
  private dust!: DustMotesSystem;
  private pathTracer: CyclesRefineController | null = null;
  private pbr!: PbrLibrary;

  private ledgeGroup = new THREE.Group();
  private booksGroup = new THREE.Group();
  private nodes: ShelfBookNode[] = [];
  private composers: ComposerProfile[] = [];
  private lang: 0 | 1 = 0;

  // Continuous circular scroll state (in index units, wraps seamlessly modulo N!)
  private scrollPos = 34; // Start on Johann Sebastian Bach!
  private scrollTarget = 34;
  private scrollVel = 0;
  private activeIndex = 34;
  private hoveredId: string | null = null;
  private hiddenBookId: string | null = null;
  private readingPaused = false;

  // Drag & click state
  private raycaster = new THREE.Raycaster();
  private pointerDown = false;
  private pointerMoved = false;
  private dragStartX = 0;
  private dragStartScroll = 0;
  private lastDragX = 0;
  private lastDragTime = 0;

  private callbacks: ContinuousShelfCallbacks;
  private rafId = 0;
  private lastTime = 0;
  private elapsed = 0;
  private disposed = false;

  constructor(container: HTMLElement, callbacks: ContinuousShelfCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 2, 1.75));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;cursor:grab;';
    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(25, w / Math.max(1, h), 0.05, 18);

    this.post = createPostPipeline(this.renderer, this.scene, this.camera, w, h, 'high');
    this.scene.add(this.ledgeGroup, this.booksGroup);
  }

  public getPbr(): PbrLibrary {
    return this.pbr;
  }

  public getFocusedComposer(): ComposerProfile | null {
    return this.composers[this.activeIndex] ?? null;
  }

  public async init(
    composers: ComposerProfile[],
    lang: 0 | 1,
    quality: QualityPreset,
    initialComposerId: string | null,
    onProgress?: (pct: number, label: string) => void
  ): Promise<void> {
    this.composers = composers;
    this.lang = lang;

    this.pbr = await loadPbrLibrary(this.renderer, onProgress);
    this.lighting = createObsidianGalleryLighting(this.scene, this.pbr);
    this.lighting.setQuality(quality);
    this.post.setQuality(quality);

    this.buildObsidianLedge();

    this.dust = createDustMotes(45);
    this.scene.add(this.dust.points);

    const startIdx = initialComposerId
      ? Math.max(0, composers.findIndex((c) => c.id === initialComposerId))
      : Math.max(0, composers.findIndex((c) => c.id === 'bach'));
    this.activeIndex = startIdx >= 0 ? startIdx : 0;
    this.scrollPos = this.activeIndex;
    this.scrollTarget = this.activeIndex;

    onProgress?.(90, '构筑极简黑金作曲家典藏...');
    this.rebuildBookAssemblies();
    this.updateCloseUpCamera();
    this.layoutBooks(1);

    this.bindInput();
    window.addEventListener('resize', this.handleResize);

    if (this.composers[this.activeIndex]) {
      this.callbacks.onFocusComposer(this.composers[this.activeIndex], this.activeIndex, this.composers.length);
    }

    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private buildObsidianLedge(): void {
    // Sleek matte obsidian-slate continuous horizontal display shelf (zero gothic clutter!)
    const ledgeMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#131218'),
      normalMap: this.pbr.walnut.nor,
      normalScale: new THREE.Vector2(0.14, 0.14),
      roughnessMap: this.pbr.walnut.rough,
      roughness: 0.42,
      metalness: 0.18,
      clearcoat: 0.22,
      clearcoatRoughness: 0.34,
      envMapIntensity: 0.65,
    });
    const ledgeGeo = new THREE.BoxGeometry(10.0, 0.022, 0.36);
    const ledge = new THREE.Mesh(ledgeGeo, ledgeMat);
    ledge.position.set(0, -0.011, 0.02);
    ledge.receiveShadow = true;
    ledge.castShadow = false;
    this.ledgeGroup.add(ledge);

    // Subtle dark architectural shadow skirt beneath ledge
    const skirtMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#09080d'),
      roughness: 0.9,
      metalness: 0.05,
    });
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(10.0, 0.055, 0.30), skirtMat);
    skirt.position.set(0, -0.049, 0.0);
    this.ledgeGroup.add(skirt);

    // Single whisper-thin brushed antique-gold front hairline trim (#c69f59)
    const goldTrimMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#c8a258'),
      normalMap: this.pbr.brass.nor,
      normalScale: new THREE.Vector2(0.25, 0.25),
      roughnessMap: this.pbr.brass.rough,
      metalness: 0.90,
      roughness: 0.28,
      envMapIntensity: 1.35,
    });
    const trim = new THREE.Mesh(new THREE.BoxGeometry(10.0, 0.0024, 0.004), goldTrimMat);
    trim.position.set(0, -0.004, 0.201);
    this.ledgeGroup.add(trim);

    // Subtle matte obsidian backdrop plane catching soft overhead gallery spotlight gradient
    const wallMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#0d0c12'),
      roughness: 0.94,
      metalness: 0.02,
    });
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(14, 5), wallMat);
    wall.position.set(0, 0.6, -0.45);
    wall.receiveShadow = true;
    this.ledgeGroup.add(wall);
  }

  public rebuildBookAssemblies(): void {
    for (const n of this.nodes) {
      this.booksGroup.remove(n.assembly.group);
      n.assembly.dispose();
    }
    this.nodes = [];

    for (let i = 0; i < this.composers.length; i++) {
      const composer = this.composers[i];
      const spec = computeComposerBookSpec(composer);
      const isInitHero = Math.abs(i - this.activeIndex) <= 1;
      const assembly = buildComposerBookAssembly(composer, spec, this.pbr, this.lang, isInitHero);
      this.booksGroup.add(assembly.group);
      this.nodes.push({
        composer,
        spec,
        assembly,
        focusBlend: i === this.activeIndex ? 1 : 0,
        hoverLift: 0,
      });
    }
  }

  public refreshComposers(composers: ComposerProfile[], lang: 0 | 1, keepComposerId?: string): void {
    const prevId = keepComposerId ?? this.composers[this.activeIndex]?.id;
    this.composers = composers;
    this.lang = lang;
    const nextIdx = prevId ? composers.findIndex((c) => c.id === prevId) : this.activeIndex;
    this.activeIndex = nextIdx >= 0 ? nextIdx : Math.min(this.activeIndex, Math.max(0, composers.length - 1));
    this.scrollPos = this.activeIndex;
    this.scrollTarget = this.activeIndex;
    this.rebuildBookAssemblies();
    this.layoutBooks(1);
    if (this.composers[this.activeIndex]) {
      this.callbacks.onFocusComposer(this.composers[this.activeIndex], this.activeIndex, this.composers.length);
    }
  }

  /**
   * Close-up Hero Camera Framing (honoring "视角可以拉近一些，不用展示太多无关的内容"!):
   * Fits the standing book height (~0.28m) to fill ~68-74% of vertical screen space cleanly
   * between the ultra-minimal floating top bar and the razor-thin bottom chronological ruler.
   */
  private updateCloseUpCamera(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const aspect = w / Math.max(1, h);
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();

    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    // Target visible vertical span ~0.46m -> a 0.28m hardcover fills ~62-68% vertically with crisp ledge & ruler!
    const desiredVisibleH = aspect < 1.2 ? 0.56 : 0.455;
    const camZ = (desiredVisibleH * 0.5) / Math.tan(vFov * 0.5) + 0.14;
    const lookY = 0.126;

    this.camera.position.set(0, lookY + 0.042, camZ);
    this.camera.lookAt(0, lookY, 0.02);
    this.camera.updateMatrixWorld();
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

  public scrollToComposerIndex(idx: number): void {
    const n = this.composers.length;
    if (!n) return;
    const targetMod = this.wrapMod(idx, n);
    const curMod = this.wrapMod(this.scrollTarget, n);
    let delta = targetMod - curMod;
    if (delta > n * 0.5) delta -= n;
    if (delta < -n * 0.5) delta += n;
    this.scrollTarget += delta;
    this.scrollVel = 0;
  }

  public scrollToComposerId(composerId: string): void {
    const idx = this.composers.findIndex((c) => c.id === composerId);
    if (idx >= 0) this.scrollToComposerIndex(idx);
  }

  public stepComposer(delta: number): void {
    this.scrollTarget = Math.round(this.scrollTarget) + delta;
    this.scrollVel = 0;
  }

  public scrollToYear(year: number): void {
    if (!this.composers.length) return;
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < this.composers.length; i++) {
      const d = Math.abs(this.composers[i].birthYear - year);
      if (d < bestDiff) {
        bestDiff = d;
        bestIdx = i;
      }
    }
    this.scrollToComposerIndex(bestIdx);
  }

  public setBookHidden(composerId: string | null): void {
    this.hiddenBookId = composerId;
    for (const node of this.nodes) {
      if (node.composer.id === composerId) {
        node.assembly.group.visible = false;
      }
    }
  }

  public setReadingPaused(paused: boolean): void {
    this.readingPaused = paused;
  }

  /**
   * Captures exact 3D world-space camera & focused composer book transform so ConicalBookReader
   * lifts THIS EXACT hardcover book off the obsidian ledge seamlessly!
   */
  public getBookLaunchPose(composerId: string): BookLaunchPose | null {
    const node = this.nodes.find((n) => n.composer.id === composerId);
    if (!node) return null;
    node.assembly.upgradeCoverToHero();
    node.assembly.group.updateWorldMatrix(true, false);
    this.camera.updateMatrixWorld();

    const bookPos = new THREE.Vector3();
    const bookQuat = new THREE.Quaternion();
    node.assembly.group.getWorldPosition(bookPos);
    node.assembly.group.getWorldQuaternion(bookQuat);

    return {
      camPos: this.camera.position.clone(),
      camQuat: this.camera.quaternion.clone(),
      camFov: this.camera.fov,
      bookPos,
      bookQuat,
      spec: node.spec,
      spineTexture: node.assembly.getSpineTexture(),
    };
  }

  public setQuality(preset: QualityPreset): void {
    this.lighting?.setQuality(preset);
    this.post?.setQuality(preset);
  }

  public async toggleCyclesMode(): Promise<boolean> {
    if (!this.pathTracer) {
      this.pathTracer = createCyclesRefineController((enabled) => {
        if (enabled) this.post?.setQuality('ultra');
      });
    }
    if (this.pathTracer.active) {
      this.pathTracer.stop();
      this.callbacks.onCyclesSample?.(false, 0, 'Raster');
      return false;
    }
    await this.pathTracer.start(
      this.container,
      this.scene,
      this.camera,
      this.pbr.rawHdr,
      (spp, modeLabel) => this.callbacks.onCyclesSample?.(true, spp, `${modeLabel} · ${spp} SPP`)
    );
    return this.pathTracer.active;
  }

  private layoutBooks(dt: number): void {
    const n = this.nodes.length;
    if (!n) return;

    const smoothPos = 1 - Math.exp(-dt * 10.5);
    const smoothFocus = 1 - Math.exp(-dt * 9.0);

    // Apply momentum when coasting, then smoothly settle toward scrollTarget
    if (!this.pointerDown) {
      if (Math.abs(this.scrollVel) > 0.02) {
        this.scrollTarget += this.scrollVel * dt;
        this.scrollVel *= Math.exp(-dt * 5.2);
        if (Math.abs(this.scrollVel) <= 0.08) {
          this.scrollTarget = Math.round(this.scrollTarget);
          this.scrollVel = 0;
        }
      }
    }
    this.scrollPos += (this.scrollTarget - this.scrollPos) * smoothPos;

    const centerMod = this.wrapMod(this.scrollPos, n);
    const nearestIdx = this.wrapMod(Math.round(this.scrollPos), n);

    if (nearestIdx !== this.activeIndex) {
      this.activeIndex = nearestIdx;
      const focused = this.composers[nearestIdx];
      if (focused) {
        this.nodes[nearestIdx]?.assembly.upgradeCoverToHero();
        this.callbacks.onFocusComposer(focused, nearestIdx, n);
      }
    }

    // Ensure immediate neighbors also have hero covers prepped smoothly
    const prevIdx = this.wrapMod(nearestIdx - 1, n);
    const nextIdx = this.wrapMod(nearestIdx + 1, n);
    this.nodes[nearestIdx]?.assembly.upgradeCoverToHero();
    this.nodes[prevIdx]?.assembly.upgradeCoverToHero();
    this.nodes[nextIdx]?.assembly.upgradeCoverToHero();

    // Update each book's smooth focusBlend (1 when centered & settled, 0 when in spine row)
    const speedFrac = THREE.MathUtils.clamp(Math.abs(this.scrollTarget - this.scrollPos) * 0.9, 0, 1);
    for (let i = 0; i < n; i++) {
      const node = this.nodes[i];
      const d = Math.abs(this.shortestDelta(i, centerMod, n));
      const wantFocus = d < 0.42 ? (1 - d / 0.42) * (1 - speedFrac * 0.55) : 0;
      node.focusBlend += (wantFocus - node.focusBlend) * smoothFocus;

      const wantHover = this.hoveredId === node.composer.id && node.focusBlend < 0.5 ? 1 : 0;
      node.hoverLift += (wantHover - node.hoverLift) * smoothFocus;
    }

    // Compute exact dynamic X positions walking outward from centerMod so varying thicknesses
    // (3.4cm–7.2cm) NEVER overlap and gracefully part when the focused book pivots 90° to reveal its cover!
    const visibleHalfWindow = 14;
    const xPositions = new Float32Array(n);
    const visibleFlags = new Uint8Array(n);

    const effectiveWidth = (idx: number) => {
      const node = this.nodes[idx];
      // Spine width when in row -> smoothly widens to cover width (depth) + gentle showcase margin when pivoted 90°!
      const spineW = node.spec.thickness;
      const coverW = node.spec.depth + 0.032;
      return THREE.MathUtils.lerp(spineW, coverW, node.focusBlend);
    };

    const centerIdx = nearestIdx;
    const fracOffset = this.shortestDelta(centerIdx, centerMod, n); // in [-0.5, 0.5]
    const centerW = effectiveWidth(centerIdx);
    // Offset slightly right of center (+0.035m) so lower-left frosted card balances the hero book cleanly!
    const stageBiasX = 0.032;
    xPositions[centerIdx] = stageBiasX + fracOffset * (centerW + SHELF_GAP);
    visibleFlags[centerIdx] = 1;

    // Walk RIGHT (+1 .. +visibleHalfWindow)
    let cursorRight = xPositions[centerIdx] + centerW * 0.5;
    for (let step = 1; step <= visibleHalfWindow; step++) {
      const idx = this.wrapMod(centerIdx + step, n);
      const w = effectiveWidth(idx);
      xPositions[idx] = cursorRight + SHELF_GAP + w * 0.5;
      cursorRight = xPositions[idx] + w * 0.5;
      visibleFlags[idx] = 1;
    }

    // Walk LEFT (-1 .. -visibleHalfWindow)
    let cursorLeft = xPositions[centerIdx] - centerW * 0.5;
    for (let step = 1; step <= visibleHalfWindow; step++) {
      const idx = this.wrapMod(centerIdx - step, n);
      const w = effectiveWidth(idx);
      xPositions[idx] = cursorLeft - SHELF_GAP - w * 0.5;
      cursorLeft = xPositions[idx] - w * 0.5;
      visibleFlags[idx] = 1;
    }

    // Apply transforms cleanly to every book assembly
    for (let i = 0; i < n; i++) {
      const node = this.nodes[i];
      const isVis = visibleFlags[i] === 1 && node.composer.id !== this.hiddenBookId;
      node.assembly.group.visible = isVis;
      if (!isVis) continue;

      const fb = node.focusBlend;
      const easeFb = fb * fb * (3 - 2 * fb);
      const hl = node.hoverLift;

      // Focused book pulls gently forward (+0.088m) & pivots -90° so its front cover faces the viewer cleanly!
      // Slight gentle +0.10 rad presentation angle gives tactile 3D edge thickness gleam!
      const zPull = easeFb * 0.088 + hl * 0.022;
      const yLift = easeFb * 0.008 + hl * 0.006;
      const rotY = -easeFb * (Math.PI * 0.5 - 0.11);

      node.assembly.group.position.set(xPositions[i], yLift, zPull);
      node.assembly.group.rotation.set(0, rotY, 0);
    }
  }

  private pickComposerAt(clientX: number, clientY: number): ComposerProfile | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.booksGroup.children, true);
    for (const hit of hits) {
      const cid = hit.object.userData?.composerId as string | undefined;
      if (cid) {
        return this.composers.find((c) => c.id === cid) ?? null;
      }
    }
    return null;
  }

  private bindInput(): void {
    const dom = this.renderer.domElement;

    dom.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.readingPaused) return;
      this.pointerDown = true;
      this.pointerMoved = false;
      this.dragStartX = e.clientX;
      this.lastDragX = e.clientX;
      this.lastDragTime = performance.now();
      this.dragStartScroll = this.scrollTarget;
      this.scrollVel = 0;
      dom.style.cursor = 'grabbing';
      try {
        dom.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    });

    dom.addEventListener('pointermove', (e) => {
      if (this.readingPaused) return;
      if (this.pointerDown) {
        const dx = e.clientX - this.dragStartX;
        if (!this.pointerMoved && Math.abs(dx) > 6) {
          this.pointerMoved = true;
        }
        if (this.pointerMoved) {
          const pxPerBook = Math.max(48, (this.container.clientWidth || 1280) / 14);
          this.scrollTarget = this.dragStartScroll - dx / pxPerBook;
          const now = performance.now();
          const dtMs = Math.max(8, now - this.lastDragTime);
          this.scrollVel = -((e.clientX - this.lastDragX) / pxPerBook) / (dtMs / 1000);
          this.lastDragX = e.clientX;
          this.lastDragTime = now;
        }
        return;
      }

      const hit = this.pickComposerAt(e.clientX, e.clientY);
      const nextId = hit?.id ?? null;
      if (nextId !== this.hoveredId) {
        this.hoveredId = nextId;
        if (nextId) this.callbacks.onHoverSound?.();
      }
      dom.style.cursor = nextId ? 'pointer' : 'grab';
    });

    const finishPointer = (e: PointerEvent) => {
      if (!this.pointerDown) return;
      this.pointerDown = false;
      dom.style.cursor = 'grab';
      try {
        dom.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }

      if (!this.pointerMoved && e.type === 'pointerup') {
        const hit = this.pickComposerAt(e.clientX, e.clientY);
        if (hit) {
          if (hit.index === this.activeIndex && this.nodes[hit.index]?.focusBlend > 0.65) {
            // Clicking the already-focused hero composer book -> launch 3D single-book open!
            this.callbacks.onOpenComposer(hit);
          } else {
            // Clicking any side spine -> smoothly glide it into center hero focus!
            this.scrollToComposerIndex(hit.index);
          }
        }
      } else if (Math.abs(this.scrollVel) < 0.25) {
        this.scrollTarget = Math.round(this.scrollTarget);
      }
    };

    dom.addEventListener('pointerup', finishPointer);
    dom.addEventListener('pointercancel', finishPointer);

    dom.addEventListener(
      'wheel',
      (e) => {
        if (this.readingPaused) return;
        e.preventDefault();
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        this.scrollTarget += delta * 0.0042;
        this.scrollVel = 0;
        // Snap gently after wheel settles
        window.clearTimeout(this.wheelSnapTimer);
        this.wheelSnapTimer = window.setTimeout(() => {
          if (!this.pointerDown) {
            this.scrollTarget = Math.round(this.scrollTarget);
          }
        }, 160);
      },
      { passive: false }
    );
  }

  private wheelSnapTimer = 0;

  private handleResize = (): void => {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.post.setSize(w, h);
    this.updateCloseUpCamera();
  };

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.elapsed += dt;

    if (!this.readingPaused) {
      this.layoutBooks(dt);
      this.dust?.update(this.elapsed);
    }

    if (!this.pathTracer?.active) {
      this.post.render(dt);
    }
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.clearTimeout(this.wheelSnapTimer);
    window.removeEventListener('resize', this.handleResize);
    for (const n of this.nodes) n.assembly.dispose();
    this.pathTracer?.dispose();
    this.lighting?.dispose();
    this.post.dispose();
    this.renderer.dispose();
  }
}
