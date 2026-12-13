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

  // Crisp neutral gallery HDRI speculars (restrained intensity so zero yellow tint bleeds onto neutral covers!)
  scene.environment = pbr.envMap;
  scene.environmentIntensity = 0.28;
  scene.background = new THREE.Color('#101114');

  // Pure neutral architectural museum ambient fill
  const hemi = new THREE.HemisphereLight('#f5f7fb', '#21242b', 0.68);
  scene.add(hemi);

  // 1. Primary Neutral Gallery Daylight (matches ConicalBookReader daylight temperature 1:1 -> zero spine/cover shift!)
  const shelfSun = new THREE.DirectionalLight('#fcfbf9', 2.55);
  shelfSun.position.set(-3.4, 3.2, 4.4);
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

  // 2. Soft Neutral Studio Softbox Fill (elongated silky specular gleam along curved spines)
  const warmBounce = new THREE.RectAreaLight('#edf1f7', 0.78, 3.8, 1.9);
  warmBounce.position.set(1.65, -0.35, 2.35);
  warmBounce.lookAt(-0.1, 0, 0);
  scene.add(warmBounce);

  // Clean overhead gallery skylight grazing top page edges & raised spine bands
  const topGalleryWash = new THREE.RectAreaLight('#f7f8fa', 0.54, 3.2, 0.42);
  topGalleryWash.position.set(-0.1, 1.38, 1.15);
  topGalleryWash.lookAt(0, -0.1, -0.05);
  scene.add(topGalleryWash);

  // Subtle neutral white gallery accent spotlight
  const sunbeamSpot = new THREE.SpotLight('#ffffff', 1.85, 6.5, Math.PI * 0.28, 0.90, 1.4);
  sunbeamSpot.position.set(-1.55, 1.35, 1.95);
  sunbeamSpot.target.position.set(-0.15, 0.14, -0.05);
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
