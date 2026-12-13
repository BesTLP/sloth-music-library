import fs from 'node:fs';
import path from 'node:path';

const SOURCE_HTML = 'C:\\Users\\Administrator\\Downloads\\index.html';
const ROOT = path.resolve(import.meta.dirname, '..');
const DATA_DIR = path.join(ROOT, 'src', 'data');
const MEDIA_DIR = path.join(ROOT, 'public', 'media');
const ART_DIR = path.join(MEDIA_DIR, 'art');
const TEX_DIR = path.join(MEDIA_DIR, 'textures');
const SCORE_DIR = path.join(MEDIA_DIR, 'scores');
const AUDIO_DIR = path.join(MEDIA_DIR, 'audio');

for (const dir of [DATA_DIR, ART_DIR, TEX_DIR, SCORE_DIR, AUDIO_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

console.log(`Reading source HTML: ${SOURCE_HTML}`);
const html = fs.readFileSync(SOURCE_HTML, 'utf8');

// 1. Extract CSS embedded WebP textures & artwork
const styleEnd = html.indexOf('</style>');
const styleBlock = html.slice(0, styleEnd);

const base64Rules = [...styleBlock.matchAll(/([^{};]+)\{background-image:url\("?data:image\/webp;base64,([A-Za-z0-9+/=]+)"?\)\}/g)];
let artCount = 0;
let texCount = 0;
const artFiles = {};

for (const [, rawSelector, b64] of base64Rules) {
  const selector = rawSelector.trim();
  const buf = Buffer.from(b64, 'base64');

  const imMatch = selector.match(/\.im-([a-z0-9_-]+)/i);
  if (imMatch) {
    const id = imMatch[1];
    const outPath = path.join(ART_DIR, `${id}.webp`);
    fs.writeFileSync(outPath, buf);
    artFiles[id] = `media/art/${id}.webp`;
    artCount++;
    continue;
  }

  let texName = null;
  if (selector.includes('.canvas-grain')) texName = 'canvas-grain';
  else if (selector.includes('.wood')) texName = 'wood';
  else if (selector.includes('.panel')) texName = 'panel';
  else if (selector.includes('.paper')) texName = 'paper';
  else if (selector.includes('.suede')) texName = 'suede';
  else if (selector.includes('.gold')) texName = 'gold';

  if (texName) {
    fs.writeFileSync(path.join(TEX_DIR, `${texName}.webp`), buf);
    texCount++;
  }
}

// 2. Extract #media JSON
const mediaMatch = html.match(/<script type="application\/json" id="media">([\s\S]*?)<\/script>/);
if (!mediaMatch) {
  throw new Error('Could not locate <script type="application/json" id="media"> in source HTML');
}
const media = JSON.parse(mediaMatch[1]);

// 3. Extract SVG scores
let svgCount = 0;
const cleanedBooks = media.books.map((book) => {
  const copy = { ...book };
  if (typeof copy.svg === 'string' && copy.svg.startsWith('data:image/svg+xml;base64,')) {
    const svgB64 = copy.svg.slice('data:image/svg+xml;base64,'.length);
    const svgText = Buffer.from(svgB64, 'base64').toString('utf8');
    fs.writeFileSync(path.join(SCORE_DIR, `${copy.id}.svg`), svgText, 'utf8');
    copy.svg = `media/scores/${copy.id}.svg`;
    svgCount++;
  }
  return copy;
});

// 4. Extract base64 MP4 audio files
let audioCount = 0;
const audioMap = {};
for (const [id, b64] of Object.entries(media.audio || {})) {
  const buf = Buffer.from(b64, 'base64');
  fs.writeFileSync(path.join(AUDIO_DIR, `${id}.mp4`), buf);
  audioMap[id] = `media/audio/${id}.mp4`;
  audioCount++;
}

// 5. Write cleaned catalog JSON
const catalog = {
  books: cleanedBooks,
  lessons: media.lessons,
  art: media.art,
  artFiles,
  audio: audioMap,
  durations: media.durations || {},
  credits: media.credits || {},
};

fs.writeFileSync(path.join(DATA_DIR, 'catalog.json'), JSON.stringify(catalog, null, 2), 'utf8');

console.log('Extraction complete:');
console.log(`  Books:    ${cleanedBooks.length}`);
console.log(`  Lessons:  ${media.lessons.length}`);
console.log(`  Artworks: ${artCount}`);
console.log(`  Textures: ${texCount}`);
console.log(`  SVGs:     ${svgCount}`);
console.log(`  Audios:   ${audioCount}`);
