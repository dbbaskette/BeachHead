import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BillboardPool } from '../vfx';
import { consolidateTank, makePropGeometry, type TankArt } from './art';
import { CRATERS, type Cover, type Prop, type PropKind } from './map';
import { terrainHeight } from './terrain';
import { scatter } from './particles';

type TreeKind = 'oak' | 'poplar' | 'apple';

const _matrix = new T.Matrix4();
const _quat = new T.Quaternion();
const _euler = new T.Euler();
const _pos = new T.Vector3();
const _scale = new T.Vector3();
const _axis = new T.Vector3();
const _fall = new T.Quaternion();

/** Lumpy foliage mass: the solid heart that leaf cards feather out from. */
function crownGeometry() {
  const g = new T.IcosahedronGeometry(1, 1);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    const bump = 0.84 + 0.26 * Math.sin(x * 5.1 + y * 3.7 + z * 4.3);
    p.setXYZ(i, x * bump, y * bump, z * bump);
  }
  g.computeVertexNormals();
  return g;
}

/** Broad oaks, columnar poplars and squat orchard apples replace one lollipop shape. */
function tree(
  a: TankArt,
  root: T.Group,
  crown: T.BufferGeometry,
  x: number,
  z: number,
  scale: number,
  kind: TreeKind,
  temps: T.BufferGeometry[],
) {
  const base = terrainHeight(x, z);
  const seed = x * 12.9898 + z * 78.233;
  const trunkH =
    (kind === 'poplar' ? 4.5 : kind === 'apple' ? 1.9 : 4.2) * scale;
  const girth = (kind === 'apple' ? 0.22 : 0.3) * scale;
  const trunk = a.mesh(
    root,
    a.cylinder,
    a.wood,
    [x, base + trunkH / 2, z],
    [girth, trunkH, girth],
  );
  trunk.rotation.z = (scatter(seed) - 0.5) * 0.12;
  const lobes: Array<[number, number, number, number, number]> = [];
  if (kind === 'poplar') {
    for (let i = 0; i < 5; i++)
      lobes.push([
        (scatter(seed + i) - 0.5) * 0.5 * scale,
        trunkH * 0.6 + i * 2.2 * scale,
        (scatter(seed + i * 3) - 0.5) * 0.5 * scale,
        (1.5 - i * 0.2) * scale,
        2 * scale,
      ]);
  } else {
    const count = kind === 'apple' ? 4 : 6;
    const spread = (kind === 'apple' ? 1.4 : 2.3) * scale;
    for (let i = 0; i < count; i++) {
      const angle = i * 2.399 + seed,
        r = i === 0 ? 0 : spread * (0.6 + scatter(seed + i * 7) * 0.5);
      lobes.push([
        Math.sin(angle) * r,
        trunkH +
          (kind === 'apple' ? 0.5 : 1.3) * scale +
          (i === 0 ? 1.1 * scale : scatter(seed + i * 11) * 1.4 * scale),
        Math.cos(angle) * r,
        (kind === 'apple' ? 1.25 : 1.9) *
          scale *
          (0.85 + scatter(seed + i * 5) * 0.4),
        (kind === 'apple' ? 0.95 : 1.45) * scale,
      ]);
      if (i > 0 && i < 4 && kind === 'oak') {
        const limb = a.mesh(
          root,
          a.cylinder,
          a.wood,
          [
            x + Math.sin(angle) * r * 0.42,
            base + trunkH + 0.2 * scale,
            z + Math.cos(angle) * r * 0.42,
          ],
          [0.1 * scale, 2.6 * scale, 0.1 * scale],
        );
        limb.rotation.set(Math.cos(angle) * 0.75, 0, -Math.sin(angle) * 0.75);
      }
    }
  }
  const cards: T.BufferGeometry[] = [];
  lobes.forEach(([lx, ly, lz, radius, height], index) => {
    const blob = a.mesh(
      root,
      crown,
      a.leaf,
      [x + lx, base + ly, z + lz],
      [radius * 0.86, height * 0.86, radius * 0.86],
    );
    blob.rotation.y = seed + index;
    const perLobe = kind === 'poplar' ? 7 : 8;
    for (let j = 0; j < perLobe; j++) {
      const angle = j * 2.399 + index * 1.3,
        tilt = (scatter(seed + j * 3 + index) - 0.35) * 1.5;
      const cx = x + lx + Math.sin(angle) * Math.cos(tilt) * radius * 0.82,
        cy = base + ly + Math.sin(tilt) * height * 0.82,
        cz = z + lz + Math.cos(angle) * Math.cos(tilt) * radius * 0.82;
      _pos.set(cx, cy, cz);
      _euler.set((j % 3) * 0.6 - 0.4, angle, (j % 2) * 0.5);
      const size = radius * (1.25 + (j % 3) * 0.22);
      _matrix.compose(
        _pos,
        _quat.setFromEuler(_euler),
        _scale.set(size, size, 1),
      );
      const card = a.foliage.clone();
      card.applyMatrix4(_matrix);
      // Bend card normals away from the lobe centre so the crown shades as one volume.
      const p = card.getAttribute('position'),
        n = card.getAttribute('normal');
      for (let v = 0; v < p.count; v++) {
        const dx = p.getX(v) - (x + lx),
          dy = p.getY(v) - (base + ly) + radius * 0.4,
          dz = p.getZ(v) - (z + lz);
        const len = Math.hypot(dx, dy, dz) || 1;
        n.setXYZ(v, dx / len, dy / len, dz / len);
      }
      cards.push(card);
    }
  });
  const merged = mergeGeometries(cards, false);
  cards.forEach((g) => g.dispose());
  if (merged) {
    temps.push(merged);
    a.mesh(root, merged, a.leaves, [0, 0, 0], [1, 1, 1]);
  }
}

