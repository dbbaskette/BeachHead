import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AirArt } from './art';
import { fuselageGeometry, wingGeometry } from './aircraft';
import { GUNS, RACKS } from './flight';
import { aircraftSkin, aircraftSurfaceMaps } from './surfaces';
import { createBombGeometry } from '../vfx';

/** Slim exterior proportions; the cockpit model is built around the pilot's eye instead. */
const SECTIONS = [
  [-5.05, -0.42, 0.86, 0.86],
  [-4.86, -0.42, 1.08, 1.08],
  [-3.5, -0.42, 1.14, 1.14],
  [-3.05, -0.4, 1.02, 1.08],
  [-1.2, -0.32, 0.94, 1.1],
  [1.1, -0.26, 0.86, 1.04],
  [3.1, -0.16, 0.6, 0.82],
  [5.1, -0.04, 0.36, 0.56],
  [6.8, 0.08, 0.15, 0.3],
  [7.25, 0.12, 0.02, 0.05],
];

function crossTexture() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const c = canvas.getContext('2d')!;
  c.clearRect(0, 0, 128, 128);
  // Straight-armed national cross: white outline around a black core.
  c.fillStyle = '#e9e6da';
  c.fillRect(44, 8, 40, 112);
  c.fillRect(8, 44, 112, 40);
  c.fillStyle = '#16191a';
  c.fillRect(52, 8, 24, 112);
  c.fillRect(8, 52, 112, 24);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function propTexture() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const c = canvas.getContext('2d')!;
  c.translate(128, 128);
  for (let blade = 0; blade < 3; blade++) {
    c.rotate((Math.PI * 2) / 3);
    const sweep = c.createConicGradient(0, 0, 0);
    sweep.addColorStop(0, 'rgba(40,46,46,0)');
    sweep.addColorStop(0.06, 'rgba(40,46,46,0.5)');
    sweep.addColorStop(0.2, 'rgba(40,46,46,0)');
    sweep.addColorStop(1, 'rgba(40,46,46,0)');
    c.fillStyle = sweep;
    c.beginPath();
    c.arc(0, 0, 126, 0, Math.PI * 2);
    c.fill();
  }
  c.strokeStyle = 'rgba(214,190,96,0.55)';
  c.lineWidth = 5;
  c.beginPath();
  c.arc(0, 0, 122, 0, Math.PI * 2);
  c.stroke();
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A flat lifting surface cut from an outline in the x–z plane, with a little thickness. */
function slab(outline: number[][], thickness: number) {
  const shape = new THREE.Shape(
    outline.map(([x, z]) => new THREE.Vector2(x, z)),
  );
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.4,
    bevelSize: thickness * 0.6,
    bevelSegments: 2,
  });
  g.translate(0, 0, -thickness / 2);
  return g;
}

/**
 * Exterior model for the chase camera. Hardpoints match the simulation's
 * GUNS and RACKS so tracers and bombs leave the drawn weapons.
 */
