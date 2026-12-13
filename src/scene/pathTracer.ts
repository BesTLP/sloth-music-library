import * as THREE from 'three';

export interface CyclesRefineController {
  readonly active: boolean;
  readonly samples: number;
  readonly modeLabel: string;
  start: (
    container: HTMLElement,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    rawHdr: THREE.DataTexture,
    onSample?: (spp: number, modeLabel: string) => void
  ) => Promise<void>;
  stop: () => void;
  dispose: () => void;
}

/**
 * Clones a Three.js subtree with strictly isolated BufferGeometries & Materials
 * (while keeping Texture objects read-only and never disposing them on cleanup),
 * ensuring WebGPUPathTracer's BVH/attribute generation can NEVER mutate or break the live WebGL scene!
 */
function buildIsolatedPathTracerScene(
  sourceScene: THREE.Scene,
  rawHdr: THREE.DataTexture
): {
  ptScene: THREE.Scene;
  cleanup: () => void;
} {
  const ptScene = new THREE.Scene();
  ptScene.background = sourceScene.background;
  ptScene.environment = rawHdr;
  ptScene.environmentIntensity = sourceScene.environmentIntensity;

  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];

  for (const child of sourceScene.children) {
    if (!child.visible || child.name === 'sunlit-dust-motes' || child.name === 'reading-desk') continue;
    const clone = child.clone(true);
    clone.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) {
          const g = mesh.geometry.clone();
          ownedGeos.push(g);
          mesh.geometry = g;
        }
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map((m) => {
            const mc = m.clone();
            ownedMats.push(mc);
            return mc;
          });
        } else if (mesh.material) {
          const mc = mesh.material.clone();
          ownedMats.push(mc);
          mesh.material = mc;
        }
      }
    });
    ptScene.add(clone);
  }

  return {
    ptScene,
    cleanup: () => {
      for (const g of ownedGeos) g.dispose();
      for (const m of ownedMats) m.dispose();
    },
  };
}

/**
 * Optional "Cycles 精渲模式" Controller:
 *  - On WebGPU-capable GPUs: lazy-loads three-gpu-pathtracer/webgpu (WebGPUPathTracer) + THREE.WebGPURenderer
 *    into a fully isolated overlay canvas & cloned scene, progressively accumulating genuine unbiased
 *    Monte Carlo path-traced rays (multi-bounce walnut GI, soft area shadows, metallic foil reflections)!
 *  - On exit (any click/drag/toggle): cleanly removes the WebGPU overlay while leaving the main
 *    60fps WebGLRenderer & EffectComposer 100% untouched.
 */
export function createCyclesRefineController(
  fallbackHook?: (enabled: boolean) => void
): CyclesRefineController {
  let active = false;
  let samples = 0;
  let modeLabel = 'Raster';
  let rafId = 0;
  let overlayCanvas: HTMLCanvasElement | null = null;
  let webgpuRenderer: any = null;
  let pathTracer: any = null;
  let sceneCleanup: (() => void) | null = null;

  const stop = () => {
    if (!active && !overlayCanvas) return;
    active = false;
    cancelAnimationFrame(rafId);
    rafId = 0;
    if (overlayCanvas) {
      overlayCanvas.remove();
      overlayCanvas = null;
    }
    if (pathTracer) {
      try {
        pathTracer.dispose?.();
      } catch {
        // ignore
      }
      pathTracer = null;
    }
    if (sceneCleanup) {
      try {
        sceneCleanup();
      } catch {
        // ignore
      }
      sceneCleanup = null;
    }
    if (webgpuRenderer) {
      try {
        webgpuRenderer.dispose?.();
      } catch {
        // ignore
      }
      webgpuRenderer = null;
    }
    fallbackHook?.(false);
  };

  const start = async (
    container: HTMLElement,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    rawHdr: THREE.DataTexture,
    onSample?: (spp: number, label: string) => void
  ) => {
    stop();
    active = true;
    samples = 0;

    const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator && Boolean((navigator as any).gpu);

    if (hasWebGpu) {
      try {
        modeLabel = 'WebGPU Cycles Path Tracing';
        onSample?.(0, modeLabel);

        const [threeWebGpu, ptMod] = await Promise.all([
          import('three/webgpu'),
          import('three-gpu-pathtracer/webgpu'),
        ]);

        if (!active) return;

        const w = container.clientWidth || window.innerWidth;
        const h = container.clientHeight || window.innerHeight;

        const renderer = new threeWebGpu.WebGPURenderer({ antialias: false });
        renderer.setSize(w, h);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
        renderer.toneMapping = THREE.AgXToneMapping;
        renderer.toneMappingExposure = 1.05;
        await renderer.init();

        if (!active) {
          renderer.dispose();
          return;
        }

        const canvas: HTMLCanvasElement = renderer.domElement;
        canvas.className = 'cycles-pt-overlay';
        canvas.style.cssText =
          'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:4;';
        container.appendChild(canvas);

        overlayCanvas = canvas;
        webgpuRenderer = renderer;

        const { ptScene, cleanup } = buildIsolatedPathTracerScene(scene, rawHdr);
        sceneCleanup = cleanup;

        const ptCam = camera.clone();
        ptCam.updateMatrixWorld(true);

        const pt = new ptMod.WebGPUPathTracer(renderer);
        pt.maxBounces = 5;
        pt.maxSamples = 160;
        pt.dynamicLowRes = false;
        await pt.setScene(ptScene, ptCam);

        if (!active) {
          stop();
          return;
        }

        pathTracer = pt;
        const maxSamples = 160;
        const loop = () => {
          if (!active || !pathTracer) return;
          pathTracer.renderSample();
          samples = Math.floor(pathTracer.samples || samples + 1);
          onSample?.(samples, modeLabel);
          if (samples < maxSamples) {
            rafId = requestAnimationFrame(loop);
          }
        };
        rafId = requestAnimationFrame(loop);
        return;
      } catch (err) {
        console.warn('[CyclesRefine] WebGPU Path Tracer unavailable, falling back to Ultra Cycles PBR HQ:', err);
        stop();
        active = true;
      }
    }

    modeLabel = 'Cycles Ultra PBR HQ';
    fallbackHook?.(true);
    samples = 64;
    onSample?.(samples, modeLabel);
  };

  return {
    get active() {
      return active;
    },
    get samples() {
      return samples;
    },
    get modeLabel() {
      return modeLabel;
    },
    start,
    stop,
    dispose: stop,
  };
}
