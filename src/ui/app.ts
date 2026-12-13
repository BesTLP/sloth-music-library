import type { PageChangeDetail } from 'leafthrough';
import { LibraryFoley } from '../audio/foley';
import {
  openCreateComposerModal,
  openCuratorAuthModal,
  openScoreUploadModal,
  type CreateComposerFormResult,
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
  getCachedManifest,
  loadScoresManifest,
  setCachedManifest,
} from '../data/composers';
import {
  catalog,
  ERAS,
  ERA_SPANS,
  favKey,
  getArtUrl,
  getAudioUrl,
  isLesson,
  lessonById,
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
import { renderBookPages, type PageHotspot, type RenderedPageBundle } from '../reader/pageCanvasRenderer';
import { LibraryScene, type RingEntry } from '../scene/libraryScene';
import { renderComposerScoreBundle } from '../scores/scoreRendererRegistry';
import type {
  ComposerProfile,
  CuratorAuthState,
  CustomComposerRecord,
  LessonRecord,
  QualityPreset,
  ScoreAssetItem,
  SectionMode,
  WeeklyIssue,
} from '../types';

const ICONS = {
  search: `<svg viewBox="0 0 24 24"><circle cx="10" cy="10" r="6.8"/><path d="m15 15 6 6"/></svg>`,
  saved: `<svg viewBox="0 0 24 24"><path d="M6 4Q6 3 7 3h10q1 0 1 1v17l-6-4.5L6 21z"/></svg>`,
  close: `<svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5 5 19"/></svg>`,
  prev: `<svg viewBox="0 0 24 24"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>`,
  next: `<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`,
  play: `<svg viewBox="0 0 24 24"><path d="m7 4 13 8-13 8Z" fill="currentColor" stroke="none"/></svg>`,
  pause: `<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14" stroke-width="3.2"/></svg>`,
  sparkle: `<svg viewBox="0 0 24 24"><path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4Z"/></svg>`,
  soundOn: `<svg viewBox="0 0 24 24"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>`,
  soundOff: `<svg viewBox="0 0 24 24"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M22 9l-6 6M16 9l6 6"/></svg>`,
  download: `<svg viewBox="0 0 24 24"><path d="M12 3v13m-6-6 6 6 6-6M4 19v2h16v-2"/></svg>`,
  text: `<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10"/></svg>`,
  key: `<svg viewBox="0 0 24 24"><circle cx="8" cy="15" r="4"/><path d="m11 12 8-8m-3 3 2.5 2.5m-5-0.5 2 2"/></svg>`,
  plus: `<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>`,
};

function isComposerEntry(item: RingEntry): item is ComposerProfile {
  return 'scores' in item;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const formatTime = (sec: number) => `0:${String(Math.floor(sec || 0)).padStart(2, '0')}`;

export class SlothLibraryApp {
  private uiRoot: HTMLElement;
  private scene3d: LibraryScene;
  private foley = new LibraryFoley();

  private lang: 0 | 1 = Number(loadStored('en', 0)) === 1 ? 1 : 0;
  private section: SectionMode = 'scores';
  private quality: QualityPreset = loadStored<QualityPreset>('quality', 'high');
  private favorites = new Set<string>(loadStored<string[]>('saves', []));
  private curatorAuth: CuratorAuthState = loadSavedCuratorAuth();

  private composers: ComposerProfile[] = [];
  private activeEraFocus: number | null = null;
  private chosenId = 'bach';

  // Active 3D Book Reader state
  private activeReader: ActiveLeafReader | null = null;
  private activeRail: AmbientScoreRailController | null = null;
  private readingComposer: ComposerProfile | null = null;
  private readingScore: ScoreAssetItem | null = null;
  private readingLesson: LessonRecord | null = null;
  private readingBundle: RenderedPageBundle | null = null;
  private readingDetail: PageChangeDetail | null = null;
  private readingAudio: HTMLAudioElement | null = null;
  private readerBusy = false;
  private openSeq = 0;
  private plainDrawerOpen = false;
  private finderOpen = false;
  private finderSavedOnly = false;
  private scrubbing = false;
  private toastTimer = 0;

  // Cached DOM references
  private mastEl!: HTMLElement;
  private noteEl!: HTMLElement;
  private timelineEl!: HTMLElement;
  private railTrackEl!: HTMLElement;
  private railPinEl!: HTMLElement;
  private readerHudEl!: HTMLElement;
  private readerBackdropEl!: HTMLElement;
  private readerBookStageEl!: HTMLElement;
  private readerDockEl!: HTMLElement;
  private readerTitleEl!: HTMLElement;
  private readerHintEl!: HTMLElement;
  private readerFavBtn!: HTMLButtonElement;
  private readerUploadBtn!: HTMLButtonElement;
  private plainDrawerEl!: HTMLElement;
  private weeklyOverlayEl!: HTMLElement;
  private finderModalEl!: HTMLElement;
  private cyclesBadgeEl!: HTMLElement;
  private cyclesBtnEl!: HTMLButtonElement;
  private carouselArrowsEl!: HTMLElement;
  private toastEl!: HTMLElement;

  constructor(stageEl: HTMLElement, uiRoot: HTMLElement) {
    this.uiRoot = uiRoot;

    this.scene3d = new LibraryScene(stageEl, {
      onHoverEntry: (item, x, y) => this.handleHoverEntry(item, x, y),
      onSelectEntry: (item) => this.handleSelectEntry(item),
      onBookHoverSound: () => this.foley.playHoverBrush(),
      onBookCloseSound: () => this.foley.playBookClose(),
      onCyclesSample: (active, spp, label) => this.updateCyclesBadge(active, spp, label),
      onFocusEntry: (item, index, total) => this.handleFocusRingEntry(item, index, total),
      onZoomChange: (zoom) => this.updateZoomLabel(zoom),
    });
  }

  private say(cn: string, en: string): string {
    return this.lang === 1 ? en : cn;
  }

  public async mount(): Promise<void> {
    const loaderEl = document.getElementById('loader')!;
    const loaderText = document.getElementById('loader-text')!;
    const loaderFill = document.getElementById('loader-fill') as HTMLElement;

    loaderText.textContent = this.say('正在加载作曲家谱例清单…', 'Loading composer archive…');
    loaderFill.style.width = '12%';

    const manifest = await loadScoresManifest();
    this.composers = buildComposerCatalog(manifest);

    this.renderChrome();

    const hashId = window.location.hash.replace(/^#/, '').trim();
    const initId = this.composers.some((c) => c.id === hashId) ? hashId : 'bach';
    this.chosenId = initId;

    await this.scene3d.init(
      this.composers,
      this.favorites,
      this.lang,
      this.quality,
      initId,
      (pct, msg) => {
        loaderFill.style.width = `${Math.max(14, pct)}%`;
        loaderText.textContent = msg;
      }
    );

    this.bindGlobalShortcuts();
    (window as unknown as { __SLOTH_LOAD_MS?: number }).__SLOTH_LOAD_MS = Math.round(performance.now());
    requestAnimationFrame(() => loaderEl.classList.add('done'));
  }

  private showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('is-shown');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('is-shown'), 3000);
  }

  private renderChrome(): void {
    document.documentElement.lang = this.lang === 1 ? 'en' : 'zh-CN';
    document.title = this.say('树懒音乐研习室 · 3D 作曲家谱例馆', 'Sloth Music Studio · 3D Composer Archive');

    const isAdmin = this.curatorAuth.enabled;

    this.uiRoot.innerHTML = `
      <header class="mast">
        <nav class="nav" aria-label="${this.say('主导航', 'Navigation')}">
          <button data-nav="scores" class="${this.section === 'scores' ? 'active' : ''}">${this.say('谱例分析', 'Scores')}</button>
          <button data-nav="history" class="${this.section === 'history' ? 'active' : ''}">${this.say('历史 PPT', 'History PPT')}</button>
          <button data-nav="weekly" class="${this.section === 'weekly' ? 'active' : ''}">${this.say('每周研读', 'Weekly')}</button>
        </nav>

        <button class="brand" data-action="overview" title="${this.say('重置缩放视角', 'Reset camera zoom')}">
          <svg viewBox="-1 -44 24 59" aria-hidden="true">
            <path d="M11.6 0.08 C12.4 0.08 13.2 -0 13.8 -0.12 C14.2 -0.2 14.3 -0.24 14.3 0.16 C14.7 2.32 15.2 5.08 15.2 6.6 C15.2 11.3 12 11.9 10.1 11.9 C8.4 11.9 7.56 11.4 7.56 11 C7.56 10.8 7.84 10.6 8.56 10.4 C9.56 10.2 10.7 9.28 10.7 7.44 C10.7 5.68 9.6 4.16 7.64 4.16 C5.52 4.16 4.24 5.84 4.24 7.84 C4.24 9.92 5.48 13 10.3 13 C12.4 13 16.6 12.1 16.6 6.64 C16.6 4.84 16 1.8 15.7 -0.2 C15.6 -0.56 15.6 -0.56 16.1 -0.72 C19.3 -2 21.5 -4.72 21.5 -8.36 C21.5 -12.4 18.5 -16.1 13.8 -16.1 C12.9 -16.1 12.9 -16.1 12.8 -16.6 L12 -21.3 C12 -21.7 12 -21.7 12.2 -21.9 C15.7 -25.3 18.3 -29 18.3 -34.1 C18.3 -36.9 17.5 -39.6 16.2 -41.5 C15.8 -42.2 14.9 -43.1 14.6 -43.1 C14.1 -43.1 13.1 -42.3 12.5 -41.6 C10.1 -39 9.36 -35 9.36 -31.6 C9.36 -29.8 9.56 -27.7 9.8 -26.4 C9.84 -26 9.88 -26 9.52 -25.6 C4.92 -21.8 0 -17.2 0 -10.8 C0 -5.2 3.8 0.08 11.6 0.08 ZM2.56 -8.64 C2.56 -14 6.52 -17.5 10.4 -20.6 C10.8 -20.9 10.8 -20.8 10.9 -20.5 L11.6 -16.4 C11.6 -15.8 11.6 -15.8 11.1 -15.6 C8.24 -14.6 6.44 -12.1 6.44 -9.4 C6.44 -6.52 7.92 -4.48 10.1 -3.76 C10.4 -3.64 10.8 -3.56 11 -3.56 C11.2 -3.56 11.4 -3.72 11.4 -3.92 C11.4 -4.12 11.1 -4.24 10.9 -4.32 C9.52 -4.88 8.56 -6.28 8.56 -7.76 C8.56 -9.56 9.84 -11 11.8 -11.5 C12.3 -11.6 12.4 -11.6 12.4 -11.2 L14 -1.68 C14.1 -1.36 14 -1.36 13.6 -1.24 C13 -1.16 12.4 -1.08 11.8 -1.08 C6.16 -1.08 2.56 -4.2 2.56 -8.64 ZM15 -38.2 C16.1 -38.2 17 -37.3 17 -35.6 C17 -32 13.9 -29.2 11.4 -26.9 C11.2 -26.7 11 -26.8 11 -27.2 C10.8 -28 10.8 -29.1 10.8 -30.1 C10.8 -35.1 13.1 -38.2 15 -38.2 ZM14.1 -11.8 C16.7 -11.5 18.8 -9.36 18.8 -6.52 C18.8 -4.52 17.6 -2.88 15.8 -2 C15.4 -1.8 15.4 -1.8 15.3 -2.16 L13.8 -11.3 C13.7 -11.7 13.7 -11.8 14.1 -11.8 Z" fill="currentColor"/>
          </svg>
          <span>
            <strong>${this.say('树懒音乐研习室', 'Sloth Music Studio')}</strong>
            <small>${this.say('SLOTH MUSIC STUDIO', 'COMPOSER SCORE ARCHIVE')}</small>
          </span>
        </button>

        <div class="tools">
          ${
            isAdmin && this.section === 'scores'
              ? `<button class="pill-btn admin-action-btn" data-action="create-composer" title="${this.say('创建新作曲家（管理员）', 'Create New Composer (Admin)')}">${ICONS.plus}<span>${this.say('创建作曲家', 'New Composer')}</span></button>`
              : ''
          }
          <div class="zoom-control" role="group" aria-label="${this.say('视图缩放', 'View Zoom')}" ${this.section === 'weekly' ? 'hidden' : ''}>
            <button class="zoom-step-btn" data-action="zoom-out" title="${this.say('缩小视图 (-)', 'Zoom out (-)')}">−</button>
            <button id="btn-zoom-reset" class="zoom-val-btn" data-action="zoom-reset" title="${this.say('重置缩放 (0)', 'Reset zoom (0)')}">${Math.round(this.scene3d.getZoom() * 100)}%</button>
            <button class="zoom-step-btn" data-action="zoom-in" title="${this.say('放大视图 (+)', 'Zoom in (+)')}">+</button>
          </div>
          <button id="btn-cycles" class="pill-btn" data-action="cycles" title="${this.say('开启/关闭 Cycles 路径追踪精渲', 'Toggle Cycles Path Tracing')}">
            ${ICONS.sparkle}
            <span>${this.say('Cycles 精渲', 'Cycles PT')}</span>
          </button>
          <select id="sel-quality" class="quality-select" aria-label="Render Quality">
            <option value="ultra" ${this.quality === 'ultra' ? 'selected' : ''}>Ultra 4K</option>
            <option value="high" ${this.quality === 'high' ? 'selected' : ''}>High PBR</option>
            <option value="balanced" ${this.quality === 'balanced' ? 'selected' : ''}>Balanced</option>
          </select>
          <button class="pill-btn" data-action="mute" title="${this.say('音效开关', 'Toggle foley')}">
            ${this.foley.muted ? ICONS.soundOff : ICONS.soundOn}
          </button>
          <button class="pill-btn" data-action="lang">${this.lang === 1 ? '中文' : 'EN'}</button>
          <button class="round-btn" data-action="search" title="${this.say('搜索作曲家与谱例 (Ctrl+K)', 'Search (Ctrl+K)')}">${ICONS.search}</button>
          <button class="round-btn" data-action="saved" title="${this.say('我的收藏', 'Bookmarks')}">${ICONS.saved}</button>
          <button class="round-btn curator-key-btn ${isAdmin ? 'is-unlocked' : ''}" data-action="curator-auth" title="${isAdmin ? this.say('仓库管理员模式已解锁', 'Admin Mode Unlocked') : this.say('仓库管理员认证 (Ctrl+Shift+M)', 'Repository Admin (Ctrl+Shift+M)')}">${ICONS.key}</button>
        </div>
      </header>

      <div id="cycles-badge" class="cycles-badge" hidden>
        <span class="cycles-dot"></span>
        <span id="cycles-badge-text">Cycles Path Tracing</span>
      </div>

      <!-- Subtle Minimalist Circular Edge Arrows -->
      <div id="shelf-camera-tools" class="carousel-arrows" ${this.section === 'weekly' ? 'hidden' : ''}>
        <button class="carousel-arrow-btn prev" data-action="carousel-prev" title="${this.say('上一位 (←)', 'Previous (←)')}">${ICONS.prev}</button>
        <button class="carousel-arrow-btn next" data-action="carousel-next" title="${this.say('下一位 (→)', 'Next (→)')}">${ICONS.next}</button>
      </div>

      <!-- Bottom Minimalist Chronological Timeline Ruler -->
      <footer id="timeline" class="timeline" ${this.section === 'weekly' ? 'hidden' : ''}>
        <div id="rail-track" class="rail-track" role="slider" tabindex="0">
          <div class="rail-notches">
            ${Array.from({ length: 145 }, (_, i) => {
              const h = i % 24 === 0 ? 96 : i % 6 === 0 ? 64 : i % 3 === 0 ? 44 : 26;
              return `<i class="${i % 6 === 0 ? 'major' : ''}" style="height:${h}%"></i>`;
            }).join('')}
          </div>
          <div id="rail-pin" class="rail-pin"></div>
        </div>
        <div class="era-row">
          ${ERAS.map(
            (e, i) => `
            <button class="era-btn ${this.activeEraFocus === i ? 'active' : ''}" data-era="${i}">
              <strong>${e[this.lang]}</strong>
              <small>${ERA_SPANS[i]}</small>
            </button>`
          ).join('')}
        </div>
      </footer>

      <!-- Hover Minimalist Tooltip -->
      <div id="book-note" class="book-note" hidden></div>

      <!-- Reader Layered Stage -->
      <div id="reader-backdrop" class="reader-backdrop" hidden></div>
      <div id="reader-book-stage" class="reader-book-stage" hidden></div>
      <div id="reader-hud" class="reader-hud" hidden>
        <div class="reader-top">
          <span id="reader-title" class="reader-title"></span>
          <div class="reader-top-actions">
            <button id="btn-reader-upload" class="pill-btn admin-action-btn" data-action="upload-score" hidden>${ICONS.plus}<span>${this.say('上传谱例', 'Upload Score')}</span></button>
            <button id="btn-plain" class="pill-btn" data-action="plain">${ICONS.text}<span>${this.say('文本视图', 'Text View')}</span></button>
            <button id="btn-reader-fav" class="round-btn" data-action="favorite" title="${this.say('收藏', 'Bookmark')}">${ICONS.saved}</button>
            <button class="round-btn" data-action="close-reader" title="${this.say('合上返回 (Esc)', 'Close (Esc)')}">${ICONS.close}</button>
          </div>
        </div>
        <div class="reader-bottom-wrap">
          <div id="reader-hint" class="reader-hint">${this.say('拖动书页四角柔性翻页 · 鼠标移至右侧小圆点切换谱例 · 移至底部下载/放大', 'Drag page corners to turn · Hover right dots to switch scores · Hover bottom to download/zoom')}</div>
          <div id="reader-dock" class="reader-dock"></div>
        </div>
      </div>

      <aside id="plain-drawer" class="plain-drawer" hidden></aside>

      <!-- Weekly Reading Gallery -->
      <section id="weekly-overlay" class="weekly-overlay" ${this.section === 'weekly' ? '' : 'hidden'}>
        <div class="weekly-head"><span></span><h2>${this.say('每周研读', 'Weekly Reading')}</h2><span></span></div>
        <div class="weekly-grid">
          ${weeklyIssues
            .map(
              (iss) => `
            <button class="weekly-card" data-issue="${iss.index}">
              <img src="${getArtUrl(iss.img)}" alt="${escapeHtml(iss.title[this.lang])}" />
              <div>
                <em>Vol. 0${iss.index + 1}   /   ${isLesson(iss.item) ? this.say(`第 ${iss.item.id} 讲`, `Lecture ${iss.item.id}`) : escapeHtml(iss.item.composer[this.lang])}</em>
                <strong>${escapeHtml(iss.title[this.lang])}</strong>
                <p>${escapeHtml(iss.sub[this.lang])}</p>
              </div>
              <span class="round-btn">${ICONS.next}</span>
            </button>`
            )
            .join('')}
        </div>
      </section>

      <div id="finder-modal" class="finder-modal" hidden></div>
      <div id="sloth-toast" class="sloth-toast"></div>
    `;

    this.mastEl = this.uiRoot.querySelector('.mast') as HTMLElement;
    this.noteEl = document.getElementById('book-note')!;
    this.timelineEl = document.getElementById('timeline')!;
    this.railTrackEl = document.getElementById('rail-track')!;
    this.railPinEl = document.getElementById('rail-pin')!;
    this.readerBackdropEl = document.getElementById('reader-backdrop')!;
    this.readerHudEl = document.getElementById('reader-hud')!;
    this.readerBookStageEl = document.getElementById('reader-book-stage')!;
    this.readerDockEl = document.getElementById('reader-dock')!;
    this.readerTitleEl = document.getElementById('reader-title')!;
    this.readerHintEl = document.getElementById('reader-hint')!;
    this.readerFavBtn = document.getElementById('btn-reader-fav') as HTMLButtonElement;
    this.readerUploadBtn = document.getElementById('btn-reader-upload') as HTMLButtonElement;
    this.plainDrawerEl = document.getElementById('plain-drawer')!;
    this.weeklyOverlayEl = document.getElementById('weekly-overlay')!;
    this.finderModalEl = document.getElementById('finder-modal')!;
    this.cyclesBadgeEl = document.getElementById('cycles-badge')!;
    this.cyclesBtnEl = document.getElementById('btn-cycles') as HTMLButtonElement;
    this.carouselArrowsEl = document.getElementById('shelf-camera-tools')!;
    this.toastEl = document.getElementById('sloth-toast')!;

    this.wireChromeEvents();
  }

  private wireChromeEvents(): void {
    this.uiRoot.onclick = (e) => {
      const target = (e.target as HTMLElement).closest('button');
      if (!target) {
        if (e.target === this.finderModalEl) this.closeFinder();
        return;
      }

      const nav = target.dataset.nav as SectionMode | undefined;
      if (nav) {
        this.switchSection(nav);
        return;
      }

      if (target.dataset.era != null) {
        this.handleEraClick(Number(target.dataset.era));
        return;
      }

      if (target.dataset.issue != null) {
        const iss = weeklyIssues[Number(target.dataset.issue)];
        if (iss) {
          if (iss.isLesson) {
            void this.openLessonReader(iss.item as LessonRecord, iss);
          } else {
            const bookId = iss.item.id;
            const comp = this.composers.find((c) => c.scores.some((s) => s.legacyBook?.id === bookId));
            if (comp) {
              const sc = comp.scores.find((s) => s.legacyBook?.id === bookId);
              void this.openComposerReader(comp, sc?.id);
            }
          }
        }
        return;
      }

      if (target.dataset.finderComposer) {
        const comp = this.composers.find((c) => c.id === target.dataset.finderComposer);
        const scoreId = target.dataset.finderScore || undefined;
        this.closeFinder();
        if (comp) void this.openComposerReader(comp, scoreId);
        return;
      }

      if (target.dataset.finderLesson) {
        const l = lessonById.get(target.dataset.finderLesson);
        this.closeFinder();
        if (l) void this.openLessonReader(l, null);
        return;
      }

      switch (target.dataset.action) {
        case 'overview':
          if (this.readingComposer || this.readingLesson) void this.closeReader();
          else this.scene3d.resetZoom();
          break;
        case 'carousel-prev':
          this.foley.playHoverBrush();
          this.scene3d.stepCarousel(-1);
          break;
        case 'carousel-next':
          this.foley.playHoverBrush();
          this.scene3d.stepCarousel(1);
          break;
        case 'zoom-in':
          this.scene3d.zoomIn();
          break;
        case 'zoom-out':
          this.scene3d.zoomOut();
          break;
        case 'zoom-reset':
          this.scene3d.resetZoom();
          break;
        case 'cycles':
          void this.toggleCyclesMode();
          break;
        case 'mute':
          this.foley.muted = !this.foley.muted;
          target.innerHTML = this.foley.muted ? ICONS.soundOff : ICONS.soundOn;
          break;
        case 'lang':
          this.lang = this.lang === 1 ? 0 : 1;
          saveStored('en', this.lang);
          this.scene3d.rebuildLanguageTextures(this.lang);
          this.renderChrome();
          break;
        case 'search':
          this.openFinder(false);
          break;
        case 'saved':
          this.openFinder(true);
          break;
        case 'curator-auth':
          this.triggerCuratorAuth();
          break;
        case 'create-composer':
          this.triggerCreateComposer();
          break;
        case 'upload-score':
          this.triggerUploadScoreForCurrentComposer();
          break;
        case 'close-reader':
          void this.closeReader();
          break;
        case 'favorite':
          this.toggleFavoriteCurrent();
          break;
        case 'plain':
          this.plainDrawerOpen = !this.plainDrawerOpen;
          this.renderPlainDrawer();
          break;
        case 'prev-page':
          this.activeReader?.prev();
          break;
        case 'next-page':
          this.activeReader?.next();
          break;
        case 'play-audio':
          if (this.readingScore) this.toggleScoreAudio(this.readingScore);
          break;
        case 'download-pptx':
          if (this.readingLesson) {
            const blob = exportLessonPptx(this.readingLesson, this.lang);
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `${this.say('第 ' + this.readingLesson.id + ' 讲', 'Lecture ' + this.readingLesson.id)} - ${this.readingLesson.title[this.lang]}.pptx`;
            a.click();
            window.setTimeout(() => URL.revokeObjectURL(a.href), 6000);
          }
          break;
      }
    };

    const qSel = document.getElementById('sel-quality') as HTMLSelectElement | null;
    if (qSel) {
      qSel.onchange = () => {
        this.quality = qSel.value as QualityPreset;
        saveStored('quality', this.quality);
        this.scene3d.setQuality(this.quality);
      };
    }

    // Timeline Scrubber (works smoothly for both Composers and History PPT lectures)
    const scrubAt = (clientX: number) => {
      const rect = this.railTrackEl.getBoundingClientRect();
      const t = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const list: RingEntry[] = this.section === 'history' ? lessons : this.composers;
      const idx = Math.min(list.length - 1, Math.floor(t * list.length));
      const item = list[idx];
      if (!item) return;
      this.chosenId = item.id;
      this.railPinEl.style.left = `${t * 100}%`;
      this.scene3d.focusEntry(item.id);
      this.syncEraButtons(item.era);
      this.handleHoverEntry(item, clientX, rect.top - 16);
    };

    this.railTrackEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.section === 'weekly') return;
      this.scrubbing = true;
      this.railTrackEl.setPointerCapture(e.pointerId);
      scrubAt(e.clientX);
    });
    this.railTrackEl.addEventListener('pointermove', (e) => {
      if (this.scrubbing) scrubAt(e.clientX);
    });
    this.railTrackEl.addEventListener('lostpointercapture', () => {
      this.scrubbing = false;
      this.noteEl.hidden = true;
    });
  }

  private switchSection(next: SectionMode): void {
    if (this.readingComposer || this.readingLesson) void this.closeReader();
    this.section = next;

    this.uiRoot.querySelectorAll<HTMLButtonElement>('[data-nav]').forEach((b) => {
      b.classList.toggle('active', b.dataset.nav === next);
    });

    this.weeklyOverlayEl.hidden = next !== 'weekly';
    this.timelineEl.hidden = next === 'weekly';
    this.carouselArrowsEl.hidden = next === 'weekly';
    const zoomCtrl = this.uiRoot.querySelector<HTMLElement>('.zoom-control');
    if (zoomCtrl) zoomCtrl.hidden = next === 'weekly';
    const createBtn = this.uiRoot.querySelector<HTMLElement>('[data-action="create-composer"]');
    if (createBtn) createBtn.hidden = next !== 'scores';

    if (next === 'scores' || next === 'history') {
      this.scene3d.setShelfMode(next);
    }
  }

  private handleEraClick(era: number): void {
    if (this.readingComposer || this.readingLesson) return;
    this.activeEraFocus = era;
    this.scene3d.focusEra(era);
    this.syncEraButtons(era);
  }

  private syncEraButtons(highlightEra?: number): void {
    const active = highlightEra ?? this.activeEraFocus;
    this.uiRoot.querySelectorAll<HTMLButtonElement>('.era-btn').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.era) === active);
    });
  }

  private updateZoomLabel(zoom: number): void {
    const el = document.getElementById('btn-zoom-reset');
    if (el) el.textContent = `${Math.round(zoom * 100)}%`;
  }

  private handleFocusRingEntry(item: RingEntry, index: number, total: number): void {
    this.chosenId = item.id;
    this.activeEraFocus = item.era;
    this.syncEraButtons(item.era);
    if (this.railPinEl && total > 0) {
      this.railPinEl.style.left = `${((index + 0.5) / total) * 100}%`;
    }
  }

  private handleHoverEntry(item: RingEntry | null, sx: number, sy: number): void {
    if (!item || this.readingComposer || this.readingLesson || this.finderOpen) {
      this.noteEl.hidden = true;
      return;
    }

    if (isComposerEntry(item)) {
      const name = item.name[this.lang] || item.name[0];
      const era = ERAS[item.era]?.[this.lang] || '';
      const countLbl =
        this.lang === 1
          ? `${item.scores.length} ${item.scores.length === 1 ? 'score analysis' : 'score analyses'}`
          : `已收录 ${item.scores.length} 份谱例分析`;
      const firstScore = item.scores[0]?.title[this.lang] || item.scores[0]?.title[0] || '';
      const portraitTag =
        item.portraitStatus === 'pending-ai'
          ? this.say(' · 头像待 AI 补齐', ' · Portrait pending AI')
          : '';

      this.noteEl.innerHTML = `
        <strong>${escapeHtml(name)}</strong>
        <div class="sub"><span>${escapeHtml(era)} · ${escapeHtml(item.lifespanLabel)}</span><span>${escapeHtml(countLbl)}</span></div>
        <div class="spec">${escapeHtml(firstScore || this.say('点击打开作曲家谱例集', 'Click to open composer scores'))}${escapeHtml(portraitTag)}</div>
      `;
    } else {
      const title = item.title[this.lang] || item.title[0];
      const subtitle = `${ERAS[item.era][this.lang]} · ${this.say(`第 ${item.id} 讲`, `Lecture ${item.id}`)}`;
      this.noteEl.innerHTML = `
        <strong>${escapeHtml(title)}</strong>
        <div class="sub"><span>${escapeHtml(subtitle)}</span></div>
        <div class="spec">${this.say('精装音乐史讲义 · 支持下载 PPTX', 'Hardcover Lecture · PPTX Export')}</div>
      `;
    }

    this.noteEl.hidden = false;
    const nw = this.noteEl.offsetWidth;
    const nh = this.noteEl.offsetHeight;
    const left = Math.max(12, Math.min(window.innerWidth - nw - 12, sx - nw / 2));
    const top = sy - nh - 22 > 76 ? sy - nh - 22 : Math.min(window.innerHeight - nh - 110, sy + 24);
    this.noteEl.style.left = `${left}px`;
    this.noteEl.style.top = `${top}px`;
  }

  private handleSelectEntry(item: RingEntry): void {
    if (isComposerEntry(item)) {
      void this.openComposerReader(item);
    } else {
      void this.openLessonReader(item, null);
    }
  }

  // -------------------------------------------------------------------------
  // COMPOSER SCORE ANALYSIS READER + RIGHT-EDGE DOT MACOS DOCK RAIL
  // -------------------------------------------------------------------------
  private async openComposerReader(composer: ComposerProfile, initialScoreId?: string): Promise<void> {
    if (this.readerBusy) return;
    this.readerBusy = true;
    const seq = ++this.openSeq;

    try {
      this.stopAudio();
      this.foley.playBookOpen();

      this.activeRail?.dispose();
      this.activeRail = null;
      const wasAlreadyOpen = Boolean(this.activeReader);
      if (this.activeReader) {
        this.activeReader.dispose();
        this.activeReader = null;
      }

      this.mastEl.hidden = true;
      this.noteEl.hidden = true;
      this.weeklyOverlayEl.hidden = true;
      this.timelineEl.hidden = true;
      this.carouselArrowsEl.hidden = true;
      this.plainDrawerOpen = false;
      this.plainDrawerEl.hidden = true;

      const score =
        (initialScoreId && composer.scores.find((s) => s.id === initialScoreId)) ||
        composer.scores[0] ||
        null;

      this.readingComposer = composer;
      this.readingScore = score;
      this.readingLesson = null;

      this.updateReaderHeaderTitle();
      this.readerHintEl.classList.remove('fade');
      this.readerDockEl.hidden = true; // Composer mode uses bottom 20% hover-reveal download bar!
      this.readerUploadBtn.hidden = !this.curatorAuth.enabled;
      this.syncReaderFavoriteButton();

      const spec = this.scene3d.getComposerSpec(composer);
      const launchPose = !wasAlreadyOpen
        ? this.scene3d.getBookWorldLaunchPose(composer.id, false)
        : null;

      this.readerBackdropEl.hidden = false;
      this.readerBackdropEl.classList.remove('active');
      this.readerBookStageEl.hidden = false;
      this.readerHudEl.hidden = false;
      this.readerHudEl.classList.remove('open');

      const reader = await mountComposerBookReader(
        this.readerBookStageEl,
        composer,
        score,
        spec,
        this.scene3d.pbr,
        this.lang,
        {
          onPageChange: (detail, bundle) => this.handleReaderPageChange(detail, bundle),
          onTurnStart: () => {
            this.foley.playPageTurn();
            this.readerHintEl.classList.add('fade');
          },
          onClickOutside: () => void this.closeReader(),
          onBackdropTarget: (blurred) => {
            this.readerBackdropEl.classList.toggle('active', blurred);
          },
          onHotspotClick: (hs) => this.handlePageHotspotClick(hs),
        },
        {
          launchPose,
          startClosed: true,
          openOffsetX: -0.018,
        }
      );

      if (seq !== this.openSeq) {
        reader.dispose();
        return;
      }

      this.activeReader = reader;
      this.readingBundle = reader.bundle;
      this.scene3d.setShelfBookTaken(composer.id, false);
      this.scene3d.setModalPaused(true);

      // Mount Right-Edge Ultra-Minimalist Tiny-Dot macOS Dock + Bottom 20% Download Bar!
      this.activeRail = new AmbientScoreRailController({
        hostEl: this.readerHudEl,
        composer,
        activeScoreId: score?.id ?? null,
        lang: this.lang,
        curatorEnabled: this.curatorAuth.enabled,
        audioPlaying: false,
        callbacks: {
          onSelectScore: (nextScore) => void this.switchScoreInsideOpenBook(nextScore),
          onDownloadScore: (s) => this.downloadScoreAsset(s),
          onInspectZoom: (s) => this.openScoreZoomInspector(s),
          onToggleAudio: (s) => this.toggleScoreAudio(s),
          onReorderScores: (orderedIds) => void this.persistScoreReorder(composer, orderedIds),
        },
      });

      await reader.flyFromShelfAndOpen();
      if (seq !== this.openSeq) return;
      this.readerHudEl.classList.add('open');
      window.setTimeout(() => this.readerHintEl.classList.add('fade'), 3600);
    } finally {
      this.readerBusy = false;
    }
  }

  private async switchScoreInsideOpenBook(nextScore: ScoreAssetItem): Promise<void> {
    if (!this.activeReader || !this.readingComposer) return;
    this.stopAudio();
    this.readingScore = nextScore;
    this.updateReaderHeaderTitle();
    this.foley.playPageTurn();

    const spec = this.scene3d.getComposerSpec(this.readingComposer);
    const nextBundle = await renderComposerScoreBundle(
      this.readingComposer,
      nextScore,
      spec,
      this.scene3d.pbr,
      this.lang
    );

    if (!this.activeReader || this.readingScore?.id !== nextScore.id) return;
    this.readingBundle = nextBundle;
    this.activeReader.replaceBundle(nextBundle, 1);
    this.activeRail?.setAudioPlaying(false);
    if (this.plainDrawerOpen) this.renderPlainDrawer();
  }

  private updateReaderHeaderTitle(): void {
    if (this.readingComposer) {
      const c = this.readingComposer;
      const era = ERAS[c.era]?.[this.lang] || '';
      const scoreName = this.readingScore
        ? `   ·   ${this.readingScore.title[this.lang] || this.readingScore.title[0]}`
        : '';
      this.readerTitleEl.textContent = `${era}   /   ${c.name[this.lang] || c.name[0]} (${c.lifespanLabel})${scoreName}`;
    } else if (this.readingLesson) {
      const l = this.readingLesson;
      this.readerTitleEl.textContent = `${ERAS[l.era][this.lang]}   /   ${this.say(`第 ${l.id} 讲`, `Lecture ${l.id}`)}   ·   ${l.title[this.lang]}`;
    }
  }

  private async openLessonReader(lesson: LessonRecord, issue: WeeklyIssue | null): Promise<void> {
    if (this.readerBusy) return;
    this.readerBusy = true;
    const seq = ++this.openSeq;

    try {
      this.stopAudio();
      this.foley.playBookOpen();

      this.activeRail?.dispose();
      this.activeRail = null;
      const wasAlreadyOpen = Boolean(this.activeReader);
      if (this.activeReader) {
        this.activeReader.dispose();
        this.activeReader = null;
      }

      this.mastEl.hidden = true;
      this.noteEl.hidden = true;
      this.weeklyOverlayEl.hidden = true;
      this.timelineEl.hidden = true;
      this.carouselArrowsEl.hidden = true;
      this.plainDrawerOpen = false;
      this.plainDrawerEl.hidden = true;

      this.readingComposer = null;
      this.readingScore = null;
      this.readingLesson = lesson;
      this.updateReaderHeaderTitle();
      this.readerHintEl.classList.remove('fade');
      this.readerDockEl.hidden = false;
      this.readerUploadBtn.hidden = true;
      this.syncReaderFavoriteButton();

      const spec = this.scene3d.getLessonSpec(lesson);
      const launchPose = !wasAlreadyOpen && !issue
        ? this.scene3d.getBookWorldLaunchPose(lesson.id, true)
        : null;
      const bundle = await renderBookPages(lesson, spec, this.scene3d.pbr, this.lang, issue);
      if (seq !== this.openSeq) return;

      this.readerBackdropEl.hidden = false;
      this.readerBackdropEl.classList.remove('active');
      this.readerBookStageEl.hidden = false;
      this.readerHudEl.hidden = false;
      this.readerHudEl.classList.remove('open');

      this.activeReader = await mountFloatingLeafReader(
        this.readerBookStageEl,
        lesson,
        spec,
        this.scene3d.pbr,
        this.lang,
        issue,
        {
          onPageChange: (detail, b) => this.handleReaderPageChange(detail, b),
          onTurnStart: () => {
            this.foley.playPageTurn();
            this.readerHintEl.classList.add('fade');
          },
          onClickOutside: () => void this.closeReader(),
          onBackdropTarget: (blurred) => this.readerBackdropEl.classList.toggle('active', blurred),
          onHotspotClick: (hs) => this.handlePageHotspotClick(hs),
        },
        {
          launchPose,
          startClosed: true,
          preRenderedBundle: bundle,
        }
      );

      this.readingBundle = this.activeReader.bundle;
      if (launchPose) this.scene3d.setShelfBookTaken(lesson.id, true);
      this.scene3d.setModalPaused(true);

      await this.activeReader.flyFromShelfAndOpen();
      if (seq !== this.openSeq) return;
      this.readerHudEl.classList.add('open');
      window.setTimeout(() => this.readerHintEl.classList.add('fade'), 3400);
    } finally {
      this.readerBusy = false;
    }
  }

  private async closeReader(): Promise<void> {
    if (this.readerBusy || (!this.readingComposer && !this.readingLesson)) return;
    this.readerBusy = true;
    this.stopAudio();

    this.activeRail?.dispose();
    this.activeRail = null;

    this.plainDrawerOpen = false;
    this.plainDrawerEl.hidden = true;
    this.readerHudEl.classList.remove('open');

    if (this.activeReader) {
      await this.activeReader.closeAndFlyBackToShelf();
      this.activeReader.dispose();
      this.activeReader = null;
    }

    this.scene3d.setShelfBookTaken(null);
    this.foley.playBookClose();
    this.scene3d.setModalPaused(false);

    this.readingComposer = null;
    this.readingScore = null;
    this.readingLesson = null;
    this.readingBundle = null;
    this.readingDetail = null;
    this.readerBackdropEl.classList.remove('active');
    this.readerBackdropEl.hidden = true;
    this.readerBookStageEl.hidden = true;
    this.readerHudEl.hidden = true;

    this.mastEl.hidden = false;
    this.weeklyOverlayEl.hidden = this.section !== 'weekly';
    this.timelineEl.hidden = this.section === 'weekly';
    this.carouselArrowsEl.hidden = this.section === 'weekly';
    this.readerBusy = false;
  }

  private handleReaderPageChange(detail: PageChangeDetail, bundle: RenderedPageBundle): void {
    this.readingDetail = detail;
    this.readingBundle = bundle;
    if (this.readingLesson) this.renderLessonDock();
    if (this.plainDrawerOpen) this.renderPlainDrawer();
  }

  private renderLessonDock(): void {
    const bundle = this.readingBundle;
    const d = this.readingDetail;
    if (!bundle || !d || !this.readingLesson) return;

    const atStart = d.page === 0;
    const atEnd = d.page >= d.pageCount - 1;
    const spreadLabel =
      d.page === 0
        ? this.say('封面', 'Cover')
        : d.page >= d.pageCount - 1
          ? this.say('封底', 'Back')
          : `${d.visiblePages.join('–')} / ${d.pageCount - 2}`;

    this.readerDockEl.innerHTML = `
      <div class="dock-turner">
        <button class="round-btn" data-action="prev-page" ${atStart ? 'disabled' : ''}>${ICONS.prev}</button>
        <span class="dock-count">${spreadLabel}</span>
        <button class="round-btn" data-action="next-page" ${atEnd ? 'disabled' : ''}>${ICONS.next}</button>
      </div>
      <div class="dock-extras">
        <button class="pill-btn active" data-action="download-pptx">${ICONS.download}<span>${this.say('导出 PPTX 讲义', 'Export PPTX')}</span></button>
      </div>
    `;
  }

  private handlePageHotspotClick(hs: PageHotspot): void {
    if (hs.kind === 'audio' && this.readingScore) {
      this.toggleScoreAudio(this.readingScore);
      return;
    }
    if (hs.kind === 'link' && hs.url) {
      window.open(hs.url, '_blank', 'noopener,noreferrer');
      return;
    }
    if (hs.kind === 'download-pptx' && this.readingLesson) {
      const blob = exportLessonPptx(this.readingLesson, this.lang);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${this.say('第 ' + this.readingLesson.id + ' 讲', 'Lecture ' + this.readingLesson.id)} - ${this.readingLesson.title[this.lang]}.pptx`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 6000);
      return;
    }
    if (hs.kind === 'related-book' && hs.bookId) {
      const targetComposer = this.composers.find((c) =>
        c.scores.some((s) => s.legacyBook?.id === hs.bookId || s.id === hs.bookId)
      );
      if (targetComposer) {
        const sc = targetComposer.scores.find(
          (s) => s.legacyBook?.id === hs.bookId || s.id === hs.bookId
        );
        if (targetComposer.id === this.readingComposer?.id && sc) {
          this.activeRail?.setActiveScore(sc.id);
          void this.switchScoreInsideOpenBook(sc);
        } else {
          void this.closeReader().then(() => this.openComposerReader(targetComposer, sc?.id));
        }
      }
    }
  }

  private toggleScoreAudio(score: ScoreAssetItem): void {
    const url = score.audioUrl || (score.legacyBook ? getAudioUrl(score.legacyBook.id) : null);
    if (!url) return;

    if (this.readingAudio && !this.readingAudio.paused) {
      this.stopAudio();
      return;
    }

    this.stopAudio();
    const audio = new Audio(url);
    this.readingAudio = audio;

    const paint = (playing: boolean) => {
      this.activeRail?.setAudioPlaying(playing);
      const pageIdx = this.readingBundle?.repaintAudioState?.(playing);
      if (typeof pageIdx === 'number') this.activeReader?.refreshPageTexture(pageIdx);
    };

    audio.addEventListener('ended', () => {
      this.readingAudio = null;
      paint(false);
    });
    audio.addEventListener('error', () => {
      this.readingAudio = null;
      paint(false);
    });

    paint(true);
    void audio.play().catch(() => {
      this.readingAudio = null;
      paint(false);
    });
  }

  private stopAudio(): void {
    if (this.readingAudio) {
      this.readingAudio.pause();
      this.readingAudio.currentTime = 0;
      this.readingAudio = null;
    }
    this.activeRail?.setAudioPlaying(false);
    const pageIdx = this.readingBundle?.repaintAudioState?.(false);
    if (typeof pageIdx === 'number') this.activeReader?.refreshPageTexture(pageIdx);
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
  // ADMIN CURATOR FLOWS (Top-Right "+ 创建作曲家" & Reader Top-Right "+ 上传谱例")
  // -------------------------------------------------------------------------
  private triggerCuratorAuth(): void {
    openCuratorAuthModal(this.curatorAuth, this.lang, (next) => {
      this.curatorAuth = next;
      const keepOpen = Boolean(this.readingComposer || this.readingLesson);
      if (!keepOpen) {
        this.renderChrome();
      } else {
        this.readerUploadBtn.hidden = !(next.enabled && this.readingComposer);
        this.activeRail?.setCuratorEnabled(next.enabled);
      }
      this.showToast(
        next.enabled
          ? this.say('仓库管理员模式已解锁', 'Admin mode unlocked')
          : this.say('已退出管理员模式', 'Signed out of admin mode')
      );
    });
  }

  private triggerCreateComposer(): void {
    if (!this.curatorAuth.enabled) return;

    openCreateComposerModal(this.lang, async (form: CreateComposerFormResult) => {
      const baseSlug = form.nameEn
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      const id =
        baseSlug && !this.composers.some((c) => c.id === baseSlug)
          ? baseSlug
          : `composer-${Date.now().toString(36)}`;

      const newComposer: CustomComposerRecord = {
        id,
        name: [form.nameCn, form.nameEn],
        shortName: [form.shortCn, form.shortEn],
        era: form.era,
        birthYear: form.birthYear,
        deathYear: form.deathYear,
        portraitStatus: 'pending-ai',
        createdAt: new Date().toISOString().slice(0, 10),
      };

      const prevManifest = getCachedManifest();
      const nextManifest = {
        ...prevManifest,
        customComposers: [...(prevManifest.customComposers ?? []), newComposer],
      };

      const res = await publishCuratorChanges(
        this.curatorAuth,
        nextManifest,
        [],
        `feat(composers): add composer ${form.nameEn} (${form.birthYear}, portrait pending AI)`
      );

      setCachedManifest(nextManifest);
      this.composers = buildComposerCatalog(nextManifest);
      this.scene3d.refreshComposers(this.composers, id);
      this.showToast(
        this.say(
          `已创建作曲家「${form.nameCn}」（头像待 AI 补齐）· ${res.message}`,
          `Created ${form.nameEn} (portrait pending AI) · ${res.message}`
        )
      );
    });
  }

  private triggerUploadScoreForCurrentComposer(): void {
    if (!this.curatorAuth.enabled || !this.readingComposer) return;
    const composer = this.readingComposer;

    openScoreUploadModal(composer, this.lang, async (form: ScoreUploadFormResult) => {
      const slug = `${composer.id}-${Date.now().toString(36)}`;
      const ext =
        form.file.name.split('.').pop()?.toLowerCase() || (form.format === 'pdf' ? 'pdf' : 'jpg');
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
      const existingOrder = composer.scores.map((s) => s.id);
      const nextManifest = {
        ...prevManifest,
        extraScores: [newScoreItem, ...prevManifest.extraScores],
        scoreOrderOverrides: {
          ...(prevManifest.scoreOrderOverrides ?? {}),
          [composer.id]: [slug, ...existingOrder],
        },
      };

      const res = await publishCuratorChanges(
        this.curatorAuth,
        nextManifest,
        uploads,
        `feat(scores): add ${form.titleEn || form.titleCn} for ${composer.shortName[1]}`
      );

      setCachedManifest(nextManifest);
      this.composers = buildComposerCatalog(nextManifest);
      const refreshedComposer = this.composers.find((c) => c.id === composer.id)!;
      this.readingComposer = refreshedComposer;

      this.scene3d.refreshComposers(this.composers, refreshedComposer.id);
      this.scene3d.setShelfBookTaken(refreshedComposer.id, false);

      const created = refreshedComposer.scores.find((s) => s.id === slug) ?? refreshedComposer.scores[0];
      if (created) {
        this.activeRail?.updateComposer(refreshedComposer, created.id);
        await this.switchScoreInsideOpenBook(created);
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
  // FAVORITES, CYCLES, PLAIN TEXT, SEARCH & GLOBAL SHORTCUTS
  // -------------------------------------------------------------------------
  private currentFavKey(): string | null {
    if (this.readingComposer) return `c:${this.readingComposer.id}`;
    if (this.readingLesson) return favKey(this.readingLesson);
    return null;
  }

  private toggleFavoriteCurrent(): void {
    const key = this.currentFavKey();
    if (!key) return;
    if (this.favorites.has(key)) this.favorites.delete(key);
    else this.favorites.add(key);
    saveStored('saves', [...this.favorites]);
    this.scene3d.setFavorites(this.favorites);
    this.syncReaderFavoriteButton();
  }

  private syncReaderFavoriteButton(): void {
    const key = this.currentFavKey();
    if (!key || !this.readerFavBtn) return;
    const saved = this.favorites.has(key);
    this.readerFavBtn.style.opacity = saved ? '1' : '0.72';
    this.readerFavBtn.classList.toggle('is-saved', saved);
  }

  private renderPlainDrawer(): void {
    if (!this.plainDrawerOpen || !this.readingBundle || !this.readingDetail) {
      this.plainDrawerEl.hidden = true;
      return;
    }
    const texts = this.readingDetail.visiblePages
      .map((idx) => this.readingBundle!.plainTexts[idx] || '')
      .filter(Boolean);

    const heading = this.readingComposer
      ? `${this.readingComposer.name[this.lang]} · ${this.readingScore?.title[this.lang] || ''}`
      : this.readingLesson?.title[this.lang] || '';

    this.plainDrawerEl.innerHTML = `
      <h3>${escapeHtml(heading)}</h3>
      ${
        texts.length
          ? texts.map((t) => `<p>${escapeHtml(t).replace(/\n/g, '<br/>')}</p>`).join('')
          : `<p>${this.say('当前为乐谱图版或封面页。', 'Currently viewing cover or score plate.')}</p>`
      }
    `;
    this.plainDrawerEl.hidden = false;
  }

  private async toggleCyclesMode(): Promise<void> {
    if (this.cyclesBtnEl.classList.contains('active')) {
      this.scene3d.stopCyclesRefine();
      return;
    }
    this.cyclesBtnEl.classList.add('active');
    await this.scene3d.toggleCyclesRefine();
  }

  private updateCyclesBadge(active: boolean, spp: number, label: string): void {
    this.cyclesBtnEl?.classList.toggle('active', active);
    if (!this.cyclesBadgeEl) return;
    this.cyclesBadgeEl.hidden = !active;
    const txt = document.getElementById('cycles-badge-text');
    if (txt && active) {
      txt.textContent =
        label === 'WebGPU Cycles Path Tracing'
          ? `Cycles Path Tracing · ${spp} spp`
          : this.say('Cycles Ultra PBR 精渲已启用', 'Cycles Ultra PBR HQ Active');
    }
  }

  private openFinder(savedOnly: boolean): void {
    this.finderOpen = true;
    this.finderSavedOnly = savedOnly;
    this.finderModalEl.hidden = false;
    this.finderModalEl.innerHTML = `
      <div class="finder-card">
        <div class="finder-top">
          ${ICONS.search}
          <input id="finder-input" type="search" autocomplete="off" placeholder="${this.say('搜索作曲家、谱例名、Op. 27、韦伯恩、巴赫或讲义…', 'Search composers, scores, Webern, Bach, or lectures…')}" />
          <button class="round-btn" id="finder-close">${ICONS.close}</button>
        </div>
        <div id="finder-results" class="finder-results"></div>
      </div>
    `;

    const input = document.getElementById('finder-input') as HTMLInputElement;
    document.getElementById('finder-close')!.onclick = () => this.closeFinder();
    input.oninput = () => this.renderFinderRows(input.value);
    this.renderFinderRows('');
    input.focus();
  }

  private renderFinderRows(query: string): void {
    const q = query.trim().toLowerCase();
    const matchedComposers = this.composers.filter((c) => {
      if (this.finderSavedOnly && !this.favorites.has(`c:${c.id}`)) return false;
      if (!q) return true;
      return (
        c.name[0].toLowerCase().includes(q) ||
        c.name[1].toLowerCase().includes(q) ||
        c.lifespanLabel.includes(q) ||
        ERAS[c.era].join(' ').toLowerCase().includes(q) ||
        c.scores.some(
          (s) =>
            s.title[0].toLowerCase().includes(q) ||
            s.title[1].toLowerCase().includes(q) ||
            (s.tags || []).some((t) => t.toLowerCase().includes(q))
        )
      );
    });

    const matchedLessons = lessons.filter((l) => {
      if (this.finderSavedOnly && !this.favorites.has(favKey(l))) return false;
      if (!q) return false;
      return (
        l.title.join(' ').toLowerCase().includes(q) ||
        l.short.join(' ').toLowerCase().includes(q) ||
        l.id.includes(q)
      );
    });

    const heading = this.finderSavedOnly
      ? this.say(`我的收藏 · ${matchedComposers.length + matchedLessons.length}`, `Bookmarks · ${matchedComposers.length + matchedLessons.length}`)
      : !q
        ? this.say(`全部作曲家 · ${matchedComposers.length} 位`, `All Composers · ${matchedComposers.length}`)
        : this.say(`搜索结果 · ${matchedComposers.length + matchedLessons.length}`, `Results · ${matchedComposers.length + matchedLessons.length}`);

    const container = document.getElementById('finder-results')!;
    const rowsHtml = [
      ...matchedComposers.map((c) => {
        const hitScore = q
          ? c.scores.find(
              (s) =>
                s.title[0].toLowerCase().includes(q) ||
                s.title[1].toLowerCase().includes(q)
            )
          : c.scores[0];
        const subText = hitScore
          ? `${c.lifespanLabel} · ${hitScore.title[this.lang] || hitScore.title[0]} (${c.scores.length})`
          : `${c.lifespanLabel} · ${c.scores.length} ${this.say('份谱例', 'scores')}`;
        return `
          <button class="finder-row" data-finder-composer="${escapeHtml(c.id)}" ${hitScore ? `data-finder-score="${escapeHtml(hitScore.id)}"` : ''}>
            <em>${escapeHtml(ERAS[c.era][this.lang])}</em>
            <div>
              <strong>${escapeHtml(c.name[this.lang] || c.name[0])}</strong>
              <small>${escapeHtml(subText)}</small>
            </div>
          </button>`;
      }),
      ...matchedLessons.map(
        (l) => `
          <button class="finder-row" data-finder-lesson="${escapeHtml(l.id)}">
            <em>${escapeHtml(ERAS[l.era][this.lang])}</em>
            <div>
              <strong>${escapeHtml(l.title[this.lang])}</strong>
              <small>${this.say(`第 ${l.id} 讲 · PPTX`, `Lecture ${l.id} · PPTX`)}</small>
            </div>
          </button>`
      ),
    ];

    container.innerHTML =
      `<h4>${heading}</h4>` +
      (rowsHtml.length
        ? rowsHtml.join('')
        : `<p style="color:#8b8e94;font-size:14px;">${this.say('暂无匹配结果。', 'No matching results.')}</p>`);
  }

  private closeFinder(): void {
    this.finderOpen = false;
    this.finderModalEl.hidden = true;
  }

  private bindGlobalShortcuts(): void {
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        this.triggerCuratorAuth();
        return;
      }

      if (this.finderOpen) {
        if (e.key === 'Escape') this.closeFinder();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        this.openFinder(false);
        return;
      }

      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if (e.key === 'Escape') {
        if (document.getElementById('sloth-upload-modal')) {
          document.getElementById('sloth-upload-modal')?.remove();
          return;
        }
        if (document.getElementById('sloth-create-composer-modal')) {
          document.getElementById('sloth-create-composer-modal')?.remove();
          return;
        }
        if (document.getElementById('sloth-curator-modal')) {
          document.getElementById('sloth-curator-modal')?.remove();
          return;
        }
        if (this.readingComposer || this.readingLesson) {
          void this.closeReader();
        }
        return;
      }

      if ((this.readingComposer || this.readingLesson) && !this.readerBusy) {
        if (e.key === 'ArrowRight' || e.key === 'PageDown') {
          e.preventDefault();
          this.activeReader?.next();
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          this.activeReader?.prev();
          return;
        }
      } else if (!this.readingComposer && !this.readingLesson && this.section !== 'weekly') {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          this.foley.playHoverBrush();
          this.scene3d.stepCarousel(1);
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          this.foley.playHoverBrush();
          this.scene3d.stepCarousel(-1);
          return;
        }
        if (e.key === 'Enter') {
          const focused = this.scene3d.getFocusedEntry();
          if (focused) {
            e.preventDefault();
            this.handleSelectEntry(focused);
          }
          return;
        }
        if (e.key === '+' || e.key === '=') {
          e.preventDefault();
          this.scene3d.zoomIn();
          return;
        }
        if (e.key === '-') {
          e.preventDefault();
          this.scene3d.zoomOut();
          return;
        }
        if (e.key === '0') {
          e.preventDefault();
          this.scene3d.resetZoom();
          return;
        }
      }
    });
  }
}

void catalog;
void formatTime;
