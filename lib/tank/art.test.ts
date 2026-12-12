import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { consolidateTank, makeAlly, makeCover, makeTank, TankArt } from './art';
import { village } from './map';
import { HouseDamage } from './masonry';
void test('rounded and indexed geometry batch together without losing parts or doubling group transforms', () => {
  const parent = new T.Group(),
    root = new T.Group();
  parent.position.set(30, 0, -40);
  root.position.set(4, 0, 2);
  parent.add(root);
  const mat = new T.MeshStandardMaterial(),
    rounded = new RoundedBoxGeometry(2, 2, 2, 2, 0.1),
    sphere = new T.SphereGeometry(1, 12, 8);
  const a = new T.Mesh(rounded, mat),
    b = new T.Mesh(sphere, mat);
  b.position.x = 4;
  root.add(a, b);
  const resources: T.BufferGeometry[] = [];
  consolidateTank(root, {
    geo: <G extends T.BufferGeometry>(g: G) => {
      resources.push(g);
      return g;
    },
  });
  assert.equal(root.children.length, 1);
  const mesh = root.children[0] as T.Mesh;
  mesh.geometry.computeBoundingBox();
  assert.ok(mesh.geometry.boundingBox!.min.x < -0.9);
  assert.ok(mesh.geometry.boundingBox!.max.x > 4.9);
  assert.equal(root.position.x, 4);
  assert.equal(root.position.z, 2);
  assert.ok(mesh.castShadow && mesh.receiveShadow);
  for (const g of resources) g.dispose();
  rounded.dispose();
  sphere.dispose();
  mat.dispose();
});

function houseArt() {
  // Geometry fixture exercises production batching without loading browser textures.
  const a = Object.create(TankArt.prototype) as TankArt;
  a.geometries = new Set();
  a.materials = new Set();
  a.textures = new Set();
  a.rounded = a.geo(new RoundedBoxGeometry(1, 1, 1, 2, 0.08));
  a.box = a.geo(new T.BoxGeometry(1, 1, 1));
  a.stone = a.mat('#aaa', 1);
  a.roof = a.mat('#555', 1);
  a.wood = a.mat('#765', 1);
  a.dark = a.mat('#222', 1);
  return a;
}
void test('intact house stays batched while hidden fracture panels preserve the complete model', () => {
  const a = houseArt();
  const c = village().find((c) => c.kind === 'house')!;
  const model = makeCover(a, c);
  assert.equal(model.fractured.visible, false);
  assert.equal(model.collapseParts.length, 30);
  assert.ok(model.collapseParts.every((part) => part.children.length > 0));
  assert.equal(model.intact.children.length, 4);
  const count = (root: T.Group) => {
    let n = 0;
    root.traverse((o) => {
      if (o instanceof T.Mesh) n += o.geometry.attributes.position.count;
    });
    return n;
  };
  assert.equal(count(model.intact), count(model.fractured));
  const intactBox = new T.Box3().setFromObject(model.intact);
  const fracturedBox = new T.Box3().setFromObject(model.fractured);
  assert.ok(intactBox.min.distanceTo(fracturedBox.min) < 1e-5);
  assert.ok(intactBox.max.distanceTo(fracturedBox.max) < 1e-5);
  a.dispose();
});

