import * as THREE from 'three';
import { beachHeight } from './terrain';
import {
  PLAYER_GRENADE_FLIGHT,
  grenadeFlight,
  grenadeImpactPoint,
  type PillboxBattle,
} from './types';

const MAX_SCORCH = 22;
const SCORCH_LIFE = 55;
const MAX_MARKERS = 12;

const NOISE_GLSL = /* glsl */ `
  float scorchHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
  float scorchNoise( vec2 p ) {
    vec2 i = floor( p ), f = fract( p );
    f = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( scorchHash( i ), scorchHash( i + vec2( 1.0, 0.0 ) ), f.x ),
      mix( scorchHash( i + vec2( 0.0, 1.0 ) ), scorchHash( i + vec2( 1.0 ) ), f.x ), f.y );
  }
`;

/** Soot-blackened blast marks with a thrown ring of pale spoil; a bounded ring buffer. */
export class ScorchDecals {
  private geometry = new THREE.PlaneGeometry(1, 1);
  private material: THREE.ShaderMaterial;
  private mesh: THREE.InstancedMesh;
  private alpha: THREE.InstancedBufferAttribute;
  private seed: THREE.InstancedBufferAttribute;
  private marks: Array<{
    x: number;
    y: number;
    z: number;
    size: number;
    spin: number;
    seed: number;
    age: number;
    live: boolean;
  }> = [];
  private next = 0;
  private dummy = new THREE.Object3D();

  constructor(private scene: THREE.Scene) {
    this.geometry.rotateX(-Math.PI / 2);
    this.alpha = new THREE.InstancedBufferAttribute(
      new Float32Array(MAX_SCORCH),
      1,
    ).setUsage(THREE.DynamicDrawUsage);
    this.seed = new THREE.InstancedBufferAttribute(
      new Float32Array(MAX_SCORCH),
      1,
    ).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('aAlpha', this.alpha);
    this.geometry.setAttribute('aSeed', this.seed);
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]),
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        attribute float aSeed;
        varying vec2 vUv;
        varying float vAlpha;
        varying float vSeed;
        #include <common>
        #include <fog_pars_vertex>
        void main() {
          vUv = uv;
          vAlpha = aAlpha;
          vSeed = aSeed;
          vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4( position, 1.0 );
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying float vAlpha;
        varying float vSeed;
        #include <common>
        #include <fog_pars_fragment>
        ${NOISE_GLSL}
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float angle = atan( p.y, p.x );
          float rays = scorchNoise( vec2( angle * 3.2 + vSeed * 31.0, vSeed * 7.0 ) );
          float grain = scorchNoise( p * 7.0 + vSeed * 19.0 );
          float r = length( p ) * ( 0.82 + rays * 0.42 );
          float soot = ( 1.0 - smoothstep( 0.12, 0.74, r ) ) * ( 0.72 + grain * 0.28 );
          float q = ( r - 0.62 ) / 0.1;
          float spoil = exp( -q * q ) * grain * grain * ( 1.0 - smoothstep( 0.8, 1.0, length( p ) ) );
          vec3 color = mix( vec3( 0.035, 0.03, 0.026 ), vec3( 0.2, 0.165, 0.12 ), spoil / max( 0.001, spoil + soot ) );
          float alpha = clamp( soot * 0.86 + spoil * 0.4, 0.0, 1.0 ) * vAlpha;
          if ( alpha < 0.01 ) discard;
          gl_FragColor = vec4( color, alpha );
          #include <fog_fragment>
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.InstancedMesh(
      this.geometry,
      this.material,
      MAX_SCORCH,
    );
    this.mesh.name = 'blast-scorch-marks';
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    for (let i = 0; i < MAX_SCORCH; i++)
      this.marks.push({
        x: 0,
        y: 0,
        z: 0,
        size: 1,
        spin: 0,
        seed: 0,
        age: 0,
        live: false,
      });
    scene.add(this.mesh);
  }

  add(x: number, z: number, size: number) {
    // Blasts in the surf leave no mark.
    if (z < -131) return;
    const mark = this.marks[this.next];
    this.next = (this.next + 1) % MAX_SCORCH;
    mark.x = x;
    mark.z = z;
    mark.y = beachHeight(x, z) + 0.07 + (this.next % 5) * 0.006;
    mark.size = size;
    mark.spin = Math.random() * Math.PI * 2;
    mark.seed = Math.random();
    mark.age = 0;
    mark.live = true;
  }

  update(dt: number) {
    let count = 0;
    for (const mark of this.marks) {
      if (!mark.live) continue;
      mark.age += dt;
      if (mark.age >= SCORCH_LIFE) {
        mark.live = false;
        continue;
      }
      this.dummy.position.set(mark.x, mark.y, mark.z);
      this.dummy.rotation.set(0, mark.spin, 0);
      this.dummy.scale.setScalar(
        mark.size * (0.72 + 0.28 * Math.min(1, mark.age * 5)),
      );
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(count, this.dummy.matrix);
      this.alpha.setX(
        count,
        Math.min(1, mark.age * 6) * Math.min(1, (SCORCH_LIFE - mark.age) / 12),
      );
      this.seed.setX(count, mark.seed);
      count++;
    }
    if (count || this.mesh.count) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.alpha.needsUpdate = true;
      this.seed.needsUpdate = true;
    }
    this.mesh.count = count;
  }

  clear() {
    for (const mark of this.marks) mark.live = false;
    this.mesh.count = 0;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}

/**
 * Closing rings on the ground where an airborne grenade or mortar shell will
 * land: red for incoming rounds, amber for the player's own.
 */
