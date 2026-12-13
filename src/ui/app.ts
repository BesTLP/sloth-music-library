import type { PageChangeDetail } from 'leafthrough';
import { LibraryFoley } from '../audio/foley';
import {
  bookById,
  books,
  catalog,
  createInitialShelfLayouts,
  ERAS,
  ERA_SPANS,
  favKey,
  getArtUrl,
  getAudioUrl,
  isLesson,
  lessonById,
  lessons,
  loadShelfLayouts,
  loadStored,
  saveStored,
  weeklyIssues,
} from '../data/library';
import { exportLessonPptx } from '../export/pptx';
import { mountFloatingLeafReader, type ActiveLeafReader } from '../reader/leafReader';
import { renderBookPages, type PageHotspot, type RenderedPageBundle } from '../reader/pageCanvasRenderer';
import { buildBookSpec } from '../scene/bookDimensions';
import { LibraryScene } from '../scene/libraryScene';
import type {
  BookPose,
  BookRecord,
  LessonRecord,
  QualityPreset,
  SectionMode,
  ShelfBayLayout,
  WeeklyIssue,
} from '../types';

const ICONS = {
  search: `<svg viewBox="0 0 24 24"><circle cx="10" cy="10" r="6.8"/><path d="m15 15 6 6"/></svg>`,
  saved: `<svg viewBox="0 0 24 24"><path d="M6 4Q6 3 7 3h10q1 0 1 1v17l-6-4.5L6 21z"/></svg>`,
  adjust: `<svg viewBox="0 0 24 24"><path d="M4 4v16m4-13v13m4-16v16m3-15 5 15"/></svg>`,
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
  overview: `<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>`,
};

const BINDING_LABELS: Record<string, [string, string]> = {
  leather: ['做旧真皮精装', 'Aged Leather Hardcover'],
  cloth: ['亚麻织布精装', 'Woven Linen Hardcover'],
  quarter: ['半皮半布古籍装', 'Quarter-Bound Edition'],
  artboard: ['艺术铜版精装', 'Art-Board Hardcover'],
};

const EDGE_LABELS: Record<string, [string, string]> = {
  gilt: ['24K 刷金书口', 'Gilt Edge'],
  deckle: ['复古毛边书口', 'Deckle Edge'],
  aged: ['做旧米黄书口', 'Aged Rag Paper'],
  cream: ['典藏本色纸口', 'Cream Archival Paper'],
};

const formatTime = (sec: number) => `0:${String(Math.floor(sec || 0)).padStart(2, '0')}`;

export class SlothLibraryApp {
  private uiRoot: HTMLElement;
  private stageEl: HTMLElement;
  private scene3d: LibraryScene;
  private foley = new LibraryFoley();

  private lang: 0 | 1 = Number(loadStored('en', 0)) === 1 ? 1 : 0;
  private section: SectionMode = 'scores';
  private quality: QualityPreset = loadStored<QualityPreset>('quality', 'high');
  private layouts: ShelfBayLayout[] = loadShelfLayouts();
  private favorites = new Set<string>(loadStored<string[]>('saves', []));

  private chosenBookId = 'mozart';
  private activeEraFocus: number | null = null;
  private editing = false;
  private selectedEditId = '';

  // In-Place Floating Conical Book Reader State
  private activeReader: ActiveLeafReader | null = null;
  private readingItem: BookRecord | LessonRecord | null = null;
  private readingBundle: RenderedPageBundle | null = null;
  private readingDetail: PageChangeDetail | null = null;
  private readingAudio: HTMLAudioElement | null = null;
  private readerBusy = false;
  private openSeq = 0;
  private plainDrawerOpen = false;
  private finderOpen = false;
  private finderSavedOnly = false;
  private scrubbing = false;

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
  private plainDrawerEl!: HTMLElement;
  private weeklyOverlayEl!: HTMLElement;
  private finderModalEl!: HTMLElement;
  private arrangerBarEl!: HTMLElement;
  private cyclesBadgeEl!: HTMLElement;
  private cyclesBtnEl!: HTMLButtonElement;
  private shelfCameraToolsEl!: HTMLElement;

