export type Bilingual = [string, string];

export interface BookRecord {
  id: string;
  surname: string;
  subtitle?: string;
  bg?: string;
  fg?: string;
  code?: string;
  svg?: string;
  phrase?: Bilingual;
  citation?: string;
  composer: Bilingual;
  title: Bilingual;
  year: Bilingual;
  desc?: Bilingual;
  era: number; // 0..5
  date: number;
  cn?: string;
  en?: string;
  life?: Bilingual;
  ht?: number;
  wd?: number;
  paras: [Bilingual?, Bilingual?];
  outline?: Bilingual[];
  ref?: [string, string, string];
  spine: Bilingual;
  // Computed client-side
  no: number;
  img: string;
  color: string;
  ink: string;
  foilColor: string;
}

export interface LessonRecord {
  id: string;
  era: number;
  phase: number; // 0 early, 1 middle, 2 late
  title: Bilingual;
  short: Bilingual;
  slides: [Bilingual, Bilingual][];
  refs: [string, string, string][];
  old?: boolean;
  // Computed
  no: number;
  color: string;
  ink: string;
  foilColor: string;
  img: string;
}

export interface WeeklyIssue {
  index: number;
  item: BookRecord | LessonRecord;
  isLesson: boolean;
  img: string;
  title: Bilingual;
  sub: Bilingual;
}

export interface CatalogData {
  books: Omit<BookRecord, 'no' | 'img' | 'color' | 'ink' | 'foilColor'>[];
  lessons: Omit<LessonRecord, 'no' | 'color' | 'ink' | 'foilColor' | 'img'>[];
  art: Record<string, string | boolean | number>;
  artFiles: Record<string, string>;
  audio: Record<string, string>;
  durations: Record<string, number>;
  credits: Record<string, string>;
}

export type BindingMaterialKind = 'leather' | 'cloth' | 'quarter' | 'artboard';
export type EdgeFinishKind = 'aged' | 'gilt' | 'deckle' | 'cream';
export type BookPose = 'up' | 'face' | 'flat';
export type CoverLayoutStyle = 'missal' | 'full' | 'frame' | 'portrait' | 'sky' | 'sea';

export interface PhysicalBookSpec {
  id: string;
  height: number;       // meters: 0.24 - 0.30
  thickness: number;    // meters: 0.034 - 0.072 (driven by score count!)
  depth: number;        // meters: 0.175 - 0.220
  boardThick: number;   // meters: 0.0026 - 0.0034
  overhang: number;     // meters: 0.0032 - 0.0040
  bindingKind: BindingMaterialKind;
  edgeFinish: EdgeFinishKind;
  raisedBands: number;  // 0, 4, or 5
  bandHeight: number;   // meters
  headbandPrimary: string;
  headbandSecondary: string;
  spineFlair: number;   // 0..7
  coverStyle: CoverLayoutStyle;
  zStagger: number;
  microTilt: number;
  wearAmount: number;
}

export interface ShelfBayLayout {
  ids: string[];
  face: string | null;
  stack: string[];
}

export interface PlacedBookTransform {
  id: string;
  era: number;
  pose: BookPose;
  lean: boolean;
  position: [number, number, number];
  rotation: [number, number, number];
  spec: PhysicalBookSpec;
}

export type SectionMode = 'scores' | 'history' | 'weekly';
export type QualityPreset = 'ultra' | 'high' | 'balanced';

// ---------------------------------------------------------------------------
// v2.0 Composer-Centric Archive & Multi-Format Score Engine Types
// ---------------------------------------------------------------------------
export type ScoreFormat = 'image' | 'pdf' | 'svg' | 'musicxml' | 'mscz';
export type ScoreListViewMode = 'cover' | 'tracklist';

export interface ScoreAnnotationPin {
  id: string;
  page: number; // 1-based
  x: number;    // [0..1]
  y: number;    // [0..1]
  label: string;
  note?: string;
  audioStartSec?: number;
}

export interface ScoreAssetItem {
  id: string;
  composerId: string;
  order: number;
  title: Bilingual;
  subtitle?: Bilingual;
  yearLabel?: Bilingual;
  format: ScoreFormat;
  /** Primary file URL (image / pdf / svg / musicxml / mscz) */
  fileUrl?: string;
  /** Optional multi-image score pages */
  pageUrls?: string[];
  /** First page / thumbnail cover URL */
  coverUrl?: string;
  audioUrl?: string;
  audioDurationSec?: number;
  citationUrl?: string;
  analysisText?: Bilingual;
  tags?: string[];
  annotations?: ScoreAnnotationPin[];
  /** Linked legacy BookRecord when migrated from catalog.json */
  legacyBook?: BookRecord;
  isUploaded?: boolean;
  createdAt?: string;
}

export interface ComposerProfile {
  id: string;
  index: number; // 0-based chronological rank
  name: Bilingual;
  shortName: Bilingual;
  birthYear: number;
  deathYear?: number;
  lifespanLabel: string;
  era: number; // 0..5
  portraitKey?: string;
  portraitUrl?: string;
  spineColor: string;
  accentGold: string;
  scores: ScoreAssetItem[];
}

export interface ScoresManifestData {
  version: number;
  updatedAt: string;
  composerOrderOverrides?: Record<string, number>;
  scoreOrderOverrides?: Record<string, string[]>;
  extraScores: Omit<ScoreAssetItem, 'legacyBook'>[];
}

export interface CuratorAuthState {
  enabled: boolean;
  mode: 'none' | 'github' | 'local';
  login?: string;
  token?: string;
  repoOwner: string;
  repoName: string;
  branch: string;
}
