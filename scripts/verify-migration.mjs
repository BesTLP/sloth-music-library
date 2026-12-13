import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'catalog.json'), 'utf8'));
const pbr = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'pbr-manifest.json'), 'utf8'));

let failures = 0;
const assert = (cond, msg) => {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    failures++;
  } else {
    console.log(`PASS: ${msg}`);
  }
};

assert(catalog.books.length === 96, `Catalog contains all 96 books (got ${catalog.books.length})`);
assert(catalog.lessons.length === 38, `Catalog contains all 38 history lessons (got ${catalog.lessons.length})`);

const eraCounts = [0, 0, 0, 0, 0, 0];
let svgCount = 0;
for (const b of catalog.books) {
  eraCounts[b.era]++;
  if (b.svg) {
    svgCount++;
    const p = path.join(ROOT, 'public', b.svg);
    assert(fs.existsSync(p) && fs.statSync(p).size > 200, `SVG exists: ${b.svg}`);
  }
}
assert(eraCounts.every((c) => c === 16), `All 6 eras have 16 books each (${eraCounts.join(', ')})`);
assert(svgCount === 12, `All 12 SVG score excerpts extracted`);

const audioKeys = Object.keys(catalog.audio);
assert(audioKeys.length === 12, `All 12 audio files extracted`);
for (const k of audioKeys) {
  const p = path.join(ROOT, 'public', catalog.audio[k]);
  assert(fs.existsSync(p) && fs.statSync(p).size > 5000, `Audio exists: ${catalog.audio[k]}`);
}

const artKeys = Object.keys(catalog.artFiles);
assert(artKeys.length >= 29, `All 29 artworks extracted (got ${artKeys.length})`);
for (const k of artKeys) {
  const p = path.join(ROOT, 'public', catalog.artFiles[k]);
  if (!fs.existsSync(p)) {
    console.error(`FAIL: missing art ${p}`);
    failures++;
  }
}

assert(fs.existsSync(path.join(ROOT, 'public', pbr.hdri.url)), `HDRI exists: ${pbr.hdri.url} (${pbr.hdri.assetId})`);
for (const slot of ['walnut', 'walnutPanel', 'leather', 'cloth', 'brass']) {
  const entry = pbr[slot];
  assert(entry && entry.nor && fs.existsSync(path.join(ROOT, 'public', entry.nor)), `PBR normal map exists for ${slot}: ${entry?.nor}`);
  assert(entry && entry.rough && fs.existsSync(path.join(ROOT, 'public', entry.rough)), `PBR roughness map exists for ${slot}: ${entry?.rough}`);
}

if (failures > 0) {
  console.error(`\nAsset verification FAILED with ${failures} error(s).`);
  process.exit(1);
}
console.log('\nAll assets & PBR maps verified successfully!');