void test('makeTank enables shadow casting and receiving across turret, barrel, wheels, and tracks while excluding transparent markings', () => {
  const a = Object.create(TankArt.prototype) as TankArt;
  a.geometries = new Set();
  a.materials = new Set();
  a.textures = new Set();
  a.rounded = a.geo(new RoundedBoxGeometry(1, 1, 1, 2, 0.08));
  a.box = a.geo(new T.BoxGeometry(1, 1, 1));
  a.round = a.geo(new T.SphereGeometry(1, 12, 8));
  a.cylinder = a.geo(new T.CylinderGeometry(1, 1, 1, 12));
  a.fender = a.geo(new T.TorusGeometry(0.65, 0.2, 6, 12));
  a.paint = new T.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  a.textures.add(a.paint);
  a.olive = a.mat('#555c3e', 0.72);
  a.dark = a.mat('#1f292b', 0.74);
  a.pale = a.mat('#bdbbae', 0.7);
  a.rubber = a.mat('#181b1a', 1);
  a.wood = a.mat('#74634a', 0.95);
  a.canvas = a.mat('#b09b70', 0.98);

  const tank = makeTank(a, false);
  let opaqueTurretMeshes = 0;
  let markingMeshes = 0;
  tank.turret.traverse((o) => {
    if (!(o instanceof T.Mesh)) return;
    if (!Array.isArray(o.material) && o.material.transparent) {
      markingMeshes++;
      assert.equal(o.castShadow, false);
      assert.equal(o.receiveShadow, true);
    } else {
      opaqueTurretMeshes++;
      assert.equal(o.castShadow, true);
      assert.equal(o.receiveShadow, true);
    }
  });
  let directOpaqueTurretMeshes = 0;
  for (const child of tank.turret.children) {
    if (
      child instanceof T.Mesh &&
      !Array.isArray(child.material) &&
      !child.material.transparent
    ) {
      directOpaqueTurretMeshes++;
    }
  }
  assert.ok(opaqueTurretMeshes > 0);
  assert.ok(directOpaqueTurretMeshes <= 3);
  assert.equal(markingMeshes, 2);

  let barrelMeshes = 0;
  tank.barrel.traverse((o) => {
    if (o instanceof T.Mesh) {
      barrelMeshes++;
      assert.equal(o.castShadow, true);
      assert.equal(o.receiveShadow, true);
    }
  });
  assert.ok(barrelMeshes > 0 && barrelMeshes <= 2);
  assert.ok(tank.wheelMesh instanceof T.InstancedMesh);
  assert.equal(tank.wheelMesh.count, 12);
  assert.equal(tank.wheelMesh.castShadow, true);
  assert.equal(tank.wheelMesh.receiveShadow, true);
  assert.equal(tank.tracks.geometry, a.trackPad());
  assert.ok(tank.tracks.geometry.index!.count / 3 <= 48);
  assert.ok(tank.tracks.frustumCulled);
  assert.ok(
    tank.tracks.boundingSphere!.containsPoint(new T.Vector3(1.69, 1.26, 2.87)),
  );
  assert.equal(tank.tracks.castShadow, true);
  assert.equal(tank.tracks.receiveShadow, true);
  assert.equal(tank.sprockets.length, 4);
  for (const sprocket of tank.sprockets) {
    assert.equal(sprocket.castShadow, true);
    assert.equal(sprocket.receiveShadow, true);
    assert.ok(Math.abs(Math.abs(sprocket.position.x) - 1.43) < 1e-6);
    assert.ok(Math.abs(sprocket.position.y - 0.62) < 1e-6);
    assert.ok(Math.abs(Math.abs(sprocket.position.z) - 2.15) < 1e-6);
  }
  tank.wheelMesh.dispose();
  tank.tracks.dispose();
  a.dispose();
});

void test('world-space UVs scale scaled house panels while preserving alpha-tested leaf quads, and Panzer/Allies stay distinct', () => {
  const a = Object.create(TankArt.prototype) as TankArt;
  a.geometries = new Set();
  a.materials = new Set();
  a.textures = new Set();
  a.rounded = a.geo(new RoundedBoxGeometry(1, 1, 1, 2, 0.08));
  a.box = a.geo(new T.BoxGeometry(1, 1, 1));
  a.round = a.geo(new T.SphereGeometry(1, 12, 8));
  a.cylinder = a.geo(new T.CylinderGeometry(1, 1, 1, 12));
  a.fender = a.geo(new T.TorusGeometry(0.65, 0.2, 6, 12));
  a.foliage = a.geo(new T.PlaneGeometry(1, 1));
  a.olive = a.mat('#555c3e', 0.72);
  a.dark = a.mat('#1f292b', 0.74);
  a.pale = a.mat('#bdbbae', 0.7);
  a.rubber = a.mat('#181b1a', 1);
  a.wood = a.mat('#74634a', 0.95);
  a.canvas = a.mat('#b09b70', 0.98);
  a.stone = a.mat('#aaa', 0.92);
  a.stone.userData.worldUVScale = 0.5;
  a.roof = a.mat('#555', 0.88);
  a.leaves = a.mat('#99a982', 0.97);
  a.leaves.alphaTest = 0.45;
  a.leaves.userData.preserveUV = true;

  // Scaled house box receives world-scale UV span instead of [0, 1] unit UVs.
  const houseGroup = new T.Group();
  const longWall = new T.Mesh(a.rounded, a.stone);
  longWall.scale.set(12, 4, 0.7);
  houseGroup.add(longWall);
  consolidateTank(houseGroup, a);
  const mergedWall = houseGroup.children[0] as T.Mesh;
  const wuv = mergedWall.geometry.getAttribute('uv');
  let maxU = 0;
  for (let i = 0; i < wuv.count; i++)
    maxU = Math.max(maxU, Math.abs(wuv.getX(i)));
  assert.ok(maxU > 2.5, 'long scaled wall UV spans world metres, not [0, 1]');

  // Alpha-tested leaf card retains exact [0, 1] UVs inside consolidateTank.
  const leafGroup = new T.Group();
  const card = new T.Mesh(a.foliage, a.leaves);
  card.scale.set(4, 4, 1);
  leafGroup.add(card);
  consolidateTank(leafGroup, a);
  const mergedLeaf = leafGroup.children[0] as T.Mesh;
  const luv = mergedLeaf.geometry.getAttribute('uv');
  let leafMin = Infinity,
    leafMax = -Infinity;
  for (let i = 0; i < luv.count; i++) {
    leafMin = Math.min(leafMin, luv.getX(i), luv.getY(i));
    leafMax = Math.max(leafMax, luv.getX(i), luv.getY(i));
  }
  assert.equal(leafMin, 0);
  assert.equal(leafMax, 1);

  // Sherman turret star markings sit outside the curved (1.2, 0.65, 1.48) ellipsoid; Panzer has a longer front silhouette.
  const sherman = makeTank(a, false);
  sherman.turret.traverse((o) => {
    if (
      o instanceof T.Mesh &&
      !Array.isArray(o.material) &&
      o.material.transparent
    ) {
      const pos = o.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const px = pos.getX(i),
          py = pos.getY(i) - 0.35,
          pz = pos.getZ(i) - 0.15;
        const ellip =
          (px * px) / (1.2 * 1.2) +
          (py * py) / (0.65 * 0.65) +
          (pz * pz) / (1.48 * 1.48);
        assert.ok(
          ellip > 1,
          `marking vertex must stay outside turret surface (got ${ellip})`,
        );
      }
    }
  });
  const panzer = makeTank(a, true);
  const shermanBarrelBox = new T.Box3().setFromObject(sherman.barrel);
  const panzerBarrelBox = new T.Box3().setFromObject(panzer.barrel);
  assert.ok(
    panzerBarrelBox.min.z < shermanBarrelBox.min.z - 0.4,
    'Panzer high-velocity barrel extends noticeably further forward than Sherman',
  );
  sherman.wheelMesh.dispose();
  sherman.tracks.dispose();
  panzer.wheelMesh.dispose();
  panzer.tracks.dispose();

  // Allied infantry GI has separate articulated leg/arm groups for walk animation and reuses shared materials.
  const gi = makeAlly(a);
  assert.ok(gi.leftLeg.children.length > 0 && gi.rightLeg.children.length > 0);
  assert.ok(gi.leftArm.children.length > 0 && gi.rightArm.children.length > 0);
  const matsAfterFirstAlly = a.materials.size;
  makeAlly(a);
  assert.equal(a.materials.size, matsAfterFirstAlly);
  a.dispose();
});

