import * as THREE from 'three';
import type { BookRecord, ComposerProfile, EdgeFinishKind, LessonRecord, PhysicalBookSpec } from '../types';
import type { PbrLibrary } from '../materials/pbrLibrary';
import {
  generateComposerCoverMaps,
  generateComposerSpineMaps,
  generateCoverMaps,
  generateSpineMaps,
  type BookPbrMaps,
} from '../materials/bookTextureAtlas';

interface SharedBookMaterials {
  headbandMats: Map<string, THREE.MeshStandardMaterial>;
  pageSideMats: Map<EdgeFinishKind, THREE.MeshStandardMaterial>;
  pageTopMats: Map<EdgeFinishKind, THREE.MeshPhysicalMaterial>;
  ribbonMat: THREE.MeshPhysicalMaterial;
  easelWalnutMat: THREE.MeshPhysicalMaterial;
  easelBrassMat: THREE.MeshPhysicalMaterial;
}

const sharedMatsByPbr = new WeakMap<PbrLibrary, SharedBookMaterials>();

function getSharedBookMaterials(pbr: PbrLibrary): SharedBookMaterials {
  let cache = sharedMatsByPbr.get(pbr);
  if (cache) return cache;

  const pageSideMats = new Map<EdgeFinishKind, THREE.MeshStandardMaterial>();
  const pageTopMats = new Map<EdgeFinishKind, THREE.MeshPhysicalMaterial>();
  for (const finish of ['aged', 'deckle', 'cream', 'gilt'] as EdgeFinishKind[]) {
    const sideMaps = pbr.paperEdges[finish === 'gilt' ? 'aged' : finish];
    const topMaps = pbr.paperEdges[finish];
    pageSideMats.set(
      finish,
      new THREE.MeshStandardMaterial({
        map: sideMaps.albedo,
        normalMap: sideMaps.normal,
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughnessMap: sideMaps.roughness,
        roughness: 0.92,
        metalness: 0.0,
      })
    );
    pageTopMats.set(
      finish,
      new THREE.MeshPhysicalMaterial({
        map: topMaps.albedo,
        normalMap: topMaps.normal,
        normalScale: new THREE.Vector2(finish === 'gilt' ? 0.45 : 1.0, finish === 'gilt' ? 0.45 : 1.0),
        roughnessMap: topMaps.roughness,
        roughness: finish === 'gilt' ? 0.30 : 0.92,
        metalness: finish === 'gilt' ? 0.86 : 0.0,
        envMapIntensity: finish === 'gilt' ? 1.4 : 0.8,
      })
    );
  }

  cache = {
    headbandMats: new Map(),
    pageSideMats,
    pageTopMats,
    ribbonMat: new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#8e221b'),
      roughness: 0.34,
      metalness: 0.05,
      sheen: 0.75,
      sheenColor: new THREE.Color('#df6858'),
      side: THREE.DoubleSide,
    }),
    easelWalnutMat: new THREE.MeshPhysicalMaterial({
      map: pbr.walnut.diff,
      normalMap: pbr.walnut.nor,
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughnessMap: pbr.walnut.rough,
      roughness: 0.62,
      clearcoat: 0.16,
      color: new THREE.Color('#6a442c'),
    }),
    easelBrassMat: new THREE.MeshPhysicalMaterial({
      normalMap: pbr.brass.nor,
      roughnessMap: pbr.brass.rough,
      color: new THREE.Color('#caa054'),
      metalness: 0.90,
      roughness: 0.30,
    }),
  };
  sharedMatsByPbr.set(pbr, cache);
  return cache;
}

function getHeadbandMaterial(shared: SharedBookMaterials, primary: string, secondary: string): THREE.MeshStandardMaterial {
  const key = `${primary}|${secondary}`;
  let mat = shared.headbandMats.get(key);
  if (!mat) {
    const tex = createHeadbandTexture(primary, secondary);
    mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.85,
      metalness: 0.05,
    });
    shared.headbandMats.set(key, mat);
  }
  return mat;
}

export interface BookAssembly {
  group: THREE.Group;
  id: string;
  spec: PhysicalBookSpec;
  ribbonMesh: THREE.Mesh;
  easelGroup: THREE.Group;
  coverMesh: THREE.Mesh;
  getSpineTexture: () => THREE.CanvasTexture;
  setSpineOrientation: (isFlat: boolean) => void;
  upgradeCoverToHero: () => void;
  setRibbonVisible: (visible: boolean) => void;
  setEaselVisible: (visible: boolean) => void;
  dispose: () => void;
}