export function makeChasePlane(a: AirArt) {
  const root = new THREE.Group();
  root.name = 'chase-fighter-bomber';
  const temps: THREE.BufferGeometry[] = [];
  const temp = <T extends THREE.BufferGeometry>(g: T) => {
    temps.push(g);
    return g;
  };
  const maps = aircraftSurfaceMaps();
  a.textures.add(maps.normalMap);
  a.textures.add(maps.roughnessMap);
  const paint = a.mat('#66736a', 0.62);
  paint.map = a.paint;
  paint.normalMap = maps.normalMap;
  paint.roughnessMap = maps.roughnessMap;
  paint.normalScale.set(0.3, 0.3);
  const wingPaint = a.mat('#ffffff', 0.6);
  wingPaint.normalMap = maps.normalMap;
  wingPaint.roughnessMap = maps.roughnessMap;
  wingPaint.normalScale.set(0.3, 0.3);
  const skin = aircraftSkin();
  if (skin) {
    a.textures.add(skin);
    wingPaint.map = skin;
  } else wingPaint.color.set('#66736a');
  const belly = a.mat('#8fa3a8', 0.6),
    yellow = a.mat('#c9a437', 0.62),
    dark = a.mat('#1c2223', 0.7),
    metal = a.mat('#878d88', 0.35),
    frame = a.mat('#39423f', 0.6);
  const smooth = temp(new THREE.SphereGeometry(1, 24, 16));

  a.mesh(root, temp(fuselageGeometry(SECTIONS)), paint, [0, 0, 0], [1, 1, 1]);
  // Pale underside, yellow cowl ring and rudder: period identification colors that read from behind.
  a.mesh(root, smooth, belly, [0, -0.86, -0.6], [0.78, 0.55, 3.6]);
  a.mesh(
    root,
    temp(new THREE.CylinderGeometry(1.16, 1.12, 0.5, 40, 1, true)),
    yellow,
    [0, -0.42, -4.55],
    [1, 1, 1],
  ).rotation.x = Math.PI / 2;
  const fan = a.mesh(
    root,
    temp(new THREE.CircleGeometry(0.9, 32)),
    dark,
    [0, -0.42, -5.06],
    [1, 1, 1],
  );
  fan.rotation.y = Math.PI;
  a.mesh(root, smooth, dark, [0, -0.42, -5.32], [0.46, 0.46, 0.72]);
  for (const side of [-1, 1]) {
    a.mesh(root, temp(wingGeometry(side)), wingPaint, [0, 0, 0], [1, 1, 1]);
    // Wing-root fillet, exhaust stubs and the cannon fairing.
    a.mesh(root, smooth, paint, [side * 0.92, -0.5, 0.15], [0.62, 0.22, 2]);
    for (let n = 0; n < 4; n++)
      a.block(
        root,
        dark,
        [side * 1.13, -0.3, -3.2 + n * 0.3],
        [0.12, 0.14, 0.24],
      );
    a.mesh(root, smooth, paint, [side * 5.2, -0.3, -0.4], [0.2, 0.2, 1.1]);
    const barrel = a.mesh(
      root,
      a.cylinder,
      metal,
      [GUNS[side < 0 ? 0 : 1].x, GUNS[0].y - 0.12, GUNS[0].z - 0.5],
      [0.07, 1.9, 0.07],
    );
    barrel.rotation.x = Math.PI / 2;
    // Tail plane halves.
    a.mesh(
      root,
      temp(
        slab(
          [
            [0, 5.15],
            [side * 2.95, 5.95],
            [side * 3.05, 6.5],
            [side * 2.6, 6.85],
            [0, 6.95],
          ],
          0.1,
        ).rotateX(Math.PI / 2),
      ),
      paint,
      [0, 0.22, 0],
      [1, 1, 1],
    );
    // Wing tip lamps.
    a.mesh(
      root,
      smooth,
      side < 0 ? a.red : a.mat('#3f8a5a', 0.3),
      [side * 8.2, -0.22, 0.2],
      [0.09, 0.06, 0.16],
    );
  }
  // Fin and yellow rudder, cut in the y–z plane.
  const fin = slab(
    [
      [0.2, 5.2],
      [1.95, 6.05],
      [2.2, 6.5],
      [2.2, 6.62],
      [0.1, 6.62],
    ].map(([y, z]) => [z, y]),
    0.12,
  );
  a.mesh(root, temp(fin.rotateY(-Math.PI / 2)), paint, [0, 0, 0], [1, 1, 1]);
  const rudder = slab(
    [
      [0.05, 6.62],
      [2.2, 6.62],
      [2.05, 7.2],
      [1.2, 7.48],
      [0.05, 7.3],
    ].map(([y, z]) => [z, y]),
    0.1,
  );
  a.mesh(
    root,
    temp(rudder.rotateY(-Math.PI / 2)),
    yellow,
    [0, 0, 0],
    [1, 1, 1],
  );
  // Framed blown canopy with a faired spine behind it.
  const glass = new THREE.MeshPhysicalMaterial({
    color: '#9fc4c9',
    roughness: 0.08,
    metalness: 0,
    transparent: true,
    opacity: 0.42,
    envMapIntensity: 1.6,
  });
  a.materials.add(glass);
  a.mesh(root, smooth, glass, [0, 0.52, 0.55], [0.56, 0.62, 1.55]);
  a.mesh(root, smooth, paint, [0, 0.36, 2.7], [0.5, 0.42, 2.4]);
  for (const z of [-0.55, 0.35, 1.35]) {
    const hoop = a.mesh(
      root,
      temp(new THREE.TorusGeometry(0.58, 0.035, 6, 20, Math.PI)),
      frame,
      [0, 0.5, z],
      [1, 1.02, 1],
    );
    hoop.rotation.y = 0;
  }
  a.block(root, frame, [0, 1.1, 0.4], [0.05, 0.04, 1.9]);

  // Merge everything opaque so the airframe costs a handful of draws.
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  for (const child of root.children.slice()) {
    if (
      !(child instanceof THREE.Mesh) ||
      Array.isArray(child.material) ||
      child.material.transparent
    )
      continue;
    child.updateMatrix();
    const geometry = (
      child.geometry.index
        ? child.geometry.toNonIndexed()
        : child.geometry.clone()
    ).applyMatrix4(child.matrix);
    for (const name of Object.keys(geometry.attributes))
      if (!['position', 'normal', 'uv'].includes(name))
        geometry.deleteAttribute(name);
    const group = batches.get(child.material) ?? [];
    group.push(geometry);
    batches.set(child.material, group);
    root.remove(child);
  }
  for (const [material, geometries] of batches) {
    const merged = mergeGeometries(geometries);
    geometries.forEach((geometry) => geometry.dispose());
    if (!merged) throw new Error('Chase aircraft could not be assembled');
    const mesh = new THREE.Mesh(a.geo(merged), material);
    mesh.castShadow = true;
    root.add(mesh);
  }
  temps.forEach((g) => g.dispose());

  const cross = crossTexture();
  if (cross) {
    a.textures.add(cross);
    const decal = new THREE.MeshBasicMaterial({
      map: cross,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    });
    a.materials.add(decal);
    const plane = a.geo(new THREE.PlaneGeometry(1.5, 1.5));
    for (const side of [-1, 1]) {
      const wingCross = a.mesh(
        root,
        plane,
        decal,
        [side * 5.7, -0.13, 0.25],
        [1, 1, 1],
      );
      wingCross.rotation.set(-Math.PI / 2, 0, 0);
      wingCross.rotation.y = side * -0.035;
      const sideCross = a.mesh(
        root,
        plane,
        decal,
        [side * 0.74, -0.12, 3.35],
        [0.72, 0.72, 1],
      );
      sideCross.rotation.y = (side * Math.PI) / 2;
    }
  }

  const prop = new THREE.Group();
  prop.position.set(0, -0.42, -5.2);
  root.add(prop);
  const propMap = propTexture();
  const disc = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    map: propMap,
    transparent: true,
    opacity: propMap ? 0.55 : 0.1,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  a.materials.add(disc);
  if (propMap) a.textures.add(propMap);
  a.mesh(prop, a.geo(new THREE.CircleGeometry(2.05, 48)), disc, [0, 0, 0], [
    1, 1, 1,
  ]);

  const bombGeometry = a.geo(createBombGeometry(1));
  const bombs = RACKS.map((p, i) => {
    const rack = new THREE.Group();
    rack.name = `chase-rack-${i}`;
    rack.position.set(p.x, p.y, p.z);
    root.add(rack);
    const bomb = new THREE.Mesh(bombGeometry, a.olive);
    bomb.rotation.y = Math.PI;
    bomb.scale.setScalar(2.1);
    bomb.castShadow = true;
    rack.add(bomb);
    a.block(root, dark, [p.x, -0.78, p.z], [0.16, 0.5, 0.7]);
    return rack;
  });
  return { root, prop, bombs };
}
