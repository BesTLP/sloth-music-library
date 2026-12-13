import rawCatalog from './catalog.json';
import type {
  Bilingual,
  BookRecord,
  CatalogData,
  LessonRecord,
  ShelfBayLayout,
  WeeklyIssue,
} from '../types';

export const catalog = rawCatalog as unknown as CatalogData;

export const ERAS: Bilingual[] = [
  ['中世纪', 'Medieval'],
  ['文艺复兴', 'Renaissance'],
  ['巴洛克', 'Baroque'],
  ['古典主义', 'Classical'],
  ['浪漫主义', 'Romantic'],
  ['二十世纪', '20th Century'],
];

export const ERA_SPANS = ['500–1400', '1400–1600', '1600–1750', '1750–1820', '1820–1900', '1900–2000'];
export const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI'];
export const PHASES: Bilingual[] = [
  ['前期', 'Early'],
  ['中期', 'Middle'],
  ['后期', 'Late'],
];

export const ART_POOL = [
  ['april', 'unicorn', 'med2', 'med1', 'hildegard'],
  ['spring', 'lute', 'ren2', 'hunters', 'ren1'],
  ['concert', 'pic0', 'spring', 'lute'],
  ['pic1', 'concert', 'mozart', 'beethoven'],
  ['wanderer', 'pic1', 'hunters', 'starry'],
  ['sunrise', 'starry', 'wave', 'wanderer'],
];

export const ART_NAMES: Record<string, Bilingual> = {
  april: ['《贝里公爵豪华时祷书》· 四月', 'Très Riches Heures · April'],
  unicorn: ['《贵妇与独角兽》· 局部', 'The Lady and the Unicorn · detail'],
  spring: ['波提切利《春》', 'Botticelli · Primavera'],
  hunters: ['老勃鲁盖尔《雪中猎人》', 'Bruegel · The Hunters in the Snow'],
  lute: ['卡拉瓦乔《鲁特琴演奏者》', 'Caravaggio · The Lute Player'],
  concert: ['维梅尔《音乐会》', 'Vermeer · The Concert'],
  wanderer: ['弗里德里希《雾海上的旅人》', 'Friedrich · Wanderer above the Sea of Fog'],
  sunrise: ['莫奈《日出·印象》', 'Monet · Impression, Sunrise'],
  starry: ['梵高《星月夜》', 'Van Gogh · The Starry Night'],
  wave: ['葛饰北斋《神奈川冲浪里》', 'Hokusai · The Great Wave off Kanagawa'],
  pic0: ['巴赫手稿', 'Bach · manuscript'],
  pic1: ['舒伯特之夜', 'A Schubertiade'],
  med2: ['圣咏谱手抄本', 'Chant manuscript'],
  med1: ['中世纪手抄本插图', 'Medieval manuscript illumination'],
  hildegard: ['手抄本中的希尔德加德', 'Hildegard · manuscript illumination'],
  ren1: ['文艺复兴时期肖像画', 'Renaissance portrait'],
  ren2: ['鲁特琴演奏者', 'The lute player'],
};

const FACES = ['med2', 'ren2', 'bach', 'mozart', 'schubert', 'mod1'];

const IMAGE_OVERRIDES: Record<string, string> = {
  med2: 'april',
  ren2: 'ren2',
  bach: 'bach',
  mozart: 'mozart',
  schubert: 'wanderer',
  mod1: 'sunrise',
  lamer: 'wave',
  'vivaldi-spring': 'spring',
  primavera: 'spring',
  'beethoven-moonlight': 'starry',
  'bach-matthew': 'pic0',
  maiden: 'schubert',
  raindrop: 'chopin',
  hungarianfive: 'brahms',
  sumer: 'april',
  deplus: 'unicorn',
  achantar: 'unicorn',
  'purcell-dido': 'concert',
};

// Exact rich, vibrant museum palette from the original Sloth Music Studio index.html
const SLEEVE_PALETTE = [
  '#e9dbbe',
  '#383c3b',
  '#e6d6b8',
  '#8e3929',
  '#314754',
  '#b9a27b',
  '#262523',
  '#f5ecdc',
  '#b8723e',
  '#465544',
  '#d1baa6',
  '#5c3740',
  '#b79141',
  '#dfd1b6',
  '#34565b',
  '#81352b',
  '#908777',
  '#f2e6ca',
  '#2a323f',
  '#424133',
  '#cbb28a',
  '#73332d',
  '#2c3c4a',
  '#d7cfc1',
];
const LIGHT_INDICES = new Set([0, 2, 5, 7, 10, 12, 13, 16, 17, 20, 23]);

export const COVER_PRESETS: Record<string, [string, 'missal' | 'full' | 'frame' | 'portrait' | 'sky' | 'sea', string]> = {
  med2: ['#e1d1a5', 'missal', 'Gregorian Chant'],
  ren2: ['#351f1a', 'full', 'Flow, my tears'],
  bach: ['#263b33', 'frame', 'J. S. Bach'],
  mozart: ['#842c25', 'portrait', 'Mozart'],
  schubert: ['#6a6556', 'sky', 'Winterreise'],
  mod1: ['#374e57', 'sea', 'Debussy'],
};

export function hash01(i: number, j = 0): number {
  const z = Math.sin(i * 39.425 + j * 310.1 + 0.123) * 45345.34;
  return z - Math.floor(z);
}

function resolvePainting(id: string, era: number, no: number): string {
  const candidate =
    IMAGE_OVERRIDES[id] ||
    (/^(beethoven|mozart|bach|handel)/.test(id)
      ? id.split('-')[0].replace('handel', 'bar2')
      : id);
  if (catalog.artFiles[candidate]) return candidate;
  const pool = ART_POOL[era] || ART_POOL[0];
  return pool[no % pool.length];
}