  constructor(stageEl: HTMLElement, uiRoot: HTMLElement) {
    this.stageEl = stageEl;
    this.uiRoot = uiRoot;

    this.scene3d = new LibraryScene(stageEl, {
      onHoverBook: (item, x, y) => this.handleHoverBook(item, x, y),
      onSelectBook: (item) => this.handleSelectBook(item),
      onSelectEraPlaque: (era) => this.handleEraClick(era),
      onLayoutChanged: (layouts) => {
        this.layouts = layouts;
        saveStored('layout', layouts);
      },
      onBookHoverSound: () => this.foley.playHoverBrush(),
      onBookCloseSound: () => this.foley.playBookClose(),
      onCyclesSample: (active, spp, label) => this.updateCyclesBadge(active, spp, label),
      onFocusBook: (item) => this.handleFocusCarouselBook(item),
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

    this.renderChrome();

    await this.scene3d.init(this.layouts, this.favorites, this.lang, this.quality, (pct, msg) => {
      loaderFill.style.width = `${Math.max(6, pct)}%`;
      loaderText.textContent = msg;
    });

    this.updateTimelinePin(this.chosenBookId);
    this.bindGlobalShortcuts();

    (window as unknown as { __SLOTH_LOAD_MS?: number }).__SLOTH_LOAD_MS = Math.round(performance.now());
    requestAnimationFrame(() => loaderEl.classList.add('done'));
  }

  private renderChrome(): void {
    document.documentElement.lang = this.lang === 1 ? 'en' : 'zh-CN';
    document.title = this.say('树懒音乐研习室 · Cycles 3D 古典音乐书房', 'Sloth Music Studio · 3D Classical Library');

    this.uiRoot.innerHTML = `
      <header class="mast">
        <nav class="nav" aria-label="${this.say('主导航', 'Navigation')}">
          <button data-nav="scores" class="${this.section === 'scores' ? 'active' : ''}">${this.say('谱例分析', 'Scores')}</button>
          <button data-nav="history" class="${this.section === 'history' ? 'active' : ''}">${this.say('历史 PPT', 'History PPT')}</button>
          <button data-nav="weekly" class="${this.section === 'weekly' ? 'active' : ''}">${this.say('每周研读', 'Weekly')}</button>
        </nav>

        <button class="brand" data-action="overview" title="${this.say('返回书房全景', 'Full bookcase panorama')}">
          <svg viewBox="-1 -44 24 59" aria-hidden="true">
            <path d="M11.6 0.08 C12.4 0.08 13.2 -0 13.8 -0.12 C14.2 -0.2 14.3 -0.24 14.3 0.16 C14.7 2.32 15.2 5.08 15.2 6.6 C15.2 11.3 12 11.9 10.1 11.9 C8.4 11.9 7.56 11.4 7.56 11 C7.56 10.8 7.84 10.6 8.56 10.4 C9.56 10.2 10.7 9.28 10.7 7.44 C10.7 5.68 9.6 4.16 7.64 4.16 C5.52 4.16 4.24 5.84 4.24 7.84 C4.24 9.92 5.48 13 10.3 13 C12.4 13 16.6 12.1 16.6 6.64 C16.6 4.84 16 1.8 15.7 -0.2 C15.6 -0.56 15.6 -0.56 16.1 -0.72 C19.3 -2 21.5 -4.72 21.5 -8.36 C21.5 -12.4 18.5 -16.1 13.8 -16.1 C12.9 -16.1 12.9 -16.1 12.8 -16.6 L12 -21.3 C12 -21.7 12 -21.7 12.2 -21.9 C15.7 -25.3 18.3 -29 18.3 -34.1 C18.3 -36.9 17.5 -39.6 16.2 -41.5 C15.8 -42.2 14.9 -43.1 14.6 -43.1 C14.1 -43.1 13.1 -42.3 12.5 -41.6 C10.1 -39 9.36 -35 9.36 -31.6 C9.36 -29.8 9.56 -27.7 9.8 -26.4 C9.84 -26 9.88 -26 9.52 -25.6 C4.92 -21.8 0 -17.2 0 -10.8 C0 -5.2 3.8 0.08 11.6 0.08 ZM2.56 -8.64 C2.56 -14 6.52 -17.5 10.4 -20.6 C10.8 -20.9 10.8 -20.8 10.9 -20.5 L11.6 -16.4 C11.6 -15.8 11.6 -15.8 11.1 -15.6 C8.24 -14.6 6.44 -12.1 6.44 -9.4 C6.44 -6.52 7.92 -4.48 10.1 -3.76 C10.4 -3.64 10.8 -3.56 11 -3.56 C11.2 -3.56 11.4 -3.72 11.4 -3.92 C11.4 -4.12 11.1 -4.24 10.9 -4.32 C9.52 -4.88 8.56 -6.28 8.56 -7.76 C8.56 -9.56 9.84 -11 11.8 -11.5 C12.3 -11.6 12.4 -11.6 12.4 -11.2 L14 -1.68 C14.1 -1.36 14 -1.36 13.6 -1.24 C13 -1.16 12.4 -1.08 11.8 -1.08 C6.16 -1.08 2.56 -4.2 2.56 -8.64 ZM15 -38.2 C16.1 -38.2 17 -37.3 17 -35.6 C17 -32 13.9 -29.2 11.4 -26.9 C11.2 -26.7 11 -26.8 11 -27.2 C10.8 -28 10.8 -29.1 10.8 -30.1 C10.8 -35.1 13.1 -38.2 15 -38.2 ZM14.1 -11.8 C16.7 -11.5 18.8 -9.36 18.8 -6.52 C18.8 -4.52 17.6 -2.88 15.8 -2 C15.4 -1.8 15.4 -1.8 15.3 -2.16 L13.8 -11.3 C13.7 -11.7 13.7 -11.8 14.1 -11.8 Z" fill="currentColor"/>
          </svg>
          <span>
            <strong>${this.say('树懒音乐研习室', 'Sloth Music Studio')}</strong>
            <small>${this.say('SLOTH MUSIC STUDIO', 'CLASSICAL MUSIC LIBRARY')}</small>
          </span>
        </button>

        <div class="tools">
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
          <button class="pill-btn" data-action="mute" title="${this.say('书房音效开关', 'Toggle library foley')}">
            ${this.foley.muted ? ICONS.soundOff : ICONS.soundOn}
          </button>
          <button class="pill-btn" data-action="lang">${this.lang === 1 ? '中文' : 'EN'}</button>
          <button class="round-btn" data-action="search" title="${this.say('搜索书目 (Ctrl+K)', 'Search (Ctrl+K)')}">${ICONS.search}</button>
          <button class="round-btn" data-action="saved" title="${this.say('我的收藏', 'Bookmarks')}">${ICONS.saved}</button>
        </div>
      </header>

      <!-- Cycles Path Tracing Status Pill -->
      <div id="cycles-badge" class="cycles-badge" hidden>
        <span class="cycles-dot"></span>
        <span id="cycles-badge-text">Cycles Path Tracing</span>
      </div>

      <!-- Shelf Arranger Top Bar (unused in bookcase-free infinite row) -->
      <div id="arranger-bar" class="arranger-bar" hidden></div>

      <!-- Subtle Warm-Brass Infinite Carousel Edge Navigation Arrows -->
      <div id="shelf-camera-tools" class="carousel-arrows" ${this.section === 'weekly' ? 'hidden' : ''}>
        <button class="carousel-arrow-btn prev" data-action="carousel-prev" title="${this.say('上一册 (←)', 'Previous (←)')}">${ICONS.prev}</button>
        <button class="carousel-arrow-btn next" data-action="carousel-next" title="${this.say('下一册 (→)', 'Next (→)')}">${ICONS.next}</button>
      </div>

      <!-- Bottom Brushed Brass Timeline Ruler -->
      <footer id="timeline" class="timeline" ${this.section === 'weekly' ? 'hidden' : ''}>
        <div id="rail-track" class="rail-track" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="95">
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

      <!-- Hover Parchment Tooltip -->
      <div id="book-note" class="book-note" hidden></div>

      <!-- Dedicated Blurred Backdrop Layer (z=44): blurs ONLY the walnut bookcase behind the sharp foreground 3D book! -->
      <div id="reader-backdrop" class="reader-backdrop" hidden></div>

      <!-- Dedicated Full-Viewport Sharp 3D Openable Book Canvas (z=46): ONE single book flies off shelf & opens directly! -->
      <div id="reader-book-stage" class="reader-book-stage" hidden></div>

      <!-- Minimal Floating Reader Chrome (z=48, pointer-events: none except top bar & bottom brass dock!) -->
      <div id="reader-hud" class="reader-hud" hidden>
        <div class="reader-top">
          <span id="reader-title" class="reader-title"></span>
          <div class="reader-top-actions">
            <button id="btn-plain" class="pill-btn" data-action="plain">${ICONS.text}<span>${this.say('文本视图', 'Text View')}</span></button>
            <button id="btn-reader-fav" class="round-btn" data-action="favorite" title="${this.say('收藏红丝带', 'Bookmark')}">${ICONS.saved}</button>
            <button class="round-btn" data-action="close-reader" title="${this.say('合上书本 (Esc)', 'Close book (Esc)')}">${ICONS.close}</button>
          </div>
        </div>
        <div class="reader-bottom-wrap">
          <div id="reader-hint" class="reader-hint">${this.say('拖动书页四角即可柔性卷曲翻页 · 点击空白处合上回到书架', 'Drag any page corner to curl & turn · Click outside to close')}</div>
          <div id="reader-dock" class="reader-dock"></div>
        </div>
      </div>

      <!-- Accessible Copyable Plain Text Drawer -->
      <aside id="plain-drawer" class="plain-drawer" hidden></aside>

      <!-- Weekly Reading Editorial Gallery -->
      <section id="weekly-overlay" class="weekly-overlay" ${this.section === 'weekly' ? '' : 'hidden'}>
        <div class="weekly-head"><span></span><h2>${this.say('每周研读', 'Weekly Reading')}</h2><span></span></div>
        <div class="weekly-grid">
          ${weeklyIssues
            .map(
              (iss) => `
            <button class="weekly-card" data-issue="${iss.index}">
              <img src="${getArtUrl(iss.img)}" alt="${iss.title[this.lang]}" />
              <div>
                <em>Vol. 0${iss.index + 1}   /   ${isLesson(iss.item) ? this.say(`第 ${iss.item.id} 讲`, `Lecture ${iss.item.id}`) : iss.item.composer[this.lang]}</em>
                <strong>${iss.title[this.lang]}</strong>
                <p>${iss.sub[this.lang]}</p>
              </div>
              <span class="round-btn">${ICONS.next}</span>
            </button>`
            )
            .join('')}
        </div>
      </section>

      <!-- Search & Bookmarks Modal -->
      <div id="finder-modal" class="finder-modal" hidden></div>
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
    this.plainDrawerEl = document.getElementById('plain-drawer')!;
    this.weeklyOverlayEl = document.getElementById('weekly-overlay')!;
    this.finderModalEl = document.getElementById('finder-modal')!;
    this.arrangerBarEl = document.getElementById('arranger-bar')!;
    this.cyclesBadgeEl = document.getElementById('cycles-badge')!;
    this.cyclesBtnEl = document.getElementById('btn-cycles') as HTMLButtonElement;
    this.shelfCameraToolsEl = document.getElementById('shelf-camera-tools')!;

    this.wireChromeEvents();
  }

  private wireChromeEvents(): void {
    this.uiRoot.onclick = (e) => {
      const target = (e.target as HTMLElement).closest('button');
      if (!target) {
        if (e.target === this.finderModalEl) this.closeFinder();
        if (
          this.readingItem &&
          (e.target === this.readerHudEl || (e.target as HTMLElement).classList.contains('reader-center-area'))
        ) {
          this.closeReader();
        }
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
        if (iss) this.openReader(iss.item, iss);
        return;
      }

      if (target.dataset.related) {
        const rel = bookById.get(target.dataset.related);
        if (rel) this.openReader(rel, null);
        return;
      }

      if (target.dataset.finderBook) {
        const b = bookById.get(target.dataset.finderBook);
        this.closeFinder();
        if (b) this.openReader(b, null);
        return;
      }

      if (target.dataset.finderLesson) {
        const l = lessonById.get(target.dataset.finderLesson);
        this.closeFinder();
        if (l) this.openReader(l, null);
        return;
      }

      if (target.dataset.pose) {
        this.applyPose(target.dataset.pose as BookPose);
        return;
      }

      if (target.dataset.nudge) {
        this.nudgeSelectedBook(Number(target.dataset.nudge));
        return;
      }

      switch (target.dataset.action) {
        case 'overview':
          if (this.readingItem) this.closeReader();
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
          this.toggleCyclesMode();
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
          this.updateTimelinePin(this.chosenBookId);
          if (this.readingItem) this.openReader(this.readingItem, null);
          break;
        case 'search':
          this.openFinder(false);
          break;
        case 'saved':
          this.openFinder(true);
          break;
        case 'adjust':
          this.toggleArranger();
          break;
        case 'reset-layout':
          this.layouts = createInitialShelfLayouts();
          saveStored('layout', this.layouts);
          this.scene3d.applyScoreLayouts(this.layouts, false);
          this.renderArrangerBar();
          break;
        case 'done-arrange':
          this.toggleArranger(false);
          break;
        case 'close-reader':
          this.closeReader();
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
          this.toggleAudioPlayback();
          break;
        case 'download-pptx':
          if (this.readingItem && isLesson(this.readingItem)) {
            const blob = exportLessonPptx(this.readingItem, this.lang);
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `${this.say('第 ' + this.readingItem.id + ' 讲', 'Lecture ' + this.readingItem.id)} - ${this.readingItem.title[this.lang]}.pptx`;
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

    // Brass Timeline Scrubber Pointer Drag (works for both 96 scores & 38 lessons!)
    const scrubAt = (clientX: number) => {
      const rect = this.railTrackEl.getBoundingClientRect();
      const t = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const list = this.section === 'history' ? lessons : books;
      const idx = Math.min(list.length - 1, Math.floor(t * list.length));
      const item = list[idx];
      if (!item) return;
      this.chosenBookId = item.id;
      this.railPinEl.style.left = `${t * 100}%`;
      this.scene3d.focusBook(item.id);
      this.syncEraButtons(item.era);
      this.handleHoverBook(item, clientX, rect.top - 16);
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
    if (this.readingItem) this.closeReader();
    if (this.editing) this.toggleArranger(false);
    this.section = next;

    this.uiRoot.querySelectorAll<HTMLButtonElement>('[data-nav]').forEach((b) => {
      b.classList.toggle('active', b.dataset.nav === next);
    });

    const adjustBtn = this.uiRoot.querySelector<HTMLButtonElement>('[data-action="adjust"]');
    if (adjustBtn) adjustBtn.hidden = next !== 'scores';

    this.weeklyOverlayEl.hidden = next !== 'weekly';
    this.timelineEl.hidden = next === 'weekly';
    this.shelfCameraToolsEl.hidden = next === 'weekly';
    const zoomCtrl = this.uiRoot.querySelector<HTMLElement>('.zoom-control');
    if (zoomCtrl) zoomCtrl.hidden = next === 'weekly';

    if (next === 'scores' || next === 'history') {
      this.scene3d.setShelfMode(next);
    }
  }

  private handleEraClick(era: number): void {
    if (this.readingItem) return;
    this.activeEraFocus = era;
    this.scene3d.focusEra(era);
    this.syncEraButtons(era);
  }

  private updateZoomLabel(zoom: number): void {
    const el = document.getElementById('btn-zoom-reset');
    if (el) el.textContent = `${Math.round(zoom * 100)}%`;
  }

  private handleFocusCarouselBook(item: BookRecord | LessonRecord): void {
    this.chosenBookId = item.id;
    this.activeEraFocus = item.era;
    this.syncEraButtons(item.era);
    if (isLesson(item)) {
      const idx = lessons.findIndex((l) => l.id === item.id);
      if (idx >= 0 && this.railPinEl) {
        this.railPinEl.style.left = `${((idx + 0.5) / lessons.length) * 100}%`;
      }
    } else {
      this.updateTimelinePin(item.id);
    }
  }

  private syncEraButtons(highlightEra?: number): void {
    const active = highlightEra ?? this.activeEraFocus;
    this.uiRoot.querySelectorAll<HTMLButtonElement>('.era-btn').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.era) === active);
    });
  }

  private updateTimelinePin(bookId: string): void {
    const b = bookById.get(bookId);
    if (!b || !this.railPinEl) return;
    this.railPinEl.style.left = `${((b.no + 0.5) / books.length) * 100}%`;
  }

  private handleHoverBook(item: BookRecord | LessonRecord | null, sx: number, sy: number): void {
    if (!item || this.readingItem || this.finderOpen) {
      this.noteEl.hidden = true;
      return;
    }

    const title = item.title[this.lang] || item.title[0];
    const subtitle = isLesson(item)
      ? `${ERAS[item.era][this.lang]} · ${this.say(`第 ${item.id} 讲`, `Lecture ${item.id}`)}`
      : `${item.composer[this.lang]} · ${item.year[this.lang]}`;
    const hasAudio = !isLesson(item) && Boolean(getAudioUrl(item.id));

    let specLine = '';
    if (!isLesson(item)) {
      const sp = buildBookSpec(item);
      const bLbl = BINDING_LABELS[sp.bindingKind][this.lang];
      const eLbl = EDGE_LABELS[sp.edgeFinish][this.lang];
      specLine = `${bLbl} · ${(sp.height * 100).toFixed(1)}×${(sp.thickness * 100).toFixed(1)} cm · ${eLbl}`;
    } else {
      specLine = this.say('精装音乐史讲义 · 支持下载 PPTX', 'Hardcover Lecture · PPTX Export');
    }

    this.noteEl.innerHTML = `
      <strong>${title}</strong>
      <div class="sub"><span>${subtitle}</span>${hasAudio ? `<span>♪ ${this.say('含钢琴示范', 'Audio')}</span>` : ''}</div>
      <div class="spec">${specLine}</div>
    `;
    this.noteEl.hidden = false;

    const nw = this.noteEl.offsetWidth;
    const nh = this.noteEl.offsetHeight;
    const left = Math.max(12, Math.min(window.innerWidth - nw - 12, sx - nw / 2));
    const top = sy - nh - 22 > 76 ? sy - nh - 22 : Math.min(window.innerHeight - nh - 110, sy + 24);
    this.noteEl.style.left = `${left}px`;
    this.noteEl.style.top = `${top}px`;
  }

  private handleSelectBook(item: BookRecord | LessonRecord): void {
    if (this.editing && !isLesson(item)) {
      this.selectedEditId = item.id;
      this.scene3d.setEditing(true, item.id);
      this.renderArrangerBar();
      return;
    }
    this.openReader(item, null);
  }

  private async openReader(item: BookRecord | LessonRecord, issue: WeeklyIssue | null): Promise<void> {
    if (this.readerBusy) return;
    this.readerBusy = true;
    const seq = ++this.openSeq;

    this.stopAudio();
    this.foley.playBookOpen();

    const wasAlreadyOpen = Boolean(this.activeReader);
    if (this.activeReader) {
      this.activeReader.dispose();
      this.activeReader = null;
    }

    this.mastEl.hidden = true;
    this.noteEl.hidden = true;
    this.weeklyOverlayEl.hidden = true;
    this.timelineEl.hidden = true;
    this.shelfCameraToolsEl.hidden = true;
    this.plainDrawerOpen = false;
    this.plainDrawerEl.hidden = true;

    this.readingItem = item;
    if (!isLesson(item)) {
      this.chosenBookId = item.id;
      this.updateTimelinePin(item.id);
    }

    const headSub = issue
      ? this.say('每周研读', 'Weekly Reading')
      : ERAS[item.era][this.lang];
    const headWho = isLesson(item)
      ? this.say(`第 ${item.id} 讲`, `Lecture ${item.id}`)
      : item.composer[this.lang];

    this.readerTitleEl.textContent = `${headSub}   /   ${headWho}   ·   ${(issue?.title || item.title)[this.lang]}`;
    this.readerHintEl.classList.remove('fade');
    this.syncReaderFavoriteButton();

    const spec = this.scene3d.getSpec(item);

    // Capture exact 3D world pose of the clicked shelf book (if opening directly from the shelf!)
    const launchPose = !wasAlreadyOpen && !issue
      ? this.scene3d.getBookWorldLaunchPose(item.id, isLesson(item))
      : null;

    // Render crisp high-DPI book pages (~45ms) before lifting so the exact single book flies off cleanly!
    const bundle = await renderBookPages(item, spec, this.scene3d.pbr, this.lang, issue);
    if (seq !== this.openSeq) {
      this.readerBusy = false;
      return;
    }

    // Prepare layered foreground overlay:
    //   z=44 #reader-backdrop   (blurs ONLY the walnut shelf behind the book!)
    //   z=46 #reader-book-stage (sharp full-viewport ONE single 3D book flying off shelf & opening!)
    //   z=48 #reader-hud        (minimal top title bar & bottom brass dock fading in softly!)
    this.readerBackdropEl.hidden = false;
    this.readerBackdropEl.classList.remove('active');
    this.readerBookStageEl.hidden = false;
    this.readerHudEl.hidden = false;
    this.readerHudEl.classList.remove('open');

    // Mount the ONE unified 3D book at the EXACT shelf slot pixel BEFORE hiding the shelf mesh -> ZERO flash!
    this.activeReader = await mountFloatingLeafReader(
      this.readerBookStageEl,
      item,
      spec,
      this.scene3d.pbr,
      this.lang,
      issue,
      {
        onPageChange: (detail, b) => this.handleReaderPageChange(detail, b),
        onTurnStart: () => {
          this.foley.playPageTurn();
          this.readerHintEl?.classList.add('fade');
        },
        onClickOutside: () => void this.closeReader(),
        onBackdropTarget: (blurred) => {
          this.readerBackdropEl.classList.toggle('active', blurred);
        },
        onHotspotClick: (hs) => this.handlePageHotspotClick(hs),
      },
      { launchPose, startClosed: true, preRenderedBundle: bundle }
    );
    this.readingBundle = this.activeReader.bundle;
    this.renderReaderDock();

    // Hide the clicked shelf book & render 1 clean background frame showing the authentic EMPTY SLOT on the walnut shelf,
    // then pause the background shelf loop for buttery 60 FPS reading!
    if (launchPose) {
      this.scene3d.setShelfBookTaken(item.id, isLesson(item));
    }
    this.scene3d.setModalPaused(true);

    // Trigger ONE continuous seamless motion: THIS EXACT BOOK pulls out, glides to eyes & opens its cover directly!
    const flyPromise = this.activeReader.flyFromShelfAndOpen();
    window.setTimeout(() => {
      if (seq === this.openSeq) this.readerHudEl.classList.add('open');
    }, launchPose ? 340 : 60);

    await flyPromise;
    this.readerBusy = false;
  }

  private async closeReader(): Promise<void> {
    if (this.readerBusy) return;
    this.readerBusy = true;
    this.openSeq++;
    this.stopAudio();
    this.plainDrawerOpen = false;
    this.plainDrawerEl.hidden = true;
    this.readerHudEl.classList.remove('open');

    // ONE continuous reverse motion: THIS EXACT BOOK closes its cover & arcs cleanly back into its empty shelf slot!
    if (this.activeReader) {
      await this.activeReader.closeAndFlyBackToShelf();
      this.activeReader.dispose();
      this.activeReader = null;
    }

    // Restore the 3D shelf book on the exact landing frame -> zero pop, zero duplicate!
    this.scene3d.setShelfBookTaken(null);
    this.foley.playBookClose();
    this.scene3d.setModalPaused(false);

    this.readingItem = null;
    this.readingBundle = null;
    this.readingDetail = null;
    this.readerBackdropEl.classList.remove('active');
    this.readerBackdropEl.hidden = true;
    this.readerBookStageEl.hidden = true;
    this.readerHudEl.hidden = true;

    this.mastEl.hidden = false;
    this.weeklyOverlayEl.hidden = this.section !== 'weekly';
    this.timelineEl.hidden = this.section === 'weekly';
    this.shelfCameraToolsEl.hidden = this.section === 'weekly';
    this.readerBusy = false;
  }

  private handleReaderPageChange(detail: PageChangeDetail, bundle: RenderedPageBundle): void {
    this.readingDetail = detail;
    this.readingBundle = bundle;
    this.renderReaderDock();
    if (this.plainDrawerOpen) this.renderPlainDrawer();
  }

  private renderReaderDock(): void {
    const bundle = this.readingBundle;
    const d = this.readingDetail;
    if (!bundle || !d || !this.readingItem) return;

    const atStart = d.page === 0;
    const atEnd = d.page >= d.pageCount - 1;
    const spreadLabel =
      d.page === 0
        ? this.say('封面', 'Cover')
        : d.page >= d.pageCount - 1
          ? this.say('封底', 'Back')
          : `${d.visiblePages.map((p) => p).join('–')} / ${d.pageCount - 2}`;

    const audioId = bundle.audioBookId;
    const dur = audioId ? catalog.durations[audioId] || 0 : 0;
    const isPlaying = Boolean(this.readingAudio && !this.readingAudio.paused);
    const curSec = this.readingAudio?.currentTime || 0;

    let extrasHtml = '';
    if (bundle.isLesson) {
      extrasHtml += `<button class="pill-btn active" data-action="download-pptx">${ICONS.download}<span>${this.say('下载课件 PPTX', 'Download PPTX')}</span></button>`;
    }
    for (const ln of bundle.links.slice(0, 2)) {
      extrasHtml += `<a class="pill-btn" href="${ln.url}" target="_blank" rel="noopener noreferrer">↗ ${ln.label.slice(0, 16)}</a>`;
    }
    for (const rel of bundle.relatedBooks.slice(0, 2)) {
      extrasHtml += `<button class="pill-btn" data-related="${rel.id}">↳ ${rel.spine[this.lang]}</button>`;
    }

    this.readerDockEl.innerHTML = `
      <div class="dock-turner">
        <button class="round-btn" data-action="prev-page" ${atStart ? 'disabled' : ''} title="${this.say('上一页', 'Previous')}">${ICONS.prev}</button>
        <span class="dock-count">${spreadLabel}</span>
        <button class="round-btn" data-action="next-page" ${atEnd ? 'disabled' : ''} title="${this.say('下一页', 'Next')}">${ICONS.next}</button>
      </div>
      ${
        audioId
          ? `
        <div class="dock-audio">
          <button id="btn-audio-play" class="round-btn" data-action="play-audio" title="${this.say('播放/暂停钢琴示范', 'Play/Pause')}">
            ${isPlaying ? ICONS.pause : ICONS.play}
          </button>
          <div class="dock-audio-track">
            <div class="dock-audio-meta">
              <span>${this.say('钢琴示范音频', 'Piano Demo')}</span>
              <span id="audio-stamp">${formatTime(curSec)} / ${formatTime(dur)}</span>
            </div>
            <input id="audio-range" type="range" min="0" max="${dur}" step="0.05" value="${curSec}" />
          </div>
        </div>`
          : ''
      }
      <div class="dock-extras">${extrasHtml}</div>
    `;

    const range = document.getElementById('audio-range') as HTMLInputElement | null;
    if (range) {
      range.oninput = () => {
        const val = Number(range.value);
        if (this.readingAudio) this.readingAudio.currentTime = val;
        const st = document.getElementById('audio-stamp');
        if (st) st.textContent = `${formatTime(val)} / ${formatTime(dur)}`;
      };
    }
  }

  private handlePageHotspotClick(hs: PageHotspot): void {
    switch (hs.kind) {
      case 'audio':
        this.toggleAudioPlayback();
        break;
      case 'link':
        if (hs.url) window.open(hs.url, '_blank', 'noopener,noreferrer');
        break;
      case 'related-book':
        if (hs.bookId) {
          const target = bookById.get(hs.bookId);
          if (target) void this.openReader(target, null);
        }
        break;
      case 'download-pptx':
        if (this.readingItem && isLesson(this.readingItem)) {
          const blob = exportLessonPptx(this.readingItem, this.lang);
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `${this.say('第 ' + this.readingItem.id + ' 讲', 'Lecture ' + this.readingItem.id)} - ${this.readingItem.title[this.lang]}.pptx`;
          a.click();
          window.setTimeout(() => URL.revokeObjectURL(a.href), 6000);
        }
        break;
    }
  }

  private syncInPageAudioVisual(playing: boolean): void {
    const updatedIdx = this.readingBundle?.repaintAudioState?.(playing);
    if (typeof updatedIdx === 'number') {
      this.activeReader?.refreshPageTexture(updatedIdx);
    }
  }

  private toggleAudioPlayback(): void {
    const audioId = this.readingBundle?.audioBookId;
    if (!audioId) return;
    const url = getAudioUrl(audioId);
    if (!url) return;

    if (this.readingAudio && !this.readingAudio.paused) {
      this.readingAudio.pause();
      this.syncInPageAudioVisual(false);
      this.renderReaderDock();
      return;
    }

    if (!this.readingAudio) {
      const a = new Audio(url);
      this.readingAudio = a;
      const dur = catalog.durations[audioId] || 0;
      const slider = document.getElementById('audio-range') as HTMLInputElement | null;
      if (slider) a.currentTime = Number(slider.value) || 0;

      a.ontimeupdate = () => {
        const r = document.getElementById('audio-range') as HTMLInputElement | null;
        const st = document.getElementById('audio-stamp');
        if (r) r.value = String(a.currentTime);
        if (st) st.textContent = `${formatTime(a.currentTime)} / ${formatTime(dur)}`;
      };
      a.onended = () => {
        a.currentTime = 0;
        this.syncInPageAudioVisual(false);
        this.renderReaderDock();
      };
      a.onplay = () => {
        const btn = document.getElementById('btn-audio-play');
        if (btn) btn.innerHTML = ICONS.pause;
        this.syncInPageAudioVisual(true);
      };
      a.onpause = () => {
        const btn = document.getElementById('btn-audio-play');
        if (btn) btn.innerHTML = ICONS.play;
        this.syncInPageAudioVisual(false);
      };
    }

    this.readingAudio.play().catch(() => {});
  }

  private stopAudio(): void {
    if (this.readingAudio) {
      this.readingAudio.pause();
      this.readingAudio.src = '';
      this.readingAudio = null;
    }
  }

  private toggleFavoriteCurrent(): void {
    if (!this.readingItem) return;
    const key = favKey(this.readingItem);
    if (this.favorites.has(key)) this.favorites.delete(key);
    else this.favorites.add(key);
    saveStored('saves', [...this.favorites]);
    this.scene3d.setFavorites(this.favorites);
    this.syncReaderFavoriteButton();
  }

  private syncReaderFavoriteButton(): void {
    if (!this.readingItem) return;
    const saved = this.favorites.has(favKey(this.readingItem));
    this.readerFavBtn.style.filter = saved ? 'brightness(1.22)' : 'none';
    this.readerFavBtn.style.boxShadow = saved
      ? '0 0 16px rgba(240,192,102,0.8), inset 0 1px #fff'
      : '';
  }

  private renderPlainDrawer(): void {
    if (!this.plainDrawerOpen || !this.readingBundle || !this.readingItem) {
      this.plainDrawerEl.hidden = true;
      return;
    }
    const vis = this.readingDetail?.visiblePages || [1, 2];
    const blocks = vis
      .map((idx) => this.readingBundle!.plainTexts[idx])
      .filter(Boolean)
      .join('\n\n────────────────\n\n');

    this.plainDrawerEl.innerHTML = `
      <h3>${this.readingItem.title[this.lang]}</h3>
      <pre>${blocks || this.say('当前为封面/封底页，请翻至内页查看正文。', 'Currently on cover page. Turn to inner pages for text.')}</pre>
    `;
    this.plainDrawerEl.hidden = false;
  }

  // Shelf Arrangement Mode
  private toggleArranger(force?: boolean): void {
    this.editing = force ?? !this.editing;
    if (!this.editing) this.selectedEditId = '';
    this.scene3d.setEditing(this.editing, this.selectedEditId);
    this.arrangerBarEl.hidden = !this.editing;
    if (this.editing) this.renderArrangerBar();
  }

  private renderArrangerBar(): void {
    const item = this.selectedEditId ? bookById.get(this.selectedEditId) : null;
    let currentPose: BookPose | '' = '';
    if (item) {
      const g = this.layouts[item.era];
      currentPose = g.face === item.id ? 'face' : g.stack.includes(item.id) ? 'flat' : 'up';
    }

    this.arrangerBarEl.innerHTML = `
      <span style="color:#fae5b8;font-size:15px;">
        ${item ? `${this.say('已选：', 'Selected: ')}<strong>${item.title[this.lang]}</strong>` : this.say('在 3D 书架上点击任意一本书以调整摆放姿态与位置', 'Click any book on the 3D shelf to arrange its pose or order')}
      </span>
      <div class="arranger-group">
        <button class="pill-btn ${currentPose === 'up' ? 'active' : ''}" data-pose="up" ${!item ? 'disabled' : ''}>${this.say('竖放', 'Spine Out')}</button>
        <button class="pill-btn ${currentPose === 'face' ? 'active' : ''}" data-pose="face" ${!item ? 'disabled' : ''}>${this.say('展架朝外', 'Face Out')}</button>
        <button class="pill-btn ${currentPose === 'flat' ? 'active' : ''}" data-pose="flat" ${!item ? 'disabled' : ''}>${this.say('横叠平放', 'Lay Flat')}</button>
        <button class="pill-btn" data-nudge="-1" ${!item ? 'disabled' : ''}>←</button>
        <button class="pill-btn" data-nudge="1" ${!item ? 'disabled' : ''}>→</button>
      </div>
      <div class="arranger-group">
        <button class="pill-btn" data-action="reset-layout">${this.say('恢复默认', 'Reset')}</button>
        <button class="pill-btn active" data-action="done-arrange">${this.say('完成整理', 'Done')}</button>
      </div>
    `;
  }

  private applyPose(pose: BookPose): void {
    const item = bookById.get(this.selectedEditId);
    if (!item) return;
    const g = this.layouts[item.era];
    g.stack = g.stack.filter((id) => id !== item.id);
    if (g.face === item.id) g.face = null;
    if (pose === 'face') g.face = item.id;
    if (pose === 'flat') {
      g.stack.push(item.id);
      if (g.stack.length > 5) g.stack.shift();
    }
    saveStored('layout', this.layouts);
    this.scene3d.applyScoreLayouts(this.layouts, false);
    this.renderArrangerBar();
  }

  private nudgeSelectedBook(delta: number): void {
    const item = bookById.get(this.selectedEditId);
    if (!item) return;
    const g = this.layouts[item.era];
    const idx = g.ids.indexOf(item.id);
    const nextIdx = Math.max(0, Math.min(g.ids.length - 1, idx + delta));
    if (idx === nextIdx) return;
    g.ids.splice(idx, 1);
    g.ids.splice(nextIdx, 0, item.id);
    saveStored('layout', this.layouts);
    this.scene3d.applyScoreLayouts(this.layouts, false);
  }

  // Cycles Path Tracing Refinement Toggle
  private async toggleCyclesMode(): Promise<void> {
    if (this.readingItem) return;
    const active = await this.scene3d.toggleCyclesRefine();
    this.cyclesBtnEl.classList.toggle('active', active);
  }

  private updateCyclesBadge(active: boolean, spp: number, label: string): void {
    this.cyclesBtnEl.classList.toggle('active', active);
    this.cyclesBadgeEl.hidden = !active;
    const txt = document.getElementById('cycles-badge-text');
    if (txt && active) {
      txt.textContent = `${label} · ${spp} SPP`;
    }
  }

  // Search & Bookmarks Modal
  private openFinder(savedOnly: boolean): void {
    this.finderOpen = true;
    this.finderSavedOnly = savedOnly;
    this.noteEl.hidden = true;
    this.finderModalEl.innerHTML = `
      <div class="finder-box">
        <div class="finder-head">
          ${savedOnly ? ICONS.saved : ICONS.search}
          <input id="finder-input" type="search" autocomplete="off"
            placeholder="${savedOnly ? this.say('搜索我的收藏...', 'Search bookmarks...') : this.say('搜索 96 册谱例、作曲家或 38 讲课件...', 'Search works, composers or lectures...')}" />
          <button class="round-btn" id="finder-close">${ICONS.close}</button>
        </div>
        <div id="finder-results" class="finder-results"></div>
      </div>
    `;
    this.finderModalEl.hidden = false;

    const input = document.getElementById('finder-input') as HTMLInputElement;
    document.getElementById('finder-close')!.onclick = () => this.closeFinder();
    input.oninput = () => this.renderFinderRows(input.value);
    this.renderFinderRows('');
    input.focus();
  }

  private renderFinderRows(query: string): void {
    const q = query.trim().toLowerCase();
    const all: (BookRecord | LessonRecord)[] = [...books, ...lessons];
    let rows = all.filter((it) => {
      if (this.finderSavedOnly && !this.favorites.has(favKey(it))) return false;
      if (!q) return true;
      const hay = [
        it.title.join(' '),
        ERAS[it.era].join(' '),
        isLesson(it) ? `${it.id} ${it.short.join(' ')}` : `${it.composer.join(' ')} ${it.surname} ${it.code || ''} ${it.date}`,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });

    if (!q && !this.finderSavedOnly) {
      rows = books.filter((b) => Boolean(b.svg));
    }

    const heading = this.finderSavedOnly
      ? this.say(`我的收藏 · ${rows.length}`, `Bookmarks · ${rows.length}`)
      : !q
        ? this.say(`含钢琴试听与矢量乐谱的谱例 · ${rows.length}`, `Scores with Audio & Notation · ${rows.length}`)
        : this.say(`搜索结果 · ${rows.length}`, `Results · ${rows.length}`);

    const container = document.getElementById('finder-results')!;
    container.innerHTML =
      `<h4>${heading}</h4>` +
      (rows.length
        ? rows
            .map(
              (it) => `
          <button class="finder-row" ${isLesson(it) ? `data-finder-lesson="${it.id}"` : `data-finder-book="${it.id}"`}>
            <em>${ERAS[it.era][this.lang]}</em>
            <div>
              <strong>${it.title[this.lang]}</strong>
              <small>${isLesson(it) ? this.say(`第 ${it.id} 讲 · PPTX`, `Lecture ${it.id} · PPTX`) : `${it.composer[this.lang]} ${it.code || ''}`}</small>
            </div>
          </button>`
            )
            .join('')
        : `<p style="color:#7d6447;font-size:14px;">${this.say('暂无匹配书目。打开任意典籍点击书签即可加入收藏。', 'No matching volumes found.')}</p>`);
  }

  private closeFinder(): void {
    this.finderOpen = false;
    this.finderModalEl.hidden = true;
  }

  private bindGlobalShortcuts(): void {
    window.addEventListener('keydown', (e) => {
      if (this.finderOpen) {
        if (e.key === 'Escape') this.closeFinder();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        this.openFinder(false);
        return;
      }
      if (this.readingItem && !this.readerBusy) {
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
      } else if (!this.readingItem && this.section !== 'weekly') {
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
          const focused = this.scene3d.getFocusedItem();
          if (focused) {
            e.preventDefault();
            this.openReader(focused, null);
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
      if (e.key === 'Escape') {
        if (this.readingItem) this.closeReader();
        else if (this.editing) this.toggleArranger(false);
        else if (this.activeEraFocus !== null) {
          this.activeEraFocus = null;
          this.scene3d.focusEra(null);
          this.syncEraButtons();
        }
      }
    });
  }
}
