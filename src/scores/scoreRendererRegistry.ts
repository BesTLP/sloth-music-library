import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { generateComposerCoverMaps } from '../materials/bookTextureAtlas';
import type { PbrLibrary } from '../materials/pbrLibrary';
import {
  PAGE_HEIGHT,
  PAGE_WIDTH,
  renderBookPages,
  type PageHotspot,
  type PageInteractiveMeta,
  type RenderedPageBundle,
} from '../reader/pageCanvasRenderer';
import type {
  ComposerProfile,
  PhysicalBookSpec,
  ScoreAssetItem,
  ScoreFormat,
} from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const SERIF = 'Georgia, "Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", SimSun, serif';
const ERA_LABELS_CN = ['中世纪', '文艺复兴', '巴洛克', '古典主义', '浪漫主义', '二十世纪'];
const ERA_LABELS_EN = ['MEDIEVAL', 'RENAISSANCE', 'BAROQUE', 'CLASSICAL', 'ROMANTIC', 'MODERN'];

export interface ScoreRenderResult {
  canvases: HTMLCanvasElement[];
  plainTexts: string[];
  meta: PageInteractiveMeta[];
  hotspots: PageHotspot[];
  repaintAudioState?: (playing: boolean) => number | null;
  audioBookId: string | null;
  links: { label: string; url: string }[];
}

/**
 * Pluggable Score Viewer Adapter interface — ready for future MuseScore (webmscore) /
 * OpenSheetMusicDisplay (OSMD) / Verovio interactive score renderers!
 */
export interface ScoreViewerAdapter {
  readonly id: string;
  readonly formats: ScoreFormat[];
  renderPages(
    composer: ComposerProfile,
    score: ScoreAssetItem,
    spec: PhysicalBookSpec,
    pbr: PbrLibrary,
    lang: 0 | 1
  ): Promise<ScoreRenderResult>;
}

const adapterRegistry = new Map<ScoreFormat, ScoreViewerAdapter>();

export function registerScoreViewerAdapter(adapter: ScoreViewerAdapter): void {
  for (const fmt of adapter.formats) {
    adapterRegistry.set(fmt, adapter);
  }
}

export function getScoreViewerAdapter(format: ScoreFormat): ScoreViewerAdapter | undefined {
  return adapterRegistry.get(format);
}