/** Static dressing: trees, bocage on the hills, poles, kerbs, rubble and crater lips. */
export function buildScenery(
  a: TankArt,
  scene: T.Scene,
  cover: Cover[],
  touch: boolean,
) {
  const shadowBands = new Map<number, T.Group>();
  const backdropBands = new Map<number, T.Group>();
  const bandGroup = (map: Map<number, T.Group>, z: number) => {
    const key = Math.floor((z + 400) / 70);
    let group = map.get(key);
    if (!group) {
      group = new T.Group();
      map.set(key, group);
    }
    return group;
  };
  const temps: T.BufferGeometry[] = [];
  const crown = crownGeometry();
  temps.push(crown);
  const plant = (
    shadow: boolean,
    x: number,
    z: number,
    scale: number,
    kind: TreeKind,
  ) =>
    tree(
      a,
      bandGroup(shadow ? shadowBands : backdropBands, z),
      crown,
      x,
      z,
      scale,
      kind,
      temps,
    );

  // Tree lines on the rising ground either side of the valley.
  const rows = touch ? 44 : 64;
  for (let i = 0; i < rows; i++) {
    const west = i % 2 === 1;
    const x = west ? -92 - (i % 7) * 7 : 72 + (i % 6) * 9,
      z = 24 - i * (touch ? 9.4 : 6.6);
    plant(false, x, z, 1 + (i % 3) * 0.22, i % 5 === 0 ? 'poplar' : 'oak');
  }
  // Orchard rows beside the lane, skipping the farmhouses.
  for (let i = 0; i < 19; i++) {
    const z = -14 - i * 14;
    if ((z < -80 && z > -106) || (z < -208 && z > -240)) continue;
    plant(true, -58.5, z, 0.95 + (i % 3) * 0.12, 'apple');
    if (!touch && i % 2 === 0) plant(true, -67, z - 6, 1, 'apple');
  }
  // Standard trees grow out of the hedgebanks, as they do across the bocage.
  for (const c of cover) {
    if (c.kind !== 'hedge') continue;
    const alongX = c.w > c.d,
      length = alongX ? c.w : c.d;
    const count = Math.max(1, Math.round(length / (touch ? 22 : 14)));
    for (let i = 0; i < count; i++) {
      const t = ((i + 0.5) / count - 0.5) * length * 0.85;
      plant(
        true,
        c.x + (alongX ? t : 0),
        c.z + (alongX ? 0 : t),
        0.85 + scatter(c.id * 7 + i) * 0.5,
        (c.id + i) % 4 === 0 ? 'poplar' : 'oak',
      );
    }
  }
  // Poplars along the far bank frame the bridge; yews shade the churchyard.
  for (let i = 0; i < (touch ? 8 : 14); i++) {
    const x = -84 + i * 12.5;
    if (Math.abs(x) < 16) continue;
    plant(false, x, -346 - (i % 3) * 5, 1.05 + (i % 2) * 0.2, 'poplar');
  }
  plant(true, 36.5, -279.5, 0.9, 'oak');
  plant(true, 55.5, -301, 0.8, 'oak');
  plant(true, 44, -20, 1.2, 'oak');
  plant(true, -36.5, -160, 1.1, 'oak');

  // Hedgerows climb the hillsides so the fields beyond the fight still read as bocage.
  const bush = crownGeometry();
  temps.push(bush);
  const far = bandGroup(backdropBands, 9999);
  for (let i = 0; i < (touch ? 26 : 46); i++) {
    const side = i % 2 ? -1 : 1;
    const x = side * (96 + scatter(i * 3.1) * 190) - 10,
      z = 60 - scatter(i * 5.7) * 500;
    const alongX = i % 3 === 0;
    const length = 26 + scatter(i * 9.3) * 44;
    const segments = Math.round(length / 9);
    for (let j = 0; j < segments; j++) {
      const t = (j + 0.5) / segments - 0.5;
      const px = x + (alongX ? t * length : Math.sin(j) * 1.2),
        pz = z + (alongX ? Math.sin(j) * 1.2 : t * length);
      const lump = a.mesh(
        far,
        bush,
        a.leaf,
        [px, terrainHeight(px, pz) + 1.3, pz],
        [alongX ? 5.6 : 2.6, 2.2 + scatter(i + j) * 1.4, alongX ? 2.6 : 5.6],
      );
      lump.rotation.y = scatter(i * j + 1) * 0.5;
    }
  }

  // Telegraph poles and sagging wire down the east kerb.
  for (let i = 0; i < 8; i++) {
    const z = -20 - i * 39;
    const band = bandGroup(shadowBands, z);
    const pole = a.mesh(band, a.cylinder, a.wood, [11, 5, z], [0.16, 10, 0.16]);
    // Shellfire has left one or two leaning.
    pole.rotation.z = i === 2 ? 0.16 : i === 5 ? -0.1 : 0;
    a.block(band, a.wood, [11, 9, z], [2.3, 0.15, 0.18]);
    for (const x of [10.1, 11.9])
      a.mesh(band, a.cylinder, a.dark, [x, 9.16, z], [0.05, 0.16, 0.05]);
  }
  for (let i = 0; i < 7; i++) {
    const z = -20 - i * 39;
    const band = bandGroup(shadowBands, z - 19.5);
    for (const x of [10.2, 11.8]) {
      // One span was cut and trails to the ground.
      const cut = i === 3 && x > 11;
      const curve = new T.CatmullRomCurve3(
        cut
          ? [
              new T.Vector3(x, 9, z),
              new T.Vector3(x - 0.4, 4.5, z - 7),
              new T.Vector3(x - 1.4, 0.2, z - 11),
              new T.Vector3(x - 1.2, 0.08, z - 16),
            ]
          : [
              new T.Vector3(x, 9, z),
              new T.Vector3(x, 7.5, z - 19.5),
              new T.Vector3(x, 9, z - 39),
            ],
      );
      const wire = new T.TubeGeometry(curve, 10, 0.018, 3, false);
      temps.push(wire);
      a.mesh(band, wire, a.dark, [0, 0, 0], [1, 1, 1]);
    }
  }
  // Kerbstones along the house fronts and loose rubble in the gutters.
  for (const house of cover.filter(
    (c) => c.kind === 'house' && Math.abs(c.x) < 40,
  )) {
    const side = Math.sign(house.x);
    const band = bandGroup(shadowBands, house.z);
    for (let j = 0; j < 14; j++) {
      const z = house.z + (j / 14 - 0.5) * house.d;
      a.block(
        band,
        a.stone,
        [side * 8.4, 0.01, z],
        [0.35, 0.15, house.d / 14 - 0.07],
      );
    }
  }
  for (let i = 0; i < 130; i++) {
    const x = (i % 2 ? 1 : -1) * (8 + (i % 7) * 0.65),
      z = -20 - ((i * 19) % 270);
    const b = a.block(
      bandGroup(shadowBands, z),
      i % 6 === 0 ? a.terracottaRoof : a.stone,
      [x, 0.12, z],
      [0.25 + (i % 3) * 0.15, 0.24, 0.45],
    );
    b.rotation.y = i;
  }
  // Thrown-earth lips give the shell holes a silhouette as well as a stain.
  const lip = new T.TorusGeometry(1, 0.2, 5, 16);
  lip.rotateX(Math.PI / 2);
  temps.push(lip);
  CRATERS.forEach(([x, z, r], i) => {
    const ring = a.mesh(
      bandGroup(shadowBands, z),
      lip,
      a.dirt,
      [x, -0.03, z],
      [r * 0.92, 0.55 + scatter(i) * 0.5, r * 0.92],
    );
    ring.rotation.y = i * 1.7;
    for (let j = 0; j < 6; j++) {
      const angle = j * 1.1 + i,
        d = r * (1.15 + scatter(i * 9 + j) * 0.7);
      const clod = a.block(
        bandGroup(shadowBands, z),
        a.dirt,
        [x + Math.sin(angle) * d, 0.08, z + Math.cos(angle) * d],
        [0.3 + scatter(j + i) * 0.4, 0.18, 0.3 + scatter(j * 3 + i) * 0.3],
      );
      clod.rotation.y = angle * 3;
    }
  });
  for (const group of shadowBands.values()) {
    consolidateTank(group, a);
    scene.add(group);
  }
  for (const group of backdropBands.values()) {
    consolidateTank(group, a);
    group.traverse((o) => {
      if (o instanceof T.Mesh) {
        o.castShadow = false;
        o.receiveShadow = true;
      }
    });
    scene.add(group);
  }
  temps.forEach((g) => g.dispose());
}

