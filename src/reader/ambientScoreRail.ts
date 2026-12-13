import type { ComposerProfile, ScoreAssetItem, ScoreListViewMode } from '../types';

export interface AmbientScoreRailCallbacks {
  onSelectScore: (score: ScoreAssetItem) => void;
  onViewModeChange?: (mode: ScoreListViewMode) => void;
  onDownloadScore: (score: ScoreAssetItem) => void;
  onInspectZoom: (score: ScoreAssetItem) => void;
  onToggleAudio?: (score: ScoreAssetItem) => void;
  onOpenUpload?: () => void;
  onReorderScores?: (orderedIds: string[]) => void;
}

export interface AmbientScoreRailOptions {
  hostEl: HTMLElement;
  composer: ComposerProfile;
  activeScoreId: string;
  lang: 0 | 1;
  viewMode: ScoreListViewMode;
  curatorEnabled: boolean;
  audioPlaying: boolean;
  callbacks: AmbientScoreRailCallbacks;
}

interface DockRowPhysics {
  el: HTMLElement;
  score: ScoreAssetItem;
  scale: number;
  shiftX: number;
  marginY: number;
  glow: number;
}

function formatPillLabel(score: ScoreAssetItem): string {
  if (score.format === 'pdf') return 'PDF';
  if (score.format === 'musicxml' || score.format === 'mscz') return 'XML';
  if (score.format === 'image') return 'HD';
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
 * Borderless Auto-Collapsing Right-Edge macOS-Dock Score Rail + Bottom 20% Hover-Reveal Download Bar
 * + 400% Pan-and-Zoom Deep-Inspect Score Lightbox!
 *
 * Design guarantees:
 *  - ZERO vertical divider line — melts seamlessly into the obsidian stage via soft shadow gradient
 *  - Auto-collapses to ultra-slim (~11%) right shadow + muted titles when pointer focuses on left score
 *  - Expands smoothly (~23.5% floating over right shadow) with 60/144fps macOS Dock wave magnification
 *  - Dual views: Cover-Thumbnail Dock <-> NetEase Cloud Music Tracklist
 *  - Bottom 20% hover-reveal gradient Download / Zoom / Audio bar (invisible at 0–78% Y)
 */
export class AmbientScoreRailController {
  private hostEl: HTMLElement;
  private composer: ComposerProfile;
  private activeScoreId: string;
  private lang: 0 | 1;
  private viewMode: ScoreListViewMode;
  private curatorEnabled: boolean;
  private audioPlaying: boolean;
  private callbacks: AmbientScoreRailCallbacks;

  private railEl: HTMLElement;
  private listEl: HTMLElement;
  private bottomBarEl: HTMLElement;
  private lightboxEl: HTMLElement | null = null;

  private rows: DockRowPhysics[] = [];
  private expanded = false;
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

  constructor(opts: AmbientScoreRailOptions) {
    this.hostEl = opts.hostEl;
    this.composer = opts.composer;
    this.activeScoreId = opts.activeScoreId;
    this.lang = opts.lang;
    this.viewMode = opts.viewMode;
    this.curatorEnabled = opts.curatorEnabled;
    this.audioPlaying = opts.audioPlaying;
    this.callbacks = opts.callbacks;

    // 1. Borderless Right-Edge Ambient Score Rail
    this.railEl = document.createElement('aside');
    this.railEl.className = 'ambient-score-rail is-collapsed';
    this.railEl.setAttribute('aria-label', this.lang === 1 ? 'Composer Scores' : '作曲家谱例列表');

    this.listEl = document.createElement('div');
    this.listEl.className = 'ambient-rail-list';

    // 2. Bottom 20% Hover-Reveal Gradient Download & Inspect Bar
    this.bottomBarEl = document.createElement('div');
    this.bottomBarEl.className = 'score-bottom-hover-bar';

    this.hostEl.appendChild(this.railEl);
    this.hostEl.appendChild(this.bottomBarEl);

    this.renderRail();
    this.renderBottomBar();
    this.bindEvents();
    this.lastNow = performance.now();
    this.tick(this.lastNow);
  }

  public getActiveScore(): ScoreAssetItem | undefined {
    return (
      this.composer.scores.find((s) => s.id === this.activeScoreId) ??
      this.composer.scores[0]
    );
  }

  public setActiveScore(scoreId: string): void {
    this.activeScoreId = scoreId;
    for (const r of this.rows) {
      r.el.classList.toggle('is-active', r.score.id === scoreId);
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
    this.renderRail();
  }

  public updateComposer(composer: ComposerProfile, activeScoreId?: string): void {
    this.composer = composer;
    if (activeScoreId) this.activeScoreId = activeScoreId;
    this.renderRail();
    this.renderBottomBar();
  }

  public setViewMode(mode: ScoreListViewMode): void {
    if (this.viewMode === mode) return;
    this.viewMode = mode;
    this.renderRail();
    this.callbacks.onViewModeChange?.(mode);
  }

  private setExpanded(next: boolean): void {
    if (this.expanded === next) return;
    this.expanded = next;
    this.railEl.classList.toggle('is-expanded', next);
    this.railEl.classList.toggle('is-collapsed', !next);
  }

  private renderRail(): void {
    this.railEl.innerHTML = '';
    const lang = this.lang;
    const scores = this.composer.scores;

    // Header (fades in smoothly when rail expands; completely invisible when collapsed!)
    const header = document.createElement('div');
    header.className = 'ambient-rail-header';
    const composerTitle = this.composer.shortName[lang] || this.composer.name[lang] || this.composer.name[0];
    header.innerHTML = `
      <div class="ambient-rail-heading">
        <span class="ambient-rail-composer">${escapeHtml(composerTitle)}</span>
        <span class="ambient-rail-count">${scores.length} ${lang === 1 ? (scores.length === 1 ? 'SCORE' : 'SCORES') : '份谱例'}</span>
      </div>
      <div class="ambient-rail-controls">
        <div class="ambient-view-switch" role="group" aria-label="${lang === 1 ? 'List view mode' : '列表视图'}">
          <button type="button" class="ambient-view-btn ${this.viewMode === 'cover' ? 'is-active' : ''}" data-mode="cover" title="${lang === 1 ? 'Cover Dock View' : '封面视图'}">${lang === 1 ? 'Cover' : '封面'}</button>
          <button type="button" class="ambient-view-btn ${this.viewMode === 'tracklist' ? 'is-active' : ''}" data-mode="tracklist" title="${lang === 1 ? 'Tracklist View' : '文字列表'}">${lang === 1 ? 'List' : '列表'}</button>
        </div>
        ${
          this.curatorEnabled
            ? `<button type="button" class="ambient-upload-btn" data-action="upload" title="${lang === 1 ? 'Upload Score (Owner)' : '上传谱例（管理员）'}">+ ${lang === 1 ? 'Upload' : '上传谱例'}</button>`
            : ''
        }
      </div>
    `;
    header.addEventListener('click', (e) => {
      e.stopPropagation();
      const target = e.target as HTMLElement;
      const modeBtn = target.closest<HTMLButtonElement>('[data-mode]');
      if (modeBtn) {
        this.setViewMode(modeBtn.dataset.mode as ScoreListViewMode);
        return;
      }
      if (target.closest('[data-action="upload"]')) {
        this.callbacks.onOpenUpload?.();
      }
    });

    this.listEl = document.createElement('div');
    this.listEl.className = `ambient-rail-list mode-${this.viewMode}`;
    this.rows = [];

    scores.forEach((score, idx) => {
      const numStr = String(idx + 1).padStart(2, '0');
      const title = score.title[lang] || score.title[0];
      const subtitle =
        score.subtitle?.[lang] ||
        score.subtitle?.[0] ||
        score.yearLabel?.[lang] ||
        this.composer.name[lang] ||
        '';
      const fmt = formatPillLabel(score);

      const itemEl = document.createElement('button');
      itemEl.type = 'button';
      itemEl.className = `ambient-dock-item ${score.id === this.activeScoreId ? 'is-active' : ''}`;
      itemEl.dataset.scoreId = score.id;
      if (this.curatorEnabled) {
        itemEl.draggable = true;
      }

      if (this.viewMode === 'cover') {
        const coverSrc = score.coverUrl || score.fileUrl || '';
        const thumbHtml =
          coverSrc && (score.format === 'image' || score.coverUrl)
            ? `<img class="dock-thumb-img" src="${escapeHtml(coverSrc)}" alt="" loading="lazy" />`
            : `<div class="dock-thumb-fallback"><span>𝄞</span></div>`;

        itemEl.innerHTML = `
          <span class="dock-collapsed-label"><em class="dock-idx">${numStr}</em><span class="dock-mini-title">${escapeHtml(title)}</span></span>
          <div class="dock-expanded-card">
            ${this.curatorEnabled ? `<span class="dock-drag-grip" title="${lang === 1 ? 'Drag to reorder' : '拖拽调整顺序'}">⋮⋮</span>` : ''}
            <div class="dock-thumb-wrap">
              ${thumbHtml}
              <span class="dock-fmt-pill">${fmt}</span>
            </div>
            <div class="dock-card-meta">
              <div class="dock-card-title">${escapeHtml(title)}</div>
              <div class="dock-card-sub">${escapeHtml(subtitle)}</div>
            </div>
          </div>
          <span class="dock-active-pip"></span>
        `;
      } else {
        // NetEase Cloud Music Album Tracklist View — clean, typographic, hairline gold tags
        itemEl.innerHTML = `
          <span class="dock-collapsed-label"><em class="dock-idx">${numStr}</em><span class="dock-mini-title">${escapeHtml(title)}</span></span>
          <div class="dock-track-row">
            ${this.curatorEnabled ? `<span class="dock-drag-grip" title="${lang === 1 ? 'Drag to reorder' : '拖拽调整顺序'}">⋮⋮</span>` : ''}
            <span class="dock-track-num">${numStr}</span>
            <div class="dock-track-main">
              <div class="dock-track-title">${escapeHtml(title)}</div>
              <div class="dock-track-subline">
                <span class="dock-fmt-pill-inline">${fmt}</span>
                <span class="dock-track-sub">${escapeHtml(subtitle)}</span>
              </div>
            </div>
          </div>
          <span class="dock-active-pip"></span>
        `;
      }

      itemEl.addEventListener('click', (e) => {
        e.stopPropagation();
        if (score.id !== this.activeScoreId) {
          this.setActiveScore(score.id);
          this.callbacks.onSelectScore(score);
        }
      });

      if (this.curatorEnabled) {
        this.bindRowDragReorder(itemEl, score.id);
      }

      this.listEl.appendChild(itemEl);
      this.rows.push({
        el: itemEl,
        score,
        scale: 1,
        shiftX: 0,
        marginY: 0,
        glow: 0,
      });
    });

    this.railEl.appendChild(header);
    this.railEl.appendChild(this.listEl);
  }

  private bindRowDragReorder(itemEl: HTMLElement, scoreId: string): void {
    itemEl.addEventListener('dragstart', (e) => {
      this.dragSourceId = scoreId;
      itemEl.classList.add('is-dragging');
      e.dataTransfer?.setData('text/plain', scoreId);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
    itemEl.addEventListener('dragend', () => {
      this.dragSourceId = null;
      itemEl.classList.remove('is-dragging');
      for (const r of this.rows) r.el.classList.remove('is-drop-before', 'is-drop-after');
    });
    itemEl.addEventListener('dragover', (e) => {
      if (!this.dragSourceId || this.dragSourceId === scoreId) return;
      e.preventDefault();
      const rect = itemEl.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height * 0.5;
      itemEl.classList.toggle('is-drop-before', before);
      itemEl.classList.toggle('is-drop-after', !before);
    });
    itemEl.addEventListener('dragleave', () => {
      itemEl.classList.remove('is-drop-before', 'is-drop-after');
    });
    itemEl.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const fromId = this.dragSourceId || e.dataTransfer?.getData('text/plain');
      if (!fromId || fromId === scoreId) return;
      const rect = itemEl.getBoundingClientRect();
      const insertBefore = e.clientY < rect.top + rect.height * 0.5;

      const ids = this.composer.scores.map((s) => s.id);
      const fromIdx = ids.indexOf(fromId);
      if (fromIdx < 0) return;
      ids.splice(fromIdx, 1);
      let toIdx = ids.indexOf(scoreId);
      if (toIdx < 0) return;
      if (!insertBefore) toIdx += 1;
      ids.splice(toIdx, 0, fromId);

      // Reorder local composer array immediately for crisp visual feedback
      const scoreById = new Map(this.composer.scores.map((s) => [s.id, s]));
      this.composer.scores = ids
        .map((id, i) => {
          const item = scoreById.get(id);
          if (item) item.order = i;
          return item;
        })
        .filter((s): s is ScoreAssetItem => Boolean(s));

      this.renderRail();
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
    const fmt = formatPillLabel(score);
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
          <button type="button" class="score-bottom-btn score-bottom-btn-gold" data-act="download">
            ${lang === 1 ? '↓ Download Score' : '↓ 下载原谱'}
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
      if (act === 'download') {
        this.callbacks.onDownloadScore(score);
      } else if (act === 'zoom') {
        this.callbacks.onInspectZoom(score);
      } else if (act === 'audio') {
        this.callbacks.onToggleAudio?.(score);
      }
    });
  }

  private bindEvents(): void {
    const sig = this.abort.signal;

    // Prevent clicks on rail or bottom bar from bubbling into 3D reader outside-click close!
    this.railEl.addEventListener('pointerdown', (e) => e.stopPropagation(), { signal: sig });
    this.railEl.addEventListener('click', (e) => e.stopPropagation(), { signal: sig });
    this.bottomBarEl.addEventListener('pointerdown', (e) => e.stopPropagation(), { signal: sig });
    this.bottomBarEl.addEventListener('click', (e) => e.stopPropagation(), { signal: sig });

    this.railEl.addEventListener(
      'pointerenter',
      (e) => {
        this.pointerInsideRail = true;
        this.pointerY = e.clientY;
        this.setExpanded(true);
      },
      { signal: sig }
    );

    this.railEl.addEventListener(
      'pointermove',
      (e) => {
        this.pointerInsideRail = true;
        this.pointerY = e.clientY;
        this.setExpanded(true);
      },
      { signal: sig }
    );

    this.railEl.addEventListener(
      'pointerleave',
      () => {
        this.pointerInsideRail = false;
        this.pointerY = -9999;
        this.setExpanded(false);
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

    // Global pointer tracking for effortless right-edge auto-expand/collapse AND bottom 20% progressive fade!
    window.addEventListener(
      'pointermove',
      (e) => {
        if (this.disposed || this.lightboxEl) return;
        const vw = Math.max(1, window.innerWidth);
        const vh = Math.max(1, window.innerHeight);
        const xNorm = e.clientX / vw;
        const yNorm = e.clientY / vh;

        // Right-edge hysteresis: enters at x >= 85%, collapses cleanly when pointer focuses left (< 72%)
        if (this.pointerInsideRail || xNorm >= 0.855) {
          this.setExpanded(true);
          this.pointerY = e.clientY;
        } else if (xNorm < 0.72) {
          this.setExpanded(false);
          this.pointerY = -9999;
        }

        // Bottom 20% progressive gradient reveal (strictly hidden when cursor is in top 0–78%!)
        if (this.pointerInsideBottom) {
          this.bottomTarget = 1;
        } else if (yNorm >= 0.78 && xNorm < 0.84) {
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
   * 60/144fps macOS Dock Gaussian Parabolic Magnification + Bottom 20% Progressive Fade Spring Loop!
   */
  private tick = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.tick);
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastNow) / 1000));
    this.lastNow = now;
    const k = 1 - Math.exp(-dt * 15.5);

    // 1. macOS Dock wave physics on each row
    const sigma = this.viewMode === 'cover' ? 88 : 62;
    const maxBoost = this.viewMode === 'cover' ? 0.14 : 0.155;
    const maxShift = this.viewMode === 'cover' ? -14 : -12;
    const maxMargin = this.viewMode === 'cover' ? 8 : 5;
    const activeDock = this.expanded && this.pointerY > -1000;

    for (const row of this.rows) {
      let w = 0;
      if (activeDock) {
        const rect = row.el.getBoundingClientRect();
        if (rect.height > 0) {
          const cy = rect.top + rect.height * 0.5;
          const dy = Math.abs(this.pointerY - cy);
          w = Math.exp(-(dy * dy) / (2 * sigma * sigma));
          if (w < 0.015) w = 0;
        }
      }

      const targetScale = 1 + maxBoost * w;
      const targetShift = maxShift * w;
      const targetMargin = maxMargin * w;

      row.scale += (targetScale - row.scale) * k;
      row.shiftX += (targetShift - row.shiftX) * k;
      row.marginY += (targetMargin - row.marginY) * k;
      row.glow += (w - row.glow) * k;

      if (Math.abs(row.scale - 1) > 0.0008 || Math.abs(row.shiftX) > 0.05) {
        row.el.style.transform = `translate3d(${row.shiftX.toFixed(2)}px, 0, 0) scale(${row.scale.toFixed(4)})`;
        row.el.style.marginTop = `${row.marginY.toFixed(1)}px`;
        row.el.style.marginBottom = `${row.marginY.toFixed(1)}px`;
        row.el.style.setProperty('--dock-glow', row.glow.toFixed(3));
      } else {
        row.el.style.transform = '';
        row.el.style.marginTop = '';
        row.el.style.marginBottom = '';
        row.el.style.setProperty('--dock-glow', '0');
      }
    }

    // 2. Bottom 20% progressive fade-in bar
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

  /**
   * Opens a razor-sharp Pan & Zoom Lightbox (up to 400%) for inspecting dense score annotations
   * such as Anton Webern's twelve-tone matrices & handwritten pitch markings!
   */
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
      if (e.target === stageEl) {
        this.closeZoomLightbox();
      }
    });

    stageEl.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
        setScale(scale * factor);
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
