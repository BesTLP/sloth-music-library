import * as THREE from 'three';

export interface DustMotesSystem {
  points: THREE.Points;
  update: (timeSec: number) => void;
  setVisible: (v: boolean) => void;
  dispose: () => void;
}

/**
 * Creates subtle golden sunlit dust motes drifting lazily through the diagonal window shafts
 * in front of the walnut bookcase — classic quiet sunlit museum library atmosphere.
 */
export function createDustMotes(count = 140): DustMotesSystem {
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    // Concentrated along the diagonal golden afternoon window light corridor
    const t = Math.random();
    positions[i * 3] = (Math.random() - 0.5) * 3.1;
    positions[i * 3 + 1] = (Math.random() - 0.5) * 1.55;
    positions[i * 3 + 2] = 0.22 + t * 0.85;

    seeds[i * 3] = Math.random() * Math.PI * 2;
    seeds[i * 3 + 1] = 0.6 + Math.random() * 1.4; // size scale
    seeds[i * 3 + 2] = 0.12 + Math.random() * 0.24; // speed
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aSeed;
      uniform float uTime;
      uniform float uPixelRatio;
      varying float vAlpha;

      void main() {
        vec3 p = position;
        float phase = aSeed.x + uTime * aSeed.z;
        p.x += sin(phase * 0.8 + p.y * 2.1) * 0.045;
        p.y += cos(phase * 0.55 + p.x * 1.7) * 0.035;
        p.z += sin(phase * 0.45) * 0.025;

        // Emphasize motes caught inside the upper-left-to-lower-right afternoon sunbeam!
        float beamDist = abs((p.x + 0.25) * 0.58 + (p.y - 0.12) * 0.81);
        float inBeam = smoothstep(1.05, 0.15, beamDist);
        float twinkle = 0.55 + 0.45 * sin(uTime * 1.3 + aSeed.x * 3.0);
        vAlpha = inBeam * twinkle * 0.16;

        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = aSeed.y * uPixelRatio * (4.6 / max(0.8, -mvPosition.z));
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        float glow = smoothstep(0.5, 0.05, d);
        gl_FragColor = vec4(0.95, 0.82, 0.52, glow * glow * vAlpha);
      }
    `,
  });

  const points = new THREE.Points(geo, mat);
  points.name = 'sunlit-dust-motes';
  points.frustumCulled = false;

  return {
    points,
    update: (timeSec: number) => {
      mat.uniforms.uTime.value = timeSec;
    },
    setVisible: (v: boolean) => {
      points.visible = v;
    },
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}