/**
 * Builds a gently beveled hardcover board (front or back) using ExtrudeGeometry
 * so raking window light catches authentic rounded micro-bevels instead of harsh CG edges.
 * Local orientation: centered at origin, thickness along X, height along Y, depth along Z.
 */
function createBeveledBoardGeometry(boardThick: number, height: number, depth: number): THREE.BufferGeometry {
  const bevel = Math.min(0.00085, boardThick * 0.34);
  const wZ = Math.max(0.01, depth - bevel * 2);
  const hY = Math.max(0.01, height - bevel * 2);
  const r = Math.min(0.0022, wZ * 0.03);

  const shape = new THREE.Shape();
  const x0 = -wZ / 2;
  const y0 = -hY / 2;
  shape.moveTo(x0 + r, y0);
  shape.lineTo(x0 + wZ - r, y0);
  shape.quadraticCurveTo(x0 + wZ, y0, x0 + wZ, y0 + r);
  shape.lineTo(x0 + wZ, y0 + hY - r);
  shape.quadraticCurveTo(x0 + wZ, y0 + hY, x0 + wZ - r, y0 + hY);
  shape.lineTo(x0 + r, y0 + hY);
  shape.quadraticCurveTo(x0, y0 + hY, x0, y0 + hY - r);
  shape.lineTo(x0, y0 + r);
  shape.quadraticCurveTo(x0, y0, x0 + r, y0);

  const extrudeDepth = Math.max(0.0005, boardThick - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: extrudeDepth,
    bevelEnabled: true,
    bevelSegments: 1,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
    curveSegments: 2,
  });

  // ExtrudeGeometry builds in XY extruded along +Z.
  // Rotate so board thickness lies along X, height along Y, depth along Z.
  geo.center();
  geo.rotateY(Math.PI / 2);

  // Remap UVs cleanly across the broad front/back faces (Z -> U, Y -> V)
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const y = pos.getY(i);
    // Spine sits at +Z; fore-edge at -Z -> U=0 at spine (+Z), U=1 at fore-edge (-Z)
    const u = 0.5 - z / depth;
    const v = y / height + 0.5;
    uv.setXY(i, Math.max(0, Math.min(1, u)), Math.max(0, Math.min(1, v)));
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a physically curved ROUNDED SPINE with subtle French hinge grooves on left & right edges.
 * Oriented along Y from [0, height], facing +Z (outward toward the viewer on the shelf).
 */
