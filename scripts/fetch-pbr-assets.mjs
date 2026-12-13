import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const PBR_DIR = path.join(ROOT, 'public', 'pbr');
fs.mkdirSync(PBR_DIR, { recursive: true });

const UA = { 'User-Agent': 'SlothMusicLibrary/1.0 (Three.js PBR Study)' };

async function fetchJson(url) {
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function downloadFile(url, destPath) {
  if (fs.existsSync(destPath) && fs.statSync(destPath).size > 2048) {
    console.log(`  [cached] ${path.relative(ROOT, destPath)}`);
    return;
  }
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`HTTP ${res.status} downloading ${url}`);
  const arr = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(destPath, arr);
  console.log(`  [saved ${(arr.length / 1024).toFixed(0)} KB] ${path.relative(ROOT, destPath)}`);
}

function pickUrl(filesObj, mapKeys, preferredRes = ['2k', '1k'], preferredFmt = ['jpg', 'png']) {
  for (const k of mapKeys) {
    const entry = filesObj[k];
    if (!entry) continue;
    for (const r of preferredRes) {
      if (!entry[r]) continue;
      for (const f of preferredFmt) {
        if (entry[r][f]?.url) return { url: entry[r][f].url, ext: f, key: k, res: r };
      }
    }
  }
  return null;
}

async function fetchTextureSet(slotName, candidateIds, fallbackCategory, fallbackKeywords = []) {
  const slotDir = path.join(PBR_DIR, slotName);
  fs.mkdirSync(slotDir, { recursive: true });

  let chosenId = null;
  let files = null;

  for (const id of candidateIds) {
    try {
      const f = await fetchJson(`https://api.polyhaven.com/files/${id}`);
      if (f && (f.Diffuse || f.diff || f.nor_gl || f.Rough)) {
        chosenId = id;
        files = f;
        break;
      }
    } catch {
      // try next candidate
    }
  }

  if (!files && fallbackCategory) {
    console.log(`  Querying Poly Haven category "${fallbackCategory}" for ${slotName}...`);
    const list = await fetchJson(`https://api.polyhaven.com/assets?t=textures&c=${encodeURIComponent(fallbackCategory)}`);
    const ids = Object.keys(list);
    const ranked = ids.sort((a, b) => {
      const aMatch = fallbackKeywords.some((kw) => a.toLowerCase().includes(kw)) ? 1 : 0;
      const bMatch = fallbackKeywords.some((kw) => b.toLowerCase().includes(kw)) ? 1 : 0;
      return bMatch - aMatch;
    });
    for (const id of ranked.slice(0, 8)) {
      try {
        const f = await fetchJson(`https://api.polyhaven.com/files/${id}`);
        if (f && (f.Diffuse || f.diff) && (f.nor_gl || f.nor_dx)) {
          chosenId = id;
          files = f;
          break;
        }
      } catch {
        // continue
      }
    }
  }

  if (!files) {
    throw new Error(`Failed to resolve Poly Haven texture set for "${slotName}"`);
  }

  console.log(`Slot [${slotName}] -> Poly Haven asset: ${chosenId}`);

  const diff = pickUrl(files, ['Diffuse', 'diff'], ['2k', '1k'], ['jpg', 'png']);
  const nor = pickUrl(files, ['nor_gl', 'Normal'], ['2k', '1k'], ['jpg', 'png']);
  const rough = pickUrl(files, ['Rough', 'rough', 'arm'], ['2k', '1k'], ['jpg', 'png']);
  const ao = pickUrl(files, ['AO', 'ao'], ['2k', '1k'], ['jpg', 'png']);

  const manifestEntry = { assetId: chosenId };

  if (diff) {
    const file = `diff.${diff.ext}`;
    await downloadFile(diff.url, path.join(slotDir, file));
    manifestEntry.diff = `pbr/${slotName}/${file}`;
  }
  if (nor) {
    const file = `nor_gl.${nor.ext}`;
    await downloadFile(nor.url, path.join(slotDir, file));
    manifestEntry.nor = `pbr/${slotName}/${file}`;
  }
  if (rough) {
    const file = rough.key === 'arm' ? `arm.${rough.ext}` : `rough.${rough.ext}`;
    await downloadFile(rough.url, path.join(slotDir, file));
    manifestEntry.rough = `pbr/${slotName}/${file}`;
    manifestEntry.roughIsArm = rough.key === 'arm';
  }
  if (ao) {
    const file = `ao.${ao.ext}`;
    await downloadFile(ao.url, path.join(slotDir, file));
    manifestEntry.ao = `pbr/${slotName}/${file}`;
  }

  return manifestEntry;
}

