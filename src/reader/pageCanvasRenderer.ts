import {
  ART_NAMES,
  bookById,
  catalog,
  ERAS,
  getAudioUrl,
  isLesson,
  periods,
} from '../data/library';
import { generateCoverMaps } from '../materials/bookTextureAtlas';
import type { PbrLibrary } from '../materials/pbrLibrary';
import type { BookRecord, LessonRecord, PhysicalBookSpec, WeeklyIssue } from '../types';

export const PAGE_WIDTH = 1024;
export const PAGE_HEIGHT = 1352;
export const PAGE_ASPECT = PAGE_HEIGHT / PAGE_WIDTH; // ~1.320

const SERIF = 'Georgia, "Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", SimSun, serif';

export interface PageHotspot {
  pageIndex: number;
  /** Normalized canvas coordinates in [0..1] (y=0 top, y=1 bottom) */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  kind: 'audio' | 'link' | 'related-book' | 'download-pptx';
  label: string;
  url?: string;
  bookId?: string;
}

export interface RenderedPageBundle {
  canvases: HTMLCanvasElement[];
  plainTexts: string[];
  meta: PageInteractiveMeta[];
  hotspots: PageHotspot[];
  repaintAudioState?: (playing: boolean) => number | null;
  audioBookId: string | null;
  relatedBooks: BookRecord[];
  links: { label: string; url: string }[];
  isLesson: boolean;
}

export interface PageInteractiveMeta {
  pageIndex: number;
  hasAudio?: boolean;
  audioBookId?: string;
  hasPptDownload?: boolean;
  links: { label: string; url: string }[];
  relatedBooks: BookRecord[];
  plainText: string;
}

function loadSvgImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function paintArchivalPaper(ctx: CanvasRenderingContext2D, w: number, h: number, side: 'left' | 'right' | 'cover') {
  // Clean, luminous museum-grade archival cotton-rag paper base
  // (3D LeafThrough fiber grain, resting page dome, raking specular sheen & physical gutter shadows are lit in WebGL!)
  ctx.fillStyle = '#f8f4eb';
  ctx.fillRect(0, 0, w, h);

  // Ultra-subtle laid-paper horizontal wire lines
  ctx.fillStyle = 'rgba(130, 108, 76, 0.014)';
  for (let y = 0; y < h; y += 6) {
    ctx.fillRect(0, y, w, 1);
  }

  // Whisper-soft tonal warmth near outer perimeter (avoids muddy brown corners while keeping organic paper warmth)
  const edgeVig = ctx.createRadialGradient(w * 0.5, h * 0.48, w * 0.34, w * 0.5, h * 0.5, h * 0.78);
  edgeVig.addColorStop(0, 'rgba(255,254,250,0.22)');
  edgeVig.addColorStop(0.8, 'rgba(235,224,202,0.03)');
  edgeVig.addColorStop(1, 'rgba(182,162,132,0.07)');
  ctx.fillStyle = edgeVig;
  ctx.fillRect(0, 0, w, h);

  // Subtle physical binding crease hint (real 3D gutter shadow comes from LeafThrough raking key light + contact shadow!)
  if (side === 'left') {
    const g = ctx.createLinearGradient(w * 0.90, 0, w, 0);
    g.addColorStop(0, 'rgba(55, 42, 26, 0)');
    g.addColorStop(0.7, 'rgba(55, 42, 26, 0.03)');
    g.addColorStop(1, 'rgba(38, 28, 18, 0.11)');
    ctx.fillStyle = g;
    ctx.fillRect(w * 0.90, 0, w * 0.10, h);
  } else if (side === 'right') {
    const g = ctx.createLinearGradient(0, 0, w * 0.10, 0);
    g.addColorStop(0, 'rgba(38, 28, 18, 0.11)');
    g.addColorStop(0.3, 'rgba(55, 42, 26, 0.03)');
    g.addColorStop(1, 'rgba(55, 42, 26, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w * 0.10, h);
  }
}

function drawRunningHeaderFooter(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  side: 'left' | 'right',
  headerText: string,
  pageNum: number
) {
  const padX = Math.round(w * 0.105);
  ctx.save();
  ctx.fillStyle = '#7c6447';
  ctx.font = `400 22px ${SERIF}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = side === 'left' ? 'left' : 'right';
  const hx = side === 'left' ? padX : w - padX;
  ctx.fillText(headerText, hx, 92);

  // Hairline bronze rule
  ctx.strokeStyle = 'rgba(154, 122, 74, 0.34)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, 122);
  ctx.lineTo(w - padX, 122);
  ctx.stroke();

  // Footer folio number
  ctx.textAlign = side === 'left' ? 'left' : 'right';
  ctx.font = `500 22px ${SERIF}`;
  ctx.fillText(String(pageNum).padStart(2, '0'), hx, h - 78);
  ctx.restore();
}

/**
 * Wraps mixed CJK & Latin text cleanly with proper line metrics.
 */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  const paragraphs = text.split(/\n+/);

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    const isLatinHeavy = (trimmed.match(/[A-Za-z]/g)?.length || 0) > trimmed.length * 0.45;
    const tokens = isLatinHeavy ? trimmed.split(/(\s+)/) : [...trimmed];
    let current = '';

    for (const tok of tokens) {
      const next = current + tok;
      if (ctx.measureText(next).width > maxWidth && current.trim().length > 0) {
        lines.push(current.trim());
        current = tok.trimStart();
      } else {
        current = next;
      }
    }
    if (current.trim()) lines.push(current.trim());
  }
  return lines;
}

function drawWrappedBlock(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  startY: number,
  maxWidth: number,
  lineHeight: number,
  maxY: number
): number {
  const lines = wrapText(ctx, text, maxWidth);
  let y = startY;
  for (const line of lines) {
    if (y > maxY) break;
    ctx.fillText(line, x, y);
    y += lineHeight;
  }
  return y;
}

function drawBackCoverCanvas(
  item: BookRecord | LessonRecord,
  spec: PhysicalBookSpec,
  lang: 0 | 1
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = PAGE_WIDTH;
  c.height = PAGE_HEIGHT;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = item.color;
  ctx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);

  const vig = ctx.createRadialGradient(PAGE_WIDTH * 0.5, PAGE_HEIGHT * 0.5, 180, PAGE_WIDTH * 0.5, PAGE_HEIGHT * 0.5, 900);
  vig.addColorStop(0, 'rgba(255,240,210,0.05)');
  vig.addColorStop(1, 'rgba(12,5,2,0.45)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);

  // Classic blind/gilt outer double frame
  ctx.strokeStyle = item.foilColor;
  ctx.globalAlpha = 0.62;
  ctx.lineWidth = 3;
  ctx.strokeRect(72, 72, PAGE_WIDTH - 144, PAGE_HEIGHT - 144);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(86, 86, PAGE_WIDTH - 172, PAGE_HEIGHT - 172);

  // Colophon emblem at center
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = item.foilColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `400 72px ${SERIF}`;
  ctx.fillText('𝄞', PAGE_WIDTH / 2, PAGE_HEIGHT * 0.44);

  ctx.font = `500 30px ${SERIF}`;
  ctx.fillText(lang === 1 ? 'SLOTH MUSIC STUDIO' : '树懒音乐研习室', PAGE_WIDTH / 2, PAGE_HEIGHT * 0.52);

  ctx.globalAlpha = 0.62;
  ctx.font = `400 21px ${SERIF}`;
  ctx.fillText(
    lang === 1 ? 'CLASSICAL MUSIC ARCHIVE EDITION' : '古典音乐文献精装典藏版',
    PAGE_WIDTH / 2,
    PAGE_HEIGHT * 0.56
  );

  // Suppress unused spec lint
  void spec;
  return c;
}

function drawArtPlatePage(
  w: number,
  h: number,
  side: 'left' | 'right',
  headerText: string,
  pageNum: number,
  item: BookRecord,
  pbr: PbrLibrary,
  lang: 0 | 1
): {
  canvas: HTMLCanvasElement;
  link?: { label: string; url: string };
  creditRect?: { x0: number; y0: number; x1: number; y1: number };
  plainText: string;
} {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  paintArchivalPaper(ctx, w, h, side);
  drawRunningHeaderFooter(ctx, w, h, side, headerText, pageNum);

  const id = catalog.artFiles[item.id] ? item.id : item.img;
  const img = pbr.artImages.get(id);
  const credit = catalog.credits[id + '.webp'];
  const namePair = ART_NAMES[id] || bookById.get(id)?.composer || ERAS[item.era];
  const caption = namePair[lang] || namePair[0];
  const life = !ART_NAMES[id] ? bookById.get(id)?.life?.[lang] : '';

  const padX = Math.round(w * 0.11);
  const frameW = w - padX * 2;
  const frameH = Math.round(h * 0.54);
  const frameY = Math.round(h * 0.2);

  // Subtle sunken print-plate depression shadow
  ctx.save();
  ctx.fillStyle = 'rgba(40, 26, 12, 0.14)';
  ctx.fillRect(padX - 6, frameY - 6, frameW + 12, frameH + 12);
  ctx.fillStyle = '#ede3cc';
  ctx.fillRect(padX - 2, frameY - 2, frameW + 4, frameH + 4);

  if (img) {
    ctx.beginPath();
    ctx.rect(padX, frameY, frameW, frameH);
    ctx.clip();
    const imgRatio = img.width / Math.max(1, img.height);
    const boxRatio = frameW / frameH;
    let sx = 0, sy = 0, sw = img.width, sh = img.height;
    if (imgRatio > boxRatio) {
      sw = img.height * boxRatio;
      sx = (img.width - sw) * 0.5;
    } else {
      sh = img.width / boxRatio;
      sy = (img.height - sh) * 0.28;
    }
    ctx.drawImage(img, sx, sy, sw, sh, padX, frameY, frameW, frameH);
  }
  ctx.restore();

  // Crisp hair-thin bronze border around plate
  ctx.strokeStyle = 'rgba(130, 96, 52, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(padX, frameY, frameW, frameH);

  // Editorial caption
  ctx.fillStyle = '#5c4329';
  ctx.font = `400 25px ${SERIF}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const fullCaption = caption + (life ? `   ${life}` : '');
  drawWrappedBlock(ctx, fullCaption, padX, frameY + frameH + 34, frameW, 38, h - 140);

  let creditRect: { x0: number; y0: number; x1: number; y1: number } | undefined;
  if (credit) {
    const cy = frameY + frameH + 92;
    ctx.fillStyle = '#7b5227';
    ctx.font = `italic 21px ${SERIF}`;
    ctx.fillText(lang === 1 ? '↗ Click to view artwork source' : '↗ 点击查看图版出处', padX, cy);
    creditRect = { x0: padX / w, y0: (cy - 10) / h, x1: (w - padX) / w, y1: (cy + 36) / h };
  }

  return {
    canvas: c,
    link: credit ? { label: fullCaption, url: credit } : undefined,
    creditRect,
    plainText: fullCaption,
  };
}

/**
 * Renders an entire Book or History Lesson into high-resolution archival paper canvases
 * ready to feed directly into `dmtrbrl/leafthrough`'s `LeafThroughObject`.
 */
export async function renderBookPages(
  item: BookRecord | LessonRecord,
  spec: PhysicalBookSpec,
  pbr: PbrLibrary,
  lang: 0 | 1,
  weeklyIssue: WeeklyIssue | null = null
): Promise<RenderedPageBundle> {
  const w = PAGE_WIDTH;
  const h = PAGE_HEIGHT;
  const padX = Math.round(w * 0.11);
  const contentW = w - padX * 2;
  const studioName = lang === 1 ? 'Sloth Music Studio' : '树懒音乐研习室';
  const workHeader = isLesson(item) ? item.short[lang] || item.short[0] : item.spine[lang] || item.spine[0];

  const canvases: HTMLCanvasElement[] = [];
  const plainTexts: string[] = [];
  const meta: PageInteractiveMeta[] = [];
  const hotspots: PageHotspot[] = [];
  const allLinks: { label: string; url: string }[] = [];

  // PAGE 0: High-Resolution Front Hardcover (reuses our synchronized cover artwork!)
  const frontCoverMaps = generateCoverMaps(item, spec, pbr, lang, 'hero');
  const frontCanvas = document.createElement('canvas');
  frontCanvas.width = w;
  frontCanvas.height = h;
  const fCtx = frontCanvas.getContext('2d')!;
  fCtx.drawImage(frontCoverMaps.albedo.image as HTMLCanvasElement, 0, 0, w, h);
  frontCoverMaps.dispose();

  canvases.push(frontCanvas);
  plainTexts.push(item.title[lang] || item.title[0]);
  meta.push({ pageIndex: 0, links: [], relatedBooks: [], plainText: item.title[lang] || item.title[0] });

  if (isLesson(item)) {
    // HISTORY LECTURE VOLUME
    const lessonLabel = lang === 1 ? `Lecture ${item.id}` : `第 ${item.id} 讲`;
    const lessonLinks = (item.refs || [])
      .filter((r) => r && r[2])
      .map((r) => ({ label: r[lang] || r[0], url: r[2] }));
    allLinks.push(...lessonLinks);

    // Page 1 (Left): Title & Overview + PPTX Export indicator
    const p1 = document.createElement('canvas');
    p1.width = w;
    p1.height = h;
    const ctx1 = p1.getContext('2d')!;
    paintArchivalPaper(ctx1, w, h, 'left');
    drawRunningHeaderFooter(ctx1, w, h, 'left', studioName, 1);

    ctx1.textAlign = 'left';
    ctx1.textBaseline = 'top';
    ctx1.fillStyle = '#8b6334';
    ctx1.font = `500 24px ${SERIF}`;
    ctx1.fillText(`${ERAS[item.era][lang]}   /   ${lessonLabel}`, padX, 190);

    ctx1.fillStyle = '#251e14';
    ctx1.font = `600 ${lang === 1 ? 52 : 56}px ${SERIF}`;
    let y = drawWrappedBlock(ctx1, (weeklyIssue?.title || item.title)[lang], padX, 248, contentW, 74, 540);

    ctx1.strokeStyle = '#b48b48';
    ctx1.lineWidth = 3;
    ctx1.beginPath();
    ctx1.moveTo(padX, y + 20);
    ctx1.lineTo(padX + 96, y + 20);
    ctx1.stroke();
    y += 56;

    if (weeklyIssue?.sub) {
      ctx1.fillStyle = '#382c1e';
      ctx1.font = `400 30px ${SERIF}`;
      y = drawWrappedBlock(ctx1, weeklyIssue.sub[lang], padX, y, contentW, 52, 820);
      y += 32;
    }

    // Clickable PPTX export badge box right on Page 1!
    const pptBoxY = y + 8;
    ctx1.fillStyle = 'rgba(180, 138, 72, 0.12)';
    ctx1.fillRect(padX, pptBoxY, 390, 68);
    ctx1.strokeStyle = '#9f7b44';
    ctx1.lineWidth = 2;
    ctx1.strokeRect(padX, pptBoxY, 390, 68);
    ctx1.fillStyle = '#5e3814';
    ctx1.font = `600 26px ${SERIF}`;
    ctx1.fillText(lang === 1 ? '⬇ Download Slides · PPTX' : '⬇ 点击下载课件 · PPTX', padX + 24, pptBoxY + 21);
    hotspots.push({
      pageIndex: 1,
      x0: padX / w,
      y0: pptBoxY / h,
      x1: (padX + 390) / w,
      y1: (pptBoxY + 68) / h,
      kind: 'download-pptx',
      label: lang === 1 ? 'Download Slides PPTX' : '下载本课 PPTX 课件',
    });
    y += 112;

    if (lessonLinks.length > 0) {
      ctx1.fillStyle = '#755635';
      ctx1.font = `500 23px ${SERIF}`;
      ctx1.fillText(lang === 1 ? 'References & Sources' : '参考资料与文献', padX, y);
      y += 42;
      ctx1.font = `400 22px ${SERIF}`;
      for (const ln of lessonLinks.slice(0, 5)) {
        const lnStartY = y;
        y = drawWrappedBlock(ctx1, `↗  ${ln.label}`, padX, y, contentW, 34, h - 140) + 10;
        hotspots.push({
          pageIndex: 1,
          x0: padX / w,
          y0: (lnStartY - 6) / h,
          x1: (w - padX) / w,
          y1: (y + 2) / h,
          kind: 'link',
          label: ln.label,
          url: ln.url,
        });
      }
    }

    canvases.push(p1);
    plainTexts.push(`${lessonLabel} · ${item.title[lang]}`);
    meta.push({
      pageIndex: 1,
      hasPptDownload: true,
      links: lessonLinks,
      relatedBooks: [],
      plainText: `${lessonLabel}\n${item.title[lang]}\n${weeklyIssue?.sub?.[lang] || ''}`,
    });

    // Slides 1..N
    item.slides.forEach(([head, body], idx) => {
      const pageNum = idx + 2;
      const side: 'left' | 'right' = pageNum % 2 === 1 ? 'left' : 'right';
      const sc = document.createElement('canvas');
      sc.width = w;
      sc.height = h;
      const sCtx = sc.getContext('2d')!;
      paintArchivalPaper(sCtx, w, h, side);
      drawRunningHeaderFooter(sCtx, w, h, side, side === 'left' ? studioName : workHeader, pageNum);

      sCtx.textAlign = 'left';
      sCtx.textBaseline = 'top';
      sCtx.fillStyle = '#8b6334';
      sCtx.font = `500 23px ${SERIF}`;
      sCtx.fillText(`${lessonLabel}   /   ${String(idx + 1).padStart(2, '0')}`, padX, 196);

      sCtx.fillStyle = '#241d13';
      sCtx.font = `600 ${lang === 1 ? 44 : 48}px ${SERIF}`;
      let sy = drawWrappedBlock(sCtx, head[lang] || head[0], padX, 250, contentW, 64, 490);

      sCtx.strokeStyle = '#b48b48';
      sCtx.lineWidth = 2.5;
      sCtx.beginPath();
      sCtx.moveTo(padX, sy + 18);
      sCtx.lineTo(padX + 76, sy + 18);
      sCtx.stroke();

      sCtx.fillStyle = '#2d2418';
      sCtx.font = `400 ${lang === 1 ? 28 : 30}px ${SERIF}`;
      drawWrappedBlock(sCtx, body[lang] || body[0], padX, sy + 52, contentW, lang === 1 ? 46 : 56, h - 140);

      canvases.push(sc);
      const txt = `${head[lang] || head[0]}\n\n${body[lang] || body[0]}`;
      plainTexts.push(txt);
      meta.push({ pageIndex: canvases.length - 1, hasPptDownload: true, links: [], relatedBooks: [], plainText: txt });
    });

    // Ensure total pages including front + back cover is even so Back Cover lands on the exterior right/back cleanly!
    if (canvases.length % 2 === 0) {
      const blankEnd = document.createElement('canvas');
      blankEnd.width = w;
      blankEnd.height = h;
      const bCtx = blankEnd.getContext('2d')!;
      paintArchivalPaper(bCtx, w, h, 'left');
      drawRunningHeaderFooter(bCtx, w, h, 'left', studioName, canvases.length);
      bCtx.fillStyle = '#8a6f4b';
      bCtx.font = `italic 26px ${SERIF}`;
      bCtx.textAlign = 'center';
      bCtx.fillText(lang === 1 ? '— End of Lecture Notes —' : '— 讲义完 —', w / 2, h * 0.48);
      canvases.push(blankEnd);
      plainTexts.push('');
      meta.push({ pageIndex: canvases.length - 1, links: [], relatedBooks: [], plainText: '' });
    }

    canvases.push(drawBackCoverCanvas(item, spec, lang));
    plainTexts.push('');
    meta.push({ pageIndex: canvases.length - 1, links: [], relatedBooks: [], plainText: '' });

    return {
      canvases,
      plainTexts,
      meta,
      hotspots,
      audioBookId: null,
      relatedBooks: [],
      links: allLinks,
      isLesson: true,
    };
  }

  // CLASSICAL SCORE BOOK (96 Books)
  const audioUrl = getAudioUrl(item.id);
  const relatedBooks = periods[item.era]
    .filter((it) => it.id !== item.id)
    .sort((a, b) => Math.abs(a.date - item.date) - Math.abs(b.date - item.date))
    .slice(0, 3);

  // PAGE 1 (Left of Spread 1): Eyebrow + Main Title + Date + Essay Paragraph 1
  const p1 = document.createElement('canvas');
  p1.width = w;
  p1.height = h;
  const ctx1 = p1.getContext('2d')!;
  paintArchivalPaper(ctx1, w, h, 'left');
  drawRunningHeaderFooter(ctx1, w, h, 'left', studioName, 1);

  ctx1.textAlign = 'left';
  ctx1.textBaseline = 'top';
  const eyebrow1 = [ERAS[item.era][lang], item.composer[lang], item.code].filter(Boolean).join('   /   ');
  ctx1.fillStyle = '#8b6334';
  ctx1.font = `500 23px ${SERIF}`;
  ctx1.fillText(eyebrow1, padX, 182, contentW);

  const mainTitle = (weeklyIssue?.title || item.title)[lang];
  ctx1.fillStyle = '#17110a';
  ctx1.font = `600 ${lang === 1 ? 48 : 52}px ${SERIF}`;
  let y1 = drawWrappedBlock(ctx1, mainTitle, padX, 232, contentW, 68, 490);

  ctx1.fillStyle = '#6c5439';
  ctx1.font = `400 24px ${SERIF}`;
  ctx1.fillText(item.year[lang] || String(item.date), padX, y1 + 10);
  y1 += 56;

  // Fine antique ornament rule
  ctx1.strokeStyle = 'rgba(148, 112, 58, 0.58)';
  ctx1.lineWidth = 2;
  ctx1.beginPath();
  ctx1.moveTo(padX, y1);
  ctx1.lineTo(padX + 82, y1);
  ctx1.stroke();
  y1 += 34;

  const para0 = item.paras?.[0]?.[lang] || '';
  ctx1.fillStyle = '#1f180f';
  ctx1.font = `400 ${lang === 1 ? 27 : 30}px ${SERIF}`;
  drawWrappedBlock(ctx1, para0, padX, y1, contentW, lang === 1 ? 45 : 56, h - 135);

  canvases.push(p1);
  const p1Txt = `${eyebrow1}\n${mainTitle} (${item.year[lang]})\n\n${para0}`;
  plainTexts.push(p1Txt);
  meta.push({ pageIndex: 1, links: [], relatedBooks: [], plainText: p1Txt });

  // PAGE 2 (Right of Spread 1): Engraved SVG Score Excerpt (if available) OR Masterpiece Art Plate
  const artPlateObj = drawArtPlatePage(
    w,
    h,
    item.svg ? 'right' : 'right',
    workHeader,
    item.svg ? 4 : 2,
    item,
    pbr,
    lang
  );

  let repaintAudioState: ((playing: boolean) => number | null) | undefined;

  if (item.svg) {
    const pScore = document.createElement('canvas');
    pScore.width = w;
    pScore.height = h;
    const sCtx = pScore.getContext('2d')!;
    paintArchivalPaper(sCtx, w, h, 'right');
    drawRunningHeaderFooter(sCtx, w, h, 'right', workHeader, 2);

    sCtx.textAlign = 'left';
    sCtx.textBaseline = 'top';
    sCtx.fillStyle = '#8b6334';
    sCtx.font = `500 23px ${SERIF}`;
    sCtx.fillText(lang === 1 ? 'SCORE EXCERPT' : '乐谱选段', padX, 196);

    const phraseTxt = item.phrase?.[lang] || '';
    sCtx.fillStyle = '#241d13';
    sCtx.font = `600 40px ${SERIF}`;
    const sy = drawWrappedBlock(sCtx, phraseTxt, padX, 242, contentW, 56, 410);

    // Draw razor-sharp SVG music notation onto the antique laid paper!
    const svgImg = await loadSvgImage(item.svg);
    const scoreBoxY = sy + 52;
    let scoreEndY = scoreBoxY + 260;
    if (svgImg && svgImg.width > 0) {
      const drawW = contentW;
      const drawH = Math.min(440, drawW * (svgImg.height / svgImg.width));
      sCtx.fillStyle = 'rgba(255, 252, 244, 0.45)';
      sCtx.fillRect(padX - 18, scoreBoxY - 22, drawW + 36, drawH + 44);
      sCtx.strokeStyle = 'rgba(138, 108, 66, 0.35)';
      sCtx.lineWidth = 1.5;
      sCtx.strokeRect(padX - 18, scoreBoxY - 22, drawW + 36, drawH + 44);

      sCtx.save();
      sCtx.globalCompositeOperation = 'multiply';
      sCtx.drawImage(svgImg, padX, scoreBoxY, drawW, drawH);
      sCtx.restore();
      scoreEndY = scoreBoxY + drawH + 54;
    }

    // Directly clickable piano demonstration audio panel right inside Page 02!
    if (audioUrl) {
      const dur = catalog.durations[item.id] || 0;
      const durStr = `0:${String(Math.floor(dur)).padStart(2, '0')}`;
      const audioBoxY = scoreEndY;
      const audioBoxH = 108;

      const drawAudioWidget = (isPlaying: boolean) => {
        sCtx.save();
        // Clean paper patch repaint when toggling Play/Pause live on the 3D book page
        sCtx.fillStyle = '#f2ead7';
        sCtx.fillRect(padX - 4, audioBoxY - 2, contentW + 8, audioBoxH + 4);
        sCtx.fillStyle = isPlaying ? 'rgba(185, 138, 62, 0.14)' : 'rgba(165, 130, 76, 0.06)';
        sCtx.fillRect(padX, audioBoxY, contentW, audioBoxH);

        sCtx.strokeStyle = isPlaying ? 'rgba(166, 112, 38, 0.72)' : 'rgba(140, 110, 68, 0.48)';
        sCtx.lineWidth = 1.8;
        sCtx.beginPath();
        sCtx.moveTo(padX, audioBoxY);
        sCtx.lineTo(w - padX, audioBoxY);
        sCtx.moveTo(padX, audioBoxY + audioBoxH);
        sCtx.lineTo(w - padX, audioBoxY + audioBoxH);
        sCtx.stroke();

        // Engraved circular Play / Pause medallion
        sCtx.fillStyle = isPlaying ? '#7b4319' : '#332014';
        sCtx.beginPath();
        sCtx.arc(padX + 36, audioBoxY + 54, 28, 0, Math.PI * 2);
        sCtx.fill();
        sCtx.fillStyle = '#f6dfaa';
        if (isPlaying) {
          sCtx.fillRect(padX + 26, audioBoxY + 41, 7, 26);
          sCtx.fillRect(padX + 39, audioBoxY + 41, 7, 26);
        } else {
          sCtx.beginPath();
          sCtx.moveTo(padX + 29, audioBoxY + 42);
          sCtx.lineTo(padX + 49, audioBoxY + 54);
          sCtx.lineTo(padX + 29, audioBoxY + 66);
          sCtx.closePath();
          sCtx.fill();
        }

        sCtx.textAlign = 'left';
        sCtx.textBaseline = 'top';
        sCtx.fillStyle = '#2d2215';
        sCtx.font = `600 25px ${SERIF}`;
        sCtx.fillText(
          lang === 1
            ? `${isPlaying ? 'Playing Piano Demo' : 'Piano Demo'}  ·  ${durStr}`
            : `${isPlaying ? '正在播放钢琴示范' : '钢琴示范音频'}  ·  ${durStr}`,
          padX + 84,
          audioBoxY + 26
        );
        sCtx.fillStyle = '#75532b';
        sCtx.font = `italic 21px ${SERIF}`;
        sCtx.fillText(
          lang === 1
            ? (isPlaying ? 'Click here to pause audio' : 'Click directly here to play demo')
            : (isPlaying ? '再次点击此处即可暂停播放' : '直接点击此处即可试听示范音频'),
          padX + 84,
          audioBoxY + 62
        );
        sCtx.restore();
      };

      drawAudioWidget(false);
      repaintAudioState = (playing: boolean) => {
        drawAudioWidget(playing);
        return 2;
      };

      hotspots.push({
        pageIndex: 2,
        x0: padX / w,
        y0: audioBoxY / h,
        x1: (w - padX) / w,
        y1: (audioBoxY + audioBoxH) / h,
        kind: 'audio',
        label: lang === 1 ? 'Play / Pause Piano Demo' : '点击播放 / 暂停钢琴示范音频',
      });
      scoreEndY += 136;
    }

    const scoreLinks: { label: string; url: string }[] = [];
    if (item.citation) {
      const lbl = lang === 1 ? 'View Original Source Score' : '查看原谱出处';
      scoreLinks.push({ label: lbl, url: item.citation });
      allLinks.push({ label: lbl, url: item.citation });
      const citeY = scoreEndY + 14;
      sCtx.fillStyle = '#754f27';
      sCtx.font = `500 23px ${SERIF}`;
      sCtx.fillText(`↗  ${lbl}`, padX, citeY);
      const citeW = Math.min(contentW, sCtx.measureText(`↗  ${lbl}`).width + 32);
      sCtx.strokeStyle = 'rgba(117, 79, 39, 0.42)';
      sCtx.lineWidth = 1.5;
      sCtx.beginPath();
      sCtx.moveTo(padX, citeY + 30);
      sCtx.lineTo(padX + citeW - 18, citeY + 30);
      sCtx.stroke();

      hotspots.push({
        pageIndex: 2,
        x0: padX / w,
        y0: (citeY - 10) / h,
        x1: (padX + citeW) / w,
        y1: (citeY + 42) / h,
        kind: 'link',
        label: lbl,
        url: item.citation,
      });
    }

    canvases.push(pScore);
    const txt = `${lang === 1 ? 'Score Excerpt' : '乐谱选段'}: ${phraseTxt}`;
    plainTexts.push(txt);
    meta.push({
      pageIndex: 2,
      hasAudio: Boolean(audioUrl),
      audioBookId: audioUrl ? item.id : undefined,
      links: scoreLinks,
      relatedBooks: [],
      plainText: txt,
    });
  } else {
    // No SVG score -> Page 2 is the high-res Masterpiece Art Plate
    if (artPlateObj.link) {
      allLinks.push(artPlateObj.link);
      if (artPlateObj.creditRect) {
        hotspots.push({
          pageIndex: 2,
          ...artPlateObj.creditRect,
          kind: 'link',
          label: artPlateObj.link.label,
          url: artPlateObj.link.url,
        });
      }
    }
    canvases.push(artPlateObj.canvas);
    plainTexts.push(artPlateObj.plainText);
    meta.push({
      pageIndex: 2,
      links: artPlateObj.link ? [artPlateObj.link] : [],
      relatedBooks: [],
      plainText: artPlateObj.plainText,
    });
  }

  // PAGE 3 (Left of Spread 2): Bilingual Title + Essay Paragraph 2 + Outline + Reference Link
  const p3 = document.createElement('canvas');
  p3.width = w;
  p3.height = h;
  const ctx3 = p3.getContext('2d')!;
  paintArchivalPaper(ctx3, w, h, 'left');
  drawRunningHeaderFooter(ctx3, w, h, 'left', studioName, 3);

  ctx3.textAlign = 'left';
  ctx3.textBaseline = 'top';
  ctx3.fillStyle = '#8b6334';
  ctx3.font = `500 23px ${SERIF}`;
  ctx3.fillText(`${ERAS[item.era][lang]}   /   ${item.date}`, padX, 186);

  const altTitle = item.title[1 - lang] || item.title[0];
  ctx3.fillStyle = '#241d13';
  ctx3.font = `600 42px ${SERIF}`;
  let y3 = drawWrappedBlock(ctx3, altTitle, padX, 236, contentW, 56, 430) + 28;

  const para1 = item.paras?.[1]?.[lang] || '';
  if (para1) {
    ctx3.fillStyle = '#2b2317';
    ctx3.font = `400 ${lang === 1 ? 26 : 28}px ${SERIF}`;
    y3 = drawWrappedBlock(ctx3, para1, padX, y3, contentW, lang === 1 ? 44 : 52, 860) + 32;
  }

  if (item.outline && item.outline.length > 0) {
    const outStartY = y3;
    ctx3.fillStyle = '#62482c';
    ctx3.font = `400 24px ${SERIF}`;
    for (const line of item.outline) {
      y3 = drawWrappedBlock(ctx3, line[lang] || line[0], padX + 26, y3, contentW - 26, 40, h - 180) + 6;
    }
    ctx3.strokeStyle = '#aa884c';
    ctx3.lineWidth = 3;
    ctx3.beginPath();
    ctx3.moveTo(padX + 4, outStartY + 4);
    ctx3.lineTo(padX + 4, y3 - 8);
    ctx3.stroke();
    y3 += 22;
  }

  const p3Links: { label: string; url: string }[] = [];
  if (item.ref && item.ref[2]) {
    const lbl = item.ref[lang] || item.ref[0];
    p3Links.push({ label: lbl, url: item.ref[2] });
    allLinks.push({ label: lbl, url: item.ref[2] });
    const refY = Math.min(h - 145, y3 + 10);
    ctx3.fillStyle = '#754f27';
    ctx3.font = `500 23px ${SERIF}`;
    ctx3.fillText(`↗  ${lbl}`, padX, refY);
    const refW = Math.min(contentW, ctx3.measureText(`↗  ${lbl}`).width + 24);
    ctx3.strokeStyle = 'rgba(117, 79, 39, 0.42)';
    ctx3.lineWidth = 1.5;
    ctx3.beginPath();
    ctx3.moveTo(padX, refY + 30);
    ctx3.lineTo(padX + refW - 12, refY + 30);
    ctx3.stroke();

    hotspots.push({
      pageIndex: 3,
      x0: padX / w,
      y0: (refY - 10) / h,
      x1: (padX + refW) / w,
      y1: (refY + 42) / h,
      kind: 'link',
      label: lbl,
      url: item.ref[2],
    });
  }

  canvases.push(p3);
  const p3Txt = `${altTitle}\n\n${para1}\n${(item.outline || []).map((v) => v[lang] || v[0]).join('\n')}`;
  plainTexts.push(p3Txt);
  meta.push({ pageIndex: 3, links: p3Links, relatedBooks: [], plainText: p3Txt });

  // PAGE 4 (Right of Spread 2): If SVG book, show Masterpiece Art Plate; else show Clickable Related Works in this Period!
  if (item.svg) {
    if (artPlateObj.link) {
      allLinks.push(artPlateObj.link);
      if (artPlateObj.creditRect) {
        hotspots.push({
          pageIndex: 4,
          ...artPlateObj.creditRect,
          kind: 'link',
          label: artPlateObj.link.label,
          url: artPlateObj.link.url,
        });
      }
    }
    canvases.push(artPlateObj.canvas);
    plainTexts.push(artPlateObj.plainText);
    meta.push({
      pageIndex: 4,
      links: artPlateObj.link ? [artPlateObj.link] : [],
      relatedBooks,
      plainText: artPlateObj.plainText,
    });
  } else {
    const pRel = document.createElement('canvas');
    pRel.width = w;
    pRel.height = h;
    const rCtx = pRel.getContext('2d')!;
    paintArchivalPaper(rCtx, w, h, 'right');
    drawRunningHeaderFooter(rCtx, w, h, 'right', workHeader, 4);

    rCtx.textAlign = 'left';
    rCtx.textBaseline = 'top';
    rCtx.fillStyle = '#8b6334';
    rCtx.font = `500 24px ${SERIF}`;
    rCtx.fillText(lang === 1 ? 'IN THIS PERIOD' : '同一时期推荐谱例', padX, 210);

    let ry = 285;
    for (const rel of relatedBooks) {
      const rowTop = ry - 12;
      rCtx.fillStyle = '#251d13';
      rCtx.font = `600 32px ${SERIF}`;
      const titleEndY = drawWrappedBlock(rCtx, rel.title[lang] || rel.title[0], padX, ry, contentW - 60, 44, h - 220);

      // Subtle right chevron indicating direct in-page clickability
      rCtx.save();
      rCtx.fillStyle = '#9a6e38';
      rCtx.font = `500 30px ${SERIF}`;
      rCtx.textAlign = 'right';
      rCtx.fillText('→', w - padX, ry + 8);
      rCtx.restore();

      rCtx.fillStyle = '#7e6549';
      rCtx.font = `400 24px ${SERIF}`;
      rCtx.fillText(`${rel.composer[lang]}   ·   ${rel.date}`, padX, titleEndY + 8);
      ry = titleEndY + 62;

      hotspots.push({
        pageIndex: 4,
        x0: (padX - 10) / w,
        y0: rowTop / h,
        x1: (w - padX + 10) / w,
        y1: ry / h,
        kind: 'related-book',
        label: rel.title[lang] || rel.title[0],
        bookId: rel.id,
      });

      rCtx.strokeStyle = 'rgba(145, 117, 85, 0.35)';
      rCtx.lineWidth = 1.5;
      rCtx.beginPath();
      rCtx.moveTo(padX, ry);
      rCtx.lineTo(w - padX, ry);
      rCtx.stroke();
      ry += 38;
    }

    rCtx.fillStyle = '#8a693f';
    rCtx.font = `italic 21px ${SERIF}`;
    rCtx.fillText(
      lang === 1 ? 'Click any work above to open it directly' : '直接点击上方任意书目即可切换打开阅读',
      padX,
      ry + 18
    );

    canvases.push(pRel);
    const relTxt = relatedBooks.map((r) => `${r.title[lang]} — ${r.composer[lang]}`).join('\n');
    plainTexts.push(relTxt);
    meta.push({ pageIndex: 4, links: [], relatedBooks, plainText: relTxt });
  }

  // PAGE 5: Back Hardcover
  canvases.push(drawBackCoverCanvas(item, spec, lang));
  plainTexts.push('');
  meta.push({ pageIndex: 5, links: [], relatedBooks: [], plainText: '' });

  return {
    canvases,
    plainTexts,
    meta,
    hotspots,
    repaintAudioState,
    audioBookId: audioUrl ? item.id : null,
    relatedBooks,
    links: allLinks,
    isLesson: false,
  };
}
