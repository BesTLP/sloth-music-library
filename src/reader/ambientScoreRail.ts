import type { ComposerProfile, ScoreAssetItem } from '../types';

export interface AmbientDotRailCallbacks {
  onSelectScore: (score: ScoreAssetItem) => void;
  onDownloadScore: (score: ScoreAssetItem) => void;
  onInspectZoom: (score: ScoreAssetItem) => void;
  onToggleAudio?: (score: ScoreAssetItem) => void;
  onReorderScores?: (orderedIds: string[]) => void;
}

export interface AmbientDotRailOptions {
  hostEl: HTMLElement;
  composer: ComposerProfile;
  activeScoreId: string | null;
  lang: 0 | 1;
  curatorEnabled: boolean;
  audioPlaying: boolean;
  callbacks: AmbientDotRailCallbacks;
}

interface DotPhysicsItem {
  rowEl: HTMLElement;
  dotEl: HTMLElement;
  labelEl: HTMLElement;
  score: ScoreAssetItem;
  weight: number;
  marginY: number;
}

function formatTag(score: ScoreAssetItem): string {
  if (score.format === 'pdf') return 'PDF';
  if (score.format === 'musicxml' || score.format === 'mscz') return 'XML';
  if (score.format === 'image') return 'IMG';
  if (score.audioUrl) return 'AUDIO';
  return 'SVG';
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Ultra-Minimalist Right-Edge Dot macOS-Dock Score Selector + Bottom 20% Hover-Reveal Download Bar
 * + 400% Pan-and-Zoom Score Inspector Lightbox!
 *
 * Interaction behavior:
 *  - Resting (pointer reading score on left): ONLY a delicate vertical column of tiny 6px dots on the far right!
 *  - Hovering right edge: 60/144fps macOS Dock Gaussian magnification wave — the hovered dot swells prominently
 *    (up to ~2.7x) with smooth neighbor cascade AND floats the hovered score's title cleanly to its left!
 *  - Bottom 20% pointer hover: smooth gradient reveal of Download / 400% Zoom / Audio controls!
 */
export class AmbientScoreRailController {
  private hostEl: HTMLElement;
  private composer: ComposerProfile;
  private activeScoreId: string | null;
  private lang: 0 | 1;
  private curatorEnabled: boolean;
  private audioPlaying: boolean;
  private callbacks: AmbientDotRailCallbacks;

  private railEl: HTMLElement;
  private listEl: HTMLElement;
  private bottomBarEl: HTMLElement;
  private lightboxEl: HTMLElement | null = null;

  private items: DotPhysicsItem[] = [];
  private dockActive = false;
  private pointerInsideRail = false;
  private pointerY = -9999;
  private pointerInsideBottom = false;
  private bottomReveal = 0;
  private bottomTarget = 0;

  private dragSourceId: string | null = null;
  private rafId = 0;
  private lastNow = performance.now();
  private abort = new AbortController();
  private disposed = false;

  constructor(opts: AmbientDotRailOptions) {
    this.hostEl = opts.hostEl;
    this.composer = opts.composer;
    this.activeScoreId = opts.activeScoreId;
    this.lang = opts.lang;
    this.curatorEnabled = opts.curatorEnabled;
    this.audioPlaying = opts.audioPlaying;
    this.callbacks = opts.callbacks;

    this.railEl = document.createElement('aside');
    this.railEl.className = 'dot-dock-rail';
    this.railEl.setAttribute('aria-label', this.lang === 1 ? 'Score Selector' : '谱例选择列');

    this.listEl = document.createElement('div');
    this.listEl.className = 'dot-dock-list';
    this.railEl.appendChild(this.listEl);

    this.bottomBarEl = document.createElement('div');
    this.bottomBarEl.className = 'score-bottom-hover-bar';

    this.hostEl.appendChild(this.railEl);
    this.hostEl.appendChild(this.bottomBarEl);

    this.renderDots();
    this.renderBottomBar();
    this.bindEvents();
    this.lastNow = performance.now();
    this.tick(this.lastNow);
  }

  public getActiveScore(): ScoreAssetItem | undefined {
    if (!this.composer.scores.length) return undefined;
    return (
      this.composer.scores.find((s) => s.id === this.activeScoreId) ??
      this.composer.scores[0]
    );
  }

  public setActiveScore(scoreId: string | null): void {
    this.activeScoreId = scoreId;
    for (const it of this.items) {
      it.rowEl.classList.toggle('is-active', it.score.id === scoreId);
    }
    this.renderBottomBar();
  }

  public setAudioPlaying(playing: boolean): void {
    this.audioPlaying = playing;
    this.renderBottomBar();
  }

  public setCuratorEnabled(enabled: boolean): void {
    if (this.curatorEnabled === enabled) return;
    this.curatorEnabled = enabled;
    this.renderDots();
  }

  public updateComposer(composer: ComposerProfile, activeScoreId?: string | null): void {
    this.composer = composer;
    if (activeScoreId !== undefined) this.activeScoreId = activeScoreId;
    this.renderDots();
    this.renderBottomBar();
  }

  private renderDots(): void {
    this.listEl.innerHTML = '';
    this.items = [];
    const scores = this.composer.scores;
    if (!scores.length) {
      this.railEl.hidden = true;
      return;
    }
    this.railEl.hidden = false;

    scores.forEach((score, idx) => {
      const numStr = String(idx + 1).padStart(2, '0');
      const title = score.title[this.lang] || score.title[0];
      const fmt = formatTag(score);

      const rowEl = document.createElement('button');
      rowEl.type = 'button';
      rowEl.className = `dot-dock-item ${score.id === this.activeScoreId ? 'is-active' : ''}`;
      rowEl.dataset.scoreId = score.id;
      rowEl.setAttribute('aria-label', `${numStr} ${title}`);
      if (this.curatorEnabled) {
        rowEl.draggable = true;
      }

      rowEl.innerHTML = `
        <span class="dot-dock-label">
          <em class="dot-dock-num">${numStr}</em>
          <span class="dot-dock-title">${escapeHtml(title)}</span>
          <span class="dot-dock-fmt">${fmt}</span>
        </span>
        <span class="dot-dock-orb" aria-hidden="true"></span>
      `;

      const dotEl = rowEl.querySelector<HTMLElement>('.dot-dock-orb')!;
      const labelEl = rowEl.querySelector<HTMLElement>('.dot-dock-label')!;

      rowEl.addEventListener('click', (e) => {
        e.stopPropagation();
        if (score.id !== this.activeScoreId) {
          this.setActiveScore(score.id);
          this.callbacks.onSelectScore(score);
        }
      });

      if (this.curatorEnabled) {
        this.bindDotDragReorder(rowEl, score.id);
      }

      this.listEl.appendChild(rowEl);
      this.items.push({
        rowEl,
        dotEl,
        labelEl,
        score,
        weight: 0,
        marginY: 0,
      });
    });
  }

  private bindDotDragReorder(rowEl: HTMLElement, scoreId: string): void {
    rowEl.addEventListener('dragstart', (e) => {
      this.dragSourceId = scoreId;
      rowEl.classList.add('is-dragging');
      e.dataTransfer?.setData('text/plain', scoreId);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
    rowEl.addEventListener('dragend', () => {
      this.dragSourceId = null;
      rowEl.classList.remove('is-dragging');
      for (const it of this.items) it.rowEl.classList.remove('is-drop-before', 'is-drop-after');
    });
    rowEl.addEventListener('dragover', (e) => {
      if (!this.dragSourceId || this.dragSourceId === scoreId) return;
      e.preventDefault();
      const rect = rowEl.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height * 0.5;
      rowEl.classList.toggle('is-drop-before', before);
      rowEl.classList.toggle('is-drop-after', !before);
    });
    rowEl.addEventListener('dragleave', () => {
      rowEl.classList.remove('is-drop-before', 'is-drop-after');
    });
    rowEl.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const fromId = this.dragSourceId || e.dataTransfer?.getData('text/plain');
      if (!fromId || fromId === scoreId) return;
      const rect = rowEl.getBoundingClientRect();
      const insertBefore = e.clientY < rect.top + rect.height * 0.5;

      const ids = this.composer.scores.map((s) => s.id);
      const fromIdx = ids.indexOf(fromId);
      if (fromIdx < 0) return;
      ids.splice(fromIdx, 1);
      let toIdx = ids.indexOf(scoreId);
      if (toIdx < 0) return;
      if (!insertBefore) toIdx += 1;
      ids.splice(toIdx, 0, fromId);

      const byId = new Map(this.composer.scores.map((s) => [s.id, s]));
      this.composer.scores = ids
        .map((id, i) => {
          const s = byId.get(id);
          if (s) s.order = i;
          return s;
        })
        .filter((s): s is ScoreAssetItem => Boolean(s));

      this.renderDots();
      this.callbacks.onReorderScores?.(ids);
    });
  }

  private renderBottomBar(): void {
    const score = this.getActiveScore();
    if (!score) {
      this.bottomBarEl.innerHTML = '';
      return;
    }
    const lang = this.lang;
    const title = score.title[lang] || score.title[0];
    const fmt = formatTag(score);
    const hasAudio = Boolean(score.audioUrl);

    this.bottomBarEl.innerHTML = `
      <div class="score-bottom-pill">
        <div class="score-bottom-info">
          <span class="score-bottom-fmt">${fmt}</span>
          <span class="score-bottom-title">${escapeHtml(title)}</span>
        </div>
        <div class="score-bottom-actions">
          ${
            hasAudio
              ? `<button type="button" class="score-bottom-btn" data-act="audio">${
                  this.audioPlaying
                    ? lang === 1
                      ? '❚❚ Pause'
                      : '❚❚ 暂停试听'
                    : lang === 1
                      ? '▶ Listen'
                      : '▶ 钢琴试听'
                }</button>`
              : ''
          }
          <button type="button" class="score-bottom-btn" data-act="zoom">
            ${lang === 1 ? '⊕ Zoom 400%' : '⊕ 放大精览'}
          </button>
          <button type="button" class="score-bottom-btn score-bottom-btn-primary" data-act="download">
            ${lang === 1 ? '↓ Download' : '↓ 下载原谱'}
          </button>
        </div>
      </div>
    `;

    const pill = this.bottomBarEl.querySelector<HTMLElement>('.score-bottom-pill');
    pill?.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'download') this.callbacks.onDownloadScore(score);
      else if (act === 'zoom') this.callbacks.onInspectZoom(score);
      else if (act === 'audio') this.callbacks.onToggleAudio?.(score);
    });
  }

  private bindEvents(): void {
    const sig = this.abort.signal;

    this.railEl.addEventListener('pointerdown', (e) => e.stopPropagation(), { signal: sig });
    this.railEl.addEventListener('click', (e) => e.stopPropagation(), { signal: sig });
    this.bottomBarEl.addEventListener('pointerdown', (e) => e.stopPropagation(), { signal: sig });
    this.bottomBarEl.addEventListener('click', (e) => e.stopPropagation(), { signal: sig });

    this.railEl.addEventListener(
      'pointerenter',
      (e) => {
        this.pointerInsideRail = true;
        this.dockActive = true;
        this.pointerY = e.clientY;
        this.railEl.classList.add('is-active');
      },
      { signal: sig }
    );

    this.railEl.addEventListener(
      'pointermove',
      (e) => {
        this.pointerInsideRail = true;
        this.dockActive = true;
        this.pointerY = e.clientY;
      },
      { signal: sig }
    );

    this.railEl.addEventListener(
      'pointerleave',
      () => {
        this.pointerInsideRail = false;
        this.dockActive = false;
        this.pointerY = -9999;
        this.railEl.classList.remove('is-active');
      },
      { signal: sig }
    );

    this.bottomBarEl.addEventListener(
      'pointerenter',
      () => {
        this.pointerInsideBottom = true;
        this.bottomTarget = 1;
      },
      { signal: sig }
    );

    this.bottomBarEl.addEventListener(
      'pointerleave',
      () => {
        this.pointerInsideBottom = false;
      },
      { signal: sig }
    );

    window.addEventListener(
      'pointermove',
      (e) => {
        if (this.disposed || this.lightboxEl) return;
        const vw = Math.max(1, window.innerWidth);
        const vh = Math.max(1, window.innerHeight);
        const xNorm = e.clientX / vw;
        const yNorm = e.clientY / vh;

        // Right-edge trigger zone activates macOS Dock wave seamlessly when cursor enters right side!
        if (this.pointerInsideRail || xNorm >= 0.84) {
          this.dockActive = true;
          this.pointerY = e.clientY;
          this.railEl.classList.add('is-active');
        } else if (xNorm < 0.76) {
          this.dockActive = false;
          this.pointerY = -9999;
          this.railEl.classList.remove('is-active');
        }

        // Bottom 20% progressive fade-in bar
        if (this.pointerInsideBottom) {
          this.bottomTarget = 1;
        } else if (yNorm >= 0.78 && xNorm < 0.86) {
          const u = Math.min(1, Math.max(0, (yNorm - 0.78) / 0.11));
          this.bottomTarget = u * u * (3 - 2 * u);
        } else {
          this.bottomTarget = 0;
        }
      },
      { signal: sig }
    );
  }

  /**
   * 60/144fps macOS Dock Gaussian Parabolic Magnification on Tiny Dots + Hover Score Name Reveal!
   */
  private tick = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.tick);
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastNow) / 1000));
    this.lastNow = now;
    const k = 1 - Math.exp(-dt * 17.0);

    const sigma = 54;
    let peakWeight = 0;
    let peakIndex = -1;
    const targetWeights = new Float32Array(this.items.length);

    if (this.dockActive && this.pointerY > -1000) {
      for (let i = 0; i < this.items.length; i++) {
        const rect = this.items[i].rowEl.getBoundingClientRect();
        if (rect.height <= 0) continue;
        const cy = rect.top + rect.height * 0.5;
        const dy = Math.abs(this.pointerY - cy);
        const w = Math.exp(-(dy * dy) / (2 * sigma * sigma));
        targetWeights[i] = w > 0.015 ? w : 0;
        if (w > peakWeight) {
          peakWeight = w;
          peakIndex = i;
        }
      }
    }

    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      const targetW = targetWeights[i];
      const targetMargin = targetW * 9.5;

      it.weight += (targetW - it.weight) * k;
      it.marginY += (targetMargin - it.marginY) * k;

      const w = it.weight;
      const isPeak = i === peakIndex && peakWeight > 0.45;
      it.rowEl.classList.toggle('is-dock-peak', isPeak);

      // Dot swells smoothly from 1.0x (6px) -> 2.75x (~16.5px) right under the cursor like macOS Dock!
      const orbScale = 1.0 + w * 1.75;
      const orbShiftX = -w * 5.0;
      it.dotEl.style.transform = `translate3d(${orbShiftX.toFixed(2)}px, 0, 0) scale(${orbScale.toFixed(3)})`;
      it.rowEl.style.marginTop = `${it.marginY.toFixed(1)}px`;
      it.rowEl.style.marginBottom = `${it.marginY.toFixed(1)}px`;

      // Hover score name glides cleanly out to the left of the magnified dot!
      // Primary hovered item is 100% opaque & largest; immediate neighbors echo softly; distant stay hidden!
      const labelVis = Math.max(0, Math.min(1, (w - 0.14) / 0.58));
      if (labelVis > 0.01) {
        const labelScale = 0.84 + w * 0.24;
        const slideX = (1 - labelVis) * 14 - w * 4;
        it.labelEl.style.opacity = (isPeak ? 1 : labelVis * 0.72).toFixed(3);
        it.labelEl.style.transform = `translate3d(${slideX.toFixed(2)}px, 0, 0) scale(${labelScale.toFixed(3)})`;
      } else {
        it.labelEl.style.opacity = '0';
        it.labelEl.style.transform = 'translate3d(14px, 0, 0) scale(0.84)';
      }
    }

    // Bottom 20% progressive fade-in bar
    this.bottomReveal += (this.bottomTarget - this.bottomReveal) * (1 - Math.exp(-dt * 11));
    if (this.bottomReveal < 0.01) {
      this.bottomBarEl.style.opacity = '0';
      this.bottomBarEl.classList.remove('is-interactive');
    } else {
      this.bottomBarEl.style.opacity = this.bottomReveal.toFixed(3);
      const ySlide = (1 - this.bottomReveal) * 18;
      this.bottomBarEl.style.transform = `translate3d(0, ${ySlide.toFixed(1)}px, 0)`;
      this.bottomBarEl.classList.toggle('is-interactive', this.bottomReveal > 0.25);
    }
  };

  public openZoomLightbox(imageSrc: string, title: string): void {
    this.closeZoomLightbox();

    const lb = document.createElement('div');
    lb.className = 'score-zoom-lightbox';
    let scale = 1;
    let panX = 0;
    let panY = 0;
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origX = 0;
    let origY = 0;

    lb.innerHTML = `
      <div class="zoom-lb-toolbar">
        <span class="zoom-lb-title">${escapeHtml(title)}</span>
        <div class="zoom-lb-btns">
          <button type="button" data-z="out">−</button>
          <span class="zoom-lb-pct">100%</span>
          <button type="button" data-z="in">+</button>
          <button type="button" data-z="reset">${this.lang === 1 ? 'Fit' : '重置'}</button>
          <button type="button" data-z="close">✕</button>
        </div>
      </div>
      <div class="zoom-lb-stage">
        <img class="zoom-lb-img" src="${escapeHtml(imageSrc)}" alt="${escapeHtml(title)}" draggable="false" />
      </div>
    `;

    const imgEl = lb.querySelector<HTMLImageElement>('.zoom-lb-img')!;
    const pctEl = lb.querySelector<HTMLElement>('.zoom-lb-pct')!;
    const stageEl = lb.querySelector<HTMLElement>('.zoom-lb-stage')!;

    const applyTransform = () => {
      imgEl.style.transform = `translate3d(${panX}px, ${panY}px, 0) scale(${scale})`;
      pctEl.textContent = `${Math.round(scale * 100)}%`;
      stageEl.style.cursor = scale > 1.02 ? (dragging ? 'grabbing' : 'grab') : 'zoom-in';
    };

    const setScale = (next: number) => {
      scale = Math.max(0.75, Math.min(4.0, next));
      if (scale <= 1.01) {
        panX = 0;
        panY = 0;
      }
      applyTransform();
    };

    lb.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-z]');
      if (btn) {
        const z = btn.dataset.z;
        if (z === 'in') setScale(scale * 1.35);
        else if (z === 'out') setScale(scale / 1.35);
        else if (z === 'reset') {
          panX = 0;
          panY = 0;
          setScale(1);
        } else if (z === 'close') {
          this.closeZoomLightbox();
        }
        return;
      }
      if (e.target === stageEl) this.closeZoomLightbox();
    });

    stageEl.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        setScale(scale * (e.deltaY < 0 ? 1.18 : 1 / 1.18));
      },
      { passive: false }
    );

    stageEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (scale <= 1.02 && e.target === imgEl) {
        setScale(2.1);
        return;
      }
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      origX = panX;
      origY = panY;
      stageEl.setPointerCapture(e.pointerId);
      applyTransform();
    });

    stageEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      panX = origX + (e.clientX - startX);
      panY = origY + (e.clientY - startY);
      applyTransform();
    });

    const endDrag = () => {
      dragging = false;
      applyTransform();
    };
    stageEl.addEventListener('pointerup', endDrag);
    stageEl.addEventListener('pointercancel', endDrag);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.closeZoomLightbox();
      } else if (e.key === '+' || e.key === '=') {
        setScale(scale * 1.25);
      } else if (e.key === '-') {
        setScale(scale / 1.25);
      } else if (e.key === '0') {
        panX = 0;
        panY = 0;
        setScale(1);
      }
    };
    window.addEventListener('keydown', onKey, true);
    (lb as unknown as { _cleanupKey?: () => void })._cleanupKey = () =>
      window.removeEventListener('keydown', onKey, true);

    document.body.appendChild(lb);
    this.lightboxEl = lb;
    applyTransform();
  }

  public closeZoomLightbox(): void {
    if (!this.lightboxEl) return;
    const cleanup = (this.lightboxEl as unknown as { _cleanupKey?: () => void })._cleanupKey;
    cleanup?.();
    this.lightboxEl.remove();
    this.lightboxEl = null;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.abort.abort();
    this.closeZoomLightbox();
    this.railEl.remove();
    this.bottomBarEl.remove();
  }
}
