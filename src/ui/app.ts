import type { PageChangeDetail } from 'leafthrough';
import { LibraryFoley } from '../audio/foley';
import {
  openCuratorAuthModal,
  openScoreUploadModal,
  type ScoreUploadFormResult,
} from '../curator/curatorModal';
import {
  dataUrlToBase64,
  fileToBase64,
  loadSavedCuratorAuth,
  publishCuratorChanges,
  type CuratorFileUpload,
} from '../curator/githubCurator';
import {
  buildComposerCatalog,
  computeComposerBookSpec,
  getCachedManifest,
  loadScoresManifest,
  setCachedManifest,
} from '../data/composers';
import {
  ERAS,
  getAudioUrl,
  lessons,
  loadStored,
  saveStored,
  weeklyIssues,
} from '../data/library';
import { exportLessonPptx } from '../export/pptx';
import { AmbientScoreRailController } from '../reader/ambientScoreRail';
import {
  mountComposerBookReader,
  mountFloatingLeafReader,
  type ActiveLeafReader,
} from '../reader/leafReader';
import type { PageHotspot, RenderedPageBundle } from '../reader/pageCanvasRenderer';
import { buildLessonSpec } from '../scene/bookDimensions';
import { ContinuousShelfScene } from '../scene/continuousShelfScene';
import { renderComposerScoreBundle } from '../scores/scoreRendererRegistry';
import type {
  ComposerProfile,
  CuratorAuthState,
  LessonRecord,
  QualityPreset,
  ScoreAssetItem,
  ScoreListViewMode,
  SectionMode,
  WeeklyIssue,
} from '../types';

