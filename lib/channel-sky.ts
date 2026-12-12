import * as THREE from 'three';
import { assetUrl } from './asset-url';

/**
 * Keep the procedural sky for the environment bake and as an offline fallback.
 * On load, switch the visible dome to a single panorama in the same draw.
 * The view rotation alone drives the projection, so flying never brings the
 * horizon closer, and the reflection camera sees the same banks of cloud.
 */
export function loadChannelSky(
  material: THREE.ShaderMaterial,
  lowHorizon: boolean,
) {
  let disposed = false;
  const sky = new THREE.TextureLoader().load(
    assetUrl('/textures/channel.webp'),
    (map) => {
      if (disposed) return;
      material.uniforms.channel = { value: map };
      material.uniforms.altitudeScale = { value: lowHorizon ? 2.8 : 1.23 };
      material.vertexShader = /* glsl */ `
        varying vec3 ray;
        void main() {
          ray = position;
          vec4 screen = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
          gl_Position = screen.xyww;
        }
      `;
      material.fragmentShader = /* glsl */ `
        uniform sampler2D channel;
        uniform float time;
        uniform float altitudeScale;
        varying vec3 ray;
        void main() {
          vec3 dir = normalize(ray);
          // Overlap the two edges of the panorama behind the starting view.
          float u = fract(atan(dir.x,-dir.z) * 0.15915494 + .35 + .004 * sin(time * .043));
          float v = clamp(dir.y * altitudeScale,0.,1.);
          vec3 sky = texture2D(channel,vec2(u*.92,v)).rgb;
          if (u < .087) {
            vec3 seam = texture2D(channel,vec2(.92+u*.92,v)).rgb;
            sky = mix(seam,sky,smoothstep(0.,.087,u));
          }
          // Add headroom to the bright linings before ACES compresses them.
          sky *= .83 + .92 * smoothstep(.52,1.,sky.r);
          sky = mix(vec3(.66,.59,.49),sky,smoothstep(-.015,.09,v));
          sky = mix(sky,vec3(.048,.122,.21),smoothstep(.78,1.,v));
          #ifndef TONE_MAPPING
            // The desktop HDR pass blooms highlights over 1.1. Leave the
            // broad cloud banks below it so the skyline stays legible.
            sky /= max(1., dot(sky,vec3(.213,.715,.072)) / 1.04);
          #endif
          gl_FragColor = vec4(sky,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `;
      material.needsUpdate = true;
    },
  );
  sky.colorSpace = THREE.SRGBColorSpace;
  material.addEventListener('dispose', () => {
    disposed = true;
    sky.dispose();
  });
}