const SQUASH: Record<PropKind, number> = {
  crate: 0.16,
  barrel: 0.2,
  sign: 1,
  cart: 0.22,
  lamp: 1,
  bale: 0.22,
  sandbags: 0.38,
  churn: 0.22,
};

/** Every crushable prop kind is one instanced draw; crushing rewrites one matrix. */
export class PropField {
  private meshes = new Map<PropKind, T.InstancedMesh>();
  private slots = new Map<number, number>();
  private dummy = new T.Object3D();
  constructor(a: TankArt, scene: T.Scene, props: Prop[]) {
    const byKind = new Map<PropKind, Prop[]>();
    for (const p of props) {
      const list = byKind.get(p.kind) ?? [];
      list.push(p);
      byKind.set(p.kind, list);
    }
    for (const [kind, list] of byKind) {
      const mesh = new T.InstancedMesh(
        a.geo(makePropGeometry(a, kind)),
        a.propMat,
        list.length,
      );
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      list.forEach((p, i) => this.slots.set(p.id, i));
      this.meshes.set(kind, mesh);
      scene.add(mesh);
    }
    this.reset(props);
  }
  /** Stand every prop back up for a fresh attempt. */
  reset(props: Prop[]) {
    for (const p of props) this.place(p, 0);
    for (const mesh of this.meshes.values()) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }
  /** `heading` is the direction the hull was travelling, so posts fall away from it. */
  crush(p: Prop, heading: number) {
    this.place(p, 1, heading);
    this.meshes.get(p.kind)!.instanceMatrix.needsUpdate = true;
  }
  private place(p: Prop, flat: number, heading = 0) {
    const d = this.dummy,
      squash = SQUASH[p.kind];
    d.position.set(p.x, 0, p.z);
    d.rotation.set(0, p.yaw, 0);
    d.scale.set(1, 1, 1);
    if (flat) {
      if (squash === 1) {
        // Posts and signs are pushed over along the direction of travel.
        _axis.set(-Math.cos(heading), 0, -Math.sin(heading));
        _fall.setFromAxisAngle(_axis, 1.5);
        d.quaternion.premultiply(_fall);
        d.position.y = 0.08;
      } else {
        d.scale.set(1.25, squash, 1.25);
        d.rotation.y = p.yaw + 0.4;
      }
    }
    d.updateMatrix();
    this.meshes.get(p.kind)!.setMatrixAt(this.slots.get(p.id)!, d.matrix);
  }
}