// ---------------------------------------------------------------------------
// Shared Archival Paper & Typography Helpers
// ---------------------------------------------------------------------------
function loadHtmlImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function paintArchivalSheet(ctx: CanvasRenderingContext2D, w: number, h: number, side: 'left' | 'right') {
  ctx.fillStyle = '#f8f4eb';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = 'rgba(130, 108, 76, 0.014)';
  for (let y = 0; y < h; y += 6) {
    ctx.fillRect(0, y, w, 1);
  }

  const edgeVig = ctx.createRadialGradient(w * 0.5, h * 0.48, w * 0.34, w * 0.5, h * 0.5, h * 0.78);
  edgeVig.addColorStop(0, 'rgba(255,254,250,0.22)');
  edgeVig.addColorStop(0.8, 'rgba(235,224,202,0.03)');
  edgeVig.addColorStop(1, 'rgba(182,162,132,0.07)');
  ctx.fillStyle = edgeVig;
  ctx.fillRect(0, 0, w, h);

  if (side === 'left') {
    const g = ctx.createLinearGradient(w * 0.90, 0, w, 0);
    g.addColorStop(0, 'rgba(55, 42, 26, 0)');
    g.addColorStop(0.7, 'rgba(55, 42, 26, 0.03)');
    g.addColorStop(1, 'rgba(38, 28, 18, 0.11)');
    ctx.fillStyle = g;
    ctx.fillRect(w * 0.90, 0, w * 0.10, h);
  } else {
    const g = ctx.createLinearGradient(0, 0, w * 0.10, 0);
    g.addColorStop(0, 'rgba(38, 28, 18, 0.11)');
    g.addColorStop(0.3, 'rgba(55, 42, 26, 0.03)');
    g.addColorStop(1, 'rgba(55, 42, 26, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w * 0.10, h);
  }
}

function drawSheetHeaderFooter(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  side: 'left' | 'right',
  headerText: string,
  pageNum: number,
  compact = false
) {
  const padX = compact ? 58 : Math.round(w * 0.10);
  const topY = compact ? 54 : 84;
  const ruleY = compact ? 74 : 112;
  ctx.save();
  ctx.fillStyle = '#7c6447';
  ctx.font = `400 ${compact ? 18 : 21}px ${SERIF}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = side === 'left' ? 'left' : 'right';
  const hx = side === 'left' ? padX : w - padX;
  ctx.fillText(headerText, hx, topY, w - padX * 2);

  ctx.strokeStyle = 'rgba(154, 122, 74, 0.30)';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(padX, ruleY);
  ctx.lineTo(w - padX, ruleY);
  ctx.stroke();

  ctx.font = `500 ${compact ? 18 : 21}px ${SERIF}`;
  ctx.fillText(String(pageNum).padStart(2, '0'), hx, h - (compact ? 42 : 68));
  ctx.restore();
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const raw of text.split(/\n+/)) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const isLatinHeavy = (trimmed.match(/[A-Za-z]/g)?.length || 0) > trimmed.length * 0.45;
    const tokens = isLatinHeavy ? trimmed.split(/(\s+)/) : [...trimmed];
    let cur = '';
    for (const tok of tokens) {
      const next = cur + tok;
      if (ctx.measureText(next).width > maxWidth && cur.trim().length > 0) {
        lines.push(cur.trim());
        cur = tok.trimStart();
      } else {
        cur = next;
      }
    }
    if (cur.trim()) lines.push(cur.trim());
  }
  return lines;
}

function drawWrapped(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxY: number
): number {
  let cy = y;
  for (const line of wrapLines(ctx, text, maxWidth)) {
    if (cy + lineHeight > maxY) break;
    ctx.fillText(line, x, cy);
    cy += lineHeight;
  }
  return cy;
}

/**
 * Generates the Composer's minimalist BG3 Obsidian & Antique Gold Front Cover canvas
 * (matching the 3D book on the continuous shelf 1:1!).
 */
function buildComposerFrontCoverCanvas(
  composer: ComposerProfile,
  spec: PhysicalBookSpec,
  pbr: PbrLibrary,
  lang: 0 | 1
): HTMLCanvasElement {
  const maps = generateComposerCoverMaps(composer, spec, pbr, lang);
  const src = maps.albedo.image as HTMLCanvasElement;
  const out = document.createElement('canvas');
  out.width = PAGE_WIDTH;
  out.height = PAGE_HEIGHT;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(src, 0, 0, PAGE_WIDTH, PAGE_HEIGHT);
  maps.dispose();
  return out;
}

/**
 * Generates the matching minimalist BG3 Obsidian & Hairline Gold Back Cover canvas.
 */
function buildComposerBackCoverCanvas(composer: ComposerProfile, lang: 0 | 1): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = PAGE_WIDTH;
  out.height = PAGE_HEIGHT;
  const ctx = out.getContext('2d')!;

  const isLightInk = composer.ink !== '#1f2125' && composer.ink !== '#2c1f14';
  const textColor = isLightInk ? '#f4f3ef' : '#1f2125';
  const trimColor = composer.accentGold || (isLightInk ? '#d2cec6' : '#6f6d68');

  ctx.fillStyle = composer.spineColor || '#23262c';
  ctx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);

  ctx.strokeStyle = trimColor;
  ctx.globalAlpha = 0.48;
  ctx.lineWidth = 2.2;
  ctx.strokeRect(86, 76, PAGE_WIDTH - 172, PAGE_HEIGHT - 152);
  ctx.globalAlpha = 1;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = textColor;
  ctx.font = `400 72px ${SERIF}`;
  ctx.fillText('𝄞', PAGE_WIDTH * 0.5, PAGE_HEIGHT * 0.44);

  ctx.font = `500 30px ${SERIF}`;
  ctx.fillText(lang === 1 ? 'SLOTH MUSIC STUDIO' : '树懒音乐研习室', PAGE_WIDTH * 0.5, PAGE_HEIGHT * 0.52);

  ctx.fillStyle = trimColor;
  ctx.font = `400 21px ${SERIF}`;
  ctx.fillText(
    `${composer.name[lang] || composer.name[0]}  ·  ${composer.lifespanLabel}`,
    PAGE_WIDTH * 0.5,
    PAGE_HEIGHT * 0.565
  );

  return out;
}

/**
 * Companion right-hand analysis & notes sheet for single-page score images or structured scores.
 */
function buildAnalysisCompanionPage(
  composer: ComposerProfile,
  score: ScoreAssetItem,
  pageIndex: number,
  side: 'left' | 'right',
  lang: 0 | 1,
  hotspots: PageHotspot[],
  links: { label: string; url: string }[]
): { canvas: HTMLCanvasElement; text: string } {
  const c = document.createElement('canvas');
  c.width = PAGE_WIDTH;
  c.height = PAGE_HEIGHT;
  const ctx = c.getContext('2d')!;
  paintArchivalSheet(ctx, PAGE_WIDTH, PAGE_HEIGHT, side);

  const title = score.title[lang] || score.title[0];
  const subtitle = score.subtitle?.[lang] || score.subtitle?.[0] || '';
  const eraName = lang === 1 ? ERA_LABELS_EN[composer.era] : ERA_LABELS_CN[composer.era];
  drawSheetHeaderFooter(ctx, PAGE_WIDTH, PAGE_HEIGHT, side, title, pageIndex);

  const padX = Math.round(PAGE_WIDTH * 0.105);
  const contentW = PAGE_WIDTH - padX * 2;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  const eyebrow = [eraName, composer.name[lang] || composer.name[0], score.yearLabel?.[lang] || '']
    .filter(Boolean)
    .join('   /   ');
  ctx.fillStyle = '#8b6334';
  ctx.font = `500 22px ${SERIF}`;
  ctx.fillText(eyebrow, padX, 174, contentW);

  ctx.fillStyle = '#17110a';
  ctx.font = `600 ${lang === 1 ? 42 : 46}px ${SERIF}`;
  let y = drawWrapped(ctx, title, padX, 224, contentW, 60, 440);

  if (subtitle) {
    ctx.fillStyle = '#6c5439';
    ctx.font = `italic 400 25px ${SERIF}`;
    y = drawWrapped(ctx, subtitle, padX, y + 10, contentW, 38, 520);
  }

  // Hairline bronze rule
  y += 22;
  ctx.strokeStyle = 'rgba(154, 120, 62, 0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(padX + 86, y);
  ctx.stroke();
  y += 34;

  // Tags pills
  if (score.tags && score.tags.length > 0) {
    let tx = padX;
    ctx.font = `500 19px ${SERIF}`;
    for (const tag of score.tags.slice(0, 5)) {
      const tw = ctx.measureText(tag).width + 26;
      if (tx + tw > PAGE_WIDTH - padX) {
        tx = padX;
        y += 42;
      }
      ctx.fillStyle = 'rgba(166, 128, 66, 0.11)';
      ctx.fillRect(tx, y, tw, 32);
      ctx.strokeStyle = 'rgba(154, 118, 60, 0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(tx, y, tw, 32);
      ctx.fillStyle = '#6e4e26';
      ctx.textBaseline = 'middle';
      ctx.fillText(tag, tx + 13, y + 16);
      tx += tw + 10;
    }
    ctx.textBaseline = 'top';
    y += 54;
  }

  // Analysis body
  const analysis =
    score.analysisText?.[lang] ||
    score.analysisText?.[0] ||
    (lang === 1
      ? 'Curated harmonic & structural score analysis from Sloth Music Studio. Hover the bottom edge to zoom or download the full high-resolution score.'
      : '树懒音乐研习室精编谱例分析。将鼠标轻移至页面底部可渐现「下载原谱」与「放大精览」工具栏，细览手写批注与声部结构。');

  ctx.fillStyle = '#8b6334';
  ctx.font = `500 21px ${SERIF}`;
  ctx.fillText(lang === 1 ? 'ANALYTICAL NOTES' : '谱例分析手记', padX, y);
  y += 40;

  ctx.fillStyle = '#20180f';
  ctx.font = `400 ${lang === 1 ? 26 : 29}px ${SERIF}`;
  y = drawWrapped(ctx, analysis, padX, y, contentW, lang === 1 ? 44 : 52, PAGE_HEIGHT - 230);

  // Format & Source metadata card at lower portion
  const boxY = Math.max(y + 42, PAGE_HEIGHT - 256);
  ctx.fillStyle = 'rgba(138, 108, 64, 0.065)';
  ctx.fillRect(padX, boxY, contentW, 116);
  ctx.strokeStyle = 'rgba(154, 122, 74, 0.32)';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(padX, boxY, contentW, 116);

  ctx.fillStyle = '#7e5c30';
  ctx.font = `500 19px ${SERIF}`;
  const fmtBadge =
    score.format === 'pdf'
      ? 'PDF SCORE ARCHIVE'
      : score.format === 'musicxml' || score.format === 'mscz'
        ? 'INTERACTIVE NOTATION READY'
        : 'HIGH-RESOLUTION ANNOTATED PLATE';
  ctx.fillText(fmtBadge, padX + 24, boxY + 22);

  ctx.fillStyle = '#3d3020';
  ctx.font = `400 22px ${SERIF}`;
  ctx.fillText(
    lang === 1
      ? 'Move cursor to bottom edge to zoom or download original score'
      : '鼠标移至页面底部区域可渐现「下载原谱」与「400% 放大精览」',
    padX + 24,
    boxY + 58,
    contentW - 48
  );

  if (score.citationUrl) {
    const linkY = boxY + 132;
    const linkLabel = lang === 1 ? '↗ Open Reference Edition' : '↗ 查看参考谱例文献';
    ctx.fillStyle = '#7b5324';
    ctx.font = `500 21px ${SERIF}`;
    ctx.fillText(linkLabel, padX, linkY);
    hotspots.push({
      pageIndex,
      x0: padX / PAGE_WIDTH,
      y0: (linkY - 6) / PAGE_HEIGHT,
      x1: (padX + 340) / PAGE_WIDTH,
      y1: (linkY + 34) / PAGE_HEIGHT,
      kind: 'link',
      label: linkLabel,
      url: score.citationUrl,
    });
    links.push({ label: linkLabel, url: score.citationUrl });
  }

  return {
    canvas: c,
    text: `${title}\n${subtitle}\n\n${analysis}`,
  };
}

// ---------------------------------------------------------------------------
// 1. Image Score Adapter (Single or Multi-Page Annotated Images — e.g. Webern Op. 27 II!)
// ---------------------------------------------------------------------------
const imageScoreAdapter: ScoreViewerAdapter = {
  id: 'image-plate-adapter',
  formats: ['image'],
  async renderPages(composer, score, _spec, _pbr, lang) {
    const urls = score.pageUrls?.length ? score.pageUrls : score.fileUrl ? [score.fileUrl] : [];
    const canvases: HTMLCanvasElement[] = [];
    const plainTexts: string[] = [];
    const meta: PageInteractiveMeta[] = [];
    const hotspots: PageHotspot[] = [];
    const links: { label: string; url: string }[] = [];
    const title = score.title[lang] || score.title[0];

    for (let idx = 0; idx < Math.max(1, urls.length); idx++) {
      const pageNum = idx + 1; // 1-based interior page: 1 = Left of Spread 1!
      const side: 'left' | 'right' = pageNum % 2 === 1 ? 'left' : 'right';
      const c = document.createElement('canvas');
      c.width = PAGE_WIDTH;
      c.height = PAGE_HEIGHT;
      const ctx = c.getContext('2d')!;
      paintArchivalSheet(ctx, PAGE_WIDTH, PAGE_HEIGHT, side);
      drawSheetHeaderFooter(
        ctx,
        PAGE_WIDTH,
        PAGE_HEIGHT,
        side,
        `${composer.shortName[lang] || composer.shortName[0]}  /  ${title}`,
        pageNum,
        true
      );

      const url = urls[idx];
      const img = url ? await loadHtmlImage(url) : null;
      const boxX = 46;
      const boxY = 92;
      const boxW = PAGE_WIDTH - 92;
      const boxH = PAGE_HEIGHT - 160;

      if (img && img.naturalWidth > 0) {
        const ir = img.naturalWidth / img.naturalHeight;
        const br = boxW / boxH;
        let dw = boxW;
        let dh = boxH;
        if (ir > br) {
          dh = boxW / ir;
        } else {
          dw = boxH * ir;
        }
        const dx = boxX + (boxW - dw) * 0.5;
        const dy = boxY + (boxH - dh) * 0.5;

        // Crisp paper-mounted plate with subtle hairline border
        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.shadowColor = 'rgba(28, 20, 10, 0.10)';
        ctx.shadowBlur = 12;
        ctx.shadowOffsetY = 3;
        ctx.fillRect(dx - 8, dy - 8, dw + 16, dh + 16);
        ctx.restore();

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, dx, dy, dw, dh);

        ctx.strokeStyle = 'rgba(138, 110, 66, 0.28)';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(dx - 8, dy - 8, dw + 16, dh + 16);
      } else {
        ctx.fillStyle = '#7e6646';
        ctx.font = `italic 26px ${SERIF}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(lang === 1 ? 'Score image unavailable' : '谱例图片加载中或暂缺', PAGE_WIDTH * 0.5, PAGE_HEIGHT * 0.5);
      }

      canvases.push(c);
      const txt = `${title} (${lang === 1 ? 'Score Plate' : '谱例图版'} ${pageNum})`;
      plainTexts.push(txt);
      meta.push({ pageIndex: pageNum, links: [], relatedBooks: [], plainText: txt });
    }

    // Companion analysis page on right side (when odd count of images -> lands neatly on Right of Spread 1!)
    const companionIndex = canvases.length + 1;
    const companionSide: 'left' | 'right' = companionIndex % 2 === 1 ? 'left' : 'right';
    const comp = buildAnalysisCompanionPage(composer, score, companionIndex, companionSide, lang, hotspots, links);
    canvases.push(comp.canvas);
    plainTexts.push(comp.text);
    meta.push({ pageIndex: companionIndex, links, relatedBooks: [], plainText: comp.text });

    return {
      canvases,
      plainTexts,
      meta,
      hotspots,
      audioBookId: score.legacyBook?.id ?? null,
      links,
    };
  },
};

