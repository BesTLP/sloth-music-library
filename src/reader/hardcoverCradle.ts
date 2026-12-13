import * as THREE from 'three';
import type { BookRecord, LessonRecord, PhysicalBookSpec } from '../types';
import type { PbrLibrary } from '../materials/pbrLibrary';
import { PAGE_ASPECT } from './pageCanvasRenderer';

export interface HardcoverCradle {
  group: THREE.Group;
  updateProgress: (currentPage: number, pageCount: number, layout: 'spread' | 'single') => void;
  setRibbonVisible: (visible: boolean) => void;
  dispose: () => void;
}

/**
 * Builds the 3D Hardcover Book Cradle lying directly beneath `LeafThroughObject` on the walnut reading desk:
 *  - Left & Right overhanging cloth/leather hardcover boards with real 5mm overhang (飘口)
 *  - Curved leather spine trough under the center gutter
 *  - Dynamic Left & Right layered paper-stack blocks (with micro-grooved paper-edge / gilt-edge PBR maps!)
 *    whose height organically thickens on the left and thins on the right as the reader turns pages!
 *  - Subtle draped crimson satin ribbon peeking out the bottom gutter when bookmarked
 */
export function createHardcoverCradle(
  item: BookRecord | LessonRecord,
  spec: PhysicalBookSpec,
  pbr: PbrLibrary,
  pageWorldWidth: number,
  initialFavorited: boolean
): HardcoverCradle {
  const group = new THREE.Group();
  group.name = 'hardcover-cradle';

  const disposables: { dispose: () => void }[] = [];
  const pageH = pageWorldWidth * PAGE_ASPECT;
  const overhang = 0.0085;
  const boardW = pageWorldWidth + overhang;
  const boardH = pageH + overhang * 2;
  const boardT = 0.0052;
  // Strictly capped so highest paper-stack top (0.004 + 0.0052 + 0.0118 = 0.0210)
  // ALWAYS remains cleanly below LeafThroughObject's z=0 resting sheet plane (y = 0.0235) — ZERO poking through!
  const maxStackH = Math.min(0.0118, Math.max(0.0072, spec.thickness * 0.24));

  const grainSet = spec.bindingKind === 'leather' || spec.bindingKind === 'quarter' ? pbr.leather : pbr.cloth;
  const coverMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(item.color),
    normalMap: grainSet.nor,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: grainSet.rough,
    roughness: spec.bindingKind === 'cloth' ? 0.88 : 0.56,
    metalness: 0.0,
    sheen: spec.bindingKind === 'cloth' ? 0.42 : 0.08,
    clearcoat: spec.bindingKind === 'leather' ? 0.14 : 0.0,
  });

  // Warm archival paper-stack block material (micro-grooved layered sheets / gilt finish!)
  const edgeMaps = pbr.paperEdges[spec.edgeFinish];
  const stackSideMat = new THREE.MeshPhysicalMaterial({
    map: edgeMaps.albedo,
    normalMap: edgeMaps.normal,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: edgeMaps.roughness,
    roughness: spec.edgeFinish === 'gilt' ? 0.34 : 0.90,
    metalness: spec.edgeFinish === 'gilt' ? 0.78 : 0.0,
  });
  const stackTopMat = new THREE.MeshStandardMaterial({
    color: '#f2ead7',
    roughness: 0.92,
    metalness: 0.0,
  });

  disposables.push(coverMat, stackSideMat, stackTopMat);

  // Left & Right Hardcover Boards resting directly on the desk leather blotter (y = 0.004)
  const boardGeo = new THREE.BoxGeometry(boardW, boardT, boardH);
  disposables.push(boardGeo);

  const leftBoard = new THREE.Mesh(boardGeo, coverMat);
  leftBoard.position.set(-boardW / 2 - 0.003, boardT / 2 + 0.004, 0);
  leftBoard.castShadow = true;
  leftBoard.receiveShadow = true;
  group.add(leftBoard);

  const rightBoard = new THREE.Mesh(boardGeo, coverMat);
  rightBoard.position.set(boardW / 2 + 0.003, boardT / 2 + 0.004, 0);
  rightBoard.castShadow = true;
  rightBoard.receiveShadow = true;
  group.add(rightBoard);

  // Center curved cloth/leather spine bridge under the gutter
  const spineGeo = new THREE.CylinderGeometry(0.011, 0.011, boardH, 12, 1, false, Math.PI, Math.PI);
  spineGeo.rotateX(Math.PI / 2);
  disposables.push(spineGeo);
  const spineBridge = new THREE.Mesh(spineGeo, coverMat);
  spineBridge.position.set(0, boardT + 0.004, 0);
  spineBridge.scale.set(1.2, 0.45, 1);
  spineBridge.castShadow = true;
  spineBridge.receiveShadow = true;
  group.add(spineBridge);

  // Left & Right Dynamic Layered Paper Stacks sitting cleanly inside the overhanging boards
  const stackGeo = new THREE.BoxGeometry(pageWorldWidth - 0.001, 1, pageH - 0.001);
  disposables.push(stackGeo);
  const stackMats = [
    stackSideMat,
    stackSideMat,
    stackTopMat,
    stackTopMat,
    stackSideMat,
    stackSideMat,
  ];

  const leftStack = new THREE.Mesh(stackGeo, stackMats);
  leftStack.position.set(-pageWorldWidth / 2 - 0.001, boardT + 0.004, 0);
  leftStack.castShadow = true;
  leftStack.receiveShadow = true;
  group.add(leftStack);

  const rightStack = new THREE.Mesh(stackGeo, stackMats);
  rightStack.position.set(pageWorldWidth / 2 + 0.001, boardT + 0.004, 0);
  rightStack.castShadow = true;
  rightStack.receiveShadow = true;
  group.add(rightStack);

  // Draped crimson silk bookmark ribbon extending past the lower spine edge
  const ribCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, boardT + 0.009, pageH * 0.42),
    new THREE.Vector3(0.004, boardT + 0.005, pageH * 0.54),
    new THREE.Vector3(-0.006, 0.0055, pageH * 0.65),
  ]);
  const ribGeo = new THREE.TubeGeometry(ribCurve, 14, 0.0038, 6, false);
  ribGeo.scale(1.6, 0.25, 1);
  const ribMat = new THREE.MeshPhysicalMaterial({
    color: '#8f221b',
    roughness: 0.34,
    sheen: 0.72,
    sheenColor: new THREE.Color('#df6858'),
  });
  disposables.push(ribGeo, ribMat);
  const ribbonMesh = new THREE.Mesh(ribGeo, ribMat);
  ribbonMesh.visible = initialFavorited;
  ribbonMesh.castShadow = true;
  group.add(ribbonMesh);

  const updateProgress = (currentPage: number, pageCount: number, layout: 'spread' | 'single') => {
    const baseY = boardT + 0.004;
    if (layout === 'single') {
      leftBoard.visible = false;
      leftStack.visible = false;
      spineBridge.visible = false;
      rightBoard.visible = true;
      rightBoard.position.x = 0;
      rightStack.visible = true;
      rightStack.position.x = 0;
      rightStack.scale.y = maxStackH * 0.7;
      rightStack.position.y = baseY + (maxStackH * 0.7) / 2;
      return;
    }

    const isFrontClosed = currentPage === 0;
    const isBackClosed = currentPage >= pageCount - 1;

    leftBoard.position.x = -boardW / 2 - 0.002;
    rightBoard.position.x = boardW / 2 + 0.002;
    leftBoard.visible = !isFrontClosed;
    rightBoard.visible = !isBackClosed;
    spineBridge.visible = !isFrontClosed && !isBackClosed;

    const progress = pageCount > 1 ? Math.max(0, Math.min(1, currentPage / (pageCount - 1))) : 0.5;
    const leftH = isFrontClosed ? 0.0005 : Math.max(0.0035, maxStackH * progress);
    const rightH = isBackClosed ? 0.0005 : Math.max(0.0035, maxStackH * (1 - progress));

    leftStack.visible = !isFrontClosed;
    leftStack.scale.y = leftH;
    leftStack.position.y = baseY + leftH / 2;

    rightStack.visible = !isBackClosed;
    rightStack.scale.y = rightH;
    rightStack.position.y = baseY + rightH / 2;
  };

  updateProgress(1, 6, 'spread');

  return {
    group,
    updateProgress,
    setRibbonVisible: (v: boolean) => {
      ribbonMesh.visible = v;
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
