import { COVER_PRESETS, hash01 } from '../data/library';
import type {
  BindingMaterialKind,
  BookRecord,
  CoverLayoutStyle,
  EdgeFinishKind,
  LessonRecord,
  PhysicalBookSpec,
} from '../types';

const HEADBAND_PAIRS: [string, string][] = [
  ['#8c2420', '#e2c583'], // classic crimson & gold
  ['#22384b', '#dfd1b1'], // Prussian blue & cream
  ['#244535', '#d9ba76'], // forest green & brass
  ['#5b2733', '#e7d7b8'], // plum & linen
  ['#7b4b22', '#e8d8b7'], // ochre & ivory
  ['#2c2a27', '#cfaa62'], // charcoal & gold
];

const FLAIR_TABLE = [1, 2, 0, 3, 0, 4, 6, 5, 1, 0, 3, 2, 7, 4, 1, 0, 5, 0, 2, 1, 6, 3, 0, 0, 1, 0, 4, 6, 7];

// Famous weighty / folio works get noticeably larger dimensions (real musicological variety!)
const MONUMENTAL_IDS = new Set([
  'med2', 'hildegard', 'med1', 'palestrina', 'bach-matthew', 'bach', 'handel-messiah',
  'mozart', 'mozart-requiem', 'beethoven', 'beethoven-ninth', 'beethoven-moonlight',
  'brahms', 'wagner', 'mahler', 'stravinsky', 'mod1', 'lamer', 'schubert',
]);

const POCKET_IDS = new Set([
  'sumer', 'deplus', 'achantar', 'ren1', 'ren2', 'raindrop', 'chopin', 'maiden',
  'hungarianfive', 'satie', 'debussy-clair',
]);

/**
 * Generates deeply authentic, physically varied bookbinding specifications (in real-world meters).
 * Height range:    0.185 m (pocket score)  -> 0.335 m (grand folio manuscript)
 * Thickness range: 0.015 m (slim pamphlet) -> 0.066 m (heavy complete edition tome)
 * Depth range:     0.152 m                 -> 0.244 m
 * Plus organic Z-stagger, subtle lean angle, raised spine bands, overhang, and edge finish.
 */
