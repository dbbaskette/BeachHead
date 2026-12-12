import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { assetUrl } from '../asset-url';
import { shoreline, terrainHeight } from './targets';
import type { AirTarget } from './types';
import { coastalMaterial, paintTexture } from './surfaces';
import {
  buildLandingCraft,
  buildTruck,
  gunTub,
  soldier,
} from './landing-craft';
import { transportBeam, transportHullGeometry } from './transport-hull';
export { makeAirframe } from './aircraft';

/** Every mesh shares scene-owned resources; retry only restores transforms. */
export class AirArt {
  geometries = new Set<THREE.BufferGeometry>();
  materials = new Set<THREE.Material>();
  textures = new Set<THREE.Texture>();
  box = this.geo(new THREE.BoxGeometry(1, 1, 1));
  sphere = this.geo(new THREE.SphereGeometry(1, 12, 8));
  cylinder = this.geo(new THREE.CylinderGeometry(1, 1, 1, 12));
  fender = this.geo(new THREE.TorusGeometry(0.65, 0.2, 6, 12));
  olive = this.mat('#555c3e', 0.72);
  steel = this.mat('#555e60', 0.57);
  dark = this.mat('#1f292b', 0.74);
  rubber = this.mat('#181b1a', 1);
  sand = this.mat('#aa9b71', 0.95);
  pale = this.mat('#bdbbae', 0.7);
  red = this.mat('#913c2a', 0.7);
  glass = this.mat('#99c5cc', 0.18);
  wood = this.mat('#74634a', 0.95);
  helmet = this.geo(new THREE.SphereGeometry(1, 8, 5));
  /** Ridge tent: apex up, ridge along z. */
  prism = this.geo(
    new THREE.CylinderGeometry(1, 1, 1, 3).rotateX(-Math.PI / 2),
  );
  drab = this.mat('#4d5238', 0.95);
  canvas = this.mat('#6f6a4c', 0.98);
  lifering = this.mat('#c4572f', 0.85);
  paint = paintTexture();
  /** Stencilled hull numbers, two across and four down; absent without a DOM. */
  numbers: THREE.MeshStandardMaterial | null = null;
  constructor() {
    this.textures.add(this.paint);
    for (const material of [this.olive, this.steel, this.pale])
      material.map = this.paint;
    if (typeof document === 'undefined') return;
    const sheet = document.createElement('canvas');
    sheet.width = sheet.height = 256;
    const c = sheet.getContext('2d');
    if (!c) return;
    c.fillStyle = '#ffffff';
    c.font = 'bold 50px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    ['214', '37', '508', '62', '145', '83', '326', '71'].forEach((label, i) =>
      c.fillText(label, (i % 2) * 128 + 64, Math.floor(i / 2) * 64 + 34),
    );
    const map = new THREE.CanvasTexture(sheet);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
    this.textures.add(map);
    this.numbers = new THREE.MeshStandardMaterial({
      map,
      color: '#d9d8cc',
      roughness: 0.85,
      alphaTest: 0.45,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.materials.add(this.numbers);
  }
  geo<T extends THREE.BufferGeometry>(g: T) {
    this.geometries.add(g);
    return g;
  }
  mat(color: string, roughness: number) {
    const m = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness: roughness < 0.75 ? 0.28 : 0,
    });
    this.materials.add(m);
    return m;
  }
  mesh(
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    p: number[],
    scale: number[],
  ) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(p[0], p[1], p[2]);
    m.scale.set(scale[0], scale[1], scale[2]);
    parent.add(m);
    return m;
  }
  block(
    parent: THREE.Object3D,
    mat: THREE.Material,
    p: number[],
    scale: number[],
  ) {
    return this.mesh(parent, this.box, mat, p, scale);
  }
  texture(path: string, color = false) {
    const t = new THREE.TextureLoader().load(assetUrl('/textures/' + path));
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    this.textures.add(t);
    return t;
  }
  dispose() {
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
    this.textures.forEach((t) => t.dispose());
    this.geometries.clear();
    this.materials.clear();
    this.textures.clear();
  }
}