void test('damage removes real facade triangles, persists through collapse and resets on retry', () => {
  const art = houseArt();
  const c = village().find((c) => c.kind === 'house')!;
  const model = makeCover(art, c);
  const damage = new HouseDamage(model, art);
  const nearWall = (
    group: T.Group,
    x: number,
    z: number,
    nx: number,
    nz: number,
  ) => {
    model.root.updateMatrixWorld(true);
    const ray = new T.Raycaster(
      new T.Vector3(x + nx * 4, 4, z + nz * 4),
      new T.Vector3(-nx, 0, -nz),
      0,
      4.8,
    );
    return ray.intersectObject(group, true).length > 0;
  };
  const front = (group: T.Group) => nearWall(group, c.x, c.z + c.d / 2, 0, 1);
  const right = (group: T.Group) => nearWall(group, c.x + c.w / 2, c.z, 1, 0);
  assert.ok(front(model.intact) && front(model.fractured));
  const pristine = model.intact.children.map((m) => (m as T.Mesh).geometry);
  c.breaches = [
    {
      at: { x: c.x, y: 4, z: c.z + c.d / 2 },
      normal: { x: 0, y: 0, z: 1 },
      radius: 2.2,
    },
  ];
  damage.update(c);
  assert.ok(!front(model.intact) && !front(model.fractured));
  assert.ok(right(model.intact));
  const damaged = model.intact.children.map((m) => (m as T.Mesh).geometry);
  let disposed = 0;
  damaged.forEach((g, i) => {
    if (g !== pristine[i]) g.addEventListener('dispose', () => disposed++);
  });
  damage.update(c);
  assert.equal(disposed, 0);
  c.breaches = [
    ...c.breaches,
    {
      at: { x: c.x + c.w / 2, y: 4, z: c.z },
      normal: { x: 1, y: 0, z: 0 },
      radius: 2.2,
    },
  ];
  damage.update(c);
  assert.ok(disposed > 0);
  assert.ok(!front(model.intact) && !right(model.intact));
  c.health = 0;
  damage.update(c);
  assert.ok(!front(model.fractured) && !right(model.fractured));
  damage.reset();
  assert.ok(
    front(model.intact) && front(model.fractured) && right(model.intact),
  );
  model.intact.children.forEach((m, i) =>
    assert.equal((m as T.Mesh).geometry, pristine[i]),
  );
  art.dispose();
});
