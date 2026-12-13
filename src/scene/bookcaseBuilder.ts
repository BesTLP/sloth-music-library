import * as THREE from 'three';
import { ERAS, NUMERALS } from '../data/library';
import type { PbrLibrary } from '../materials/pbrLibrary';
import { BOOKCASE_METRICS, getBayOrigin, getBookcaseTotalSize } from './shelfLayout';

const SERIF_FONT = 'Georgia, "Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", SimSun, serif';

export interface BookcaseAssembly {
  group: THREE.Group;
  deskGroup: THREE.Group;
  plaqueMeshes: THREE.Mesh[];
  updatePlaqueLabels: (lang: 0 | 1) => void;
  setActiveEraPlaque: (era: number) => void;
  dispose: () => void;
}

/**
 * Generates an etched antique brass plaque texture set (Albedo + Bump + Roughness)
 * with classic Roman numeral, era title, double engraved border, and subtle brushed metal patina.
 */
function createPlaqueCanvas(era: number, lang: 0 | 1, active: boolean): {
  albedo: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 112;

  const aC = document.createElement('canvas');
  aC.width = w;
  aC.height = h;
  const a = aC.getContext('2d')!;

  const bC = document.createElement('canvas');
  bC.width = w;
  bC.height = h;
  const b = bC.getContext('2d')!;

  // Rich brushed antique brass base gradient (luminous museum engraving contrast!)
  const grad = a.createLinearGradient(0, 0, 0, h);
  if (active) {
    grad.addColorStop(0, '#fae4a8');
    grad.addColorStop(0.5, '#e6c170');
    grad.addColorStop(1, '#bb8e3f');
  } else {
    grad.addColorStop(0, '#ebd090');
    grad.addColorStop(0.5, '#cfa75c');
    grad.addColorStop(1, '#9b7232');
  }
  a.fillStyle = grad;
  a.fillRect(0, 0, w, h);

  // Fine horizontal brushed grain lines
  a.fillStyle = 'rgba(255,248,215,0.06)';
  for (let y = 0; y < h; y += 2) {
    if (y % 4 === 0) a.fillRect(0, y, w, 1);
  }
  // Edge patina tarnish
  const vig = a.createRadialGradient(w / 2, h / 2, h * 0.4, w / 2, h / 2, w * 0.56);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(38,20,4,0.34)');
  a.fillStyle = vig;
  a.fillRect(0, 0, w, h);

  b.fillStyle = '#888888';
  b.fillRect(0, 0, w, h);

  // Engraved recessed border & serif era lettering
  const label = `${NUMERALS[era]}   ${ERAS[era][lang]}`;
  for (const [ctx, color] of [[a, '#2a1808'], [b, '#181818']] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.strokeRect(12, 11, w - 24, h - 22);
    ctx.fillStyle = color;
    ctx.font = `600 ${lang === 0 ? 40 : 34}px ${SERIF_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, w / 2, h / 2 + 2);
  }

  const albedo = new THREE.CanvasTexture(aC);
  albedo.colorSpace = THREE.SRGBColorSpace;
  const bump = new THREE.CanvasTexture(bC);
  bump.colorSpace = THREE.NoColorSpace;
  return { albedo, bump };
}

/**
 * Creates a soft baked-style warm crevice occlusion plane for the deep interior of each wooden bay.
 */
function createCavityShadowTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Smooth deep dark walnut vignette near top, bottom, left, right inner corners
  const topG = ctx.createLinearGradient(0, 0, 0, h);
  topG.addColorStop(0, 'rgba(10,4,1,0.72)');
  topG.addColorStop(0.26, 'rgba(14,6,2,0.16)');
  topG.addColorStop(0.75, 'rgba(14,6,2,0.10)');
  topG.addColorStop(1, 'rgba(8,3,1,0.68)');
  ctx.fillStyle = topG;
  ctx.fillRect(0, 0, w, h);

  const sideG = ctx.createLinearGradient(0, 0, w, 0);
  sideG.addColorStop(0, 'rgba(10,4,1,0.58)');
  sideG.addColorStop(0.12, 'rgba(0,0,0,0)');
  sideG.addColorStop(0.88, 'rgba(0,0,0,0)');
  sideG.addColorStop(1, 'rgba(10,4,1,0.58)');
  ctx.fillStyle = sideG;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Creates a gently beveled architectural walnut plank (avoids harsh razor-sharp 90° edges!).
 */
function createChamferedPlank(w: number, h: number, d: number, bevel = 0.0028): THREE.BufferGeometry {
  const hw = Math.max(0.01, w - bevel * 2);
  const hh = Math.max(0.01, h - bevel * 2);
  const shape = new THREE.Shape();
  shape.moveTo(-hw / 2, -hh / 2);
  shape.lineTo(hw / 2, -hh / 2);
  shape.lineTo(hw / 2, hh / 2);
  shape.lineTo(-hw / 2, hh / 2);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.005, d - bevel * 2),
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
  });
  geo.center();

  // World-scaled box UVs so real 2K walnut grain never stretches!
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const uv = geo.attributes.uv;
  const tile = 0.65;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    if (ny > 0.6) uv.setXY(i, x / tile, z / tile);
    else if (nx > 0.6) uv.setXY(i, z / tile, y / tile);
    else uv.setXY(i, x / tile, y / tile);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the architectural dark walnut bookcase (6 deep 34cm bays, fluted pilasters, crown molding,
 * tongue-and-groove back paneling, screwed antique brass plaques) AND the adjacent warm walnut reading desk.
 */
export function buildBookcase(pbr: PbrLibrary, initialLang: 0 | 1): BookcaseAssembly {
  const group = new THREE.Group();
  group.name = 'walnut-bookcase';

  const m = BOOKCASE_METRICS;
  const { totalW, totalH } = getBookcaseTotalSize();
  const disposables: { dispose: () => void }[] = [];

  // Warm rich reddish-walnut satin wood matching the beloved original Sloth Music Studio warmth in true 2K PBR!
  const walnutMat = new THREE.MeshPhysicalMaterial({
    map: pbr.walnut.diff,
    normalMap: pbr.walnut.nor,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: pbr.walnut.rough,
    aoMap: pbr.walnut.ao,
    aoMapIntensity: 0.58,
    color: new THREE.Color('#784222'),
    roughness: 0.48,
    metalness: 0.0,
    clearcoat: 0.28,
    clearcoatRoughness: 0.28,
    envMapIntensity: 1.15,
  });

  // Rich warm dark-walnut tongue-and-groove back paneling
  const panelMat = new THREE.MeshPhysicalMaterial({
    map: pbr.walnutPanel.diff,
    normalMap: pbr.walnutPanel.nor,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: pbr.walnutPanel.rough,
    aoMap: pbr.walnutPanel.ao,
    aoMapIntensity: 0.72,
    color: new THREE.Color('#562e18'),
    roughness: 0.66,
    metalness: 0.0,
    clearcoat: 0.10,
    clearcoatRoughness: 0.36,
    envMapIntensity: 0.75,
  });

  // Luminous brushed antique brass for plaque trim & slotted screws
  const brassMat = new THREE.MeshPhysicalMaterial({
    normalMap: pbr.brass.nor,
    normalScale: new THREE.Vector2(0.4, 0.4),
    roughnessMap: pbr.brass.rough,
    color: new THREE.Color('#e8be66'),
    metalness: 0.88,
    roughness: 0.28,
    envMapIntensity: 1.55,
  });

  disposables.push(walnutMat, panelMat, brassMat);

  // 1. Continuous Full-Width Solid Walnut Shelves (extended slightly beyond outer trims so ZERO black void ever shows on ultrawide!)
  const wallExtendX = 0.85;
  const fullShelfW = totalW + wallExtendX * 2;
  const topY = totalH / 2 - m.crownH;
  const shelfGeo = createChamferedPlank(fullShelfW, m.shelfT, m.bayD + 0.014, 0.0028);
  disposables.push(shelfGeo);

  for (let r = 0; r <= m.rows; r++) {
    const y = topY - m.shelfT / 2 - r * (m.bayH + m.shelfT);
    const shelf = new THREE.Mesh(shelfGeo, walnutMat);
    shelf.position.set(0, y, 0.005);
    shelf.castShadow = true;
    shelf.receiveShadow = true;
    group.add(shelf);

    // Subtle molded front lip bead along each walnut shelf
    const beadGeo = new THREE.BoxGeometry(fullShelfW - 0.01, 0.0045, 0.0055);
    disposables.push(beadGeo);
    const bead = new THREE.Mesh(beadGeo, walnutMat);
    bead.position.set(0, y - m.shelfT * 0.32, m.bayD / 2 + 0.012);
    bead.castShadow = true;
    group.add(bead);
  }

  // 2. Slim Outer Edge Trims + Subtle Recessed Center Shadow Divider (built-in continuous library wall feel!)
  const innerSpanH = m.rows * m.bayH + (m.rows + 1) * m.shelfT;
  const pilasterCenterY = topY - innerSpanH / 2;
  const outerTrimGeo = createChamferedPlank(m.pilasterW, innerSpanH + 0.4, m.bayD + 0.022, 0.0028);
  const centerDivGeo = createChamferedPlank(m.centerDivW, innerSpanH, m.bayD - 0.015, 0.0018);
  disposables.push(outerTrimGeo, centerDivGeo);

  for (const side of [-1, 1]) {
    const px = side * (totalW / 2 - m.pilasterW / 2);
    const trim = new THREE.Mesh(outerTrimGeo, walnutMat);
    trim.position.set(px, pilasterCenterY, 0.008);
    trim.castShadow = true;
    trim.receiveShadow = true;
    group.add(trim);

    // Side walnut wall wings extending outward so ultrawide monitors show warm wood paneling instead of black void
    const wing = new THREE.Mesh(new THREE.BoxGeometry(wallExtendX, innerSpanH + 0.8, m.bayD + 0.01), panelMat);
    wing.position.set(side * (totalW / 2 + wallExtendX / 2), pilasterCenterY, -0.01);
    wing.receiveShadow = true;
    group.add(wing);
  }

  // Subtle dark center vertical divider (slightly recessed behind shelf front lips like a built-in library wall!)
  const centerDiv = new THREE.Mesh(centerDivGeo, panelMat);
  centerDiv.position.set(0, pilasterCenterY, -0.012);
  centerDiv.castShadow = true;
  centerDiv.receiveShadow = true;
  group.add(centerDiv);

  // 3. Seamless Top & Bottom Built-In Wall Fascia Extensions (zero empty black void above/below!)
  const topFascia = new THREE.Mesh(new THREE.BoxGeometry(fullShelfW, 0.45, m.bayD + 0.02), walnutMat);
  topFascia.position.set(0, totalH / 2 + 0.21, 0.006);
  topFascia.receiveShadow = true;
  group.add(topFascia);

  const botFascia = new THREE.Mesh(new THREE.BoxGeometry(fullShelfW, 0.45, m.bayD + 0.02), walnutMat);
  botFascia.position.set(0, -totalH / 2 - 0.21, 0.006);
  botFascia.receiveShadow = true;
  group.add(botFascia);

  // 4. Recessed Tongue-and-Groove Back Paneling + Cavity Crevice Occlusion Planes
  const backGeo = new THREE.BoxGeometry(fullShelfW, innerSpanH + 0.6, m.backT);
  disposables.push(backGeo);
  const backWall = new THREE.Mesh(backGeo, panelMat);
  backWall.position.set(0, pilasterCenterY, -m.bayD / 2 - m.backT / 2 + 0.002);
  backWall.receiveShadow = true;
  group.add(backWall);

  // Vertical beadboard grooves inside each bay for rich macro architectural detail
  const grooveGeo = new THREE.BoxGeometry(0.004, m.bayH - 0.004, 0.004);
  const grooveMat = new THREE.MeshStandardMaterial({ color: '#1b0d06', roughness: 0.95 });
  const cavityTex = createCavityShadowTexture();
  const cavityMat = new THREE.MeshBasicMaterial({
    map: cavityTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.82,
  });
  disposables.push(grooveGeo, grooveMat, cavityTex, cavityMat);

  for (let era = 0; era < 6; era++) {
    const { cx, floorY, zBack } = getBayOrigin(era);
    const slats = 11;
    for (let s = 1; s < slats; s++) {
      const gx = cx - m.bayW / 2 + (s / slats) * m.bayW;
      const gMesh = new THREE.Mesh(grooveGeo, grooveMat);
      gMesh.position.set(gx, floorY + m.bayH / 2, zBack + 0.003);
      group.add(gMesh);
    }

    // Subtle deep bay shadow overlay on back wall
    const cavGeo = new THREE.PlaneGeometry(m.bayW - 0.004, m.bayH - 0.004);
    disposables.push(cavGeo);
    const cav = new THREE.Mesh(cavGeo, cavityMat);
    cav.position.set(cx, floorY + m.bayH / 2, zBack + 0.006);
    group.add(cav);
  }

  // 5. Entity 3D Brushed Brass Era Plaques with Physical Slotted Brass Screws
  const plaqueMeshes: THREE.Mesh[] = [];
  const plaqueMaterials: THREE.MeshPhysicalMaterial[] = [];
  const plaqueTextures: { albedo: THREE.CanvasTexture; bump: THREE.CanvasTexture }[] = [];
  let activeEra = 3; // Default Mozart (Classical)
  let currentLang: 0 | 1 = initialLang;

  const plaqueW = 0.21;
  const plaqueH = 0.028;
  const plaqueD = 0.0045;
  const plaqueGeo = createChamferedPlank(plaqueW, plaqueH, plaqueD, 0.0012);
  // Remap plaque UVs cleanly to [0..1] x [0..1] across the engraved brass face (instead of tiled wood world UVs!)
  {
    const pPos = plaqueGeo.attributes.position;
    const pUv = plaqueGeo.attributes.uv;
    for (let i = 0; i < pPos.count; i++) {
      const u = THREE.MathUtils.clamp(pPos.getX(i) / plaqueW + 0.5, 0, 1);
      const v = THREE.MathUtils.clamp(pPos.getY(i) / plaqueH + 0.5, 0, 1);
      pUv.setXY(i, u, v);
    }
    pUv.needsUpdate = true;
  }
  const screwHeadGeo = new THREE.CylinderGeometry(0.0028, 0.0032, 0.0022, 12);
  screwHeadGeo.rotateX(Math.PI / 2);
  const screwSlotGeo = new THREE.BoxGeometry(0.0046, 0.0008, 0.0012);
  const screwSlotMat = new THREE.MeshStandardMaterial({ color: '#1e1005', roughness: 0.85 });
  disposables.push(plaqueGeo, screwHeadGeo, screwSlotGeo, screwSlotMat);

  for (let era = 0; era < 6; era++) {
    const { cx, floorY, zFront } = getBayOrigin(era);
    const py = floorY - m.shelfT / 2;
    const pz = zFront + 0.013;

    const texPair = createPlaqueCanvas(era, initialLang, era === activeEra);
    plaqueTextures.push(texPair);

    const pMat = new THREE.MeshPhysicalMaterial({
      map: texPair.albedo,
      bumpMap: texPair.bump,
      bumpScale: 0.0018,
      roughnessMap: pbr.brass.rough,
      metalness: 0.58,
      roughness: 0.36,
      envMapIntensity: 1.35,
    });
    plaqueMaterials.push(pMat);

    // Front face material + brushed brass edge bevels
    const pMesh = new THREE.Mesh(plaqueGeo, pMat);
    pMesh.position.set(cx, py, pz);
    pMesh.castShadow = true;
    pMesh.receiveShadow = true;
    pMesh.userData = { eraPlaque: era };
    group.add(pMesh);
    plaqueMeshes.push(pMesh);

    // Physical slotted brass mounting screws on left & right of each plaque!
    for (const sx of [-plaqueW * 0.43, plaqueW * 0.43]) {
      const screw = new THREE.Mesh(screwHeadGeo, brassMat);
      screw.position.set(cx + sx, py, pz + plaqueD / 2 + 0.0008);
      group.add(screw);
      const slot = new THREE.Mesh(screwSlotGeo, screwSlotMat);
      slot.position.set(cx + sx, py, pz + plaqueD / 2 + 0.0018);
      slot.rotation.z = sx < 0 ? 0.55 : -0.35; // slight real hand-tightened screw angles!
      group.add(slot);
    }
  }

  // Unused legacy desk placeholder kept empty for zero startup geometry/material overhead
  const deskGroup = new THREE.Group();
  deskGroup.name = 'reading-desk';

  const refreshPlaque = (era: number) => {
    const old = plaqueTextures[era];
    const next = createPlaqueCanvas(era, currentLang, era === activeEra);
    plaqueTextures[era] = next;
    plaqueMaterials[era].map = next.albedo;
    plaqueMaterials[era].bumpMap = next.bump;
    plaqueMaterials[era].needsUpdate = true;
    old.albedo.dispose();
    old.bump.dispose();
  };

  return {
    group,
    deskGroup,
    plaqueMeshes,
    updatePlaqueLabels: (lang: 0 | 1) => {
      currentLang = lang;
      for (let e = 0; e < 6; e++) refreshPlaque(e);
    },
    setActiveEraPlaque: (era: number) => {
      if (era === activeEra) return;
      const prev = activeEra;
      activeEra = era;
      if (prev >= 0 && prev < 6) refreshPlaque(prev);
      if (era >= 0 && era < 6) refreshPlaque(era);
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
      for (const m of plaqueMaterials) m.dispose();
      for (const t of plaqueTextures) {
        t.albedo.dispose();
        t.bump.dispose();
      }
    },
  };
}