export function makeTargetModel(a: AirArt, t: AirTarget) {
  const root = new THREE.Group(),
    detail = new THREE.Group();
  root.add(detail);
  root.name = t.id;
  const landing = t.kind === 'craft' || t.kind === 'carrier',
    tint =
      t.kind === 'command'
        ? '#677980'
        : t.kind === 'truck'
          ? '#657047'
          : landing
            ? '#7b878c'
            : '#687263';
  const hull = a.mat(tint, landing ? 0.78 : 0.72);
  hull.map = a.paint;
  let trim: THREE.MeshStandardMaterial | null = null;
  if (landing) {
    // The lofted skin carries boot-topping and plate tones as vertex colours,
    // so the rest of the paintwork needs a material of its own.
    hull.vertexColors = true;
    trim = a.mat(tint, 0.74);
    trim.map = a.paint;
    buildLandingCraft(
      a,
      root,
      detail,
      hull,
      trim,
      t.half.x * 2,
      t.half.z * 2,
      t.kind === 'carrier',
      (Number(t.id.split('-')[1]) || 0) + (t.kind === 'carrier' ? 5 : 0),
    );
  } else if (t.kind === 'command') {
    // The hit box stays generous; the visible hull is a slimmer ship inside it.
    const length = 124,
      width = 40,
      edge = (z: number) => transportBeam((length / 2 - z) / length) * width;
    hull.vertexColors = true;
    a.mesh(
      root,
      transportHullGeometry(length, width),
      hull,
      [0, 0, 0],
      [1, 1, 1],
    );
    for (const side of [-1, 1]) {
      for (const z of [-25, -13, -1, 11, 23, 35]) {
        a.block(detail, a.pale, [side * width * 0.46, 8, z], [0.25, 3.3, 0.25]);
        a.block(
          detail,
          a.dark,
          [side * (edge(z) - 0.25), 4.5, z],
          [0.16, 1, 1.6],
        );
      }
      a.block(detail, a.pale, [side * width * 0.46, 9.5, 5], [0.3, 0.3, 62]);
      for (const z of [28, 42])
        a.mesh(
          detail,
          a.sphere,
          a.pale,
          [side * width * 0.36, 9, z],
          [3, 2, 7],
        );
    }
    for (const z of [-8, 38]) {
      a.mesh(detail, a.cylinder, a.steel, [0, 8, z], [4, 3, 4]);
      a.block(detail, a.dark, [0, 10, z - 5], [0.8, 0.8, 11]);
    }
    a.block(
      root,
      a.pale,
      [0, 10, length * 0.12],
      [width * 0.57, 13, length * 0.26],
    );
    a.block(
      root,
      a.steel,
      [0, 17, length * 0.12],
      [width * 0.64, 1.3, length * 0.29],
    );
    for (let n = 0; n < 5; n++)
      a.block(
        detail,
        a.dark,
        [-width * 0.22 + n * width * 0.11, 14, -length * 0.017],
        [width * 0.065, 2, 0.3],
      );
    for (const z of [-13, 13]) {
      a.mesh(root, a.cylinder, a.dark, [0, 22, z], [4, 16, 4]);
      a.mesh(root, a.cylinder, a.pale, [0, 28, z], [4.2, 2.8, 4.2]);
    }
    const mast = a.mesh(
      detail,
      a.cylinder,
      a.steel,
      [0, 31, -length * 0.25],
      [0.4, 39, 0.4],
    );
    mast.name = 'command-mast';
    a.block(detail, a.steel, [0, 37, -length * 0.25], [24, 0.5, 0.5]);
    const flag = a.block(root, a.red, [4, 44, -length * 0.25], [8, 5, 0.15]);
    flag.rotation.y = 0.3;
    for (const z of [-40, -29, -18])
      a.block(root, a.pale, [0, 6.6, z], [width * 0.55, 0.25, 4]);
    // A wheelhouse over the bridge, cargo booms and deck guns.
    a.block(root, a.steel, [0, 17.4, 1], [width * 0.86, 0.5, 6]);
    a.block(root, a.pale, [0, 19.6, 6], [width * 0.36, 4, 12]);
    a.block(root, a.steel, [0, 21.8, 6], [width * 0.4, 0.5, 13.5]);
    a.block(detail, a.dark, [0, 20.1, -0.1], [width * 0.3, 1.4, 0.3]);
    for (const z of [-13, 13])
      a.mesh(root, a.cylinder, a.dark, [0, 29.9, z], [4.3, 1, 4.3]);
    for (const side of [-1, 1]) {
      const boom = a.block(
        detail,
        a.steel,
        [side * 5, 15.5, -22],
        [0.4, 0.4, 24],
      );
      boom.rotation.set(0.42, side * 0.2, 0);
      for (const z of [26, 30, 40, 44])
        a.block(detail, a.dark, [side * width * 0.41, 9.6, z], [0.25, 5, 0.25]);
      for (let i = 0; i < 9; i++)
        a.mesh(
          detail,
          a.cylinder,
          a.dark,
          [side * (edge(-34 + i * 9.5) - 0.3), 3.2, -34 + i * 9.5],
          [0.45, 0.12, 0.45],
        ).rotation.z = Math.PI / 2;
    }
    gunTub(a, root, detail, a.pale, 0, 6.4, -47, 4.2, 2.4);
    gunTub(a, root, detail, a.pale, 0, 6.4, 53, 4.2, 2.4);
  } else if (t.kind === 'truck') {
    buildTruck(a, root, detail, hull);
  } else if (t.kind === 'flak') {
    // Sandbagged pit, two courses high, around a pedestal-mounted gun.
    a.mesh(root, a.cylinder, a.sand, [0, 0.35, 0], [7.4, 0.7, 7.4]);
    for (let tier = 0; tier < 2; tier++)
      for (let i = 0; i < 16; i++) {
        const angle = (i + tier * 0.5) * (Math.PI / 8);
        const bag = a.mesh(
          tier === 0 ? root : detail,
          a.helmet,
          a.canvas,
          [Math.sin(angle) * 6.3, 1.05 + tier * 0.85, Math.cos(angle) * 6.3],
          [1.35, 0.56, 0.82],
        );
        bag.rotation.y = angle;
      }
    a.block(root, a.dark, [0, 0.85, 0], [6.6, 0.3, 0.7]);
    a.block(root, a.dark, [0, 0.85, 0], [0.7, 0.3, 6.6]);
    a.mesh(root, a.cylinder, a.steel, [0, 1.9, 0], [0.9, 1.9, 0.9]);
    a.block(root, hull, [0, 3.3, 0.2], [1.7, 1.3, 2.8]);
    const elevation = 0.75,
      up = Math.sin(elevation),
      out = -Math.cos(elevation),
      along = (d: number, lift = 0) => [
        0,
        3.5 + up * d - out * lift,
        out * d + up * lift,
      ];
    for (const [d, lift, radius, size, material] of [
      [3.6, 0, 0.24, 8.6, a.dark],
      [7.7, 0, 0.38, 0.9, a.dark],
      [1.5, 0.55, 0.32, 3.2, a.steel],
    ] as const) {
      const tube = a.mesh(root, a.cylinder, material, along(d, lift), [
        radius,
        size,
        radius,
      ]);
      tube.rotation.x = elevation - Math.PI / 2;
    }
    for (const side of [-1, 1]) {
      const shield = a.block(
        root,
        hull,
        [side * 1.55, 4.2, -0.9],
        [2.3, 3.1, 0.14],
      );
      shield.rotation.set(-0.28, side * -0.22, 0);
      a.block(detail, a.wood, [side * 3.5, 1.15, 2.6], [1.7, 0.9, 1.05]);
      a.block(detail, a.wood, [side * 3.4, 1.95, 2.7], [1.5, 0.7, 0.95]);
    }
    soldier(a, detail, -2.3, 0.7, 1.3, 0.4);
    soldier(a, detail, 2.2, 0.7, 1.6, -0.5);
    soldier(a, detail, 3.5, 0.7, -2.4, 1.2);
    for (let i = 0; i < 5; i++)
      a.mesh(
        detail,
        a.cylinder,
        a.pale,
        [-3.6 + i * 0.42, 0.95, -2.9 + (i % 2) * 0.3],
        [0.14, 0.9, 0.14],
      );
  } else {
    // Supply dump: banded crate stacks, tarpaulins, a fuel line and a ridge tent.
    const stacks = [
      [-7.5, -7, 5, 5, 4],
      [-0.5, -8, 6.5, 4, 5.5],
      [7, -6.5, 5, 5.5, 3],
      [-8, 0.5, 4.5, 6, 5],
      [8, 1, 4.5, 5, 4.5],
      [-6.5, 8, 6.5, 4.5, 3],
    ];
    stacks.forEach(([x, z, w, d, h], n) => {
      const turn = Math.sin(n * 5.3) * 0.22,
        crate = a.block(
          root,
          n % 3 === 1 ? a.olive : a.wood,
          [x, h / 2, z],
          [w, h, d],
        );
      crate.rotation.y = turn;
      for (const k of [0.3, 0.72]) {
        const band = a.block(
          detail,
          a.dark,
          [x, h * k, z],
          [w + 0.1, 0.14, d + 0.1],
        );
        band.rotation.y = turn;
      }
      if (n % 2 === 0) {
        const tarp = a.block(
          root,
          a.canvas,
          [x, h + 0.14, z],
          [w + 0.7, 0.3, d + 0.7],
        );
        tarp.rotation.y = turn + 0.06;
      } else {
        const top = a.block(
          detail,
          a.wood,
          [x + 0.6, h + 0.8, z - 0.3],
          [w * 0.45, 1.6, d * 0.5],
        );
        top.rotation.y = turn - 0.3;
      }
    });
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 3; j++) {
        const x = 2.2 + i * 2.35,
          z = 6 + j * 2.35;
        a.mesh(root, a.cylinder, a.drab, [x, 1.6, z], [1.05, 3.2, 1.05]);
        a.mesh(detail, a.cylinder, a.pale, [x, 2.5, z], [1.08, 0.16, 1.08]);
        a.mesh(detail, a.cylinder, a.dark, [x, 3.22, z], [0.92, 0.06, 0.92]);
      }
    a.mesh(root, a.prism, a.canvas, [0.5, 1.3, 0.5], [3.3, 2.6, 7.5]);
    a.block(detail, a.dark, [0.5, 1.2, -3.3], [1.5, 2.3, 0.08]);
    for (const z of [-3.6, 4.6])
      a.mesh(detail, a.cylinder, a.wood, [0.5, 2.1, z], [0.1, 4.2, 0.1]);
    for (let i = 0; i < 6; i++)
      a.block(
        detail,
        a.drab,
        [-2.6 + (i % 3) * 0.75, 0.6, 4.6 + Math.floor(i / 3) * 1.2],
        [0.55, 1.2, 0.9],
      );
  }
  // Ribs, rails, cargo, fenders and static target hulls share one draw per material.
  const mergeStaticChildren = (
    container: THREE.Object3D,
    skip = new Set<THREE.Object3D>(),
  ) => {
    const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const rawUnshared = new Set<THREE.BufferGeometry>();
    for (const child of container.children.slice()) {
      if (
        skip.has(child) ||
        !(child instanceof THREE.Mesh) ||
        Array.isArray(child.material)
      )
        continue;
      child.updateMatrix();
      const raw = child.geometry;
      if (!a.geometries.has(raw)) rawUnshared.add(raw);
      const geometry = (
        raw.index ? raw.toNonIndexed() : raw.clone()
      ).applyMatrix4(child.matrix);
      const group = batches.get(child.material) ?? [];
      group.push(geometry);
      batches.set(child.material, group);
      container.remove(child);
    }
    rawUnshared.forEach((geometry) => geometry.dispose());
    for (const [material, geometries] of batches) {
      const merged = mergeGeometries(geometries, false);
      if (merged) container.add(new THREE.Mesh(a.geo(merged), material));
      geometries.forEach((geometry) => geometry.dispose());
    }
  };
  mergeStaticChildren(detail);
  const ramp = root.getObjectByName('ramp');
  // Keep the ramp articulated at its bow hinge while combining its ribs per material.
  if (ramp) mergeStaticChildren(ramp);
  const keepSeparate = new Set<THREE.Object3D>([detail]);
  if (ramp) keepSeparate.add(ramp);
  mergeStaticChildren(root, keepSeparate);
  root.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      const transparent =
        !Array.isArray(object.material) && object.material.transparent;
      object.castShadow = !transparent;
      object.receiveShadow = true;
    }
  });
  return {
    root,
    detail,
    hull,
    trim,
    tint: new THREE.Color(tint),
    worn: new THREE.Color(tint).multiplyScalar(0.72),
    ramp: ramp ?? null,
  };
}