// ---------------------------------------------------------------------------
// 2. Multi-Page PDF Score Adapter (powered by pdfjs-dist, zero server required!)
// ---------------------------------------------------------------------------
const pdfScoreAdapter: ScoreViewerAdapter = {
  id: 'pdfjs-score-adapter',
  formats: ['pdf'],
  async renderPages(composer, score, _spec, _pbr, lang) {
    const canvases: HTMLCanvasElement[] = [];
    const plainTexts: string[] = [];
    const meta: PageInteractiveMeta[] = [];
    const hotspots: PageHotspot[] = [];
    const links: { label: string; url: string }[] = [];
    const title = score.title[lang] || score.title[0];

    if (score.fileUrl) {
      try {
        const loadingTask = pdfjsLib.getDocument({ url: score.fileUrl });
        const pdf = await loadingTask.promise;
        const maxPages = Math.min(pdf.numPages, 24);

        for (let p = 1; p <= maxPages; p++) {
          const pdfPage = await pdf.getPage(p);
          const side: 'left' | 'right' = p % 2 === 1 ? 'left' : 'right';
          const c = document.createElement('canvas');
          c.width = PAGE_WIDTH;
          c.height = PAGE_HEIGHT;
          const ctx = c.getContext('2d')!;
          paintArchivalSheet(ctx, PAGE_WIDTH, PAGE_HEIGHT, side);
          drawSheetHeaderFooter(
            ctx,
            PAGE_WIDTH,
            PAGE_HEIGHT,
            side,
            `${composer.shortName[lang] || composer.shortName[0]}  /  ${title}`,
            p,
            true
          );

          const boxX = 46;
          const boxY = 90;
          const boxW = PAGE_WIDTH - 92;
          const boxH = PAGE_HEIGHT - 156;
          const rawVp = pdfPage.getViewport({ scale: 1 });
          const scale = Math.min(boxW / rawVp.width, boxH / rawVp.height);
          const vp = pdfPage.getViewport({ scale });

          const temp = document.createElement('canvas');
          temp.width = Math.round(vp.width);
          temp.height = Math.round(vp.height);
          const tCtx = temp.getContext('2d')!;
          tCtx.fillStyle = '#ffffff';
          tCtx.fillRect(0, 0, temp.width, temp.height);
          await pdfPage.render({ canvasContext: tCtx, viewport: vp, canvas: temp }).promise;

          const dx = boxX + (boxW - temp.width) * 0.5;
          const dy = boxY + (boxH - temp.height) * 0.5;
          ctx.drawImage(temp, dx, dy);
          ctx.strokeStyle = 'rgba(138, 110, 66, 0.25)';
          ctx.lineWidth = 1.2;
          ctx.strokeRect(dx - 4, dy - 4, temp.width + 8, temp.height + 8);

          canvases.push(c);
          const txt = `${title} — PDF ${p}/${pdf.numPages}`;
          plainTexts.push(txt);
          meta.push({ pageIndex: p, links: [], relatedBooks: [], plainText: txt });
        }
      } catch (err) {
        console.warn('[PDF Score Adapter] Failed to parse PDF:', err);
      }
    }

    if (canvases.length === 0 || canvases.length % 2 === 1) {
      const compIdx = canvases.length + 1;
      const side: 'left' | 'right' = compIdx % 2 === 1 ? 'left' : 'right';
      const comp = buildAnalysisCompanionPage(composer, score, compIdx, side, lang, hotspots, links);
      canvases.push(comp.canvas);
      plainTexts.push(comp.text);
      meta.push({ pageIndex: compIdx, links, relatedBooks: [], plainText: comp.text });
    }

    return {
      canvases,
      plainTexts,
      meta,
      hotspots,
      audioBookId: score.legacyBook?.id ?? null,
      links,
    };
  },
};