type Column = {
  x: number;
  z: number;
  height: number;
  width: number;
  drift: number;
  tone: number;
};

/** Smoke standing on the horizon: the beachhead behind, the fight still ahead. */
export class SmokeColumns {
  private pool: BillboardPool;
  private columns: Column[] = [
    // Keep smoke on the village skyline even on the smaller mobile budget.
    { x: -74, z: -114, height: 65, width: 21, drift: 35, tone: 0.045 },
    { x: 48, z: -165, height: 77, width: 24, drift: 43, tone: 0.07 },
    { x: -150, z: 150, height: 110, width: 30, drift: 46, tone: 0.2 },
    { x: 90, z: 210, height: 130, width: 36, drift: 52, tone: 0.16 },
    { x: 200, z: -120, height: 95, width: 26, drift: 40, tone: 0.24 },
    { x: -210, z: -230, height: 105, width: 28, drift: 44, tone: 0.2 },
    { x: -60, z: -470, height: 120, width: 32, drift: 50, tone: 0.17 },
    { x: 120, z: -440, height: 90, width: 24, drift: 36, tone: 0.26 },
  ];
  private puffs: number;
  constructor(scene: T.Scene, touch: boolean) {
    this.puffs = touch ? 6 : 9;
    if (touch) this.columns.length = 6;
    this.pool = new BillboardPool(scene, this.columns.length * this.puffs, {
      blending: 'normal',
      kind: 'smoke',
      renderOrder: 1,
    });
  }
  update(time: number) {
    let n = 0;
    for (let c = 0; c < this.columns.length; c++) {
      const col = this.columns[c];
      const ground = terrainHeight(col.x, col.z);
      for (let k = 0; k < this.puffs; k++) {
        const phase = (time * 0.018 + k / this.puffs + c * 0.37) % 1;
        const size = col.width * (0.55 + phase * 1.7);
        const tone = col.tone + phase * 0.12;
        this.pool.set(
          n++,
          col.x + phase * phase * col.drift + Math.sin(k * 2.1 + c) * 4,
          ground + 6 + phase * col.height,
          col.z + phase * col.drift * 0.25,
          size,
          size * 1.15,
          tone,
          tone * 0.98,
          tone * 0.94,
          Math.sin(Math.PI * Math.min(1, phase * 1.15)) ** 0.7 * 0.7,
          k * 1.9 + phase * 0.8,
          (k * 0.618 + c * 0.31) % 1,
        );
      }
    }
    this.pool.commit(n, time);
  }
  dispose() {
    this.pool.dispose();
  }
}

