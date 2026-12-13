import * as THREE from 'three';
import {
  BloomEffect,
  EffectComposer,
  EffectPass,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing';
// @ts-expect-error n8ao distributes ESM JS without .d.ts declarations
import { N8AOPostPass } from 'n8ao';
import type { QualityPreset } from '../types';

export interface PostPipeline {
  composer: EffectComposer;
  n8aoPass: any;
  setSize: (w: number, h: number) => void;
  setQuality: (preset: QualityPreset) => void;
  render: (dt?: number) => void;
  dispose: () => void;
}

/**
 * Rich, Vivid, NaN-Free Filmic Post-Processing Pipeline:
 *   16-bit HalfFloat HDR Buffer
 *   -> N8AO (Warm Dark Walnut Crevice Contact Occlusion)
 *   -> Selective HDR Bloom (only glinting gold foil & brass highlights)
 *   -> ACES Filmic Tone Mapping (vibrant saturated museum colors, anchored warm blacks, zero gray washout!)
 *   -> Subtle Lens Vignette + SMAA High
 */
export function createPostPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  initialQuality: QualityPreset = 'high'
): PostPipeline {
  renderer.toneMapping = THREE.NoToneMapping;

  const composer = new EffectComposer(renderer, {
    frameBufferType: THREE.HalfFloatType,
    multisampling: 0,
  });

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const n8aoPass = new N8AOPostPass(scene, camera, width, height);
  // Rich warm walnut crevice occlusion (sharpens every book gap, raised spine band & shelf contact line!)
  n8aoPass.configuration.color = new THREE.Color('#180a03');
  n8aoPass.configuration.aoRadius = 0.095;
  n8aoPass.configuration.distanceFalloff = 1.15;
  n8aoPass.configuration.intensity = 2.15;
  n8aoPass.configuration.denoiseRadius = 10;
  n8aoPass.configuration.denoiseSamples = 6;
  n8aoPass.configuration.gammaCorrection = false;
  composer.addPass(n8aoPass);

  const bloomEffect = new BloomEffect({
    mipmapBlur: true,
    luminanceThreshold: 1.22,
    luminanceSmoothing: 0.28,
    intensity: 0.22,
  });

  const toneMappingEffect = new ToneMappingEffect({
    mode: ToneMappingMode.ACES_FILMIC,
  });

  const vignetteEffect = new VignetteEffect({
    eskil: false,
    offset: 0.28,
    darkness: 0.34,
  });

  const smaaEffect = new SMAAEffect({
    preset: SMAAPreset.HIGH,
  });

  const effectPass = new EffectPass(
    camera,
    bloomEffect,
    toneMappingEffect,
    vignetteEffect,
    smaaEffect
  );
  composer.addPass(effectPass);

  const setQuality = (preset: QualityPreset) => {
    if (preset === 'ultra') {
      n8aoPass.configuration.halfRes = false;
      n8aoPass.configuration.aoSamples = 24;
      n8aoPass.configuration.denoiseSamples = 8;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    } else if (preset === 'high') {
      n8aoPass.configuration.halfRes = false;
      n8aoPass.configuration.aoSamples = 16;
      n8aoPass.configuration.denoiseSamples = 6;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    } else {
      n8aoPass.configuration.halfRes = true;
      n8aoPass.configuration.aoSamples = 10;
      n8aoPass.configuration.denoiseSamples = 4;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    }
    composer.setSize(window.innerWidth, window.innerHeight);
  };

  setQuality(initialQuality);

  return {
    composer,
    n8aoPass,
    setSize: (w: number, h: number) => {
      composer.setSize(w, h);
    },
    setQuality,
    render: (dt?: number) => {
      composer.render(dt);
    },
    dispose: () => {
      composer.dispose();
    },
  };
}