function createRoundedSpineGeometry(
  thickness: number,
  height: number,
  depth: number,
  boardThick: number
): THREE.BufferGeometry {
  const segU = 12;
  const segV = 4;
  const halfT = thickness / 2;
  // Authentic circular arch bulge protruding slightly forward (+Z)
  const archBulge = Math.min(0.0085, thickness * 0.22);
  const baseZ = depth / 2 - boardThick * 0.4;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV;
    const y = v * height;
    // Tiny inward pinch at top/bottom spine caps (authentic turned-in headcap!)
    const capTuck = Math.pow(Math.abs(v * 2 - 1), 10) * 0.0012;

    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU; // 0 (left board hinge) -> 1 (right board hinge)
      const s = u * 2 - 1; // -1 .. +1
      const x = s * halfT;

      // Smooth rounded spine arch + slight French hinge groove dip near |s| = 0.86
      const arch = Math.sqrt(Math.max(0, 1 - s * s * 0.92)) * archBulge;
      const hingeDist = Math.abs(Math.abs(s) - 0.88);
      const hingeGroove = Math.exp(-(hingeDist * hingeDist) / 0.0035) * 0.0009;
      // Wrap slightly back along board edges at |s| > 0.95
      const edgeWrap = Math.pow(Math.max(0, (Math.abs(s) - 0.85) / 0.15), 2) * (boardThick * 1.15);

      const z = baseZ + arch - hingeGroove - edgeWrap - capTuck;
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * (segU + 1) + iu;
      const b = a + 1;
      const c = a + (segU + 1);
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds sculpted RAISED SPINE COLLAR BANDS (竹节脊 / head & tail hubs) hugging the exact circular
 * profile of the spine. Placed strictly in the decorative head/tail collar zones ([0.032..0.072] and
 * [0.928..0.968]) so they frame the title panel like authentic fine leather bookbinding and NEVER
 * cross or obscure a single letter of the book title or composer name!
 */
function createRaisedBandsGeometry(
  thickness: number,
  height: number,
  depth: number,
  boardThick: number,
  bandCount: number,
  bandHeight: number
): THREE.BufferGeometry {
  const segU = 10;
  const segR = 4; // vertical rounded profile of each rib
  const halfT = thickness / 2;
  const archBulge = Math.min(0.0085, thickness * 0.22);
  const baseZ = depth / 2 - boardThick * 0.4;
  const ribHalfW = Math.min(0.0026, height * 0.0095);
  const cappedHeight = Math.min(0.0017, bandHeight * 0.72);

  // Subtle top/bottom collar bands framing the unobstructed central title zone [0.10 .. 0.90]
  const bandPositions = bandCount >= 5 ? [0.038, 0.066, 0.934, 0.962] : [0.048, 0.952];

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vertOffset = 0;

  for (const tCenter of bandPositions) {
    const yCenter = height * (1 - tCenter); // UV v=1 at top -> match canvas y=t*h

    for (let ir = 0; ir <= segR; ir++) {
      const rv = ir / segR; // 0..1 across rib height
      const angle = rv * Math.PI;
      const y = yCenter + (rv - 0.5) * 2 * ribHalfW;
      const ribLift = Math.sin(angle) * cappedHeight;

      for (let iu = 0; iu <= segU; iu++) {
        const u = iu / segU;
        const s = (u * 2 - 1) * 0.92;
        const x = s * halfT;
        const sideTaper = Math.sin(u * Math.PI);
        const arch = Math.sqrt(Math.max(0, 1 - s * s * 0.92)) * archBulge;
        const z = baseZ + arch + ribLift * Math.pow(sideTaper, 0.35) - 0.0003;

        positions.push(x, y, z);
        uvs.push(u, y / height);
      }
    }

    for (let ir = 0; ir < segR; ir++) {
      for (let iu = 0; iu < segU; iu++) {
        const a = vertOffset + ir * (segU + 1) + iu;
        const b = a + 1;
        const c = a + (segU + 1);
        const d = c + 1;
        indices.push(a, b, d, a, d, c);
      }
    }
    vertOffset += (segR + 1) * (segU + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the recessed layered TEXT BLOCK (page block) sitting inside the overhanging hardcover boards.
 * Features subtle concave fore-edge curve matching a real rounded-and-backed hardcover binding!
 */
function createTextBlockGeometry(spec: PhysicalBookSpec): THREE.BufferGeometry {
  const blockT = Math.max(0.006, spec.thickness - spec.boardThick * 2.15);
  const blockH = Math.max(0.08, spec.height - spec.overhang * 2);
  const blockD = Math.max(0.08, spec.depth - spec.overhang - spec.boardThick * 0.9);

  const geo = new THREE.BoxGeometry(blockT, blockH, blockD, 8, 2, 2);
  // Apply subtle authentic concave fore-edge rounding at -Z face!
  const pos = geo.attributes.position;
  const maxConcave = Math.min(0.0045, blockT * 0.12);
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    if (z < -blockD * 0.45) {
      const nx = pos.getX(i) / (blockT / 2); // -1..1
      const curve = Math.cos(nx * Math.PI * 0.5) * maxConcave;
      pos.setZ(i, z + curve);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a woven striped headband/tailband texture (authentic classic bookbinding cloth roll).
 */
function createHeadbandTexture(primary: string, secondary: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  const stripeW = 8;
  for (let x = 0; x < 128; x += stripeW) {
    ctx.fillStyle = (x / stripeW) % 2 === 0 ? primary : secondary;
    ctx.fillRect(x, 0, stripeW, 32);
  }
  // Fine woven thread cross-hatching
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = 0; y < 32; y += 4) ctx.fillRect(0, y, 128, 1);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/**
 * Builds a curved 3D satin silk bookmark ribbon hanging gracefully out of the bottom spine gutter.
 */
function createRibbonGeometry(spec: PhysicalBookSpec): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, spec.overhang + 0.015, spec.depth / 2 - 0.012),
    new THREE.Vector3(0, 0.004, spec.depth / 2 + 0.004),
    new THREE.Vector3(0.003, -0.014, spec.depth / 2 + 0.013),
    new THREE.Vector3(-0.002, -0.036, spec.depth / 2 + 0.016),
  ]);
  const ribW = 0.0068;
  const segs = 16;
  const pts = curve.getPoints(segs);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const p = pts[i];
    // Swallowtail notch at the tip!
    const halfW = ribW * 0.5;
    positions.push(p.x - halfW, p.y, p.z);
    positions.push(p.x + halfW, p.y, p.z);
    uvs.push(0, t, 1, t);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a miniature carved walnut & antique-brass display easel for face-out books.
 */
function createMiniEasel(spec: PhysicalBookSpec, shared: SharedBookMaterials): THREE.Group {
  const g = new THREE.Group();
  const walnutMat = shared.easelWalnutMat;
  const brassMat = shared.easelBrassMat;

  // Exact inverse of Rx(-0.148) * Ry(-PI/2) -> Rz(-0.148) maps easel +Y to exact world +Y (0, 1, 0),
  // so the walnut easel base sits 100% HORIZONTAL & FLUSH on the walnut shelf!
  g.rotation.z = -0.148;
  g.position.set(0, -0.0075, 0);

  // Solid walnut base plate sitting flat on the shelf under the face-out book
  const ledgeW = spec.depth * 0.78;
  const basePlate = new THREE.Mesh(new THREE.BoxGeometry(spec.thickness + 0.056, 0.0075, ledgeW), walnutMat);
  basePlate.position.set(-0.014, 0.00375, 0);
  basePlate.castShadow = true;
  basePlate.receiveShadow = true;
  g.add(basePlate);

  // Brass front retention pins holding the front lower edge of the tilted cover
  for (const zOff of [-ledgeW * 0.34, ledgeW * 0.34]) {
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0026, 0.014, 10), brassMat);
    pin.position.set(spec.thickness * 0.5 + 0.008, 0.011, zOff);
    pin.castShadow = true;
    g.add(pin);
  }

  // Rear angled walnut support strut firmly bracing the back cover (-X)
  const strut = new THREE.Mesh(new THREE.BoxGeometry(0.009, spec.height * 0.48, 0.022), walnutMat);
  strut.position.set(-spec.thickness * 0.5 - 0.024, spec.height * 0.22, 0);
  strut.rotation.z = -0.22;
  strut.castShadow = true;
  strut.receiveShadow = true;
  g.add(strut);

  g.visible = false;
  return g;
}

/**
 * Constructs a complete museum-grade 6-part physical hardcover book assembly.
 * Origin sits at center-bottom (x=0, y=0 rests flat on shelf, +z = rounded spine facing viewer).
 */
export function buildBookAssembly(
  item: BookRecord | LessonRecord,
  spec: PhysicalBookSpec,
  pbr: PbrLibrary,
  lang: 0 | 1,
  initialFavorited = false,
  isFaceOut = false,
  initialFlat = false
): BookAssembly {
  const group = new THREE.Group();
  group.name = `book-${spec.id}`;
  group.userData = { bookId: item.id, isLesson: 'slides' in item };

  const disposables: { dispose: () => void }[] = [];
  const shared = getSharedBookMaterials(pbr);

  // Choose base micro-grain normal map from real scanned Poly Haven textures!
  const grainSet = spec.bindingKind === 'leather' || spec.bindingKind === 'quarter' ? pbr.leather : pbr.cloth;
  const normalScaleVal = spec.bindingKind === 'cloth' ? 0.62 : spec.bindingKind === 'leather' ? 0.68 : 0.35;

  // 1. Synchronized 4-channel PBR maps for spine (upright OR flat horizontal reading!)
  // Front-cover artwork maps are ONLY generated for face-out books (or lazily if promoted to face-out!),
  // eliminating 360 hidden cover canvases & GPU uploads during initial load!
  let isCurrentFlat = initialFlat;
  let spineMaps = generateSpineMaps(item, spec, pbr, lang, initialFlat);
  let coverMaps: BookPbrMaps | null = isFaceOut ? generateCoverMaps(item, spec, pbr, lang, 'hero') : null;
  let frontCoverMat: THREE.MeshPhysicalMaterial | null = null;

  // Vibrant, tactile PBR shader parameters (preserves crisp color saturation & legibility!)
  const sharedBindingProps = {
    normalMap: grainSet.nor,
    normalScale: new THREE.Vector2(normalScaleVal, normalScaleVal),
    aoMap: grainSet.ao,
    aoMapIntensity: 0.38,
    bumpScale: 0.0028,
    sheen: spec.bindingKind === 'cloth' ? 0.12 : 0.02,
    sheenRoughness: 0.82,
    sheenColor: new THREE.Color(item.color).multiplyScalar(1.15),
    clearcoat: spec.bindingKind === 'leather' ? 0.22 : spec.bindingKind === 'quarter' ? 0.14 : spec.bindingKind === 'artboard' ? 0.10 : 0.0,
    clearcoatRoughness: 0.32,
    envMapIntensity: 1.15,
  };

  // Spine Material (crisp albedo paired directly with real scanned Poly Haven grain normal/roughness/AO!)
  const spineMat = new THREE.MeshPhysicalMaterial({
    ...sharedBindingProps,
    map: spineMaps.albedo,
    roughnessMap: grainSet.rough,
    roughness: spec.bindingKind === 'cloth' ? 0.88 : spec.bindingKind === 'leather' ? 0.54 : 0.62,
    metalness: 0.06,
  });
  disposables.push(spineMat);

  // Back Cover Material (shared on front board while book is spine-out/flat for instant startup!)
  const backCoverMat = new THREE.MeshPhysicalMaterial({
    ...sharedBindingProps,
    color: new THREE.Color(item.color),
    roughnessMap: grainSet.rough,
    roughness: spec.bindingKind === 'cloth' ? 0.90 : 0.62,
    metalness: 0.0,
  });
  disposables.push(backCoverMat);

  if (coverMaps) {
    frontCoverMat = new THREE.MeshPhysicalMaterial({
      ...sharedBindingProps,
      map: coverMaps.albedo,
      bumpMap: coverMaps.bump,
      roughnessMap: coverMaps.roughness,
      metalnessMap: coverMaps.metalness,
      roughness: 1.0,
      metalness: 1.0,
    });
    disposables.push(frontCoverMat);
  }

  // PART 1: Rounded Spine with French Hinge Grooves
  const spineGeo = createRoundedSpineGeometry(spec.thickness, spec.height, spec.depth, spec.boardThick);
  disposables.push(spineGeo);
  const spineMesh = new THREE.Mesh(spineGeo, spineMat);
  spineMesh.castShadow = true;
  spineMesh.receiveShadow = true;
  spineMesh.userData = group.userData;
  group.add(spineMesh);

  // PART 2: Raised Spine Collar Bands (竹节脊) on antique leather volumes (hidden when laid flat so horizontal text is 100% pristine!)
  let bandMesh: THREE.Mesh | null = null;
  if (spec.raisedBands > 0) {
    const bandGeo = createRaisedBandsGeometry(
      spec.thickness,
      spec.height,
      spec.depth,
      spec.boardThick,
      spec.raisedBands,
      spec.bandHeight
    );
    disposables.push(bandGeo);
    const bandMat = new THREE.MeshPhysicalMaterial({
      ...sharedBindingProps,
      color: new THREE.Color(item.color).multiplyScalar(1.06),
      roughness: 0.44, // rubbed slightly shinier at the crest!
      metalness: 0.0,
      clearcoat: 0.22,
      clearcoatRoughness: 0.34,
    });
    disposables.push(bandMat);
    bandMesh = new THREE.Mesh(bandGeo, bandMat);
    bandMesh.castShadow = true;
    bandMesh.receiveShadow = true;
    bandMesh.visible = !initialFlat;
    bandMesh.userData = group.userData;
    group.add(bandMesh);
  }

  // PART 3: Beveled Front & Back Hardcover Boards (with authentic overhang)
  const boardGeo = createBeveledBoardGeometry(spec.boardThick, spec.height, spec.depth);
  disposables.push(boardGeo);

  const frontBoard = new THREE.Mesh(boardGeo, frontCoverMat ?? backCoverMat);
  // Front cover sits on +X face: looking at +X puts spine (+Z) on LEFT and fore-edge (-Z) on RIGHT!
  // Rotating Ry(-PI/2) faces the cover directly toward +Z viewer with zero texture mirroring.
  frontBoard.position.set(spec.thickness / 2 - spec.boardThick / 2, spec.height / 2, 0);
  frontBoard.castShadow = true;
  frontBoard.receiveShadow = true;
  frontBoard.userData = group.userData;
  group.add(frontBoard);

  const backBoard = new THREE.Mesh(boardGeo, backCoverMat);
  backBoard.position.set(-spec.thickness / 2 + spec.boardThick / 2, spec.height / 2, 0);
  backBoard.castShadow = true;
  backBoard.receiveShadow = true;
  backBoard.userData = group.userData;
  group.add(backBoard);

  // PART 4: Recessed Layered Paper Text Block (shared cached materials across all books!)
  const blockGeo = createTextBlockGeometry(spec);
  disposables.push(blockGeo);

  const pageSideMat = shared.pageSideMats.get(spec.edgeFinish)!;
  const pageTopMat = shared.pageTopMats.get(spec.edgeFinish)!;

  // BoxGeometry material order: +X, -X, +Y (top), -Y (bottom), +Z (spine), -Z (fore-edge)
  const blockMesh = new THREE.Mesh(blockGeo, [
    pageSideMat,
    pageSideMat,
    pageTopMat,
    pageSideMat,
    pageSideMat,
    spec.edgeFinish === 'gilt' ? pageTopMat : pageSideMat,
  ]);
  blockMesh.position.set(0, spec.height / 2, (spec.overhang - spec.boardThick * 0.5) * 0.5);
  blockMesh.castShadow = true;
  blockMesh.receiveShadow = true;
  blockMesh.userData = group.userData;
  group.add(blockMesh);

  // PART 5: Woven Headband & Tailband (cached per color pair — only 6 textures total!)
  const hbMat = getHeadbandMaterial(shared, spec.headbandPrimary, spec.headbandSecondary);
  const hbRadius = Math.min(0.0026, spec.thickness * 0.09);
  const hbGeo = new THREE.CylinderGeometry(hbRadius, hbRadius, Math.max(0.008, spec.thickness - spec.boardThick * 2.5), 10);
  hbGeo.rotateZ(Math.PI / 2);
  disposables.push(hbGeo);

  const headband = new THREE.Mesh(hbGeo, hbMat);
  headband.position.set(0, spec.height - spec.overhang - hbRadius * 0.35, spec.depth / 2 - spec.boardThick * 0.9);
  group.add(headband);

  const tailband = new THREE.Mesh(hbGeo, hbMat);
  tailband.position.set(0, spec.overhang + hbRadius * 0.35, spec.depth / 2 - spec.boardThick * 0.9);
  group.add(tailband);

  // PART 6: 3D Draped Satin Bookmark Ribbon (shared material)
  const ribbonGeo = createRibbonGeometry(spec);
  disposables.push(ribbonGeo);
  const ribbonMesh = new THREE.Mesh(ribbonGeo, shared.ribbonMat);
  ribbonMesh.visible = initialFavorited;
  ribbonMesh.castShadow = true;
  group.add(ribbonMesh);

  // Optional Mini Display Easel (shared walnut & brass materials; visible only when pose === 'face')
  const easelGroup = createMiniEasel(spec, shared);
  easelGroup.visible = isFaceOut;
  group.add(easelGroup);

  let isHeroCover = isFaceOut;
  const upgradeCoverToHero = () => {
    if (isHeroCover) return;
    isHeroCover = true;
    const oldMaps = coverMaps;
    coverMaps = generateCoverMaps(item, spec, pbr, lang, 'hero');
    if (!frontCoverMat) {
      frontCoverMat = new THREE.MeshPhysicalMaterial({
        ...sharedBindingProps,
        map: coverMaps.albedo,
        bumpMap: coverMaps.bump,
        roughnessMap: coverMaps.roughness,
        metalnessMap: coverMaps.metalness,
        roughness: 1.0,
        metalness: 1.0,
      });
      disposables.push(frontCoverMat);
      frontBoard.material = frontCoverMat;
    } else {
      frontCoverMat.map = coverMaps.albedo;
      frontCoverMat.bumpMap = coverMaps.bump ?? null;
      frontCoverMat.roughnessMap = coverMaps.roughness ?? null;
      frontCoverMat.metalnessMap = coverMaps.metalness ?? null;
      frontCoverMat.needsUpdate = true;
    }
    oldMaps?.dispose();
  };

  const setSpineOrientation = (isFlat: boolean) => {
    if (bandMesh) bandMesh.visible = !isFlat;
    if (isFlat === isCurrentFlat) return;
    isCurrentFlat = isFlat;
    const oldSpine = spineMaps;
    spineMaps = generateSpineMaps(item, spec, pbr, lang, isFlat);
    spineMat.map = spineMaps.albedo;
    spineMat.needsUpdate = true;
    oldSpine.dispose();
  };

  return {
    group,
    id: item.id,
    spec,
    ribbonMesh,
    easelGroup,
    coverMesh: frontBoard,
    getSpineTexture: () => spineMaps.albedo,
    setSpineOrientation,
    upgradeCoverToHero,
    setRibbonVisible: (v: boolean) => {
      ribbonMesh.visible = v;
    },
    setEaselVisible: (v: boolean) => {
      easelGroup.visible = v;
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
      spineMaps.dispose();
      coverMaps?.dispose();
    },
  };
}

/**
 * Builds a minimalist gallery 3D hardcover volume for a Composer (spine displays circular portrait
 * medallion + crisp composer name + birth year; thickness reflects curated score count).
 */
export function buildComposerBookAssembly(
  composer: ComposerProfile,
  spec: PhysicalBookSpec,
  pbr: PbrLibrary,
  lang: 0 | 1,
  initialFavorited = false
): BookAssembly {
  const group = new THREE.Group();
  group.name = `composer-${composer.id}`;
  group.userData = { bookId: composer.id, isComposer: true, isLesson: false, era: composer.era };

  const disposables: { dispose: () => void }[] = [];
  const shared = getSharedBookMaterials(pbr);
  const bindingSet = spec.bindingKind === 'cloth' ? pbr.cloth : pbr.leather;

  const spineMaps = generateComposerSpineMaps(composer, spec, pbr, lang);
  let coverMaps: BookPbrMaps | null = null;

  const isBaroque = composer.era === 2;
  const isMedievalOrRomantic = composer.era === 0 || composer.era === 4;
  const sharedBindingProps = {
    normalMap: bindingSet.nor,
    normalScale: new THREE.Vector2(spec.bindingKind === 'cloth' ? 0.52 : 0.44, spec.bindingKind === 'cloth' ? 0.52 : 0.44),
    aoMap: bindingSet.ao,
    aoMapIntensity: 0.40,
    clearcoat: isBaroque ? 0.24 : isMedievalOrRomantic ? 0.16 : spec.bindingKind === 'leather' ? 0.14 : 0.03,
    clearcoatRoughness: isBaroque ? 0.30 : 0.38,
    sheen: spec.bindingKind === 'cloth' ? 0.16 : 0.06,
    sheenRoughness: 0.72,
    sheenColor: new THREE.Color('#c8a258'),
    envMapIntensity: 1.05,
  };

  const spineMat = new THREE.MeshPhysicalMaterial({
    ...sharedBindingProps,
    map: spineMaps.albedo,
    metalnessMap: spineMaps.metalness ?? null,
    roughnessMap: bindingSet.rough,
    roughness: spec.bindingKind === 'cloth' ? 0.84 : isBaroque ? 0.50 : 0.56,
    metalness: spineMaps.metalness ? 0.86 : 0.04,
  });
  disposables.push(spineMat);

  const backCoverMat = new THREE.MeshPhysicalMaterial({
    ...sharedBindingProps,
    color: new THREE.Color(composer.spineColor),
    roughnessMap: bindingSet.rough,
    roughness: spec.bindingKind === 'cloth' ? 0.88 : 0.60,
    metalness: 0.02,
  });
  disposables.push(backCoverMat);

  // Rounded Spine
  const spineGeo = createRoundedSpineGeometry(spec.thickness, spec.height, spec.depth, spec.boardThick);
  disposables.push(spineGeo);
  const spineMesh = new THREE.Mesh(spineGeo, spineMat);
  spineMesh.castShadow = true;
  spineMesh.receiveShadow = true;
  spineMesh.userData = group.userData;
  group.add(spineMesh);

  // Subtle collar bands on thicker master volumes
  if (spec.raisedBands > 0) {
    const bandGeo = createRaisedBandsGeometry(
      spec.thickness,
      spec.height,
      spec.depth,
      spec.boardThick,
      spec.raisedBands,
      spec.bandHeight
    );
    disposables.push(bandGeo);
    const bandMat = new THREE.MeshPhysicalMaterial({
      ...sharedBindingProps,
      color: new THREE.Color(composer.spineColor).multiplyScalar(1.04),
      roughness: 0.48,
      metalness: 0.02,
    });
    disposables.push(bandMat);
    const bandMesh = new THREE.Mesh(bandGeo, bandMat);
    bandMesh.castShadow = true;
    bandMesh.receiveShadow = true;
    bandMesh.userData = group.userData;
    group.add(bandMesh);
  }

  // Beveled Front & Back Boards
  const boardGeo = createBeveledBoardGeometry(spec.boardThick, spec.height, spec.depth);
  disposables.push(boardGeo);

  const frontBoard = new THREE.Mesh(boardGeo, backCoverMat);
  frontBoard.position.set(spec.thickness / 2 - spec.boardThick / 2, spec.height / 2, 0);
  frontBoard.castShadow = true;
  frontBoard.receiveShadow = true;
  frontBoard.userData = group.userData;
  group.add(frontBoard);

  const backBoard = new THREE.Mesh(boardGeo, backCoverMat);
  backBoard.position.set(-spec.thickness / 2 + spec.boardThick / 2, spec.height / 2, 0);
  backBoard.castShadow = true;
  backBoard.receiveShadow = true;
  backBoard.userData = group.userData;
  group.add(backBoard);

  // Recessed Layered Paper Text Block
  const blockGeo = createTextBlockGeometry(spec);
  disposables.push(blockGeo);
  const pageSideMat = shared.pageSideMats.get(spec.edgeFinish)!;
  const pageTopMat = shared.pageTopMats.get(spec.edgeFinish)!;
  const blockMesh = new THREE.Mesh(blockGeo, [
    pageSideMat,
    pageSideMat,
    pageTopMat,
    pageSideMat,
    pageSideMat,
    spec.edgeFinish === 'gilt' ? pageTopMat : pageSideMat,
  ]);
  blockMesh.position.set(0, spec.height / 2, (spec.overhang - spec.boardThick * 0.5) * 0.5);
  blockMesh.castShadow = true;
  blockMesh.receiveShadow = true;
  blockMesh.userData = group.userData;
  group.add(blockMesh);

  // Woven Headband & Tailband
  const hbMat = getHeadbandMaterial(shared, spec.headbandPrimary, spec.headbandSecondary);
  const hbRadius = Math.min(0.0024, spec.thickness * 0.08);
  const hbGeo = new THREE.CylinderGeometry(hbRadius, hbRadius, Math.max(0.008, spec.thickness - spec.boardThick * 2.5), 10);
  hbGeo.rotateZ(Math.PI / 2);
  disposables.push(hbGeo);

  const headband = new THREE.Mesh(hbGeo, hbMat);
  headband.position.set(0, spec.height - spec.overhang - hbRadius * 0.35, spec.depth / 2 - spec.boardThick * 0.9);
  group.add(headband);

  const tailband = new THREE.Mesh(hbGeo, hbMat);
  tailband.position.set(0, spec.overhang + hbRadius * 0.35, spec.depth / 2 - spec.boardThick * 0.9);
  group.add(tailband);

  // Satin Ribbon Bookmark
  const ribbonGeo = createRibbonGeometry(spec);
  disposables.push(ribbonGeo);
  const ribbonMesh = new THREE.Mesh(ribbonGeo, shared.ribbonMat);
  ribbonMesh.visible = initialFavorited;
  ribbonMesh.castShadow = true;
  group.add(ribbonMesh);

  const easelGroup = new THREE.Group();
  easelGroup.visible = false;

  let isHeroCover = false;
  const upgradeCoverToHero = () => {
    if (isHeroCover) return;
    isHeroCover = true;
    coverMaps = generateComposerCoverMaps(composer, spec, pbr, lang);
    const frontCoverMat = new THREE.MeshPhysicalMaterial({
      ...sharedBindingProps,
      map: coverMaps.albedo,
      bumpMap: coverMaps.bump,
      bumpScale: 0.0005,
      roughnessMap: coverMaps.roughness,
      metalnessMap: coverMaps.metalness,
      roughness: 1.0,
      metalness: 1.0,
    });
    disposables.push(frontCoverMat);
    frontBoard.material = frontCoverMat;
  };

  return {
    group,
    id: composer.id,
    spec,
    ribbonMesh,
    easelGroup,
    coverMesh: frontBoard,
    getSpineTexture: () => spineMaps.albedo,
    setSpineOrientation: () => {},
    upgradeCoverToHero,
    setRibbonVisible: (v: boolean) => {
      ribbonMesh.visible = v;
    },
    setEaselVisible: () => {},
    dispose: () => {
      for (const d of disposables) d.dispose();
      spineMaps.dispose();
      coverMaps?.dispose();
    },
  };
}
