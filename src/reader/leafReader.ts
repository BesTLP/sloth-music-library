import type { PageChangeDetail } from 'leafthrough';
import type {
  BookRecord,
  ComposerProfile,
  LessonRecord,
  PhysicalBookSpec,
  ScoreAssetItem,
  WeeklyIssue,
} from '../types';
import type { PbrLibrary } from '../materials/pbrLibrary';
import type { BookLaunchPose } from '../scene/libraryScene';
import { renderComposerScoreBundle } from '../scores/scoreRendererRegistry';
import { renderBookPages, type PageHotspot, type RenderedPageBundle } from './pageCanvasRenderer';
import { ConicalBookReader } from './conicalBookReader';

export interface ActiveLeafReader {
  reader: ConicalBookReader;
  bundle: RenderedPageBundle;
  next: () => boolean;
  prev: () => boolean;
  goTo: (page: number, animate?: boolean) => void;
  refreshPageTexture: (pageIndex: number) => void;
  replaceBundle: (nextBundle: RenderedPageBundle, targetSpread?: number) => void;
  flyFromShelfAndOpen: () => Promise<void>;
  closeAndFlyBackToShelf: () => Promise<void>;
  dispose: () => void;
}

export interface LeafReaderCallbacks {
  onPageChange: (detail: PageChangeDetail, bundle: RenderedPageBundle) => void;
  onTurnStart?: () => void;
  onClickOutside?: () => void;
  onBackdropTarget?: (blurred: boolean) => void;
  onHotspotClick?: (hotspot: PageHotspot) => void;
}

/**
 * Mounts our Unified Single-Book Reader with WeChat Read (微信读书 · 仿真翻页) 3D Cylindrical Fold
 * and direct in-page interactive hotspots (Play Audio, Reference Links, Recommended Books, PPTX).
 */
export async function mountFloatingLeafReader(
  mountEl: HTMLElement,
  item: BookRecord | LessonRecord,
  spec: PhysicalBookSpec,
  pbr: PbrLibrary,
  lang: 0 | 1,
  weeklyIssue: WeeklyIssue | null,
  callbacks: LeafReaderCallbacks,
  options?: {
    launchPose?: BookLaunchPose | null;
    startClosed?: boolean;
    openOffsetX?: number;
    preRenderedBundle?: RenderedPageBundle;
  }
): Promise<ActiveLeafReader> {
  mountEl.innerHTML = '';
  let currentBundle =
    options?.preRenderedBundle ?? (await renderBookPages(item, spec, pbr, lang, weeklyIssue));

  const reader = new ConicalBookReader({
    mountEl,
    canvases: currentBundle.canvases,
    hotspots: currentBundle.hotspots,
    coverColor: item.color,
    pbr,
    launchPose: options?.launchPose ?? null,
    startClosed: options?.startClosed ?? true,
    openOffsetX: options?.openOffsetX ?? 0,
    onPageChange: (detail) => callbacks.onPageChange(detail, currentBundle),
    onTurnStart: callbacks.onTurnStart,
    onClickOutside: callbacks.onClickOutside,
    onBackdropTarget: callbacks.onBackdropTarget,
    onHotspotClick: callbacks.onHotspotClick,
  });

  const handle: ActiveLeafReader = {
    reader,
    get bundle() {
      return currentBundle;
    },
    set bundle(b: RenderedPageBundle) {
      currentBundle = b;
    },
    next: () => reader.next(),
    prev: () => reader.prev(),
    goTo: (page: number, animate = true) => reader.goTo(page, animate),
    refreshPageTexture: (pageIndex: number) => reader.refreshPageTexture(pageIndex),
    replaceBundle: (nextBundle: RenderedPageBundle, targetSpread = 1) => {
      currentBundle = nextBundle;
      reader.replaceCanvases(nextBundle.canvases, nextBundle.hotspots, targetSpread);
    },
    flyFromShelfAndOpen: () => reader.flyFromShelfAndOpen(),
    closeAndFlyBackToShelf: () => reader.closeAndFlyBackToShelf(),
    dispose: () => reader.dispose(),
  };
  return handle;
}

/**
 * Mounts the Composer Book Reader (v2.0) — launches directly from the focused book on the
 * continuous 3D shelf, gently shifted slightly left (`openOffsetX = -0.048`) to harmonize seamlessly
 * with the borderless auto-collapsing right-edge macOS Dock score rail!
 */
export async function mountComposerBookReader(
  mountEl: HTMLElement,
  composer: ComposerProfile,
  initialScore: ScoreAssetItem,
  spec: PhysicalBookSpec,
  pbr: PbrLibrary,
  lang: 0 | 1,
  callbacks: LeafReaderCallbacks,
  options?: {
    launchPose?: BookLaunchPose | null;
    startClosed?: boolean;
    openOffsetX?: number;
  }
): Promise<ActiveLeafReader> {
  mountEl.innerHTML = '';
  let currentBundle = await renderComposerScoreBundle(composer, initialScore, spec, pbr, lang);

  const reader = new ConicalBookReader({
    mountEl,
    canvases: currentBundle.canvases,
    hotspots: currentBundle.hotspots,
    coverColor: composer.spineColor || '#151419',
    pbr,
    launchPose: options?.launchPose ?? null,
    startClosed: options?.startClosed ?? true,
    openOffsetX: options?.openOffsetX ?? -0.048,
    onPageChange: (detail) => callbacks.onPageChange(detail, currentBundle),
    onTurnStart: callbacks.onTurnStart,
    onClickOutside: callbacks.onClickOutside,
    onBackdropTarget: callbacks.onBackdropTarget,
    onHotspotClick: callbacks.onHotspotClick,
  });

  const handle: ActiveLeafReader = {
    reader,
    get bundle() {
      return currentBundle;
    },
    set bundle(b: RenderedPageBundle) {
      currentBundle = b;
    },
    next: () => reader.next(),
    prev: () => reader.prev(),
    goTo: (page: number, animate = true) => reader.goTo(page, animate),
    refreshPageTexture: (pageIndex: number) => reader.refreshPageTexture(pageIndex),
    replaceBundle: (nextBundle: RenderedPageBundle, targetSpread = 1) => {
      currentBundle = nextBundle;
      reader.replaceCanvases(nextBundle.canvases, nextBundle.hotspots, targetSpread);
    },
    flyFromShelfAndOpen: () => reader.flyFromShelfAndOpen(),
    closeAndFlyBackToShelf: () => reader.closeAndFlyBackToShelf(),
    dispose: () => reader.dispose(),
  };
  return handle;
}