// ---------------------------------------------------------------------------
// 3. Legacy Engraved SVG + Essay Score Adapter (96 Curated Works!)
// ---------------------------------------------------------------------------
const legacySvgScoreAdapter: ScoreViewerAdapter = {
  id: 'legacy-svg-adapter',
  formats: ['svg'],
  async renderPages(composer, score, spec, pbr, lang) {
    if (score.legacyBook) {
      const legacy = await renderBookPages(score.legacyBook, spec, pbr, lang, null);
      // Strip legacy front cover (index 0) and back cover (last index) — we wrap with Composer's BG3 hardcover!
      const interiorCanvases = legacy.canvases.slice(1, legacy.canvases.length - 1);
      const interiorTexts = legacy.plainTexts.slice(1, legacy.plainTexts.length - 1);
      const interiorMeta = legacy.meta.slice(1, legacy.meta.length - 1);
      return {
        canvases: interiorCanvases,
        plainTexts: interiorTexts,
        meta: interiorMeta,
        hotspots: legacy.hotspots,
        repaintAudioState: legacy.repaintAudioState,
        audioBookId: legacy.audioBookId,
        links: legacy.links,
      };
    }

    // Standalone uploaded SVG score -> treat cleanly via Image adapter!
    return imageScoreAdapter.renderPages(composer, score, spec, pbr, lang);
  },
};