async function fetchHdri(candidateIds) {
  let chosenId = null;
  let files = null;

  for (const id of candidateIds) {
    try {
      const f = await fetchJson(`https://api.polyhaven.com/files/${id}`);
      if (f?.hdri) {
        chosenId = id;
        files = f;
        break;
      }
    } catch {
      // try next
    }
  }

  if (!files) {
    const list = await fetchJson('https://api.polyhaven.com/assets?t=hdris&c=indoor');
    for (const id of Object.keys(list).slice(0, 10)) {
      try {
        const f = await fetchJson(`https://api.polyhaven.com/files/${id}`);
        if (f?.hdri?.['2k']?.hdr?.url || f?.hdri?.['1k']?.hdr?.url) {
          chosenId = id;
          files = f;
          break;
        }
      } catch {
        // continue
      }
    }
  }

  if (!files) throw new Error('Failed to fetch HDRI from Poly Haven');

  const hdrUrl = files.hdri['2k']?.hdr?.url || files.hdri['1k']?.hdr?.url;
  const dest = path.join(PBR_DIR, 'studio_warm.hdr');
  console.log(`HDRI -> Poly Haven asset: ${chosenId}`);
  await downloadFile(hdrUrl, dest);
  return { assetId: chosenId, url: 'pbr/studio_warm.hdr' };
}

async function main() {
  console.log('Fetching verified CC0 PBR texture sets & warm interior HDRI from Poly Haven...');
  const manifest = {
    hdri: await fetchHdri([
      'wooden_lounge',
      'brown_photostudio_02',
      'st_fagans_interior',
      'fireplace',
      'artist_workshop',
      'small_cathedral_02',
    ]),
    walnut: await fetchTextureSet(
      'walnut',
      ['dark_wood', 'rosewood_veneer1', 'fine_grained_wood', 'wood_cabinet_worn_long', 'wood_table_001'],
      'wood',
      ['dark', 'walnut', 'rosewood', 'cabinet']
    ),
    walnutPanel: await fetchTextureSet(
      'walnut_panel',
      ['wood_table_worn', 'wood_cabinet_worn_long', 'oak_veneer_01', 'wood_planks'],
      'wood',
      ['table', 'oak', 'veneer', 'plank']
    ),
    leather: await fetchTextureSet(
      'leather',
      ['brown_leather', 'leather_red_02', 'leather_white', 'fabric_leather_02'],
      'leather',
      ['leather', 'brown']
    ),
    cloth: await fetchTextureSet(
      'cloth',
      ['fabric_pattern_07', 'book_pattern', 'hessian_230', 'linen_cloth', 'denim_fabric'],
      'fabric',
      ['linen', 'book', 'fabric', 'canvas', 'cotton']
    ),
    brass: await fetchTextureSet(
      'brass',
      ['metal_plate', 'brushed_concrete', 'copper_plate', 'gold_plate'],
      'metal',
      ['brass', 'bronze', 'copper', 'plate', 'metal']
    ),
  };

  fs.writeFileSync(path.join(ROOT, 'src', 'data', 'pbr-manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  console.log('PBR manifest written to src/data/pbr-manifest.json');
}

main().catch((err) => {
  console.error('PBR fetch failed:', err);
  process.exit(1);
});