/** A flight of fighter-bombers crossing the valley: scale, sound, and air cover. */
export class Flyover {
  readonly root = new T.Group();
  /** Seconds until the next pass; the scene exposes the pass to audio. */
  private wait = 14;
  private t = -1;
  active = false;
  constructor(a: TankArt, scene: T.Scene) {
    const plane = new T.Group();
    const skin = a.cachedMat('#4c5442', 0.6);
    a.block(plane, skin, [0, 0, 0], [0.9, 0.9, 8.2]);
    a.block(plane, skin, [0, -0.1, -0.6], [11.6, 0.16, 2.2]);
    a.block(plane, a.pale, [3.6, -0.1, -0.6], [0.9, 0.18, 2.24]);
    a.block(plane, a.pale, [-3.6, -0.1, -0.6], [0.9, 0.18, 2.24]);
    a.block(plane, skin, [0, 0.1, 3.6], [4, 0.12, 1.1]);
    a.block(plane, skin, [0, 0.9, 3.7], [0.12, 1.5, 1.1]);
    a.block(plane, a.dark, [0, 0.55, -1], [0.7, 0.5, 1.6]);
    consolidateTank(plane, a);
    plane.traverse((o) => {
      if (o instanceof T.Mesh) o.castShadow = false;
    });
    for (let i = 0; i < 3; i++) {
      const wing = plane.clone(true);
      wing.position.set((i - 1) * 16, i === 1 ? 0 : -2, i === 1 ? 0 : 13);
      wing.rotation.z = (i - 1) * -0.06;
      this.root.add(wing);
    }
    this.root.visible = false;
    scene.add(this.root);
  }
  /** Returns true on the frame a new pass begins. */
  update(dt: number, x: number, z: number) {
    if (this.t < 0) {
      this.wait -= dt;
      if (this.wait > 0) return false;
      this.t = 0;
      this.active = true;
      this.root.visible = true;
      this.root.userData.x = x + 30;
      this.root.userData.z = z + 420;
      return true;
    }
    this.t += dt;
    const travelled = this.t * 105;
    this.root.position.set(
      this.root.userData.x - travelled * 0.12,
      74,
      this.root.userData.z - travelled,
    );
    this.root.rotation.set(0, 0.12, Math.sin(this.t * 0.9) * 0.05);
    if (travelled > 900) {
      this.t = -1;
      this.wait = 52;
      this.active = false;
      this.root.visible = false;
    }
    return false;
  }
  reset() {
    this.t = -1;
    this.wait = 14;
    this.active = false;
    this.root.visible = false;
  }
}