// ---------------------------------------------------------------------------
// 4. Pluggable Interactive Notation Stub (MuseScore / OSMD / Verovio Future Seam!)
// ---------------------------------------------------------------------------
const interactiveNotationStubAdapter: ScoreViewerAdapter = {
  id: 'interactive-notation-stub',
  formats: ['musicxml', 'mscz'],
  async renderPages(composer, score, _spec, _pbr, lang) {
    const title = score.title[lang] || score.title[0];
    const c = document.createElement('canvas');
    c.width = PAGE_WIDTH;
    c.height = PAGE_HEIGHT;
    const ctx = c.getContext('2d')!;
    paintArchivalSheet(ctx, PAGE_WIDTH, PAGE_HEIGHT, 'left');
    drawSheetHeaderFooter(ctx, PAGE_WIDTH, PAGE_HEIGHT, 'left', title, 1);

    const padX = Math.round(PAGE_WIDTH * 0.11);
    const contentW = PAGE_WIDTH - padX * 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Draw clean musical staff motif
    ctx.strokeStyle = 'rgba(138, 108, 66, 0.35)';
    ctx.lineWidth = 1.6;
    for (let s = 0; s < 5; s++) {
      const sy = 420 + s * 18;
      ctx.beginPath();
      ctx.moveTo(padX + 40, sy);
      ctx.lineTo(PAGE_WIDTH - padX - 40, sy);
      ctx.stroke();
    }

    ctx.fillStyle = '#8b6334';
    ctx.font = `400 104px ${SERIF}`;
    ctx.fillText('𝄞', PAGE_WIDTH * 0.5, 456);

    ctx.fillStyle = '#1b140c';
    ctx.font = `600 38px ${SERIF}`;
    ctx.fillText(title, PAGE_WIDTH * 0.5, 610, contentW);

    ctx.fillStyle = '#6e5638';
    ctx.font = `500 22px ${SERIF}`;
    ctx.fillText(
      `INTERACTIVE ${score.format.toUpperCase()} SCORE  ·  OSMD / MUSESCORE ADAPTER READY`,
      PAGE_WIDTH * 0.5,
      674,
      contentW
    );

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#312519';
    ctx.font = `400 25px ${SERIF}`;
    drawWrapped(
      ctx,
      lang === 1
        ? 'This score is archived in structured MusicXML / MuseScore format. Move your pointer to the bottom edge to download the original score file, or connect OpenSheetMusicDisplay / Verovio / webmscore via registerScoreViewerAdapter() for live in-browser interactive playback.'
        : '该谱例已按结构化 MusicXML / MuseScore 格式归档。将鼠标移至页面底部可立即下载原谱文件；系统已预留 ScoreViewerAdapter 扩展接口，后续接入 OpenSheetMusicDisplay / Verovio / webmscore 后可直接在线互动视奏。',
      padX,
      746,
      contentW,
      46,
      PAGE_HEIGHT - 160
    );

    const hotspots: PageHotspot[] = [];
    const links: { label: string; url: string }[] = [];
    const comp = buildAnalysisCompanionPage(composer, score, 2, 'right', lang, hotspots, links);

    return {
      canvases: [c, comp.canvas],
      plainTexts: [title, comp.text],
      meta: [
        { pageIndex: 1, links: [], relatedBooks: [], plainText: title },
        { pageIndex: 2, links, relatedBooks: [], plainText: comp.text },
      ],
      hotspots,
      audioBookId: null,
      links,
    };
  },
};

