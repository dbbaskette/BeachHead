import { RAMP_LENGTH, RAMP_ANGLE } from './landings';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Infantry, PillboxBattle } from './types';

// Same offshore fade and wave phases as the coastal water shader.
function swell(x: number, z: number, t: number) {
  return (
    THREE.MathUtils.smoothstep(-z, 134, 190) *
    (0.36 * Math.sin(x * 0.022 + z * 0.084 - Math.sqrt(9.81 * 0.087) * t) +
      0.17 * Math.sin(z * 0.138 - x * 0.115 - Math.sqrt(9.81 * 0.18) * t))
  );
}
/** Render-only seated passengers reuse the detailed infantry rig and leave no combat targets. */
export function embarkedInfantry(battle: PillboxBattle): Infantry[] {
  return battle.landingCraft.flatMap((craft) =>
    Array.from({ length: craft.passengers }, (_, i) => {
      const slot = craft.capacity - craft.passengers + i;
      return {
        id: 5000 + craft.id * 10 + slot,
        x: craft.x + (slot % 2 ? 0.85 : -0.85),
        z: craft.z + 1 - Math.floor(slot / 2) * 1.35,
        lane: craft.lane,
        landingCraftId: craft.id,
        health: 2,
        phase: 'cover' as const,
        timer: 0,
        coverIndex: 0,
        waypoint: 0,
        offset: 0,
        speed: 0,
        grenadeState: 'ready' as const,
        grenadeTimer: 0,
      };
    }),
  );
}
export class LandingCraftRenderer {
  private craft = new Map<
    number,
    {
      root: THREE.Group;
      ramp: THREE.Group;
      wake: THREE.Mesh;
      gunner: THREE.Group;
      passengers: THREE.InstancedMesh;
    }
  >();
  private template: THREE.Group;
  private paint: THREE.MeshStandardMaterial;
  private rampTemplate: THREE.Group;
  private gunnerTemplate: THREE.Group;
  private wakeGeometry: THREE.PlaneGeometry;
  private passengerGeo: THREE.BufferGeometry;
  private passengerMat: THREE.MeshStandardMaterial;
  private seatTransforms: THREE.Matrix4[] = [];
  private geometries = new Set<THREE.BufferGeometry>();
  private materials = new Set<THREE.Material>();
  private disposed = false;
  constructor(
    private scene: THREE.Scene,
    map?: THREE.Texture,
  ) {
    const material = (m: THREE.Material) => {
      this.materials.add(m);
      return m;
    };
    this.paint = new THREE.MeshStandardMaterial({
      color: '#abb6b3',
      map: map ?? null,
      roughness: 0.64,
      metalness: 0.22,
    });
    material(this.paint);
    const dark = material(
      new THREE.MeshStandardMaterial({
        color: '#272d2c',
        roughness: 0.74,
        metalness: 0.28,
      }),
    );
    const wood = material(
      new THREE.MeshStandardMaterial({
        color: '#625744',
        map: map ?? null,
        roughness: 0.88,
      }),
    );
    const rope = material(
      new THREE.MeshStandardMaterial({ color: '#92846b', roughness: 1 }),
    );
    const body = new THREE.Group(),
      ramp = new THREE.Group();
    const add = (
      group: THREE.Group,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      p: [number, number, number],
      rotation?: [number, number, number],
    ) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(...p);
      if (rotation) mesh.rotation.set(...rotation);
      group.add(mesh);
      return mesh;
    };
    const box = (
      g: THREE.Group,
      w: number,
      h: number,
      d: number,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
    ) =>
      add(
        g,
        Math.min(w, h, d) < 0.14
          ? new THREE.BoxGeometry(w, h, d)
          : new RoundedBoxGeometry(w, h, d, 1, 0.06),
        mat,
        [x, y, z],
      );
    box(body, 4.8, 0.5, 12, this.paint, 0, 0.1, 0);
    box(body, 4.2, 0.18, 10.8, dark, 0, 0.63, 0.1);
    for (const x of [-2.25, 2.25]) {
      box(body, 0.32, 1.65, 12, this.paint, x, 1.08, 0);
      box(body, 0.45, 0.12, 12.1, dark, x, 1.94, 0);
      box(body, 0.62, 0.16, 6.8, wood, x * 0.66, 1, -0.3);
      for (const z of [-5, -2, 1, 4])
        box(body, 0.16, 1.25, 0.12, dark, x * 0.92, 1.05, z);
      for (const z of [-4.7, 3.8]) {
        add(body, new Cylinder(0.065, 0.065, 0.4, 8), dark, [x, 2.12, z]);
        box(body, 0.5, 0.08, 0.09, dark, x, 2.31, z);
      }
      add(
        body,
        new THREE.TorusGeometry(0.38, 0.05, 6, 20),
        rope,
        [x * 0.72, 0.79, -3.3],
        [Math.PI / 2, 0, 0],
      );
    }
    box(body, 4.8, 1.65, 0.32, this.paint, 0, 1.08, -5.9);
    box(body, 2.65, 0.65, 2.5, this.paint, 0, 1.05, -4.4);
    box(body, 1.2, 1.1, 1.6, this.paint, 1.35, 1.7, -4.6);
    box(body, 1.07, 0.35, 0.05, dark, 1.35, 2.01, -3.77);
    add(body, new Cylinder(0.11, 0.11, 1.8, 10), dark, [-1.7, 1.8, -5.15]);
    add(body, new Cylinder(0.035, 0.035, 3.2, 6), dark, [1.4, 3.4, -5.2]);
    // The hinged bow ramp connects the cargo deck to the shoreline, with traction slats.
    box(ramp, 4.25, RAMP_LENGTH, 0.15, this.paint, 0, RAMP_LENGTH / 2, 0);
    // Pressed ribs, a weathered top edge and hinge knuckles on the exposed face.
    // The entire panel stays in the two existing articulated material batches.
    box(ramp, 4.26, 0.14, 0.2, this.paint, 0, RAMP_LENGTH - 0.07, 0.04);
    for (const x of [-1.85, -0.64, 0.64, 1.85]) {
      box(
        ramp,
        0.13,
        RAMP_LENGTH - 0.3,
        0.1,
        this.paint,
        x,
        RAMP_LENGTH / 2,
        0.12,
      );
      add(
        ramp,
        new Cylinder(0.1, 0.1, 0.42, 8),
        dark,
        [x, 0.08, 0.12],
        [0, 0, Math.PI / 2],
      );
    }
    for (let y = 0.3; y < RAMP_LENGTH; y += 0.45)
      box(ramp, 4.02, 0.06, 0.07, dark, 0, y, -0.11);
    for (const x of [-2, 2])
      box(
        ramp,
        0.09,
        RAMP_LENGTH - 0.15,
        0.11,
        dark,
        x,
        RAMP_LENGTH / 2,
        -0.14,
      );
    const gunner = new THREE.Group();
    add(gunner, new THREE.CapsuleGeometry(0.25, 0.6, 4, 10), wood, [0, 0.8, 0]);
    add(
      gunner,
      new THREE.SphereGeometry(0.25, 12, 8),
      this.paint,
      [0, 1.43, 0],
    );
    box(gunner, 0.25, 0.24, 1.5, dark, 0, 0.97, 0.8);
    add(
      gunner,
      new Cylinder(0.07, 0.07, 0.95, 10),
      dark,
      [0, 0.96, 1.8],
      [Math.PI / 2, 0, 0],
    );
    add(gunner, new Cylinder(0.06, 0.09, 0.9, 8), dark, [0, 0.43, 0.6]);
    this.gunnerTemplate = this.merge(gunner);
    this.template = this.merge(body);
    this.rampTemplate = this.merge(ramp);
    this.wakeGeometry = new THREE.PlaneGeometry(6.5, 24);
    this.geometries.add(this.wakeGeometry);