const ICONS = {
  clef: `<svg class="mast-clef" viewBox="-1 -44 24 59" aria-hidden="true"><path d="M11.6 0.08 C12.4 0.08 13.2 -0 13.8 -0.12 C14.2 -0.2 14.3 -0.24 14.3 0.16 C14.7 2.32 15.2 5.08 15.2 6.6 C15.2 11.3 12 11.9 10.1 11.9 C8.4 11.9 7.56 11.4 7.56 11 C7.56 10.8 7.84 10.6 8.56 10.4 C9.56 10.2 10.7 9.28 10.7 7.44 C10.7 5.68 9.6 4.16 7.64 4.16 C5.52 4.16 4.24 5.84 4.24 7.84 C4.24 9.92 5.48 13 10.3 13 C12.4 13 16.6 12.1 16.6 6.64 C16.6 4.84 16 1.8 15.7 -0.2 C15.6 -0.56 15.6 -0.56 16.1 -0.72 C19.3 -2 21.5 -4.72 21.5 -8.36 C21.5 -12.4 18.5 -16.1 13.8 -16.1 C12.9 -16.1 12.9 -16.1 12.8 -16.6 L12 -21.3 C12 -21.7 12 -21.7 12.2 -21.9 C15.7 -25.3 18.3 -29 18.3 -34.1 C18.3 -36.9 17.5 -39.6 16.2 -41.5 C15.8 -42.2 14.9 -43.1 14.6 -43.1 C14.1 -43.1 13.1 -42.3 12.5 -41.6 C10.1 -39 9.36 -35 9.36 -31.6 C9.36 -29.8 9.56 -27.7 9.8 -26.4 C9.84 -26 9.88 -26 9.52 -25.6 C4.92 -21.8 0 -17.2 0 -10.8 C0 -5.2 3.8 0.08 11.6 0.08 ZM2.56 -8.64 C2.56 -14 6.52 -17.5 10.4 -20.6 C10.8 -20.9 10.8 -20.8 10.9 -20.5 L11.6 -16.4 C11.6 -15.8 11.6 -15.8 11.1 -15.6 C8.24 -14.6 6.44 -12.1 6.44 -9.4 C6.44 -6.52 7.92 -4.48 10.1 -3.76 C10.4 -3.64 10.8 -3.56 11 -3.56 C11.2 -3.56 11.4 -3.72 11.4 -3.92 C11.4 -4.12 11.1 -4.24 10.9 -4.32 C9.52 -4.88 8.56 -6.28 8.56 -7.76 C8.56 -9.56 9.84 -11 11.8 -11.5 C12.3 -11.6 12.4 -11.6 12.4 -11.2 L14 -1.68 C14.1 -1.36 14 -1.36 13.6 -1.24 C13 -1.16 12.4 -1.08 11.8 -1.08 C6.16 -1.08 2.56 -4.2 2.56 -8.64 ZM15 -38.2 C16.1 -38.2 17 -37.3 17 -35.6 C17 -32 13.9 -29.2 11.4 -26.9 C11.2 -26.7 11 -26.8 11 -27.2 C10.8 -28 10.8 -29.1 10.8 -30.1 C10.8 -35.1 13.1 -38.2 15 -38.2 ZM14.1 -11.8 C16.7 -11.5 18.8 -9.36 18.8 -6.52 C18.8 -4.52 17.6 -2.88 15.8 -2 C15.4 -1.8 15.4 -1.8 15.3 -2.16 L13.8 -11.3 C13.7 -11.7 13.7 -11.8 14.1 -11.8 Z" fill="currentColor"/></svg>`,
  search: `<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>`,
  sliders: `<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="#09080d"/><circle cx="15" cy="12" r="2" fill="#09080d"/><circle cx="11" cy="18" r="2" fill="#09080d"/></svg>`,
  key: `<svg viewBox="0 0 24 24"><circle cx="8" cy="15" r="4"/><path d="m11 12 8-8m-3 3 2.5 2.5m-5-0.5 2 2"/></svg>`,
  prev: `<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>`,
  next: `<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>`,
};

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class SlothLibraryApp {
  private uiRoot: HTMLElement;
  private shelfScene: ContinuousShelfScene;
  private foley = new LibraryFoley();

  private lang: 0 | 1 = Number(loadStored('en', 0)) === 1 ? 1 : 0;
  private section: SectionMode = 'scores';
  private quality: QualityPreset = loadStored<QualityPreset>('quality', 'high');
  private scoreListView: ScoreListViewMode = loadStored<ScoreListViewMode>('scoreView', 'cover');
  private curatorAuth: CuratorAuthState = loadSavedCuratorAuth();
  private cyclesActive = false;

  private composers: ComposerProfile[] = [];
  private focusedComposer: ComposerProfile | null = null;
  private focusedIndex = 0;

  // Active 3D Book Reader state
  private activeReader: ActiveLeafReader | null = null;
  private activeRail: AmbientScoreRailController | null = null;
  private readingComposer: ComposerProfile | null = null;
  private readingScore: ScoreAssetItem | null = null;
  private readingLesson: LessonRecord | null = null;
  private readingBundle: RenderedPageBundle | null = null;
  private readingAudio: HTMLAudioElement | null = null;
  private readerBusy = false;
  private openSeq = 0;
  private rulerScrubbing = false;

  // Cached DOM nodes
  private focusCardEl!: HTMLElement;
  private chronoTrackEl!: HTMLElement;
  private chronoNeedleEl!: HTMLElement;
  private cyclesChipEl!: HTMLElement;
  private settingsPopEl!: HTMLElement;
  private keyBtnEl!: HTMLButtonElement;
  private readerOverlayEl!: HTMLElement;
  private readerBackdropEl!: HTMLElement;
  private readerStageEl!: HTMLElement;
  private readerSpreadChipEl!: HTMLElement;
  private archiveModalEl!: HTMLElement;
  private toastEl!: HTMLElement;
  private toastTimer = 0;

  constructor(stageEl: HTMLElement, uiRoot: HTMLElement) {
    this.uiRoot = uiRoot;
    this.shelfScene = new ContinuousShelfScene(stageEl, {
      onFocusComposer: (composer, index, total) => this.handleFocusComposer(composer, index, total),
      onOpenComposer: (composer) => void this.openComposerBook(composer),
      onHoverSound: () => this.foley.playHoverBrush(),
      onCyclesSample: (active, spp, label) => this.updateCyclesChip(active, spp, label),
    });
  }

  private say(cn: string, en: string): string {
    return this.lang === 1 ? en : cn;
  }

  public async mount(): Promise<void> {
    const loaderEl = document.getElementById('loader')!;
    const loaderText = document.getElementById('loader-text')!;
    const loaderFill = document.getElementById('loader-fill') as HTMLElement;

    loaderText.textContent = this.say('正在加载作曲家谱例典藏清单…', 'Loading composer score archive…');
    loaderFill.style.width = '14%';

    const manifest = await loadScoresManifest();
    this.composers = buildComposerCatalog(manifest);

    this.renderChrome();

    // Start gracefully on Johann Sebastian Bach (or Webern if URL hash requests `#webern`)
    const hashId = window.location.hash.replace(/^#/, '').trim();
    const initialId =
      this.composers.some((c) => c.id === hashId) ? hashId : 'bach';

    await this.shelfScene.init(this.composers, this.lang, this.quality, initialId, (pct, msg) => {
      loaderFill.style.width = `${Math.max(16, pct)}%`;
      loaderText.textContent = msg;
    });

    this.buildChronoRuler();
    const focused = this.shelfScene.getFocusedComposer() ?? this.composers[0];
    if (focused) {
      this.handleFocusComposer(focused, focused.index, this.composers.length);
    }

    this.bindGlobalShortcuts();

    // Expose safe read/navigation helpers for accessibility & automated verification
    (window as unknown as Record<string, unknown>).__SLOTH_V2 = {
      composerCount: () => this.composers.length,
      focusedComposer: () => this.focusedComposer?.id ?? null,
      scrollToComposer: (id: string) => this.shelfScene.scrollToComposerId(id),
      openComposer: (id: string) => {
        const comp = this.composers.find((c) => c.id === id);
        if (comp) return this.openComposerBook(comp);
        return Promise.resolve();
      },
      closeReader: () => this.closeReader(),
    };

    requestAnimationFrame(() => loaderEl.classList.add('done'));
  }

  private showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('is-shown');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('is-shown');
    }, 2800);
  }

  private renderChrome(): void {
    this.uiRoot.innerHTML = `
      <header class="bg3-mast">
        <div class="mast-brand">
          ${ICONS.clef}
          <div class="mast-brand-text">
            <span class="mast-brand-title">${this.say('树懒音乐研习室', 'SLOTH MUSIC STUDIO')}</span>
            <span class="mast-brand-sub">AN INTERACTIVE 3D ARCHIVE</span>
          </div>
        </div>

        <nav class="mast-nav" aria-label="Archive sections">
          <button type="button" class="mast-tab ${this.section === 'scores' ? 'is-active' : ''}" data-section="scores">
            ${this.say('谱例典藏', 'Scores')}
          </button>
          <button type="button" class="mast-tab ${this.section === 'history' ? 'is-active' : ''}" data-section="history">
            ${this.say('历史 PPT', 'Lectures')}
          </button>
          <button type="button" class="mast-tab ${this.section === 'weekly' ? 'is-active' : ''}" data-section="weekly">
            ${this.say('每周研读', 'Weekly')}
          </button>
        </nav>

        <div class="mast-tools">
          <button type="button" class="mast-icon-btn" id="btn-search" title="${this.say('检索作曲家与谱例 (Ctrl+K)', 'Search Composers & Scores (Ctrl+K)')}">
            ${ICONS.search}
          </button>
          <button type="button" class="mast-icon-btn" id="btn-lang" title="${this.say('切换中英文', 'Switch Language')}">
            ${this.lang === 1 ? '中' : 'EN'}
          </button>
          <div class="settings-popover-wrap">
            <button type="button" class="mast-icon-btn" id="btn-settings" title="${this.say('画质与声效', 'Rendering & Audio')}">
              ${ICONS.sliders}
            </button>
            <div class="settings-popover" id="settings-popover" hidden>
              <div class="settings-row">
                <span>${this.say('渲染画质', 'Quality')}</span>
                <div class="settings-pills" id="quality-pills">
                  <button type="button" data-q="balanced" class="${this.quality === 'balanced' ? 'is-active' : ''}">${this.say('流畅', 'Eco')}</button>
                  <button type="button" data-q="high" class="${this.quality === 'high' ? 'is-active' : ''}">${this.say('高清', 'High')}</button>
                  <button type="button" data-q="ultra" class="${this.quality === 'ultra' ? 'is-active' : ''}">${this.say('极致', 'Ultra')}</button>
                </div>
              </div>
              <div class="settings-row">
                <span>${this.say('光线追踪', 'Cycles PT')}</span>
                <button type="button" class="settings-toggle-btn ${this.cyclesActive ? 'is-active' : ''}" id="btn-cycles">
                  ${this.cyclesActive ? this.say('已开启', 'Active') : this.say('开启', 'Enable')}
                </button>
              </div>
              <div class="settings-row">
                <span>${this.say('翻书音效', 'Foley Sound')}</span>
                <button type="button" class="settings-toggle-btn ${!this.foley.muted ? 'is-active' : ''}" id="btn-foley">
                  ${!this.foley.muted ? this.say('开启', 'On') : this.say('静音', 'Off')}
                </button>
              </div>
            </div>
          </div>
          <button
            type="button"
            class="mast-icon-btn mast-key-btn ${this.curatorAuth.enabled ? 'is-active' : ''}"
            id="btn-curator-key"
            title="${this.curatorAuth.enabled ? this.say('仓库策展模式已开启', 'Curator Mode Active') : this.say('仓库所有者验证 (Ctrl+Shift+M)', 'Owner Access (Ctrl+Shift+M)')}"
          >
            ${ICONS.key}
          </button>
        </div>
      </header>

      <div class="cycles-chip" id="cycles-chip" hidden></div>

      <!-- Left & Right Circular Edge Carousel Arrows -->
      <button type="button" class="shelf-edge-arrow is-prev" id="btn-shelf-prev" aria-label="${this.say('上一位作曲家', 'Previous Composer')}">
        ${ICONS.prev}
      </button>
      <button type="button" class="shelf-edge-arrow is-next" id="btn-shelf-next" aria-label="${this.say('下一位作曲家', 'Next Composer')}">
        ${ICONS.next}
      </button>

      <!-- Minimalist Lower-Left Frosted Obsidian Composer Metadata Card -->
      <section class="composer-focus-card" id="composer-focus-card" aria-live="polite"></section>

      <!-- Razor-Thin Bottom Chronological Lifespan Ruler (991 — 1936) -->
      <footer class="chrono-ruler" id="chrono-ruler">
        <div class="chrono-track" id="chrono-track">
          <div class="chrono-baseline"></div>
          <div class="chrono-needle" id="chrono-needle"></div>
        </div>
        <div class="chrono-caption-row">
          <span>991</span>
          <span class="chrono-hint-center">DRAG  •  SCROLL  •  ARROW KEYS</span>
          <span>1936</span>
        </div>
      </footer>

      <!-- Seamless Open-Book Reader Overlay -->
      <div class="reader-overlay" id="reader-overlay">
        <div class="reader-backdrop" id="reader-backdrop"></div>
        <div class="reader-book-stage" id="reader-book-stage"></div>
        <div class="reader-top-strip">
          <button type="button" class="reader-back-btn" id="btn-reader-close">
            ← ${this.say('返回展台', 'Back to Shelf')}
          </button>
          <span class="reader-spread-chip" id="reader-spread-chip"></span>
        </div>
      </div>

      <!-- Unified BG3 Modal Host for Search / History PPT / Weekly Read -->
      <div class="bg3-modal-overlay" id="archive-modal" hidden></div>

      <!-- Subtle Notification Toast -->
      <div class="bg3-toast" id="bg3-toast"></div>
    `;

    this.focusCardEl = this.uiRoot.querySelector('#composer-focus-card')!;
    this.chronoTrackEl = this.uiRoot.querySelector('#chrono-track')!;
    this.chronoNeedleEl = this.uiRoot.querySelector('#chrono-needle')!;
    this.cyclesChipEl = this.uiRoot.querySelector('#cycles-chip')!;
    this.settingsPopEl = this.uiRoot.querySelector('#settings-popover')!;
    this.keyBtnEl = this.uiRoot.querySelector('#btn-curator-key')!;
    this.readerOverlayEl = this.uiRoot.querySelector('#reader-overlay')!;
    this.readerBackdropEl = this.uiRoot.querySelector('#reader-backdrop')!;
    this.readerStageEl = this.uiRoot.querySelector('#reader-book-stage')!;
    this.readerSpreadChipEl = this.uiRoot.querySelector('#reader-spread-chip')!;
    this.archiveModalEl = this.uiRoot.querySelector('#archive-modal')!;
    this.toastEl = this.uiRoot.querySelector('#bg3-toast')!;

    this.bindChromeEvents();
  }

  private bindChromeEvents(): void {
    // Section navigation tabs
    this.uiRoot.querySelectorAll<HTMLButtonElement>('.mast-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.section as SectionMode;
        this.section = next;
        this.uiRoot.querySelectorAll('.mast-tab').forEach((b) => b.classList.toggle('is-active', b === btn));
        if (next === 'history') {
          this.openHistoryLecturesModal();
        } else if (next === 'weekly') {
          this.openWeeklyArchiveModal();
        } else {
          this.closeArchiveModal();
        }
      });
    });

    // Edge arrows
    this.uiRoot.querySelector('#btn-shelf-prev')?.addEventListener('click', () => {
      this.foley.playHoverBrush();
      this.shelfScene.stepComposer(-1);
    });
    this.uiRoot.querySelector('#btn-shelf-next')?.addEventListener('click', () => {
      this.foley.playHoverBrush();
      this.shelfScene.stepComposer(1);
    });

    // Search
    this.uiRoot.querySelector('#btn-search')?.addEventListener('click', () => this.openSearchModal());

    // Language toggle
    this.uiRoot.querySelector('#btn-lang')?.addEventListener('click', () => {
      this.lang = this.lang === 0 ? 1 : 0;
      saveStored('en', this.lang);
      const keepId = this.focusedComposer?.id;
      this.renderChrome();
      this.buildChronoRuler();
      this.shelfScene.refreshComposers(this.composers, this.lang, keepId);
    });

    // Settings popover
    const settingsBtn = this.uiRoot.querySelector('#btn-settings')!;
    settingsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.settingsPopEl.hidden = !this.settingsPopEl.hidden;
    });
    document.addEventListener('click', (e) => {
      if (!this.settingsPopEl.hidden && !(e.target as HTMLElement).closest('.settings-popover-wrap')) {
        this.settingsPopEl.hidden = true;
      }
    });

    this.uiRoot.querySelectorAll<HTMLButtonElement>('#quality-pills button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = btn.dataset.q as QualityPreset;
        this.quality = q;
        saveStored('quality', q);
        this.shelfScene.setQuality(q);
        this.uiRoot
          .querySelectorAll('#quality-pills button')
          .forEach((b) => b.classList.toggle('is-active', b === btn));
      });
    });

    this.uiRoot.querySelector('#btn-cycles')?.addEventListener('click', async () => {
      const active = await this.shelfScene.toggleCyclesMode();
      this.cyclesActive = active;
      const btn = this.uiRoot.querySelector('#btn-cycles')!;
      btn.classList.toggle('is-active', active);
      btn.textContent = active ? this.say('已开启', 'Active') : this.say('开启', 'Enable');
    });

    this.uiRoot.querySelector('#btn-foley')?.addEventListener('click', () => {
      this.foley.muted = !this.foley.muted;
      const btn = this.uiRoot.querySelector('#btn-foley')!;
      btn.classList.toggle('is-active', !this.foley.muted);
      btn.textContent = !this.foley.muted ? this.say('开启', 'On') : this.say('静音', 'Off');
    });

    // Discreet Owner Curator Key Button
    this.keyBtnEl.addEventListener('click', () => this.triggerCuratorAuth());

    // Reader Back Button
    this.uiRoot.querySelector('#btn-reader-close')?.addEventListener('click', () => {
      void this.closeReader();
    });

    // Archive Modal Backdrop Close
    this.archiveModalEl.addEventListener('click', (e) => {
      if (e.target === this.archiveModalEl) {
        this.closeArchiveModal();
      }
    });
  }

  private triggerCuratorAuth(): void {
    openCuratorAuthModal(this.curatorAuth, this.lang, (next) => {
      this.curatorAuth = next;
      this.keyBtnEl.classList.toggle('is-active', next.enabled);
      this.activeRail?.setCuratorEnabled(next.enabled);
      this.showToast(
        next.enabled
          ? this.say('仓库策展模式已开启', 'Curator mode enabled')
          : this.say('已退出策展模式', 'Signed out of curator mode')
      );
    });
  }

  private updateCyclesChip(active: boolean, spp: number, label: string): void {
    this.cyclesActive = active;
    if (!active) {
      this.cyclesChipEl.hidden = true;
      return;
    }
    this.cyclesChipEl.hidden = false;
    this.cyclesChipEl.textContent = label || `CYCLES PT · ${spp} SPP`;
  }

  private buildChronoRuler(): void {
    const track = this.chronoTrackEl;
    track.querySelectorAll('.chrono-tick, .chrono-tick-year').forEach((n) => n.remove());

    const n = this.composers.length;
    if (!n) return;

    const majorIndices = new Set<number>([0, n - 1]);
    let prevEra = -1;
    this.composers.forEach((c, idx) => {
      if (c.era !== prevEra) {
        majorIndices.add(idx);
        prevEra = c.era;
      }
    });

    this.composers.forEach((comp, idx) => {
      const pct = n > 1 ? (idx / (n - 1)) * 100 : 50;
      const tick = document.createElement('span');
      tick.className = `chrono-tick ${majorIndices.has(idx) ? 'is-major' : ''}`;
      tick.dataset.index = String(idx);
      tick.style.left = `${pct.toFixed(3)}%`;
      track.appendChild(tick);

      if (majorIndices.has(idx) && idx > 0 && idx < n - 1) {
        const lbl = document.createElement('span');
        lbl.className = 'chrono-tick-year';
        lbl.textContent = String(comp.birthYear);
        lbl.style.left = `${pct.toFixed(3)}%`;
        track.appendChild(lbl);
      }
    });

    const scrubFromClientX = (clientX: number) => {
      const rect = track.getBoundingClientRect();
      if (!rect.width) return;
      const u = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const idx = Math.round(u * (this.composers.length - 1));
      this.shelfScene.scrollToComposerIndex(idx);
    };

    track.onpointerdown = (e) => {
      this.rulerScrubbing = true;
      track.setPointerCapture(e.pointerId);
      scrubFromClientX(e.clientX);
    };
    track.onpointermove = (e) => {
      if (!this.rulerScrubbing) return;
      scrubFromClientX(e.clientX);
    };
    const endScrub = () => {
      this.rulerScrubbing = false;
    };
    track.onpointerup = endScrub;
    track.onpointercancel = endScrub;
  }

  private handleFocusComposer(composer: ComposerProfile, index: number, total: number): void {
    this.focusedComposer = composer;
    this.focusedIndex = index;

    const eraLabel = ERAS[composer.era]?.[this.lang] || '';
    const countLabel =
      this.lang === 1
        ? `${composer.scores.length} ${composer.scores.length === 1 ? 'Score' : 'Scores'}`
        : `${composer.scores.length} 份谱例`;
    const firstScoreTitle = composer.scores[0]?.title[this.lang] || composer.scores[0]?.title[0] || '';

    this.focusCardEl.innerHTML = `
      <div class="focus-eyebrow">
        <span>${String(index + 1).padStart(2, '0')} — ${String(total).padStart(2, '0')}</span>
        <span>${escapeHtml(composer.lifespanLabel)}</span>
      </div>
      <h2 class="focus-name">${escapeHtml(composer.name[this.lang] || composer.name[0])}</h2>
      <div class="focus-sub" title="${escapeHtml(firstScoreTitle)}">
        ${escapeHtml(eraLabel)}${firstScoreTitle ? `  ·  ${escapeHtml(firstScoreTitle)}` : ''}
      </div>
      <div class="focus-cta-row">
        <button type="button" class="focus-open-btn" id="btn-focus-open">
          ${this.say('打开典籍', 'Open Volume')} <span>↗</span>
        </button>
        <span class="focus-score-badge">${escapeHtml(countLabel)}</span>
      </div>
    `;

    this.focusCardEl.querySelector('#btn-focus-open')?.addEventListener('click', () => {
      void this.openComposerBook(composer);
    });

    // Update bottom chronological ruler needle & active tick
    const pct = total > 1 ? (index / (total - 1)) * 100 : 50;
    this.chronoNeedleEl.style.left = `${pct.toFixed(3)}%`;
    this.chronoTrackEl.querySelectorAll<HTMLElement>('.chrono-tick').forEach((t) => {
      t.classList.toggle('is-active', Number(t.dataset.index) === index);
    });
  }

  // -------------------------------------------------------------------------
  // SEAMLESS OPEN-BOOK COMPOSER READER + AMBIENT MACOS DOCK RAIL
  // -------------------------------------------------------------------------
  private async openComposerBook(composer: ComposerProfile, initialScoreId?: string): Promise<void> {
    if (this.readerBusy) return;
    const seq = ++this.openSeq;
    this.readerBusy = true;

    try {
      this.stopReadingAudio();
      this.closeArchiveModal();
      this.shelfScene.scrollToComposerId(composer.id);

      const score =
        (initialScoreId && composer.scores.find((s) => s.id === initialScoreId)) ||
        composer.scores[0];
      if (!score) {
        this.readerBusy = false;
        return;
      }

      const spec = computeComposerBookSpec(composer);
      const launchPose = this.shelfScene.getBookLaunchPose(composer.id);
      const pbr = this.shelfScene.getPbr();

      this.readingComposer = composer;
      this.readingScore = score;
      this.readingLesson = null;

      this.activeRail?.dispose();
      this.activeRail = null;
      this.activeReader?.dispose();
      this.activeReader = null;

      document.body.classList.add('is-reading');
      this.readerOverlayEl.classList.add('is-open');
      this.shelfScene.setReadingPaused(true);

      const reader = await mountComposerBookReader(
        this.readerStageEl,
        composer,
        score,
        spec,
        pbr,
        this.lang,
        {
          onPageChange: (detail, bundle) => this.handleReaderPageChange(detail, bundle),
          onTurnStart: () => this.foley.playPageTurn(),
          onClickOutside: () => void this.closeReader(),
          onBackdropTarget: (blurred) => {
            this.readerBackdropEl.classList.toggle('is-blurred', blurred);
          },
          onHotspotClick: (hs) => this.handleHotspotClick(hs),
        },
        {
          launchPose,
          startClosed: true,
          openOffsetX: -0.048,
        }
      );

      if (seq !== this.openSeq) {
        reader.dispose();
        return;
      }

      this.activeReader = reader;
      this.readingBundle = reader.bundle;
      this.shelfScene.setBookHidden(composer.id);
      this.foley.playBookOpen();

      // Mount Borderless Auto-Collapsing Right-Edge macOS Dock Rail + Bottom 20% Download Bar!
      this.activeRail = new AmbientScoreRailController({
        hostEl: this.readerOverlayEl,
        composer,
        activeScoreId: score.id,
        lang: this.lang,
        viewMode: this.scoreListView,
        curatorEnabled: this.curatorAuth.enabled,
        audioPlaying: false,
        callbacks: {
          onSelectScore: (nextScore) => void this.switchScoreInsideOpenBook(nextScore),
          onViewModeChange: (mode) => {
            this.scoreListView = mode;
            saveStored('scoreView', mode);
          },
          onDownloadScore: (s) => this.downloadScoreAsset(s),
          onInspectZoom: (s) => this.openScoreZoomInspector(s),
          onToggleAudio: (s) => this.toggleScoreAudio(s),
          onOpenUpload: () => this.openCuratorUploadForCurrentComposer(),
          onReorderScores: (orderedIds) => void this.persistScoreReorder(composer, orderedIds),
        },
      });

      await reader.flyFromShelfAndOpen();
    } catch (err) {
      console.error('[Reader] Failed to open composer book:', err);
      this.showToast(this.say('打开典籍失败，请重试', 'Failed to open book'));
      await this.closeReader();
    } finally {
      this.readerBusy = false;
    }
  }

  private async switchScoreInsideOpenBook(nextScore: ScoreAssetItem): Promise<void> {
    if (!this.activeReader || !this.readingComposer) return;
    this.stopReadingAudio();
    this.readingScore = nextScore;
    this.foley.playPageTurn();

    const spec = computeComposerBookSpec(this.readingComposer);
    const pbr = this.shelfScene.getPbr();
    const nextBundle = await renderComposerScoreBundle(
      this.readingComposer,
      nextScore,
      spec,
      pbr,
      this.lang
    );

    if (!this.activeReader || this.readingScore?.id !== nextScore.id) return;
    this.readingBundle = nextBundle;
    this.activeReader.replaceBundle(nextBundle, 1);
    this.activeRail?.setAudioPlaying(false);
  }

  private async openLessonBook(lesson: LessonRecord, weeklyIssue: WeeklyIssue | null = null): Promise<void> {
    if (this.readerBusy) return;
    const seq = ++this.openSeq;
    this.readerBusy = true;

    try {
      this.stopReadingAudio();
      this.closeArchiveModal();
      this.activeRail?.dispose();
      this.activeRail = null;
      this.activeReader?.dispose();
      this.activeReader = null;

      this.readingComposer = null;
      this.readingScore = null;
      this.readingLesson = lesson;

      const spec = buildLessonSpec(lesson);
      const pbr = this.shelfScene.getPbr();

      document.body.classList.add('is-reading');
      this.readerOverlayEl.classList.add('is-open');
      this.shelfScene.setReadingPaused(true);

      const reader = await mountFloatingLeafReader(
        this.readerStageEl,
        lesson,
        spec,
        pbr,
        this.lang,
        weeklyIssue,
        {
          onPageChange: (detail, bundle) => this.handleReaderPageChange(detail, bundle),
          onTurnStart: () => this.foley.playPageTurn(),
          onClickOutside: () => void this.closeReader(),
          onBackdropTarget: (blurred) => {
            this.readerBackdropEl.classList.toggle('is-blurred', blurred);
          },
          onHotspotClick: (hs) => this.handleHotspotClick(hs),
        },
        {
          launchPose: null,
          startClosed: true,
          openOffsetX: 0,
        }
      );

      if (seq !== this.openSeq) {
        reader.dispose();
        return;
      }

      this.activeReader = reader;
      this.readingBundle = reader.bundle;
      this.foley.playBookOpen();
      await reader.flyFromShelfAndOpen();
    } finally {
      this.readerBusy = false;
    }
  }

  private async closeReader(): Promise<void> {
    if (!this.activeReader || this.readerBusy) return;
    this.readerBusy = true;
    this.stopReadingAudio();

    // Hide right rail & bottom bar cleanly before closing flight begins!
    this.activeRail?.dispose();
    this.activeRail = null;

    const reader = this.activeReader;
    const composerId = this.readingComposer?.id ?? null;

    try {
      this.foley.playBookClose();
      await reader.closeAndFlyBackToShelf();
    } finally {
      reader.dispose();
      this.activeReader = null;
      this.readingBundle = null;
      this.readingComposer = null;
      this.readingScore = null;
      this.readingLesson = null;

      this.readerBackdropEl.classList.remove('is-blurred');
      this.readerOverlayEl.classList.remove('is-open');
      document.body.classList.remove('is-reading');

      if (composerId) this.shelfScene.setBookHidden(null);
      this.shelfScene.setReadingPaused(false);
      this.readerBusy = false;
    }
  }

  private handleReaderPageChange(detail: PageChangeDetail, bundle: RenderedPageBundle): void {
    this.readingBundle = bundle;
    const pages = detail.visiblePages
      .map((p) => String(p + 1).padStart(2, '0'))
      .join('–');
    this.readerSpreadChipEl.textContent = `${pages} / ${String(detail.pageCount).padStart(2, '0')}`;
  }

  private handleHotspotClick(hs: PageHotspot): void {
    if (hs.kind === 'audio') {
      if (this.readingScore) {
        this.toggleScoreAudio(this.readingScore);
      }
      return;
    }
    if (hs.kind === 'link' && hs.url) {
      window.open(hs.url, '_blank', 'noopener,noreferrer');
      return;
    }
    if (hs.kind === 'download-pptx' && this.readingLesson) {
      void exportLessonPptx(this.readingLesson, this.lang);
      this.showToast(this.say('正在导出 PPTX 讲义…', 'Exporting PPTX slides…'));
      return;
    }
    if (hs.kind === 'related-book' && hs.bookId) {
      // Find which composer owns this related work and jump seamlessly!
      const targetComposer = this.composers.find((c) =>
        c.scores.some((s) => s.legacyBook?.id === hs.bookId || s.id === hs.bookId)
      );
      if (targetComposer) {
        const targetScore = targetComposer.scores.find(
          (s) => s.legacyBook?.id === hs.bookId || s.id === hs.bookId
        );
        if (targetComposer.id === this.readingComposer?.id && targetScore) {
          this.activeRail?.setActiveScore(targetScore.id);
          void this.switchScoreInsideOpenBook(targetScore);
        } else {
          void this.closeReader().then(() => this.openComposerBook(targetComposer, targetScore?.id));
        }
      }
    }
  }

  private toggleScoreAudio(score: ScoreAssetItem): void {
    const audioUrl = score.audioUrl || (score.legacyBook ? getAudioUrl(score.legacyBook.id) : null);
    if (!audioUrl) return;

    if (this.readingAudio && !this.readingAudio.paused) {
      this.stopReadingAudio();
      return;
    }

    this.stopReadingAudio();
    const audio = new Audio(audioUrl);
    this.readingAudio = audio;

    const paintPlaying = (playing: boolean) => {
      this.activeRail?.setAudioPlaying(playing);
      const updatedPage = this.readingBundle?.repaintAudioState?.(playing);
      if (typeof updatedPage === 'number' && this.activeReader) {
        this.activeReader.refreshPageTexture(updatedPage);
      }
    };

    audio.addEventListener('ended', () => {
      this.readingAudio = null;
      paintPlaying(false);
    });
    audio.addEventListener('error', () => {
      this.readingAudio = null;
      paintPlaying(false);
    });

    paintPlaying(true);
    void audio.play().catch(() => {
      this.readingAudio = null;
      paintPlaying(false);
    });
  }

  private stopReadingAudio(): void {
    if (this.readingAudio) {
      this.readingAudio.pause();
      this.readingAudio.currentTime = 0;
      this.readingAudio = null;
    }
    this.activeRail?.setAudioPlaying(false);
    const updatedPage = this.readingBundle?.repaintAudioState?.(false);
    if (typeof updatedPage === 'number' && this.activeReader) {
      this.activeReader.refreshPageTexture(updatedPage);
    }
  }

  private downloadScoreAsset(score: ScoreAssetItem): void {
    const cleanTitle = (score.title[this.lang] || score.title[0] || score.id).replace(
      /[\\/:*?"<>|]/g,
      '_'
    );

    if (score.fileUrl) {
      const a = document.createElement('a');
      a.href = score.fileUrl;
      const extMatch = score.fileUrl.match(/\.([a-z0-9]+)(?:\?|$)/i);
      const ext = extMatch ? extMatch[1] : score.format === 'pdf' ? 'pdf' : 'png';
      a.download = `${cleanTitle}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      this.showToast(this.say(`开始下载：${cleanTitle}`, `Downloading ${cleanTitle}`));
      return;
    }

    // Legacy SVG / archival work without standalone fileUrl -> export crisp high-res PNG score sheet!
    const bundle = this.readingBundle;
    const targetCanvas = bundle?.canvases[2] ?? bundle?.canvases[1] ?? bundle?.canvases[0];
    if (targetCanvas) {
      const a = document.createElement('a');
      a.href = targetCanvas.toDataURL('image/png');
      a.download = `${cleanTitle}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      this.showToast(this.say(`已导出高清谱例页：${cleanTitle}.png`, `Exported ${cleanTitle}.png`));
    }
  }

  private openScoreZoomInspector(score: ScoreAssetItem): void {
    if (!this.activeRail) return;
    const title = score.title[this.lang] || score.title[0];
    if (score.format === 'image' && score.fileUrl) {
      this.activeRail.openZoomLightbox(score.fileUrl, title);
      return;
    }
    // For PDF / SVG scores, zoom the rendered crisp archival page canvas directly!
    const bundle = this.readingBundle;
    const canvas =
      score.format === 'svg'
        ? bundle?.canvases[2] ?? bundle?.canvases[1]
        : bundle?.canvases[1] ?? bundle?.canvases[0];
    if (canvas) {
      this.activeRail.openZoomLightbox(canvas.toDataURL('image/png'), title);
    }
  }

  // -------------------------------------------------------------------------
  // OWNER CURATOR UPLOAD & REORDER PERSISTENCE
  // -------------------------------------------------------------------------
  private openCuratorUploadForCurrentComposer(): void {
    if (!this.curatorAuth.enabled || !this.readingComposer) return;
    const composer = this.readingComposer;

    openScoreUploadModal(composer, this.lang, async (form: ScoreUploadFormResult) => {
      const slug = `${composer.id}-${Date.now().toString(36)}`;
      const ext = form.file.name.split('.').pop()?.toLowerCase() || (form.format === 'pdf' ? 'pdf' : 'jpg');
      const fileRel = `scores/${composer.id}/${slug}.${ext}`;
      const uploads: CuratorFileUpload[] = [
        {
          relativePath: fileRel,
          base64: await fileToBase64(form.file),
        },
      ];

      let coverRel: string | undefined;
      if (form.coverDataUrl) {
        coverRel = `scores/${composer.id}/${slug}-cover.webp`;
        uploads.push({
          relativePath: coverRel,
          base64: dataUrlToBase64(form.coverDataUrl),
        });
      }

      const newScoreItem: Omit<ScoreAssetItem, 'legacyBook'> = {
        id: slug,
        composerId: composer.id,
        order: 0,
        title: [form.titleCn, form.titleEn || form.titleCn],
        subtitle: form.subtitleCn ? [form.subtitleCn, form.subtitleEn || form.subtitleCn] : undefined,
        yearLabel: form.yearLabel ? [form.yearLabel, form.yearLabel] : undefined,
        format: form.format,
        fileUrl: fileRel,
        coverUrl: coverRel || (form.format === 'image' ? fileRel : undefined),
        tags: form.tags.length ? form.tags : undefined,
        analysisText: form.analysisCn ? [form.analysisCn, form.analysisCn] : undefined,
        isUploaded: true,
        createdAt: new Date().toISOString().slice(0, 10),
      };

      const prevManifest = getCachedManifest();
      const nextExtra = [newScoreItem, ...prevManifest.extraScores];
      const existingOrder = composer.scores.map((s) => s.id);
      const nextManifest = {
        ...prevManifest,
        extraScores: nextExtra,
        scoreOrderOverrides: {
          ...(prevManifest.scoreOrderOverrides ?? {}),
          [composer.id]: [slug, ...existingOrder],
        },
      };

      const res = await publishCuratorChanges(
        this.curatorAuth,
        nextManifest,
        uploads,
        `chore(scores): add ${form.titleEn || form.titleCn} for ${composer.shortName[1]}`
      );

      setCachedManifest(nextManifest);
      this.composers = buildComposerCatalog(nextManifest);
      const refreshedComposer = this.composers.find((c) => c.id === composer.id)!;
      this.readingComposer = refreshedComposer;

      // Refresh 3D shelf book thickness dynamically & update open right rail + book!
      this.shelfScene.refreshComposers(this.composers, this.lang, refreshedComposer.id);
      this.shelfScene.setBookHidden(refreshedComposer.id);

      const createdScore = refreshedComposer.scores.find((s) => s.id === slug) ?? refreshedComposer.scores[0];
      if (createdScore) {
        this.activeRail?.updateComposer(refreshedComposer, createdScore.id);
        await this.switchScoreInsideOpenBook(createdScore);
      }

      this.showToast(res.message);
    });
  }

  private async persistScoreReorder(composer: ComposerProfile, orderedIds: string[]): Promise<void> {
    if (!this.curatorAuth.enabled) return;
    try {
      const prevManifest = getCachedManifest();
      const nextManifest = {
        ...prevManifest,
        scoreOrderOverrides: {
          ...(prevManifest.scoreOrderOverrides ?? {}),
          [composer.id]: orderedIds,
        },
      };
      const res = await publishCuratorChanges(
        this.curatorAuth,
        nextManifest,
        [],
        `chore(scores): reorder scores for ${composer.shortName[1]}`
      );
      setCachedManifest(nextManifest);
      this.composers = buildComposerCatalog(nextManifest);
      this.showToast(res.message);
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err));
    }
  }

  // -------------------------------------------------------------------------
  // BG3 MINIMALIST SEARCH, HISTORY PPT (38 LESSONS) & WEEKLY OVERLAYS
  // -------------------------------------------------------------------------
  private closeArchiveModal(): void {
    this.archiveModalEl.hidden = true;
    this.archiveModalEl.innerHTML = '';
    if (this.section !== 'scores') {
      this.section = 'scores';
      this.uiRoot
        .querySelectorAll('.mast-tab')
        .forEach((b) => b.classList.toggle('is-active', (b as HTMLElement).dataset.section === 'scores'));
    }
  }

  private openSearchModal(): void {
    this.archiveModalEl.hidden = false;
    this.archiveModalEl.innerHTML = `
      <div class="bg3-modal-card bg3-modal-wide" role="dialog" aria-modal="true">
        <div class="bg3-modal-head">
          <div>
            <div class="bg3-modal-eyebrow">${this.say('全馆检索', 'ARCHIVE SEARCH')}</div>
            <h3>${this.say('检索 69 位作曲家与谱例分析', 'Search 69 Composers & Scores')}</h3>
          </div>
          <button type="button" class="bg3-modal-close" data-close>✕</button>
        </div>
        <div class="bg3-modal-body">
          <input type="text" class="bg3-search-input" id="global-search-input" placeholder="${this.say('输入作曲家姓名、作品号、Op. 27、巴赫、韦伯恩…', 'Type composer, opus, Webern, Bach, BWV…')}" autofocus />
          <div class="bg3-list-grid" id="global-search-results"></div>
        </div>
      </div>
    `;

    this.archiveModalEl.querySelector('[data-close]')?.addEventListener('click', () => this.closeArchiveModal());
    const input = this.archiveModalEl.querySelector<HTMLInputElement>('#global-search-input')!;
    const resultsEl = this.archiveModalEl.querySelector<HTMLElement>('#global-search-results')!;

    const renderResults = (query: string) => {
      const q = query.trim().toLowerCase();
      const matchedComposers = this.composers.filter((c) => {
        if (!q) return true;
        return (
          c.name[0].toLowerCase().includes(q) ||
          c.name[1].toLowerCase().includes(q) ||
          c.lifespanLabel.includes(q) ||
          c.scores.some(
            (s) =>
              s.title[0].toLowerCase().includes(q) ||
              s.title[1].toLowerCase().includes(q) ||
              (s.tags || []).some((t) => t.toLowerCase().includes(q))
          )
        );
      });

      resultsEl.innerHTML = matchedComposers
        .slice(0, 24)
        .map((c) => {
          const era = ERAS[c.era]?.[this.lang] || '';
          const firstScore = c.scores[0]?.title[this.lang] || '';
          return `
            <button type="button" class="bg3-list-card" data-cid="${escapeHtml(c.id)}">
              <div class="bg3-list-card-meta">${escapeHtml(c.lifespanLabel)}  ·  ${escapeHtml(era)}  ·  ${c.scores.length}</div>
              <div class="bg3-list-card-title">${escapeHtml(c.name[this.lang] || c.name[0])}</div>
              <div class="bg3-list-card-sub">${escapeHtml(firstScore)}</div>
            </button>
          `;
        })
        .join('');

      resultsEl.querySelectorAll<HTMLButtonElement>('[data-cid]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const comp = this.composers.find((c) => c.id === btn.dataset.cid);
          if (!comp) return;
          this.closeArchiveModal();
          this.shelfScene.scrollToComposerId(comp.id);
        });
      });
    };

    input.addEventListener('input', () => renderResults(input.value));
    renderResults('');
    setTimeout(() => input.focus(), 40);
  }

  private openHistoryLecturesModal(): void {
    let activeEra = -1;
    this.archiveModalEl.hidden = false;

    const render = () => {
      const filtered = activeEra < 0 ? lessons : lessons.filter((l) => l.era === activeEra);
      this.archiveModalEl.innerHTML = `
        <div class="bg3-modal-card bg3-modal-xl" role="dialog" aria-modal="true">
          <div class="bg3-modal-head">
            <div>
              <div class="bg3-modal-eyebrow">${this.say('西方音乐史讲义 · 38 讲', 'MUSIC HISTORY LECTURES · 38 VOLUMES')}</div>
              <h3>${this.say('历史 PPT 典藏', 'Historical Lectures & PPTX')}</h3>
            </div>
            <button type="button" class="bg3-modal-close" data-close>✕</button>
          </div>
          <div class="bg3-modal-body">
            <div class="bg3-era-pills">
              <button type="button" class="bg3-era-pill ${activeEra < 0 ? 'is-active' : ''}" data-era="-1">${this.say('全部时期', 'All Eras')}</button>
              ${ERAS.map(
                (e, i) =>
                  `<button type="button" class="bg3-era-pill ${activeEra === i ? 'is-active' : ''}" data-era="${i}">${escapeHtml(e[this.lang])}</button>`
              ).join('')}
            </div>
            <div class="bg3-list-grid">
              ${filtered
                .map(
                  (les) => `
                  <button type="button" class="bg3-list-card" data-lid="${escapeHtml(les.id)}">
                    <div class="bg3-list-card-meta">NO.${escapeHtml(les.id)}  ·  ${escapeHtml(ERAS[les.era][this.lang])}</div>
                    <div class="bg3-list-card-title">${escapeHtml(les.title[this.lang] || les.title[0])}</div>
                    <div class="bg3-list-card-sub">${les.slides.length} ${this.say('页讲义 · 支持导出 PPTX', 'slides · PPTX export')}</div>
                  </button>
                `
                )
                .join('')}
            </div>
          </div>
        </div>
      `;

      this.archiveModalEl.querySelector('[data-close]')?.addEventListener('click', () => this.closeArchiveModal());
      this.archiveModalEl.querySelectorAll<HTMLButtonElement>('[data-era]').forEach((b) => {
        b.addEventListener('click', () => {
          activeEra = Number(b.dataset.era);
          render();
        });
      });
      this.archiveModalEl.querySelectorAll<HTMLButtonElement>('[data-lid]').forEach((b) => {
        b.addEventListener('click', () => {
          const les = lessons.find((l) => l.id === b.dataset.lid);
          if (les) void this.openLessonBook(les);
        });
      });
    };

    render();
  }

  private openWeeklyArchiveModal(): void {
    this.archiveModalEl.hidden = false;
    this.archiveModalEl.innerHTML = `
      <div class="bg3-modal-card bg3-modal-xl" role="dialog" aria-modal="true">
        <div class="bg3-modal-head">
          <div>
            <div class="bg3-modal-eyebrow">${this.say('树懒精选 · 每周精读专题', 'CURATED WEEKLY READING')}</div>
            <h3>${this.say('每周研读', 'Weekly Reading Editions')}</h3>
          </div>
          <button type="button" class="bg3-modal-close" data-close>✕</button>
        </div>
        <div class="bg3-modal-body">
          <div class="bg3-list-grid">
            ${weeklyIssues
              .map(
                (w, idx) => `
                <button type="button" class="bg3-list-card" data-widx="${idx}">
                  <div class="bg3-list-card-meta">ISSUE #${String(idx + 1).padStart(2, '0')}  ·  ${w.isLesson ? 'PPT' : 'SCORE'}</div>
                  <div class="bg3-list-card-title">${escapeHtml(w.title[this.lang] || w.title[0])}</div>
                  <div class="bg3-list-card-sub">${escapeHtml(w.sub[this.lang] || w.sub[0] || '')}</div>
                </button>
              `
              )
              .join('')}
          </div>
        </div>
      </div>
    `;

    this.archiveModalEl.querySelector('[data-close]')?.addEventListener('click', () => this.closeArchiveModal());
    this.archiveModalEl.querySelectorAll<HTMLButtonElement>('[data-widx]').forEach((b) => {
      b.addEventListener('click', () => {
        const w = weeklyIssues[Number(b.dataset.widx)];
        if (!w) return;
        if (w.isLesson) {
          void this.openLessonBook(w.item as LessonRecord, w);
        } else {
          const bookId = w.item.id;
          const comp = this.composers.find((c) => c.scores.some((s) => s.legacyBook?.id === bookId));
          if (comp) {
            const sc = comp.scores.find((s) => s.legacyBook?.id === bookId);
            void this.openComposerBook(comp, sc?.id);
          }
        }
      });
    });
  }

  private bindGlobalShortcuts(): void {
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        this.triggerCuratorAuth();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (this.archiveModalEl.hidden) this.openSearchModal();
        else this.closeArchiveModal();
        return;
      }

      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if (e.key === 'Escape') {
        if (document.getElementById('sloth-upload-modal')) {
          document.getElementById('sloth-upload-modal')?.remove();
          return;
        }
        if (document.getElementById('sloth-curator-modal')) {
          document.getElementById('sloth-curator-modal')?.remove();
          return;
        }
        if (!this.archiveModalEl.hidden) {
          this.closeArchiveModal();
          return;
        }
        if (this.activeReader) {
          void this.closeReader();
        }
        return;
      }

      if (this.activeReader) {
        if (e.key === 'ArrowRight' || e.key === 'PageDown') {
          e.preventDefault();
          this.activeReader.next();
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          this.activeReader.prev();
        }
        return;
      }

      if (!this.archiveModalEl.hidden) return;

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.shelfScene.stepComposer(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.shelfScene.stepComposer(-1);
      } else if (e.key === 'Enter' && this.focusedComposer) {
        e.preventDefault();
        void this.openComposerBook(this.focusedComposer);
      }
    });
  }
}
