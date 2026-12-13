import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import type { PbrLibrary } from '../materials/pbrLibrary';
import type { QualityPreset } from '../types';

export interface LibraryLighting {
  shelfSun: THREE.DirectionalLight;
  goboGroup: THREE.Group;
  setQuality: (preset: QualityPreset) => void;
  dispose: () => void;
}

/**
 * Invisible-to-camera 3D window mullion gobo positioned far behind the camera along the golden
 * afternoon sun ray, casting warm diagonal window sunlight across the upper-left & middle bays
 * just like the original studio aesthetic — with true 3D soft shadow depth!
 */
function createWindowMullionGobo(sunPos: THREE.Vector3, targetPos: THREE.Vector3): THREE.Group {
  const gobo = new THREE.Group();
  gobo.name = 'window-mullion-gobo';

  const dir = sunPos.clone().sub(targetPos).normalize();
  const goboPos = targetPos.clone().addScaledVector(dir, 5.2);
  gobo.position.copy(goboPos);
  gobo.lookAt(targetPos);

  const invisibleCasterMat = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
  });
  const shadowDepthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
  });

  const openW = 4.2;
  const openH = 2.6;
  const barT = 0.048;
  const depth = 0.04;

  const addBar = (w: number, h: number, x: number, y: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, depth), invisibleCasterMat);
    mesh.customDepthMaterial = shadowDepthMat;
    mesh.position.set(x, y, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    gobo.add(mesh);
  };

  // Gentle French window mullions (keeps the entire shelf luminous & legible while adding poetic diagonal shafts!)
  addBar(barT, openH, -0.78, 0);
  addBar(barT, openH, 0.55, 0);
  addBar(openW, barT, 0, 0.42);
  addBar(openW, barT * 0.85, 0, -0.52);

  return gobo;
}

export function createLibraryLighting(
  scene: THREE.Scene,
  pbr: PbrLibrary
): LibraryLighting {
  RectAreaLightUniformsLib.init();

  // Balanced warm interior HDRI -> vibrant jewel-toned book covers, crisp gold foil, rich walnut sheen
  scene.environment = pbr.envMap;
  scene.environmentIntensity = 0.60;
  scene.background = new THREE.Color('#190c06');

  // Warm natural library ambient fill (keeps all 96 book titles vibrant & legible while preserving deep shadows!)
  const hemi = new THREE.HemisphereLight('#fff2da', '#3c1d0c', 0.36);
  scene.add(hemi);

  // 1. Primary Afternoon Golden Window Sunlight (raking from upper-left-front across the deep wooden wall!)
  const shelfSun = new THREE.DirectionalLight('#ffdfa8', 3.75);
  shelfSun.position.set(-3.8, 3.2, 4.4);
  shelfSun.target.position.set(0.05, -0.05, -0.05);
  shelfSun.castShadow = true;
  shelfSun.shadow.mapSize.set(4096, 4096);
  shelfSun.shadow.camera.left = -2.25;
  shelfSun.shadow.camera.right = 2.25;
  shelfSun.shadow.camera.top = 1.45;
  shelfSun.shadow.camera.bottom = -1.45;
  shelfSun.shadow.camera.near = 0.5;
  shelfSun.shadow.camera.far = 14.0;
  shelfSun.shadow.bias = -0.00024;
  shelfSun.shadow.normalBias = 0.0038;
  shelfSun.shadow.radius = 4.4;
  scene.add(shelfSun);
  scene.add(shelfSun.target);

  const goboGroup = createWindowMullionGobo(shelfSun.position, shelfSun.target.position);
  scene.add(goboGroup);

  // 2. Warm Wood Room Bounce (soft elongated specular gleam along curved book spines & brass plaques)
  const warmBounce = new THREE.RectAreaLight('#ffc77d', 0.95, 3.8, 1.9);
  warmBounce.position.set(1.65, -0.4, 2.35);
  warmBounce.lookAt(-0.1, 0, 0);
  scene.add(warmBounce);

  // Gentle overhead gallery warm light grazing the walnut shelf lips, gilt top edges & brass era plaques
  const topGalleryWash = new THREE.RectAreaLight('#ffe0a8', 0.68, 3.2, 0.42);
  topGalleryWash.position.set(-0.1, 1.38, 1.15);
  topGalleryWash.lookAt(0, -0.1, -0.05);
  scene.add(topGalleryWash);

  // Soft poetic diagonal golden spotlight accent over the upper-left Medieval / Baroque bays
  const sunbeamSpot = new THREE.SpotLight('#ffd282', 4.5, 6.5, Math.PI * 0.24, 0.85, 1.4);
  sunbeamSpot.position.set(-1.65, 1.25, 1.85);
  sunbeamSpot.target.position.set(-0.35, 0.15, -0.05);
  scene.add(sunbeamSpot);
  scene.add(sunbeamSpot.target);

  const setQuality = (preset: QualityPreset) => {
    const size = preset === 'ultra' ? 4096 : preset === 'high' ? 2048 : 1024;
    if (shelfSun.shadow.mapSize.width !== size) {
      shelfSun.shadow.mapSize.set(size, size);
      shelfSun.shadow.map?.dispose();
      shelfSun.shadow.map = null;
    }
  };

  return {
    shelfSun,
    goboGroup,
    setQuality,
    dispose: () => {
      shelfSun.shadow.map?.dispose();
    },
  };
}