// Sort into 6 era buckets chronologically, mirroring original index.html
const rawPeriods = ERAS.map((_, eraIdx) =>
  catalog.books
    .filter((b) => b.era === eraIdx)
    .sort((a, b) => a.date - b.date)
);

export const books: BookRecord[] = [];
export const periods: BookRecord[][] = [[], [], [], [], [], []];

let seqNo = 0;
for (let eraIdx = 0; eraIdx < 6; eraIdx++) {
  for (const raw of rawPeriods[eraIdx]) {
    const no = seqNo++;
    const j = (no * 5 + Math.floor(no / 16) * 8) % SLEEVE_PALETTE.length;
    const preset = COVER_PRESETS[raw.id];
    const color = preset?.[0] || SLEEVE_PALETTE[j];
    const isLight = preset ? raw.id === 'med2' : LIGHT_INDICES.has(j);
    const ink = isLight ? '#2c1f14' : '#f1dcab';
    const foilColor = isLight ? '#8a6224' : '#e6c274';

    const record: BookRecord = {
      ...raw,
      no,
      img: resolvePainting(raw.id, eraIdx, no),
      color,
      ink,
      foilColor,
    };
    books.push(record);
    periods[eraIdx].push(record);
  }
}

const LESSON_PALETTE = [
  '#6a352a',
  '#2f403b',
  '#82552f',
  '#2d3a49',
  '#522823',
  '#324344',
  '#674b34',
];

export const lessons: LessonRecord[] = catalog.lessons.map((raw, idx) => {
  const numId = Number(raw.id) || idx + 1;
  return {
    ...raw,
    no: idx,
    color: LESSON_PALETTE[numId % LESSON_PALETTE.length],
    ink: '#f3ddad',
    foilColor: '#e9c576',
    img: ART_POOL[raw.era]?.[idx % ART_POOL[raw.era].length] || 'pic0',
  };
});

export const bookById = new Map<string, BookRecord>(books.map((b) => [b.id, b]));
export const lessonById = new Map<string, LessonRecord>(lessons.map((l) => [l.id, l]));

export function isLesson(item: BookRecord | LessonRecord): item is LessonRecord {
  return 'slides' in item;
}

export const weeklyIssues: WeeklyIssue[] = [
  {
    index: 0,
    item: bookById.get('mozart')!,
    isLesson: false,
    img: 'mozart',
    title: ['莫扎特《g 小调第四十交响曲》呈示部的主题与调性', 'Tonal tension in Mozart’s Symphony No. 40'],
    sub: [
      '第 44 小节，弦乐和木管开始对话。调性变了，开头的那声叹息还在吗？',
      'At bar 44, strings and winds start a conversation in a new key. Can we still hear the opening sigh?',
    ],
  },
  {
    index: 1,
    item: lessonById.get('27')!,
    isLesson: true,
    img: 'pic1',
    title: lessonById.get('27')!.title,
    sub: [
      '听《魔王》里的诱惑和《冬之旅》里的告别。舒伯特为什么让两个人都用大调唱歌？',
      'Why does Schubert choose a major key for both the Erlking’s invitation and a traveller’s farewell?',
    ],
  },
  {
    index: 2,
    item: bookById.get('chopin')!,
    isLesson: false,
    img: 'chopin',
    title: ['肖邦《g 小调第一叙事曲》的曲式与主题变形', 'Form and transformation in Chopin’s Ballade No. 1'],
    sub: [
      '从第 68 小节听到第 166 小节，同一条旋律怎样一步步走到高潮？',
      'Between bars 68 and 166, how does one melody grow into a climax?',
    ],
  },
];

// Default shelf bay arrangements mirroring the original curated display (spot for face-out, start+count for horizontal stack)
const DEFAULT_ARRANGEMENTS: [number, number, number][] = [
  [8, 12, 4],
  [10, 3, 4],
  [4, 10, 3],
  [9, 1, 3],
  [7, 11, 4],
  [5, 12, 4],
];

export function createInitialShelfLayouts(): ShelfBayLayout[] {
  return periods.map((eraBooks, i) => {
    const faceId = FACES[i];
    const list = eraBooks.map((b) => b.id).filter((id) => id !== faceId);
    const [spot, start, num] = DEFAULT_ARRANGEMENTS[i];
    list.splice(Math.min(spot, list.length), 0, faceId);
    return {
      ids: list,
      face: faceId,
      stack: list.slice(start, start + num),
    };
  });
}

export function loadStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem('sloth.cycles.' + key);
    return raw != null ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function saveStored(key: string, value: unknown): void {
  try {
    localStorage.setItem('sloth.cycles.' + key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

export function loadShelfLayouts(): ShelfBayLayout[] {
  const saved = loadStored<ShelfBayLayout[] | null>('layout', null);
  if (
    Array.isArray(saved) &&
    saved.length === 6 &&
    saved.every(
      (g, i) =>
        Array.isArray(g.ids) &&
        g.ids.length === 16 &&
        new Set(g.ids).size === 16 &&
        g.ids.every((id) => bookById.get(id)?.era === i) &&
        Array.isArray(g.stack)
    )
  ) {
    return saved;
  }
  return createInitialShelfLayouts();
}

export function getAudioUrl(bookId: string): string | null {
  return catalog.audio[bookId] || null;
}

export function getArtUrl(artId: string): string {
  return catalog.artFiles[artId] || catalog.artFiles.pic0;
}

export function favKey(item: BookRecord | LessonRecord): string {
  return isLesson(item) ? 'l' + item.id : item.id;
}
