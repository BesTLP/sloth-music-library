import type { PageChangeDetail } from 'leafthrough';
import type { BookRecord, LessonRecord, PhysicalBookSpec, WeeklyIssue } from '../types';
import type { PbrLibrary } from '../materials/pbrLibrary';
import type { BookLaunchPose } from '../scene/libraryScene';
import { renderBookPages, type PageHotspot, type RenderedPageBundle } from './pageCanvasRenderer';
import { ConicalBookReader } from './conicalBookReader';

export interface ActiveLeafReader {
  reader: ConicalBookReader;
  bundle: RenderedPageBundle;
  next: () => boolean;
  prev: () => boolean;
  goTo: (page: number, animate?: boolean) => void;
  refreshPageTexture: (pageIndex: number) => void;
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
    preRenderedBundle?: RenderedPageBundle;
  }
): Promise<ActiveLeafReader> {
  mountEl.innerHTML = '';
  const bundle =
    options?.preRenderedBundle ?? (await renderBookPages(item, spec, pbr, lang, weeklyIssue));

  const reader = new ConicalBookReader({
    mountEl,
    canvases: bundle.canvases,
    hotspots: bundle.hotspots,
    coverColor: item.color,
    pbr,
    launchPose: options?.launchPose ?? null,
    startClosed: options?.startClosed ?? true,
    onPageChange: (detail) => callbacks.onPageChange(detail, bundle),
    onTurnStart: callbacks.onTurnStart,
    onClickOutside: callbacks.onClickOutside,
    onBackdropTarget: callbacks.onBackdropTarget,
    onHotspotClick: callbacks.onHotspotClick,
  });

  return {
    reader,
    bundle,
    next: () => reader.next(),
    prev: () => reader.prev(),
    goTo: (page: number, animate = true) => reader.goTo(page, animate),
    refreshPageTexture: (pageIndex: number) => reader.refreshPageTexture(pageIndex),
    flyFromShelfAndOpen: () => reader.flyFromShelfAndOpen(),
    closeAndFlyBackToShelf: () => reader.closeAndFlyBackToShelf(),
    dispose: () => reader.dispose(),
  };
}
