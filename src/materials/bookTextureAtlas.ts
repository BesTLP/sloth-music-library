import * as THREE from 'three';
import { COVER_PRESETS, getAudioUrl, hash01, isLesson } from '../data/library';
import type { BookRecord, ComposerProfile, LessonRecord, PhysicalBookSpec } from '../types';
import type { PbrLibrary } from './pbrLibrary';

export interface BookPbrMaps {
  albedo: THREE.CanvasTexture;
  bump?: THREE.CanvasTexture;
  roughness?: THREE.CanvasTexture;
  metalness?: THREE.CanvasTexture;
  dispose: () => void;
}

const SERIF_FONT = 'Georgia, "Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", SimSun, serif';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number): string {
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgb(${r},${g},${bl})`;
}

/**
 * Paints vibrant, clean leather/cloth base texture with natural subtle edge shading & patina
 * (preserving 100% of the vivid book color so titles and colors pop crisply at normal viewing distance).
 */
function paintBasePatina(
  aCtx: CanvasRenderingContext2D,
  bCtx: CanvasRenderingContext2D,
  rCtx: CanvasRenderingContext2D,
  mCtx: CanvasRenderingContext2D,
  w: number,
  h: number,
  baseHex: string,
  spec: PhysicalBookSpec,
  seed: number,
  isSpine: boolean
) {
  const base = hexToRgb(baseHex);
  const darkEdge: [number, number, number] = [
    Math.max(10, base[0] * 0.55),
    Math.max(8, base[1] * 0.52),
    Math.max(6, base[2] * 0.48),
  ];

  // 1. Vibrant base color
  aCtx.fillStyle = baseHex;
  aCtx.fillRect(0, 0, w, h);

  // Subtle neutral cloth/leather mottling (zero yellow/brown cast!)
  for (let k = 0; k < 8; k++) {
    const cx = hash01(seed + k, 3) * w;
    const cy = hash01(seed + k, 9) * h;
    const rad = (0.28 + hash01(seed + k, 17) * 0.4) * Math.max(w, h);
    const grad = aCtx.createRadialGradient(cx, cy, 0, cx, cy, rad);
    grad.addColorStop(0, k % 2 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(12,14,18,0.035)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    aCtx.fillStyle = grad;
    aCtx.fillRect(0, 0, w, h);
  }

  // Spine cylindrical edge highlight & soft hinge shadow (pure neutral tones)
  if (isSpine) {
    const sideGrad = aCtx.createLinearGradient(0, 0, w, 0);
    sideGrad.addColorStop(0, 'rgba(10,12,16,0.28)');
    sideGrad.addColorStop(0.10, 'rgba(255,255,255,0.09)');
    sideGrad.addColorStop(0.24, 'rgba(255,255,255,0.03)');
    sideGrad.addColorStop(0.76, 'rgba(0,0,0,0)');
    sideGrad.addColorStop(0.92, 'rgba(10,12,16,0.18)');
    sideGrad.addColorStop(1, 'rgba(8,10,14,0.32)');
    aCtx.fillStyle = sideGrad;
    aCtx.fillRect(0, 0, w, h);

    const capH = h * 0.045;
    const botWear = aCtx.createLinearGradient(0, h, 0, h - capH);
    botWear.addColorStop(0, mixRgb(base, darkEdge, 0.25));
    botWear.addColorStop(1, 'rgba(0,0,0,0)');
    aCtx.fillStyle = botWear;
    aCtx.fillRect(0, h - capH, w, capH);
  } else {
    // Cover French hinge groove shadow on left (pure neutral monochrome)
    const hingeGrad = aCtx.createLinearGradient(0, 0, w * 0.085, 0);
    hingeGrad.addColorStop(0, 'rgba(10,12,16,0.34)');
    hingeGrad.addColorStop(0.32, 'rgba(255,255,255,0.09)');
    hingeGrad.addColorStop(0.56, 'rgba(10,12,16,0.26)');
    hingeGrad.addColorStop(0.75, 'rgba(255,255,255,0.06)');
    hingeGrad.addColorStop(1, 'rgba(0,0,0,0)');
    aCtx.fillStyle = hingeGrad;
    aCtx.fillRect(0, 0, w * 0.085, h);
  }

  // 2. Neutral mid-height bump base (#808080)
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, w, h);

  if (!isSpine) {
    const grooveX = w * 0.048;
    const grooveGrad = bCtx.createLinearGradient(grooveX - 7, 0, grooveX + 7, 0);
    grooveGrad.addColorStop(0, '#808080');
    grooveGrad.addColorStop(0.5, '#1e1e1e');
    grooveGrad.addColorStop(1, '#808080');
    bCtx.fillStyle = grooveGrad;
    bCtx.fillRect(grooveX - 7, 0, 14, h);
  }

  // 3. Base Roughness
  const baseRough =
    spec.bindingKind === 'cloth'
      ? 0.84
      : spec.bindingKind === 'leather'
        ? 0.52
        : spec.bindingKind === 'quarter'
          ? 0.64
          : 0.48;
  const rByte = Math.round(baseRough * 255);
  rCtx.fillStyle = `rgb(${rByte},${rByte},${rByte})`;
  rCtx.fillRect(0, 0, w, h);

  // 4. Base Metalness = 0
  mCtx.fillStyle = '#000000';
  mCtx.fillRect(0, 0, w, h);
}

function setStampStyle(
  aCtx: CanvasRenderingContext2D,
  bCtx: CanvasRenderingContext2D,
  rCtx: CanvasRenderingContext2D,
  mCtx: CanvasRenderingContext2D,
  color: string,
  isMetallicFoil: boolean,
  debossDepth = 0.65
) {
  aCtx.fillStyle = color;
  aCtx.strokeStyle = color;

  const bumpVal = Math.round((0.5 - debossDepth * 0.40) * 255);
  const bumpCss = `rgb(${bumpVal},${bumpVal},${bumpVal})`;
  bCtx.fillStyle = bumpCss;
  bCtx.strokeStyle = bumpCss;

  const roughVal = Math.round((isMetallicFoil ? 0.24 : 0.46) * 255);
  const roughCss = `rgb(${roughVal},${roughVal},${roughVal})`;
  rCtx.fillStyle = roughCss;
  rCtx.strokeStyle = roughCss;

  // Keep gold foil readable from straight-on angles (0.72 metalness lets diffuse gold shine even without grazing reflections!)
  const metalVal = isMetallicFoil ? 178 : 0;
  const metalCss = `rgb(${metalVal},${metalVal},${metalVal})`;
  mCtx.fillStyle = metalCss;
  mCtx.strokeStyle = metalCss;
}

function makeCanvasPair(w: number, h: number) {
  const make = () => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  };
  const a = make();
  const b = make();
  const r = make();
  const m = make();
  return {
    canvases: { a, b, r, m },
    ctxs: {
      a: a.getContext('2d')!,
      b: b.getContext('2d')!,
      r: r.getContext('2d')!,
      m: m.getContext('2d')!,
    },
  };
}

function finalizePbrMaps(
  canvases: { a: HTMLCanvasElement; b: HTMLCanvasElement; r: HTMLCanvasElement; m: HTMLCanvasElement },
  anisotropy: number
): BookPbrMaps {
  const wrap = (c: HTMLCanvasElement, isColor: boolean) => {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = anisotropy;
    t.needsUpdate = true;
    return t;
  };
  const albedo = wrap(canvases.a, true);
  const bump = wrap(canvases.b, false);
  const roughness = wrap(canvases.r, false);
  const metalness = wrap(canvases.m, false);
  return {
    albedo,
    bump,
    roughness,
    metalness,
    dispose: () => {
      albedo.dispose();
      bump.dispose();
      roughness.dispose();
      metalness.dispose();
    },
  };
}

function drawVerticalChineseOrLatin(
  ctxs: CanvasRenderingContext2D[],
  text: string,
  cx: number,
  startY: number,
  maxH: number,
  fontSize: number,
  fontWeight = '600',
  italic = false
) {
  const isLatin = /^[^\u4e00-\u9fa5]+$/.test(text);
  for (const ctx of ctxs) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (isLatin) {
      ctx.font = `${italic ? 'italic ' : ''}${fontWeight} ${fontSize}px ${SERIF_FONT}`;
      const measured = ctx.measureText(text).width;
      const scale = measured > maxH ? maxH / measured : 1;
      const centerY = startY + Math.min(maxH, measured * scale) * 0.5;
      ctx.translate(cx, centerY);
      ctx.rotate(Math.PI / 2);
      ctx.scale(scale, scale);
      ctx.fillText(text, 0, 0);
    } else {
      const chars = [...text];
      const step = Math.min(fontSize * 1.15, maxH / Math.max(chars.length, 1));
      const actualSize = Math.min(fontSize, step * 0.94);
      ctx.font = `${italic ? 'italic ' : ''}${fontWeight} ${actualSize}px ${SERIF_FONT}`;
      let y = startY + step * 0.5;
      for (const ch of chars) {
        if (y > startY + maxH + 4) break;
        ctx.fillText(ch, cx, y);
        y += step;
      }
    }
    ctx.restore();
  }
}

/**
 * Generates crisp, ultra-fast albedo map for a book's SPINE (paired directly with real scanned
 * Poly Haven leather/cloth normal, roughness & AO maps on GPU — cutting startup canvas & VRAM load by 9x!).
 * Supports BOTH `upright` (large crisp vertical titles) AND `flat` (large crisp HORIZONTAL titles
 * when laid flat in a stack — matching the original HTML's instant readability!).
 */
export function generateSpineMaps(
  item: BookRecord | LessonRecord,
  spec: PhysicalBookSpec,
  pbr: PbrLibrary,
  lang: 0 | 1,
  isFlat = false
): BookPbrMaps {
  const aspect = Math.max(0.11, Math.min(0.28, spec.thickness / spec.height));
  const h = 512;
  const w = Math.max(92, Math.min(180, Math.round(h * aspect * 1.2)));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const a = canvas.getContext('2d')!;
  const allCtxs = [a];

  // 1. Vibrant base color + cylindrical rounded-spine shading & patina (fast single-canvas path!)
  const base = hexToRgb(item.color);
  const darkEdge: [number, number, number] = [
    Math.max(10, base[0] * 0.55),
    Math.max(8, base[1] * 0.52),
    Math.max(6, base[2] * 0.48),
  ];
  a.fillStyle = item.color;
  a.fillRect(0, 0, w, h);

  for (let k = 0; k < 4; k++) {
    const cx = hash01(item.no + 13 + k, 3) * w;
    const cy = hash01(item.no + 13 + k, 9) * h;
    const rad = (0.32 + hash01(item.no + 13 + k, 17) * 0.35) * h;
    const grad = a.createRadialGradient(cx, cy, 0, cx, cy, rad);
    grad.addColorStop(0, k % 2 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(10,12,16,0.035)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    a.fillStyle = grad;
    a.fillRect(0, 0, w, h);
  }

  const sideGrad = a.createLinearGradient(0, 0, w, 0);
  sideGrad.addColorStop(0, 'rgba(10,12,16,0.28)');
  sideGrad.addColorStop(0.10, 'rgba(255,255,255,0.09)');
  sideGrad.addColorStop(0.24, 'rgba(255,255,255,0.03)');
  sideGrad.addColorStop(0.76, 'rgba(0,0,0,0)');
  sideGrad.addColorStop(0.92, 'rgba(10,12,16,0.18)');
  sideGrad.addColorStop(1, 'rgba(8,10,14,0.32)');
  a.fillStyle = sideGrad;
  a.fillRect(0, 0, w, h);

  const capH = h * 0.045;
  const botWear = a.createLinearGradient(0, h, 0, h - capH);
  botWear.addColorStop(0, mixRgb(base, darkEdge, 0.25));
  botWear.addColorStop(1, 'rgba(0,0,0,0)');
  a.fillStyle = botWear;
  a.fillRect(0, h - capH, w, capH);

  const flair = spec.spineFlair;
  const artImg = pbr.artImages.get(item.img);
  const hasAudio = !isLesson(item) && Boolean(getAudioUrl(item.id));
  const isLightInk = item.ink !== '#1f2125' && item.ink !== '#2c1f14';
  const titleColor = flair === 7 ? '#ffffff' : isLightInk ? '#f4f3ef' : '#1f2125';

  const applySpineInk = (color: string, subtleShadow = true) => {
    a.fillStyle = color;
    a.strokeStyle = color;
    if (subtleShadow) {
      a.shadowColor = isLightInk ? 'rgba(8,10,14,0.48)' : 'rgba(255,255,255,0.25)';
      a.shadowOffsetX = 0;
      a.shadowOffsetY = 1;
      a.shadowBlur = 1.2;
    } else {
      a.shadowColor = 'transparent';
      a.shadowOffsetY = 0;
      a.shadowBlur = 0;
    }
  };

  const wrapAlbedo = (): BookPbrMaps => {
    const albedo = new THREE.CanvasTexture(canvas);
    albedo.colorSpace = THREE.SRGBColorSpace;
    albedo.anisotropy = pbr.maxAnisotropy;
    albedo.needsUpdate = true;
    return { albedo, dispose: () => albedo.dispose() };
  };

  if (isFlat) {
    if (artImg && [2, 4, 7].includes(flair) && !isLesson(item)) {
      a.save();
      a.translate(w / 2, h / 2);
      a.rotate(-Math.PI / 2);
      const barW = h;
      const barH = w;
      const artW = flair === 7 ? barW : barW * 0.39;
      const artX = barW / 2 - artW;
      a.globalAlpha = flair === 7 ? 0.55 : 0.94;
      a.drawImage(artImg, 0, artImg.height * 0.15, artImg.width, artImg.height * 0.65, artX, -barH / 2, artW, barH);
      if (flair === 7) {
        a.fillStyle = 'rgba(20, 10, 4, 0.45)';
        a.fillRect(-barW / 2, -barH / 2, barW, barH);
      } else {
        const fade = a.createLinearGradient(artX, 0, artX + artW * 0.55, 0);
        fade.addColorStop(0, item.color);
        fade.addColorStop(1, 'rgba(0,0,0,0)');
        a.fillStyle = fade;
        a.fillRect(artX, -barH / 2, artW * 0.55, barH);
      }
      a.restore();
    }

    const workText = isLesson(item) ? item.short[lang] || item.short[0] : item.spine[lang] || item.spine[0];
    const footText = isLesson(item)
      ? `No.${item.id}`
      : [2, 4, 7].includes(flair)
        ? ''
        : lang === 0
          ? item.surname
          : String(item.date);

    applySpineInk(titleColor, true);
    const titleSize = Math.round(Math.min(w * 0.56, 48));
    const subSize = Math.round(Math.min(w * 0.38, 29));

    a.save();
    a.translate(w / 2, h / 2);
    a.rotate(-Math.PI / 2);
    a.textBaseline = 'middle';

    a.textAlign = 'left';
    a.font = `600 ${titleSize}px ${SERIF_FONT}`;
    a.fillText(workText, -h * 0.43, 0, h * (footText ? 0.56 : 0.80));

    if (footText) {
      a.textAlign = 'right';
      a.font = `400 ${subSize}px ${SERIF_FONT}`;
      a.globalAlpha = 0.86;
      a.fillText(footText, h * 0.43, 0, h * 0.28);
    }
    a.restore();

    return wrapAlbedo();
  }

  // UPRIGHT SPINE ORIENTATION
  if (artImg && [2, 4, 7].includes(flair) && !isLesson(item)) {
    const stripY = flair === 7 ? 0 : hasAudio ? h * 0.61 : h * 0.65;
    const stripH = flair === 7 ? h : hasAudio ? h * 0.23 : h * 0.35;
    a.save();
    a.globalAlpha = flair === 7 ? 0.58 : 0.96;
    const imgAspect = artImg.width / Math.max(1, artImg.height);
    const destAspect = w / Math.max(1, stripH);
    let sx = 0, sy = 0, sw = artImg.width, sh = artImg.height;
    if (imgAspect > destAspect) {
      sw = artImg.height * destAspect;
      sx = (artImg.width - sw) * hash01(item.no, 1);
    } else {
      sh = artImg.width / destAspect;
      sy = (artImg.height - sh) * 0.3;
    }
    a.drawImage(artImg, sx, sy, sw, sh, 0, stripY, w, stripH);
    if (flair === 7) {
      a.fillStyle = 'rgba(20,10,5,0.42)';
      a.fillRect(0, 0, w, h);
    } else if (flair === 4) {
      const fade = a.createLinearGradient(0, stripY, 0, stripY + stripH * 0.48);
      fade.addColorStop(0, item.color);
      fade.addColorStop(1, 'rgba(0,0,0,0)');
      a.fillStyle = fade;
      a.fillRect(0, stripY, w, stripH * 0.48);
    }
    a.restore();
  }

  // Clean ornamental top & bottom rules neatly framing the unobstructed title panel
  applySpineInk(titleColor, false);
  if (flair === 1 || flair === 3 || spec.raisedBands > 0 || isLesson(item)) {
    const ruleTop = spec.raisedBands > 0 ? h * 0.088 : h * 0.048;
    const ruleBot = spec.raisedBands > 0 ? h * 0.912 : h * 0.948;
    a.fillRect(w * 0.08, ruleTop, w * 0.84, 2);
    a.fillRect(w * 0.08, ruleBot, w * 0.84, 2);
  }

  let mainText: string;
  let footText: string;
  if (isLesson(item)) {
    mainText = item.short[lang] || item.short[0];
    footText = `No.${item.id}`;
  } else {
    mainText = item.spine[lang] || item.spine[0];
    footText = lang === 1 || item.surname === mainText || item.surname === 'Anonymous' ? String(item.date) : item.surname;
    if (lang === 0 && [3, 5, 7].includes(flair) && item.surname.length <= 13) {
      mainText = item.surname;
      footText = String(item.date);
    }
  }

  const titleStartY = isLesson(item) ? h * 0.14 : h * 0.112;
  const titleMaxH = hasAudio || [2, 4].includes(flair) ? h * 0.48 : h * 0.61;
  const titleFontSize = Math.round(Math.min(w * 0.66, 52));

  if (flair === 6 && !isLesson(item) && !hasAudio) {
    a.fillStyle = titleColor;
    a.fillRect(w * 0.14, titleStartY - 6, w * 0.72, Math.min(titleMaxH, [...mainText].length * titleFontSize * 1.15) + 12);
    applySpineInk(item.color, false);
  } else {
    applySpineInk(titleColor, true);
  }

  drawVerticalChineseOrLatin(
    allCtxs,
    mainText,
    w * 0.5,
    titleStartY,
    titleMaxH,
    titleFontSize,
    flair === 1 || flair === 7 ? '700' : '600',
    flair === 5
  );

  applySpineInk(titleColor, true);
  if (hasAudio) {
    const ny = h * 0.89;
    const nr = Math.min(w * 0.24, 18);
    a.save();
    a.font = `700 ${Math.round(nr * 1.45)}px ${SERIF_FONT}`;
    a.textAlign = 'center';
    a.textBaseline = 'middle';
    a.fillText('♪', w * 0.5, ny);
    a.restore();
  } else if (![2, 4, 7].includes(flair) && footText.length <= 12) {
    const footSize = Math.round(Math.min(w * 0.44, 24));
    drawVerticalChineseOrLatin(allCtxs, footText, w * 0.5, h * 0.75, h * 0.14, footSize, '500', false);
  }

  if (isLesson(item)) {
    a.save();
    a.font = `700 ${Math.min(w * 0.44, 26)}px ${SERIF_FONT}`;
    a.textAlign = 'center';
    a.textBaseline = 'middle';
    a.fillText(item.id, w * 0.5, h * 0.105);
    a.restore();
  }

  return wrapAlbedo();
}

/**
 * Generates synchronized 4-channel PBR maps for a book's FRONT COVER.
 * Vibrant artwork & crisp gold-stamped typography matching the original HTML's museum aesthetic.
 */
export function generateCoverMaps(
  item: BookRecord | LessonRecord,
  spec: PhysicalBookSpec,
  pbr: PbrLibrary,
  lang: 0 | 1,
  resolution: 'shelf' | 'hero' = 'shelf'
): BookPbrMaps {
  const w = resolution === 'hero' ? 1024 : 512;
  const h = Math.round(w * (spec.height / spec.depth));
  const { canvases, ctxs } = makeCanvasPair(w, h);
  const { a, b, r, m } = ctxs;
  const allCtxs = [a, b, r, m];

  paintBasePatina(a, b, r, m, w, h, item.color, spec, item.no + 101, false);

  const style = spec.coverStyle;
  const artImg = pbr.artImages.get(item.img);
  const preset = !isLesson(item) ? COVER_PRESETS[item.id] : undefined;
  const display = isLesson(item) ? item.short[lang] || item.short[0] : preset?.[2] || item.surname;
  const subtitle = isLesson(item)
    ? lang === 1
      ? `Lecture ${item.id}`
      : `第 ${item.id} 讲`
    : lang === 1 && item.spine[1] === display
      ? item.composer[1]
      : item.spine[lang] || item.spine[0];
  const footerCode = isLesson(item)
    ? `VOL. ${item.id}`
    : item.code && item.code.length > 2 && item.code.length < 19
      ? item.code
      : String(item.date);

  const drawCoverImage = (x: number, y: number, iw: number, ih: number, circular = false, yBias = 0.30) => {
    if (!artImg) return;
    a.save();
    if (circular) {
      a.beginPath();
      a.arc(x + iw / 2, y + ih / 2, Math.min(iw, ih) / 2, 0, Math.PI * 2);
      a.clip();
    } else {
      a.beginPath();
      a.rect(x, y, iw, ih);
      a.clip();
    }

    const imgAspect = artImg.width / Math.max(1, artImg.height);
    const boxAspect = iw / Math.max(1, ih);
    let sx = 0, sy = 0, sw = artImg.width, sh = artImg.height;
    if (imgAspect > boxAspect) {
      sw = artImg.height * boxAspect;
      sx = (artImg.width - sw) * 0.5;
    } else {
      sh = artImg.width / boxAspect;
      sy = (artImg.height - sh) * yBias;
    }
    a.drawImage(artImg, sx, sy, sw, sh, x, y, iw, ih);
    a.restore();

    if (!circular && style !== 'full' && style !== 'sky' && style !== 'sea') {
      b.strokeStyle = '#282828';
      b.lineWidth = Math.max(4, w * 0.008);
      b.strokeRect(x, y, iw, ih);
      r.fillStyle = 'rgb(120,120,120)';
      r.fillRect(x, y, iw, ih);
    } else if (circular) {
      r.save();
      r.beginPath();
      r.arc(x + iw / 2, y + ih / 2, Math.min(iw, ih) / 2, 0, Math.PI * 2);
      r.fillStyle = 'rgb(122,122,122)';
      r.fill();
      r.restore();
    } else {
      r.fillStyle = 'rgb(138,138,138)';
      r.fillRect(x, y, iw, ih);
    }
  };

  const isLightInk = item.ink !== '#1f2125' && item.ink !== '#2c1f14';
  let titleY = h * 0.12;
  let titleAlign: CanvasTextAlign = 'center';
  let titleX = w * 0.52;
  let titleColor = item.ink;
  let isFoil = isLightInk;

  if (style === 'full' || style === 'sky' || style === 'sea') {
    drawCoverImage(0, 0, w, h, false, 0.35);
    const grad = a.createLinearGradient(0, style === 'full' ? h * 0.42 : 0, 0, style === 'full' ? h : h * 0.62);
    if (style === 'full') {
      grad.addColorStop(0, 'rgba(12,14,18,0)');
      grad.addColorStop(1, 'rgba(10,12,16,0.86)');
      titleY = h * 0.81;
      titleColor = '#f4f3ef';
      isFoil = true;
    } else if (style === 'sky') {
      grad.addColorStop(0, 'rgba(242,243,245,0.78)');
      grad.addColorStop(1, 'rgba(242,243,245,0)');
      titleY = h * 0.13;
      titleColor = '#1e2024';
      isFoil = false;
    } else {
      grad.addColorStop(0, 'rgba(20,30,38,0.70)');
      grad.addColorStop(1, 'rgba(20,30,38,0)');
      titleY = h * 0.13;
      titleColor = '#f4f3ef';
      isFoil = true;
    }
    a.fillStyle = grad;
    a.fillRect(0, 0, w, h);
    titleAlign = 'left';
    titleX = w * 0.12;
  } else if (style === 'missal') {
    drawCoverImage(w * 0.08, h * 0.035, w * 0.86, h * 0.72, false, 0.45);
    titleY = h * 0.82;
    titleColor = item.ink;
    isFoil = isLightInk;
  } else if (style === 'portrait') {
    const diam = w * 0.59;
    const px = w * 0.52 - diam / 2;
    const py = h * 0.36;
    drawCoverImage(px, py, diam, diam, true, 0.25);

    setStampStyle(a, b, r, m, item.foilColor, isLightInk, 0.65);
    for (const ctx of allCtxs) {
      ctx.lineWidth = Math.max(2.5, w * 0.0055);
      ctx.beginPath();
      ctx.arc(w * 0.52, py + diam / 2, diam / 2 + w * 0.012, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = Math.max(1.5, w * 0.0032);
      ctx.beginPath();
      ctx.arc(w * 0.52, py + diam / 2, diam / 2 + w * 0.030, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeRect(w * 0.1, h * 0.045, w * 0.84, h * 0.91);
    }
    titleY = h * 0.14;
    titleColor = item.ink;
    isFoil = isLightInk;
  } else {
    const ix = w * 0.19;
    const iy = h * 0.33;
    const iw = w * 0.65;
    const ih = h * 0.49;
    drawCoverImage(ix, iy, iw, ih, false, 0.26);

    setStampStyle(a, b, r, m, item.foilColor, isLightInk, 0.65);
    for (const ctx of allCtxs) {
      ctx.lineWidth = Math.max(2.2, w * 0.0048);
      ctx.strokeRect(ix - 4, iy - 4, iw + 8, ih + 8);
      ctx.lineWidth = Math.max(1.6, w * 0.0034);
      ctx.strokeRect(w * 0.10, h * 0.042, w * 0.84, h * 0.916);
    }
    titleY = h * 0.14;
    titleColor = item.ink;
    isFoil = isLightInk;
  }

  setStampStyle(a, b, r, m, titleColor, isFoil, 0.72);
  const mainSize = Math.round(Math.min(w * 0.155, (w * 1.42) / Math.max(display.length, 4)));
  const subSize = Math.round(w * 0.068);

  for (const ctx of allCtxs) {
    ctx.save();
    ctx.textAlign = titleAlign;
    ctx.textBaseline = 'middle';
    ctx.font = `500 ${mainSize}px ${SERIF_FONT}`;
    const maxWidth = titleAlign === 'left' ? w * 0.80 : w * 0.80;
    ctx.fillText(display, titleX, titleY, maxWidth);

    ctx.font = `400 ${subSize}px ${SERIF_FONT}`;
    ctx.fillText(subtitle, titleX, titleY + mainSize * 0.95, maxWidth);

    if (style === 'frame' || style === 'portrait') {
      ctx.font = `500 ${Math.round(w * 0.052)}px ${SERIF_FONT}`;
      ctx.fillText(footerCode, w * 0.52, h * 0.915, w * 0.74);
    }
    ctx.restore();
  }

  return finalizePbrMaps(canvases, pbr.maxAnisotropy);
}

const composerImgCache = new Map<string, HTMLImageElement>();

function resolveComposerPortraitImage(
  composer: ComposerProfile,
  pbr: PbrLibrary,
  onAsyncLoad?: (img: HTMLImageElement) => void
): HTMLImageElement | undefined {
  if (composer.portraitKey) {
    const cached = pbr.artImages.get(composer.portraitKey);
    if (cached && cached.complete && cached.naturalWidth > 0) return cached;
  }
  const url = composer.portraitUrl;
  if (!url) return undefined;
  const existing = composerImgCache.get(url);
  if (existing) {
    if (existing.complete && existing.naturalWidth > 0) return existing;
    if (onAsyncLoad) existing.addEventListener('load', () => onAsyncLoad(existing), { once: true });
    return undefined;
  }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  composerImgCache.set(url, img);
  if (onAsyncLoad) img.addEventListener('load', () => onAsyncLoad(img), { once: true });
  img.src = url;
  return undefined;
}

function drawPortraitCropped(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  biasTop = 0.20
) {
  const ir = img.naturalWidth / Math.max(1, img.naturalHeight);
  const tr = dw / Math.max(1, dh);
  let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
  if (ir > tr) {
    sw = img.naturalHeight * tr;
    sx = (img.naturalWidth - sw) * 0.5;
  } else {
    sh = img.naturalWidth / tr;
    sy = (img.naturalHeight - sh) * biasTop;
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

const ERA_CN = ['中世纪', '文艺复兴', '巴洛克', '古典主义', '浪漫主义', '二十世纪'];
const ERA_EN = ['MEDIEVAL', 'RENAISSANCE', 'BAROQUE', 'CLASSICAL', 'ROMANTIC', 'MODERN'];

/**
 * Minimalist Gallery Spine for a Composer Volume:
 *  - Approved neutral architectural palette (exact spineColor + crisp high-contrast ink)
 *  - Circular Portrait Medallion at top of spine (or clean serif monogram when portrait is pending AI backfill)
 *  - Crisp Vertical Composer Name + Birth Year
 */
export function generateComposerSpineMaps(
  composer: ComposerProfile,
  spec: PhysicalBookSpec,
  pbr: PbrLibrary,
  lang: 0 | 1
): BookPbrMaps {
  const h = 768;
  const aspect = Math.max(0.10, Math.min(0.28, spec.thickness / spec.height));
  const w = Math.max(108, Math.min(220, Math.round(h * aspect * 1.18)));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const a = canvas.getContext('2d')!;

  const albedo = new THREE.CanvasTexture(canvas);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.anisotropy = pbr.maxAnisotropy;

  const isLightInk = composer.ink !== '#1f2125' && composer.ink !== '#2c1f14';
  const textColor = isLightInk ? '#f4f3ef' : '#1f2125';
  const trimColor = composer.accentGold || (isLightInk ? '#d2cec6' : '#6f6d68');

  const paint = (portraitImg?: HTMLImageElement) => {
    const base = hexToRgb(composer.spineColor);
    const darkEdge: [number, number, number] = [
      Math.max(8, Math.round(base[0] * 0.55)),
      Math.max(8, Math.round(base[1] * 0.55)),
      Math.max(8, Math.round(base[2] * 0.55)),
    ];

    a.clearRect(0, 0, w, h);
    a.fillStyle = composer.spineColor;
    a.fillRect(0, 0, w, h);

    // Subtle neutral texture variation
    for (let k = 0; k < 4; k++) {
      const cx = hash01(composer.index + 13 + k, 3) * w;
      const cy = hash01(composer.index + 13 + k, 9) * h;
      const rad = (0.32 + hash01(composer.index + 13 + k, 17) * 0.35) * h;
      const grad = a.createRadialGradient(cx, cy, 0, cx, cy, rad);
      grad.addColorStop(0, k % 2 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(10,12,16,0.035)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      a.fillStyle = grad;
      a.fillRect(0, 0, w, h);
    }

    // Pure neutral cylindrical spine lighting
    const sideGrad = a.createLinearGradient(0, 0, w, 0);
    sideGrad.addColorStop(0, 'rgba(10,12,16,0.28)');
    sideGrad.addColorStop(0.10, 'rgba(255,255,255,0.09)');
    sideGrad.addColorStop(0.24, 'rgba(255,255,255,0.03)');
    sideGrad.addColorStop(0.76, 'rgba(0,0,0,0)');
    sideGrad.addColorStop(0.92, 'rgba(10,12,16,0.18)');
    sideGrad.addColorStop(1, 'rgba(8,10,14,0.32)');
    a.fillStyle = sideGrad;
    a.fillRect(0, 0, w, h);

    const capH = h * 0.045;
    const botWear = a.createLinearGradient(0, h, 0, h - capH);
    botWear.addColorStop(0, mixRgb(base, darkEdge, 0.25));
    botWear.addColorStop(1, 'rgba(0,0,0,0)');
    a.fillStyle = botWear;
    a.fillRect(0, h - capH, w, capH);

    // Clean top & bottom minimalist hairline rules
    a.save();
    a.fillStyle = trimColor;
    a.globalAlpha = 0.65;
    a.fillRect(w * 0.14, h * 0.045, w * 0.72, 1.8);
    a.fillRect(w * 0.14, h * 0.952, w * 0.72, 1.8);
    a.restore();

    // Circular Composer Portrait Medallion (top of spine)
    const medRadius = Math.min(w * 0.35, h * 0.056);
    const medCx = w * 0.5;
    const medCy = h * 0.142;

    a.save();
    a.beginPath();
    a.arc(medCx, medCy, medRadius, 0, Math.PI * 2);
    a.fillStyle = isLightInk ? 'rgba(12,14,18,0.55)' : 'rgba(24,26,30,0.12)';
    a.fill();
    a.clip();

    if (portraitImg && portraitImg.naturalWidth > 0) {
      drawPortraitCropped(
        a,
        portraitImg,
        medCx - medRadius,
        medCy - medRadius,
        medRadius * 2,
        medRadius * 2,
        0.18
      );
    } else {
      const mono =
        (composer.shortName[lang] || composer.name[lang] || 'M').slice(0, 1).toUpperCase();
      a.fillStyle = textColor;
      a.globalAlpha = 0.85;
      a.textAlign = 'center';
      a.textBaseline = 'middle';
      a.font = `500 ${Math.round(medRadius * 0.95)}px ${SERIF_FONT}`;
      a.fillText(mono, medCx, medCy + 1);
    }
    a.restore();

    // Crisp hairline ring around medallion
    a.save();
    a.strokeStyle = trimColor;
    a.lineWidth = Math.max(1.8, w * 0.015);
    a.globalAlpha = 0.82;
    a.beginPath();
    a.arc(medCx, medCy, medRadius + 1, 0, Math.PI * 2);
    a.stroke();
    a.restore();

    // Crisp Vertical Composer Name
    const displayTitle = composer.shortName[lang] || composer.shortName[0];
    a.save();
    a.fillStyle = textColor;
    a.shadowColor = isLightInk ? 'rgba(8,10,14,0.45)' : 'rgba(255,255,255,0.22)';
    a.shadowOffsetY = 1;
    a.shadowBlur = 1.2;
    const isLatin = /^[^\u4e00-\u9fa5]+$/.test(displayTitle);
    const fontSize = isLatin
      ? Math.round(Math.min(w * 0.34, 42))
      : Math.round(Math.min(w * 0.48, 52));
    drawVerticalChineseOrLatin([a], displayTitle, w * 0.5, h * 0.235, h * 0.55, fontSize, '600', false);
    a.restore();

    // Birth Year + Score count subtle footer
    a.save();
    a.strokeStyle = trimColor;
    a.globalAlpha = 0.45;
    a.lineWidth = 1;
    a.beginPath();
    a.moveTo(w * 0.30, h * 0.822);
    a.lineTo(w * 0.70, h * 0.822);
    a.stroke();

    a.globalAlpha = 0.86;
    a.fillStyle = textColor;
    a.textAlign = 'center';
    a.textBaseline = 'middle';
    const yrSize = Math.max(15, Math.min(23, Math.round(w * 0.165)));
    a.font = `500 ${yrSize}px ${SERIF_FONT}`;
    a.fillText(String(composer.birthYear), w * 0.5, h * 0.868, w * 0.84);

    a.globalAlpha = 0.52;
    a.font = `400 ${Math.max(12, Math.round(yrSize * 0.72))}px ${SERIF_FONT}`;
    a.fillText(`· ${composer.scores.length} ·`, w * 0.5, h * 0.914, w * 0.8);
    a.restore();

    albedo.needsUpdate = true;
  };

  const img = resolveComposerPortraitImage(composer, pbr, (loaded) => paint(loaded));
  paint(img);

  return { albedo, dispose: () => albedo.dispose() };
}

/**
 * Minimalist Gallery Front Cover for a Composer Volume (100% color-matched with its spine!).
 */
export function generateComposerCoverMaps(
  composer: ComposerProfile,
  spec: PhysicalBookSpec,
  pbr: PbrLibrary,
  lang: 0 | 1
): BookPbrMaps {
  const w = 512;
  const h = 768;
  const { canvases, ctxs } = makeCanvasPair(w, h);
  const { a, b, r, m } = ctxs;
  const allCtxs = [a, b, r, m];
  const maps = finalizePbrMaps(canvases, pbr.maxAnisotropy);

  const isLightInk = composer.ink !== '#1f2125' && composer.ink !== '#2c1f14';
  const textColor = isLightInk ? '#f4f3ef' : '#1f2125';
  const trimColor = composer.accentGold || (isLightInk ? '#d2cec6' : '#6f6d68');

  const paint = (portraitImg?: HTMLImageElement) => {
    paintBasePatina(a, b, r, m, w, h, composer.spineColor, spec, composer.index + 503, false);

    // Hairline outer frame
    setStampStyle(a, b, r, m, trimColor, isLightInk, 0.55);
    const padX = w * 0.095;
    const padY = h * 0.055;
    const frameW = w - padX * 1.85;
    const frameH = h - padY * 2;
    const frameX = padX * 1.12;
    for (const ctx of allCtxs) {
      ctx.save();
      ctx.lineWidth = 1.8;
      ctx.strokeRect(frameX, padY, frameW, frameH);
      ctx.restore();
    }

    // Era + Lifespan eyebrow
    const eraStr = lang === 0 ? ERA_CN[composer.era] || '' : ERA_EN[composer.era] || '';
    const eyebrow = `${eraStr}  ·  ${composer.lifespanLabel}`;
    setStampStyle(a, b, r, m, trimColor, isLightInk, 0.42);
    for (const ctx of allCtxs) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `500 18px ${SERIF_FONT}`;
      ctx.fillText(eyebrow, frameX + frameW * 0.5, padY + 46, frameW * 0.86);
      ctx.restore();
    }

    // Main Composer Name
    const displayName = composer.name[lang] || composer.name[0];
    const nameFontSize = Math.round(
      Math.max(28, Math.min(48, (frameW * 0.88) / Math.max(displayName.length * 0.62, 4.5)))
    );
    setStampStyle(a, b, r, m, textColor, isLightInk, 0.68);
    for (const ctx of allCtxs) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `600 ${nameFontSize}px ${SERIF_FONT}`;
      ctx.fillText(displayName, frameX + frameW * 0.5, padY + 114, frameW * 0.88);
      ctx.restore();
    }

    const altName = composer.name[lang === 0 ? 1 : 0];
    if (altName && altName !== displayName) {
      setStampStyle(a, b, r, m, trimColor, isLightInk, 0.35);
      for (const ctx of allCtxs) {
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `italic 400 19px ${SERIF_FONT}`;
        ctx.fillText(altName, frameX + frameW * 0.5, padY + 156, frameW * 0.84);
        ctx.restore();
      }
    }

    // Circular Portrait Plate
    const diam = frameW * 0.64;
    const cx = frameX + frameW * 0.5;
    const cy = padY + 375;

    a.save();
    a.beginPath();
    a.arc(cx, cy, diam * 0.5, 0, Math.PI * 2);
    a.fillStyle = isLightInk ? 'rgba(14,16,20,0.45)' : 'rgba(20,22,26,0.08)';
    a.fill();
    a.clip();

    if (portraitImg && portraitImg.naturalWidth > 0) {
      drawPortraitCropped(a, portraitImg, cx - diam * 0.5, cy - diam * 0.5, diam, diam, 0.20);
    } else {
      const mono = (composer.shortName[lang] || composer.name[lang] || 'M').slice(0, 1).toUpperCase();
      a.fillStyle = textColor;
      a.globalAlpha = 0.72;
      a.textAlign = 'center';
      a.textBaseline = 'middle';
      a.font = `500 76px ${SERIF_FONT}`;
      a.fillText(mono, cx, cy);
    }
    a.restore();

    setStampStyle(a, b, r, m, trimColor, isLightInk, 0.58);
    for (const ctx of allCtxs) {
      ctx.save();
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, diam * 0.5 + 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const countText =
      lang === 0
        ? `谱例分析 · ${composer.scores.length} 份`
        : `SCORE ANALYSES · ${composer.scores.length}`;
    setStampStyle(a, b, r, m, trimColor, isLightInk, 0.46);
    for (const ctx of allCtxs) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `500 18px ${SERIF_FONT}`;
      ctx.fillText(countText, frameX + frameW * 0.5, padY + frameH - 64, frameW * 0.84);
      ctx.font = `400 13px ${SERIF_FONT}`;
      ctx.fillText('SLOTH MUSIC STUDIO', frameX + frameW * 0.5, padY + frameH - 32, frameW * 0.84);
      ctx.restore();
    }

    maps.albedo.needsUpdate = true;
    if (maps.bump) maps.bump.needsUpdate = true;
    if (maps.roughness) maps.roughness.needsUpdate = true;
    if (maps.metalness) maps.metalness.needsUpdate = true;
  };

  const img = resolveComposerPortraitImage(composer, pbr, (loaded) => paint(loaded));
  paint(img);
  return maps;
}