export class ImpactMarkers {
  private geometry = new THREE.PlaneGeometry(1, 1);
  private material: THREE.ShaderMaterial;
  private mesh: THREE.InstancedMesh;
  private progress: THREE.InstancedBufferAttribute;
  /** 0 draws closing rings, 1 a striped bar for a strafing line. */
  private shape: THREE.InstancedBufferAttribute;
  private dummy = new THREE.Object3D();
  private color = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.geometry.rotateX(-Math.PI / 2);
    this.progress = new THREE.InstancedBufferAttribute(
      new Float32Array(MAX_MARKERS),
      1,
    ).setUsage(THREE.DynamicDrawUsage);
    this.shape = new THREE.InstancedBufferAttribute(
      new Float32Array(MAX_MARKERS),
      1,
    ).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('aProgress', this.progress);
    this.geometry.setAttribute('aShape', this.shape);
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { time: { value: 0 } },
      vertexShader: /* glsl */ `
        attribute float aProgress;
        attribute float aShape;
        varying vec2 vUv;
        varying float vProgress;
        varying float vShape;
        varying vec3 vTint;
        void main() {
          vUv = uv;
          vProgress = aProgress;
          vShape = aShape;
          #ifdef USE_INSTANCING_COLOR
            vTint = instanceColor;
          #else
            vTint = vec3( 1.0 );
          #endif
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4( position, 1.0 );
        }`,
      fragmentShader: /* glsl */ `
        uniform float time;
        varying vec2 vUv;
        varying float vProgress;
        varying float vShape;
        varying vec3 vTint;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          if ( vShape > 0.5 ) {
            // Chevrons run along the bar in the direction the aircraft will fly.
            float stripes = 0.55 + 0.45 * step( 0.5, fract( vUv.x * 9.0 - abs( p.y ) * 0.7 - time * 1.6 ) );
            float edge = ( 1.0 - smoothstep( 0.55, 1.0, abs( p.y ) ) ) * ( 1.0 - smoothstep( 0.92, 1.0, abs( p.x ) ) );
            float strength = edge * stripes * ( 0.3 + 0.3 * vProgress ) * smoothstep( 0.0, 0.1, vProgress );
            if ( strength < 0.01 ) discard;
            gl_FragColor = vec4( vTint * strength, strength );
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
            return;
          }
          float r = length( p );
          // The outer ring closes on a fixed inner ring as the round comes down.
          float closing = mix( 0.94, 0.34, vProgress );
          float a = ( r - closing ) / 0.07;
          float b = ( r - 0.3 ) / 0.05;
          float ring = exp( -a * a ) + exp( -b * b ) * 0.8;
          float ticks = step( 0.72, abs( sin( atan( p.y, p.x ) * 4.0 ) ) ) * smoothstep( 0.3, 0.36, r ) * ( 1.0 - smoothstep( closing - 0.04, closing, r ) ) * 0.22;
          // Seen at a grazing angle the rings thin to nothing, so the disc inside
          // them carries the warning at range.
          float fill = ( 1.0 - smoothstep( closing - 0.1, closing, r ) ) * 0.26;
          float pulse = 0.7 + 0.3 * sin( time * ( 9.0 + vProgress * 16.0 ) );
          float alpha = ( ring + ticks + fill ) * pulse * smoothstep( 0.0, 0.08, vProgress );
          if ( alpha < 0.01 ) discard;
          gl_FragColor = vec4( vTint * alpha, alpha );
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.InstancedMesh(
      this.geometry,
      this.material,
      MAX_MARKERS,
    );
    this.mesh.name = 'impact-warning-rings';
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    this.mesh.setColorAt(0, this.color.setRGB(1, 1, 1));
    this.mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.mesh);
  }

  private place(
    index: number,
    x: number,
    z: number,
    size: number,
    progress: number,
    r: number,
    g: number,
    b: number,
  ) {
    this.dummy.position.set(x, beachHeight(x, z) + 0.25, z);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.setScalar(size);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(index, this.dummy.matrix);
    this.progress.setX(index, progress);
    this.shape.setX(index, 0);
    this.mesh.setColorAt(index, this.color.setRGB(r, g, b));
  }

  update(battle: PillboxBattle, time: number) {
    let count = 0;
    for (const g of battle.grenades) {
      if (count >= MAX_MARKERS) break;
      const impact = grenadeImpactPoint(g.id);
      const mortar = g.kind === 'mortar';
      this.place(
        count++,
        impact.x,
        impact.z,
        mortar ? 9 : 7,
        Math.min(1, g.age / grenadeFlight(g)),
        2.6,
        mortar ? 0.42 : 0.2,
        0.12,
      );
    }
    for (const g of battle.playerGrenades) {
      if (count >= MAX_MARKERS) break;
      this.place(
        count++,
        g.x,
        g.z,
        14,
        Math.min(1, g.age / PLAYER_GRENADE_FLIGHT),
        2.2,
        1.5,
        0.45,
      );
    }
    const strike = battle.airStrike;
    if (strike && strike.age < 3.6 && count < MAX_MARKERS) {
      // The strafing line: a long amber bar the aircraft will walk its fire along.
      this.dummy.position.set(
        strike.x,
        beachHeight(strike.x, strike.z) + 0.3,
        strike.z,
      );
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(58, 1, 13);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(count, this.dummy.matrix);
      this.progress.setX(count, Math.min(1, strike.age / 2));
      this.shape.setX(count, 1);
      this.mesh.setColorAt(count, this.color.setRGB(2.2, 1.5, 0.45));
      count++;
    }
    this.material.uniforms.time.value = time;
    if (count || this.mesh.count) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.progress.needsUpdate = true;
      this.shape.needsUpdate = true;
      this.mesh.instanceColor!.needsUpdate = true;
    }
    this.mesh.count = count;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