export function buildBookSpec(book: BookRecord): PhysicalBookSpec {
  const i = book.no;
  const rH = hash01(i, 11);
  const rT = hash01(i, 23);
  const rD = hash01(i, 37);
  const rZ = hash01(i, 53);
  const rW = hash01(i, 71);
  const rTilt = hash01(i, 89);

  // Cohesive, nearly uniform collector-edition height (27.4cm - 28.6cm, subtle ±0.6cm handmade variance)
  const height = 0.274 + rH * 0.012;

  // Distinct, clearly readable thickness variety (2.2cm slim score -> 6.4cm weighty symphony/passion tome!)
  let thickness: number;
  if (MONUMENTAL_IDS.has(book.id)) {
    thickness = 0.050 + rT * 0.014; // 5.0cm - 6.4cm weighty complete edition
  } else if (POCKET_IDS.has(book.id)) {
    thickness = 0.022 + rT * 0.008; // 2.2cm - 3.0cm slim lyrical score
  } else {
    const tBucket = (i * 11 + book.era * 5) % 10;
    if (tBucket <= 2) thickness = 0.023 + rT * 0.008;       // 2.3 - 3.1 cm (slim)
    else if (tBucket <= 6) thickness = 0.034 + rT * 0.012;  // 3.4 - 4.6 cm (medium)
    else thickness = 0.048 + rT * 0.014;                    // 4.8 - 6.2 cm (thick)
  }

  if (book.wd) {
    thickness = Math.min(0.065, Math.max(0.022, thickness * (0.86 + (book.wd - 0.8) * 0.42)));
  }

  // Harmonized front-to-back depth (19.8cm - 21.0cm) so the circular arc sweeps cleanly
  const depth = 0.198 + rD * 0.012;

  // Historical evolution of bookbinding materials across the 6 music eras
  let bindingKind: BindingMaterialKind;
  if (book.era <= 1) {
    // Medieval & Renaissance: mostly aged leather & quarter-bound parchment
    bindingKind = rW < 0.62 ? 'leather' : rW < 0.88 ? 'quarter' : 'cloth';
  } else if (book.era <= 3) {
    // Baroque & Classical: rich mix of morocco leather, quarter-bound & linen cloth
    bindingKind = rW < 0.38 ? 'leather' : rW < 0.62 ? 'quarter' : rW < 0.90 ? 'cloth' : 'artboard';
  } else {
    // Romantic & 20th Century: woven cloth, artboard monographs, plus classic leather editions
    bindingKind = rW < 0.18 ? 'leather' : rW < 0.34 ? 'quarter' : rW < 0.78 ? 'cloth' : 'artboard';
  }

  // Raised spine bands (竹节脊): prominent on leather & quarter-bound thick historical tomes
  let raisedBands = 0;
  if ((bindingKind === 'leather' || bindingKind === 'quarter') && thickness >= 0.024) {
    raisedBands = book.era <= 2 || thickness >= 0.042 ? 5 : 4;
  } else if (book.era <= 1 && thickness >= 0.022) {
    raisedBands = 4;
  }

  // Edge finish (刷金书口 / 毛边羊皮纸 / 做旧米黄纸)
  let edgeFinish: EdgeFinishKind;
  if (book.era === 0) edgeFinish = rD < 0.65 ? 'deckle' : 'aged';
  else if (book.era <= 3 && (bindingKind === 'leather' || MONUMENTAL_IDS.has(book.id))) edgeFinish = 'gilt';
  else if (rD < 0.25) edgeFinish = 'gilt';
  else if (rD < 0.62) edgeFinish = 'aged';
  else edgeFinish = 'cream';

  const preset = COVER_PRESETS[book.id];
  const coverStyle: CoverLayoutStyle =
    preset?.[1] || (['frame', 'full', 'portrait', 'missal', 'full', 'sky'][i % 6] as CoverLayoutStyle);

  const [headbandPrimary, headbandSecondary] = HEADBAND_PAIRS[(i + book.era) % HEADBAND_PAIRS.length];

  return {
    id: book.id,
    height,
    thickness,
    depth,
    boardThick: 0.0024 + (thickness / 0.066) * 0.0014,
    overhang: 0.0030 + (height / 0.335) * 0.0015,
    bindingKind,
    edgeFinish,
    raisedBands,
    bandHeight: raisedBands > 0 ? 0.0018 + (thickness / 0.066) * 0.0014 : 0,
    headbandPrimary,
    headbandSecondary,
    spineFlair: FLAIR_TABLE[i % FLAIR_TABLE.length],
    coverStyle,
    // Organic shelf depth stagger: real books never sit flush to a ruler!
    zStagger: (rZ - 0.52) * 0.036,
    microTilt: (rTilt - 0.5) * 0.024, // ±0.7 deg micro-imperfection
    wearAmount: book.era <= 1 ? 0.55 + rW * 0.25 : book.era <= 3 ? 0.35 + rW * 0.25 : 0.18 + rW * 0.22,
  };
}

export function buildLessonSpec(lesson: LessonRecord): PhysicalBookSpec {
  const numId = Number(lesson.id) || lesson.no + 1;
  const rH = hash01(numId + 200, 7);
  const rT = hash01(numId + 200, 19);
  const rZ = hash01(numId + 200, 41);

  const height = 0.274 + rH * 0.010; // Cohesive 27.4cm - 28.4cm lecture volumes
  const thickness = 0.022 + rT * 0.036; // Distinct 2.2cm - 5.8cm thickness contrast
  const depth = 0.202;
  const [headbandPrimary, headbandSecondary] = HEADBAND_PAIRS[numId % HEADBAND_PAIRS.length];

  return {
    id: 'l' + lesson.id,
    height,
    thickness,
    depth,
    boardThick: 0.0028,
    overhang: 0.0036,
    bindingKind: numId % 3 === 0 ? 'leather' : 'cloth',
    edgeFinish: numId % 2 === 0 ? 'gilt' : 'aged',
    raisedBands: numId % 3 === 0 ? 4 : 0,
    bandHeight: numId % 3 === 0 ? 0.0022 : 0,
    headbandPrimary,
    headbandSecondary,
    spineFlair: numId % 2 === 0 ? 1 : 3,
    coverStyle: 'frame',
    zStagger: (rZ - 0.5) * 0.022,
    microTilt: (hash01(numId, 99) - 0.5) * 0.016,
    wearAmount: 0.32,
  };
}
