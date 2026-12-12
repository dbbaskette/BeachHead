import * as THREE from 'three';
import { surfaceTexture } from './surface-texture';
import { BillboardPool } from './vfx';

// A small, repeatable noise tile. Hardware interpolation and mipmaps keep
// distant blasts from sparkling without evaluating noise loops per fragment.
function turbulence() {
  const size = 128,
    pixels = new Uint8Array(size * size * 4);
  let seed = 619;
  for (let i = 0; i < pixels.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pixels[i] = seed >>> 24;
  }
  return surfaceTexture(pixels, size);
}

const fragmentShader = /* glsl */ `
  uniform sampler2D turbulence;
  varying vec2 vUv;
  varying vec3 vTint;
  varying float vAlpha;
  varying float vSeed;
  #include <common>
  #include <fog_pars_fragment>

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r2 = dot(p,p);
    if (r2 > 1.) discard;
    // Per-instance channels carry age, initial heat and dust content.
    float age = vTint.r, heat = vTint.g, dust = vTint.b;
    vec2 offset = vec2(vSeed, vSeed * 13.71);
    vec2 flow = p * (3.6 + age * 2.) - vec2(0., age * 4.);
    vec3 warp = texture2D(turbulence,offset+flow/128.).rgb - .5;
    vec2 q = flow + warp.xy * (1.6 + age);
    vec3 curl = texture2D(turbulence, offset + q * .017).rgb - .5;
    vec3 detail = texture2D(turbulence, offset + (q + curl.xy) * .046).rgb - .5;
    float grain = texture2D(turbulence, offset + q * .139).r - .5;
    float billow = warp.z*.51 + curl.r*.32 + detail.g*.17 + grain*.08;
    float depth = .76 - r2 + billow * 1.12;
    float alpha = smoothstep(-.11, .23, depth) * (1.-smoothstep(.77,1.,r2)) * vAlpha;
    if(alpha < .005) discard;

    // Glowing folds cool into opaque soot before the cloud thins.
    float temp = heat - age * 1.61 + depth * .39 + billow * 1.12 + detail.b*.29 - p.y*.12;
    vec3 ash = mix(vec3(.029,.024,.022), vec3(.255,.176,.105), dust);
    float light = clamp(.57 + .31*p.y + warp.y*.57 + curl.b*.38 + detail.r*.24,0.,1.);
    vec3 smoke = ash * (.44 + light*1.35) + vec3(.12,.116,.108)*pow(light,4.);
    vec3 flame = mix(vec3(.58,.044,.004),vec3(3.8,.58,.024),smoothstep(.36,.87,temp));
    flame = mix(flame, vec3(5.6,3.5,.91),smoothstep(.83,1.31,temp));
    vec3 color = mix(smoke,flame,smoothstep(.19,.52,temp));
    gl_FragColor = vec4(color,alpha);
    #include <fog_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const profiles = {
  masonry: { life: 0.92, heat: 1.16, dust: 0.66, rise: 0.39 },
  fire: { life: 1.65, heat: 1.02, dust: 0, rise: 0.66 },
  earth: { life: 1.28, heat: 0.51, dust: 0.9, rise: 0.48 },
  spark: { life: 0.78, heat: 0.84, dust: 0.25, rise: 0.38 },
  sand: { life: 1.32, heat: 0.66, dust: 0.78, rise: 0.59 },
};
type Profile = keyof typeof profiles;
const LOBES = 7;
const SLOTS = 8;

/** A bounded set of expanding, independently rolling plumes in one draw. */
export class BlastClouds {
  private pool: BillboardPool;
  private texture = turbulence();
  private serial = 0;
  private disposed = false;
  private slots = Array.from({ length: SLOTS }, () => ({
    x: 0,
    y: 0,
    z: 0,
    size: 0,
    age: 0,
    seed: 0,
    profile: profiles.fire,
  }));

  constructor(scene: THREE.Scene) {
    this.pool = new BillboardPool(scene, SLOTS * LOBES, {
      kind: 'custom',
      fragmentShader,
      blending: 'normal',
      renderOrder: 4.5,
    });
    this.pool.material.uniforms.turbulence = { value: this.texture };
    this.pool.mesh.name = 'blast-clouds';
  }

  emit(x: number, y: number, z: number, size: number, kind: Profile = 'fire') {
    const slot = this.slots[this.serial++ % SLOTS];
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.size = size;
    slot.profile = profiles[kind];
    slot.seed = (this.serial * 0.618033989) % 1;
    slot.age = 0;
  }

  update(dt: number) {
    let count = 0;
    for (const b of this.slots) {
      if (!b.size) continue;
      const { life, heat, dust, rise } = b.profile;
      b.age += dt;
      if (b.age >= life) {
        b.size = 0;
        continue;
      }
      const t = b.age / life;
      const spread = 1 - Math.exp(-t * 10);
      // The outer lobes start in quick succession around a hotter centre.
      for (let i = 0; i < LOBES; i++) {
        const seed = (b.seed + i * 0.381966) % 1;
        const phase = (t - (i === 0 ? 0 : seed * 0.066)) / (1 - seed * 0.14);
        if (phase < 0 || phase >= 1) continue;
        const radius = i === 0 ? 0 : b.size * (0.23 + seed * 0.2) * spread;
        const angle = i * 2.4 + b.seed * 6.28;
        const scale =
          b.size *
          (i === 0 ? 1.08 : 0.56 + seed * 0.42) *
          (0.21 + 0.68 * spread + phase * 0.44);
        const lift =
          phase * rise * (0.72 + seed * 0.58) +
          (i === 0 ? 0.12 : seed * 0.31) * spread;
        const fade = 1 - THREE.MathUtils.smoothstep(phase, 0.37, 1);
        this.pool.set(
          count++,
          b.x + radius * Math.cos(angle) + b.size * t * t * 0.19,
          b.y + b.size * lift,
          b.z + radius * Math.sin(angle),
          scale,
          scale * (0.88 + seed * 0.27),
          phase,
          heat * (i === 0 ? 1.14 : 0.63 + seed * 0.38),
          dust,
          fade *
            (i === 0 ? 1 : 0.88) *
            Math.min(1, phase * 32 + (i === 0 ? 1 : 0)),
          (seed - 0.5) * (1.4 + phase * 2.4),
          seed,
        );
      }
    }
    this.pool.commit(count);
  }

  clear() {
    this.serial = 0;
    for (const b of this.slots) b.size = 0;
    this.pool.clear();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.texture.dispose();
    this.pool.dispose();
  }
}