    // Lightweight non-skinned seated passenger silhouette merged with vertex colors.
    const torsoGeo = new THREE.CapsuleGeometry(0.24, 0.56, 3, 8);
    torsoGeo.translate(0, 0.55, 0);
    const nonIdxTorso = torsoGeo.toNonIndexed();
    torsoGeo.dispose();
    const headGeo = new THREE.SphereGeometry(0.22, 8, 6);
    headGeo.translate(0, 1.15, 0);
    const nonIdxHead = headGeo.toNonIndexed();
    headGeo.dispose();
    const colorize = (
      g: THREE.BufferGeometry,
      r: number,
      gr: number,
      b: number,
    ) => {
      const count = g.getAttribute('position').count;
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        colors[i * 3] = r;
        colors[i * 3 + 1] = gr;
        colors[i * 3 + 2] = b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    };
    colorize(nonIdxTorso, 0.25, 0.29, 0.21);
    colorize(nonIdxHead, 0.31, 0.35, 0.27);
    this.passengerGeo = mergeGeometries([nonIdxTorso, nonIdxHead], false)!;
    nonIdxTorso.dispose();
    nonIdxHead.dispose();
    this.geometries.add(this.passengerGeo);
    this.passengerMat = material(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.92,
      }),
    ) as THREE.MeshStandardMaterial;
    const seatDummy = new THREE.Object3D();
    for (let slot = 0; slot < 6; slot++) {
      seatDummy.position.set(
        slot % 2 ? 0.85 : -0.85,
        0.74,
        1 - Math.floor(slot / 2) * 1.35,
      );
      seatDummy.updateMatrix();
      this.seatTransforms.push(seatDummy.matrix.clone());
    }
  }
  private merge(group: THREE.Group) {
    const merged = new THREE.Group();
    for (const material of this.materials) {
      const parts = group.children.filter(
        (o) => o instanceof THREE.Mesh && o.material === material,
      ) as THREE.Mesh[];
      if (!parts.length) continue;
      const geometries = parts.map((p) => {
        p.updateMatrix();
        const g = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry;
        g.applyMatrix4(p.matrix);
        if (g !== p.geometry) p.geometry.dispose();
        return g;
      });
      const geometry = mergeGeometries(geometries, false)!;
      geometries.forEach((g) => g.dispose());
      this.geometries.add(geometry);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = mesh.receiveShadow = true;
      merged.add(mesh);
    }
    return merged;
  }
  private create(id: number) {
    const root = this.template.clone();
    root.name = `landing-craft-${id}`;
    const ramp = this.rampTemplate.clone();
    ramp.position.set(0, 0.72, 6);
    const gunner = this.gunnerTemplate.clone();
    gunner.position.set(-1.3, 1.4, -4.5);
    const passengers = new THREE.InstancedMesh(
      this.passengerGeo,
      this.passengerMat,
      6,
    );
    passengers.castShadow = false;
    passengers.receiveShadow = true;
    passengers.count = 0;
    for (let i = 0; i < 6; i++)
      passengers.setMatrixAt(i, this.seatTransforms[i]);
    passengers.instanceMatrix.needsUpdate = true;
    root.add(ramp, gunner, passengers);
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { time: { value: 0 }, strength: { value: 0 } },
      vertexShader:
        'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec2 vUv;uniform float time;uniform float strength;
      void main(){float side=abs(vUv.x-.5)*2.;float tail=1.-vUv.y;
      float crest=.5+.5*sin(vUv.y*75.-time*8.+sin(vUv.x*29.)*2.);
      // pow() of a negative base is undefined in GLSL: on some GPUs it returned NaN,
      // which the bloom pass then spread over the whole frame.
      float q=(side-(.2+tail*.65))/.16;
      float edge=exp(-q*q);
      float alpha=edge*pow(clamp(1.-tail,0.,1.),1.7)*smoothstep(0.,.15,tail)*crest*strength;
      gl_FragColor=vec4(.73,.82,.79,alpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
    });
    this.materials.add(material);
    const wake = new THREE.Mesh(this.wakeGeometry, material);
    wake.rotation.x = -Math.PI / 2;
    wake.renderOrder = 1;
    this.scene.add(wake, root);
    const instance = { root, ramp, wake, gunner, passengers };
    this.craft.set(id, instance);
    return instance;
  }
  render(battle: PillboxBattle) {
    const ids = new Set(
      battle.landingCraft.filter((c) => c.phase !== 'gone').map((c) => c.id),
    );
    for (const [id, value] of this.craft)
      if (!ids.has(id)) {
        value.root.removeFromParent();
        value.wake.removeFromParent();
        value.passengers.dispose();
        const m = value.wake.material as THREE.Material;
        this.materials.delete(m);
        m.dispose();
        this.craft.delete(id);
      }
    for (const c of battle.landingCraft) {
      if (c.phase === 'gone') continue;
      const v = this.craft.get(c.id) ?? this.create(c.id);
      const afloat = c.phase === 'approach' || c.phase === 'withdrawing';
      v.root.position.set(c.x, afloat ? swell(c.x, c.z, battle.time) : 0, c.z);
      v.root.rotation.y = c.heading;
      v.root.rotation.z = afloat
        ? (swell(c.x + 2, c.z, battle.time) -
            swell(c.x - 2, c.z, battle.time)) /
          4
        : 0;
      v.root.userData.targetable = c.phase !== 'withdrawing';
      v.ramp.userData.targetable = c.rampHealth > 0;
      v.gunner.visible = c.gunnerHealth > 0;
      v.passengers.count = Math.min(6, Math.max(0, c.passengers));
      v.ramp.rotation.x = c.ramp * RAMP_ANGLE + (c.jamTimer > 0 ? 0.12 : 0);
      v.gunner.rotation.y = Math.sin(battle.time * 0.8 + c.id) * 0.12;
      v.wake.position.set(c.x - 17 * Math.sin(c.heading), 0.1, c.z - 17);
      v.wake.rotation.set(-Math.PI / 2, c.heading, 0, 'YXZ');
      const material = v.wake.material as THREE.ShaderMaterial;
      material.uniforms.time.value = battle.time;
      material.uniforms.strength.value = 0.34 * c.wake;
    }
  }
  pick(raycaster: THREE.Raycaster): { x: number; z: number } | null {
    let nearest = Infinity,
      target: { x: number; z: number } | null = null;
    for (const v of this.craft.values()) {
      if (!v.root.userData.targetable) continue;
      v.root.updateWorldMatrix(true, true);
      for (const [part, x, z] of [
        [v.gunner, -1.3, -4.5],
        [v.ramp, 0, 6],
      ] as const) {
        if (!part.visible || (part === v.ramp && !part.userData.targetable))
          continue;
        const hit = raycaster.intersectObject(part, true)[0];
        if (hit && hit.distance < nearest) {
          nearest = hit.distance;
          target = { x: v.root.position.x + x, z: v.root.position.z + z };
        }
      }
    }
    return target;
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const v of this.craft.values()) {
      v.root.removeFromParent();
      v.wake.removeFromParent();
      v.passengers.dispose();
    }
    this.craft.clear();
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
  }
}
const Cylinder = THREE.CylinderGeometry;