function surfaceDetailBump() {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  let s = 21911;
  for (let i = 0; i < size * size; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const x = i % size;
    const y = Math.floor(i / size);
    const wave = Math.sin(x * 0.25 + y * 0.17) * 26;
    const v = Math.max(
      0,
      Math.min(255, Math.round(128 + wave + ((s >>> 24) - 128) * 0.55)),
    );
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.needsUpdate = true;
  return tex;
}

function grassTuftGeometry() {
  const positions: number[] = [];
  const uvs: number[] = [];
  for (let i = 0; i < 3; i++) {
    const angle = (i * Math.PI) / 3;
    const dx = Math.cos(angle) * 0.55;
    const dz = Math.sin(angle) * 0.55;
    const nx = -Math.sin(angle) * 0.14;
    const nz = Math.cos(angle) * 0.14;
    positions.push(
      -dx,
      0,
      -dz,
      dx,
      0,
      dz,
      dx * 0.6 + nx,
      1,
      dz * 0.6 + nz,
      -dx,
      0,
      -dz,
      dx * 0.6 + nx,
      1,
      dz * 0.6 + nz,
      -dx * 0.6 + nx,
      1,
      -dz * 0.6 + nz,
    );
    uvs.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

export function makeCoast(a: AirArt) {
  const root = new THREE.Group();
  root.name = 'air-coast';
  const geo = a.geo(new THREE.PlaneGeometry(1700, 9000, 100, 300));
  geo.rotateX(-Math.PI / 2);
  geo.translate(750, 0, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i),
      inland = -60 + 1640 * Math.pow((i % 101) / 100, 1.6),
      x = shoreline(z) + inland;
    pos.setXYZ(
      i,
      x,
      inland < 0 ? Math.max(-3, inland * 0.06) : terrainHeight(x, z),
      z,
    );
  }
  geo.computeVertexNormals();
  const sand = a.texture('pillbox-sand-diffuse.webp', true),
    normal = a.texture('pillbox-sand-normal.webp');
  const mat = coastalMaterial(sand, normal);
  a.materials.add(mat);
  const land = new THREE.Mesh(geo, mat);
  land.receiveShadow = true;
  root.add(land);
  let seed = 58173;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let rockSeed = 91417;
  const rockRand = () => {
    rockSeed = (Math.imul(rockSeed, 1664525) + 1013904223) >>> 0;
    return rockSeed / 4294967296;
  };
  const stone = a.geo(new THREE.IcosahedronGeometry(1, 1));
  const coastalBump = surfaceDetailBump();
  a.textures.add(coastalBump);
  const rockMat = a.mat('#6e6a5c', 0.94);
  rockMat.map = a.paint;
  rockMat.bumpMap = coastalBump;
  rockMat.bumpScale = 0.08;
  const grassMat = a.mat('#ffffff', 0.98);
  grassMat.side = THREE.DoubleSide;
  const grassGeo = a.geo(grassTuftGeometry());
  const rocks = new THREE.InstancedMesh(stone, rockMat, 240),
    grass = new THREE.InstancedMesh(grassGeo, grassMat, 600),
    obstacles = new THREE.InstancedMesh(a.box, a.dark, 480);
  const object = new THREE.Object3D();
  const tint = new THREE.Color();
  for (let i = 0; i < 600; i++) {
    const z = random() * 8400 - 4200,
      x = shoreline(z) + 85 + random() * 620,
      y = terrainHeight(x, z);
    object.position.set(x, y, z);
    object.scale.set(
      1.2 + random() * 2.5,
      0.7 + random() * 1.4,
      1.2 + random() * 2.5,
    );
    object.rotation.set(0, random() * 6.28, (random() - 0.5) * 0.2);
    object.updateMatrix();
    grass.setMatrixAt(i, object.matrix);
    tint.setHSL(
      0.2 + random() * 0.055,
      0.25 + random() * 0.15,
      0.26 + random() * 0.14,
    );
    grass.setColorAt(i, tint);
    if (i < 240) {
      const rz = rockRand() * 8400 - 4200,
        rx = shoreline(rz) + 50 + rockRand() * 620,
        ry = terrainHeight(rx, rz);
      object.position.set(rx, ry + 0.25, rz);
      object.scale.set(
        1 + rockRand() * 3,
        0.6 + rockRand() * 1.8,
        1 + rockRand() * 4,
      );
      object.rotation.set(
        rockRand() * 0.4,
        rockRand() * 6.28,
        rockRand() * 0.4,
      );
      object.updateMatrix();
      rocks.setMatrixAt(i, object.matrix);
    }
    if (i < 160) {
      const zz = -2200 + (i % 80) * 55 + random() * 16,
        xx = shoreline(zz) + 35 + Math.floor(i / 80) * 33 + random() * 8;
      for (let beam = 0; beam < 3; beam++) {
        object.position.set(xx, terrainHeight(xx, zz) + 1.7, zz);
        object.scale.set(0.35, 5, 0.35);
        object.rotation.set(
          beam === 2 ? Math.PI / 2 : 0.72,
          beam * 0.9,
          beam === 0 ? 0.8 : -0.8,
        );
        object.updateMatrix();
        obstacles.setMatrixAt(i * 3 + beam, object.matrix);
      }
    }
  }
  grass.instanceMatrix.needsUpdate = true;
  if (grass.instanceColor) grass.instanceColor.needsUpdate = true;
  root.add(rocks, grass, obstacles);
  // Four overlapping lobes already define each silhouette. Shade their
  // undersides in the mesh so they read as foliage even without shadows.
  const crown = a.geo(new THREE.IcosahedronGeometry(1, 0));
  const vertices = crown.attributes.position;
  const colors = new THREE.BufferAttribute(
    new Float32Array(vertices.count * 3),
    3,
  );
  for (let i = 0; i < vertices.count; i++) {
    const light = 0.77 + vertices.getY(i) * 0.38;
    colors.setXYZ(i, light, light, light * 0.92);
  }
  crown.setAttribute('color', colors);
  const trunks = new THREE.InstancedMesh(
    a.geo(new THREE.CylinderGeometry(0.55, 1, 1, 6, 1, true)),
    a.wood,
    280,
  );
  const foliage = a.mat('#4a5735', 0.97);
  foliage.vertexColors = true;
  const crowns = new THREE.InstancedMesh(crown, foliage, 1120);
  crowns.name = 'coastal-canopies';
  for (let i = 0; i < 280; i++) {
    const cluster = Math.floor(i / 14),
      cx = 420 + (cluster % 4) * 240,
      cz = -3900 + Math.floor(cluster / 4) * 1800;
    const x = cx + (random() - 0.5) * 280,
      z = cz + (random() - 0.5) * 1500,
      height = 9 + random() * 16,
      y = terrainHeight(x, z);
    object.position.set(x, y + height * 0.36, z);
    object.rotation.set(0, random() * 6.28, 0);
    object.scale.set(
      0.35 + height * 0.025,
      height * 0.72,
      0.35 + height * 0.025,
    );
    object.updateMatrix();
    trunks.setMatrixAt(i, object.matrix);
    for (let lobe = 0; lobe < 4; lobe++) {
      object.position.set(
        x + (random() - 0.5) * height * 0.45,
        y + height * (0.55 + random() * 0.3),
        z + (random() - 0.5) * height * 0.45,
      );
      object.scale.set(
        height * (0.2 + random() * 0.16),
        height * (0.22 + random() * 0.2),
        height * (0.2 + random() * 0.16),
      );
      object.rotation.set(random() * 0.35, random() * 6.28, random() * 0.35);
      object.updateMatrix();
      crowns.setMatrixAt(i * 4 + lobe, object.matrix);
      crowns.setColorAt(
        i * 4 + lobe,
        new THREE.Color().setHSL(
          0.2 + random() * 0.045,
          0.2 + random() * 0.15,
          0.54 + random() * 0.18,
        ),
      );
    }
  }
  crowns.castShadow = true;
  trunks.castShadow = true;
  rocks.castShadow = true;
  obstacles.castShadow = true;
  root.add(trunks, crowns);
  const wallGeos: THREE.BufferGeometry[] = [];
  const roofGeos: THREE.BufferGeometry[] = [];
  const buildingWallMat = a.mat('#a8a496', 0.94);
  buildingWallMat.map = a.paint;
  buildingWallMat.bumpMap = coastalBump;
  buildingWallMat.bumpScale = 0.04;
  const buildingRoofMat = a.mat('#4f3c33', 0.9);
  for (let i = 0; i < 6; i++) {
    const z = -2100 + i * 800,
      x = 450 + (i % 2) * 180,
      y = terrainHeight(x, z);
    const wall = (
      a.box.index ? a.box.toNonIndexed() : a.box.clone()
    ).applyMatrix4(
      new THREE.Matrix4().compose(
        new THREE.Vector3(x, y + 7, z),
        new THREE.Quaternion(),
        new THREE.Vector3(32, 14, 20),
      ),
    );
    wallGeos.push(wall);
    const roof = (
      a.box.index ? a.box.toNonIndexed() : a.box.clone()
    ).applyMatrix4(
      new THREE.Matrix4().compose(
        new THREE.Vector3(x, y + 15, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0.08)),
        new THREE.Vector3(37, 3, 25),
      ),
    );
    roofGeos.push(roof);
  }
  const mergedWalls = mergeGeometries(wallGeos, false);
  const mergedRoofs = mergeGeometries(roofGeos, false);
  wallGeos.forEach((g) => g.dispose());
  roofGeos.forEach((g) => g.dispose());
  if (mergedWalls) {
    const wallsMesh = new THREE.Mesh(a.geo(mergedWalls), buildingWallMat);
    wallsMesh.castShadow = wallsMesh.receiveShadow = true;
    root.add(wallsMesh);
  }
  if (mergedRoofs) {
    const roofsMesh = new THREE.Mesh(a.geo(mergedRoofs), buildingRoofMat);
    roofsMesh.castShadow = roofsMesh.receiveShadow = true;
    root.add(roofsMesh);
  }
  return root;
}