registerScoreViewerAdapter(imageScoreAdapter);
registerScoreViewerAdapter(pdfScoreAdapter);
registerScoreViewerAdapter(legacySvgScoreAdapter);
registerScoreViewerAdapter(interactiveNotationStubAdapter);

/**
 * Renders a complete 3D-Book Page Bundle for a Composer + Selected Score (or clean empty welcome
 * pages when an admin just created a new composer and hasn't uploaded scores yet!).
 */
export async function renderComposerScoreBundle(
  composer: ComposerProfile,
  score: ScoreAssetItem | null,
  spec: PhysicalBookSpec,
  pbr: PbrLibrary,
  lang: 0 | 1
): Promise<RenderedPageBundle> {
  const frontCover = buildComposerFrontCoverCanvas(composer, spec, pbr, lang);
  const backCover = buildComposerBackCoverCanvas(composer, lang);

  if (!score) {
    const leftC = document.createElement('canvas');
    leftC.width = PAGE_WIDTH;
    leftC.height = PAGE_HEIGHT;
    const lCtx = leftC.getContext('2d')!;
    paintArchivalSheet(lCtx, PAGE_WIDTH, PAGE_HEIGHT, 'left');
    drawSheetHeaderFooter(lCtx, PAGE_WIDTH, PAGE_HEIGHT, 'left', composer.name[lang] || composer.name[0], 1);
    lCtx.textAlign = 'center';
    lCtx.textBaseline = 'middle';
    lCtx.fillStyle = '#5f5b55';
    lCtx.font = `400 84px ${SERIF}`;
    lCtx.fillText('𝄞', PAGE_WIDTH * 0.5, PAGE_HEIGHT * 0.40);
    lCtx.fillStyle = '#1f2125';
    lCtx.font = `600 36px ${SERIF}`;
    lCtx.fillText(
      lang === 1 ? 'No Score Analyses Yet' : '暂未上传谱例分析',
      PAGE_WIDTH * 0.5,
      PAGE_HEIGHT * 0.50
    );
    lCtx.fillStyle = '#6c6862';
    lCtx.font = `400 23px ${SERIF}`;
    lCtx.fillText(
      lang === 1
        ? 'Admins may click "+ Upload Score" in the top-right to add PDF, XML, or Images.'
        : '管理员可点击右上角「+ 上传谱例」添加 PDF、MusicXML 或高清谱例图。',
      PAGE_WIDTH * 0.5,
      PAGE_HEIGHT * 0.56,
      PAGE_WIDTH * 0.78
    );

    const rightC = document.createElement('canvas');
    rightC.width = PAGE_WIDTH;
    rightC.height = PAGE_HEIGHT;
    const rCtx = rightC.getContext('2d')!;
    paintArchivalSheet(rCtx, PAGE_WIDTH, PAGE_HEIGHT, 'right');
    drawSheetHeaderFooter(
      rCtx,
      PAGE_WIDTH,
      PAGE_HEIGHT,
      'right',
      lang === 1 ? 'COMPOSER PROFILE' : '作曲家档案',
      2
    );
    const padX = Math.round(PAGE_WIDTH * 0.11);
    rCtx.textAlign = 'left';
    rCtx.textBaseline = 'top';
    rCtx.fillStyle = '#76726a';
    rCtx.font = `500 22px ${SERIF}`;
    rCtx.fillText(
      `${lang === 1 ? ERA_LABELS_EN[composer.era] : ERA_LABELS_CN[composer.era]}   /   ${composer.lifespanLabel}`,
      padX,
      192
    );
    rCtx.fillStyle = '#1d1f23';
    rCtx.font = `600 46px ${SERIF}`;
    rCtx.fillText(composer.name[lang] || composer.name[0], padX, 246, PAGE_WIDTH - padX * 2);
    if (composer.portraitStatus === 'pending-ai') {
      rCtx.fillStyle = '#6e6a63';
      rCtx.font = `400 24px ${SERIF}`;
      drawWrapped(
        rCtx,
        lang === 1
          ? 'Portrait status: Pending AI backfill. The portrait medallion on the 3D ring spine will update automatically once AI populates the composer artwork.'
          : '头像状态：已标记为待 AI 自动补齐（portraitStatus: pending-ai）。AI 补齐肖像后将自动同步至 3D 环形书脊与封面。',
        padX,
        340,
        PAGE_WIDTH - padX * 2,
        44,
        PAGE_HEIGHT - 160
      );
    }

    return {
      canvases: [frontCover, leftC, rightC, backCover],
      plainTexts: [composer.name[lang] || composer.name[0], '', '', ''],
      meta: [
        { pageIndex: 0, links: [], relatedBooks: [], plainText: '' },
        { pageIndex: 1, links: [], relatedBooks: [], plainText: '' },
        { pageIndex: 2, links: [], relatedBooks: [], plainText: '' },
        { pageIndex: 3, links: [], relatedBooks: [], plainText: '' },
      ],
      hotspots: [],
      audioBookId: null,
      relatedBooks: [],
      links: [],
      isLesson: false,
    };
  }

  const adapter = getScoreViewerAdapter(score.format) ?? imageScoreAdapter;
  const interior = await adapter.renderPages(composer, score, spec, pbr, lang);

  const canvases: HTMLCanvasElement[] = [frontCover, ...interior.canvases];
  const plainTexts: string[] = [
    `${composer.name[lang] || composer.name[0]} (${composer.lifespanLabel})`,
    ...interior.plainTexts,
  ];
  const meta: PageInteractiveMeta[] = [
    { pageIndex: 0, links: [], relatedBooks: [], plainText: plainTexts[0] },
    ...interior.meta,
  ];

  // Ensure canvases.length is odd before appending Back Cover so total page count is even!
  if (canvases.length % 2 === 0) {
    const endSheet = document.createElement('canvas');
    endSheet.width = PAGE_WIDTH;
    endSheet.height = PAGE_HEIGHT;
    const eCtx = endSheet.getContext('2d')!;
    paintArchivalSheet(eCtx, PAGE_WIDTH, PAGE_HEIGHT, 'left');
    drawSheetHeaderFooter(
      eCtx,
      PAGE_WIDTH,
      PAGE_HEIGHT,
      'left',
      composer.name[lang] || composer.name[0],
      canvases.length
    );
    eCtx.fillStyle = '#8b6d47';
    eCtx.font = `italic 24px ${SERIF}`;
    eCtx.textAlign = 'center';
    eCtx.fillText(
      lang === 1 ? '— End of Score Analysis —' : '— 本份谱例完 —',
      PAGE_WIDTH * 0.5,
      PAGE_HEIGHT * 0.48
    );
    canvases.push(endSheet);
    plainTexts.push('');
    meta.push({ pageIndex: canvases.length - 1, links: [], relatedBooks: [], plainText: '' });
  }

  canvases.push(backCover);
  plainTexts.push('');
  meta.push({ pageIndex: canvases.length - 1, links: [], relatedBooks: [], plainText: '' });

  return {
    canvases,
    plainTexts,
    meta,
    hotspots: interior.hotspots,
    repaintAudioState: interior.repaintAudioState,
    audioBookId: interior.audioBookId,
    relatedBooks: [],
    links: interior.links,
    isLesson: false,
  };
}

/**
 * Generates a crisp Page-1 thumbnail data URL from an uploaded PDF File (used automatically
 * as the default cover in the Curator Upload Modal!).
 */
export async function extractPdfFirstPageCover(
  file: File,
  maxWidth = 420
): Promise<{ dataUrl: string; pageCount: number }> {
  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  const page = await pdf.getPage(1);
  const rawVp = page.getViewport({ scale: 1 });
  const scale = maxWidth / Math.max(1, rawVp.width);
  const vp = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vp.width);
  canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;

  const dataUrl = canvas.toDataURL('image/webp', 0.86);
  return { dataUrl, pageCount: pdf.numPages };
}

/**
 * Downscales an uploaded image File into a crisp compact thumbnail cover data URL.
 */
export async function extractImageCoverThumbnail(file: File, maxWidth = 420): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(objectUrl);
    if (!img) return '';
    const scale = Math.min(1, maxWidth / Math.max(1, img.naturalWidth));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/webp', 0.86);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
