import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Breach, Cover } from './map';
import type { makeCover, TankArt } from './art';
import { scatter } from './particles';

type House = ReturnType<typeof makeCover>;

// House batches are non-indexed triangles. Split only triangles that touch
// the opening, interpolating the original normals and texture coordinates.
function cut(source: T.BufferGeometry, planes: T.Plane[]) {
  const { position, normal, uv } = source.attributes;
  const pos: number[] = [],
    normals: number[] = [],
    uvs: number[] = [];
  const point = new T.Vector3();
  const vertex = (i: number) => [
    position.getX(i),
    position.getY(i),
    position.getZ(i),
    normal.getX(i),
    normal.getY(i),
    normal.getZ(i),
    uv.getX(i),
    uv.getY(i),
  ];
  function emit(v: number[]) {
    pos.push(v[0], v[1], v[2]);
    normals.push(v[3], v[4], v[5]);
    uvs.push(v[6], v[7]);
  }
  let changed = false;
  for (let i = 0; i < position.count; i += 3) {
    // Most of the building, including the opposite wall, is untouched.
    if (
      planes.some(
        (p) =>
          p.distanceToPoint(point.fromBufferAttribute(position, i)) > 0 &&
          p.distanceToPoint(point.fromBufferAttribute(position, i + 1)) > 0 &&
          p.distanceToPoint(point.fromBufferAttribute(position, i + 2)) > 0,
      )
    ) {
      for (let k = i; k < i + 3; k++) {
        pos.push(position.getX(k), position.getY(k), position.getZ(k));
        normals.push(normal.getX(k), normal.getY(k), normal.getZ(k));
        uvs.push(uv.getX(k), uv.getY(k));
      }
      continue;
    }
    changed = true;
    let inside = [vertex(i), vertex(i + 1), vertex(i + 2)];
    for (const plane of planes) {
      if (!inside.length) break;
      const next: number[][] = [],
        outside: number[][] = [];
      let a = inside[inside.length - 1];
      let da = plane.distanceToPoint(point.fromArray(a));
      for (const b of inside) {
        const db = plane.distanceToPoint(point.fromArray(b));
        if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
          const t = da / (da - db);
          const intersection = a.map((v, k) => v + (b[k] - v) * t);
          next.push(intersection);
          outside.push(intersection);
        }
        if (db <= 0) next.push(b);
        if (db >= 0) outside.push(b);
        a = b;
        da = db;
      }
      for (let k = 2; k < outside.length; k++) {
        emit(outside[0]);
        emit(outside[k - 1]);
        emit(outside[k]);
      }
      inside = next;
    }
  }
  if (!changed) return source;
  const result = new T.BufferGeometry();
  result.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  result.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  result.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  return result;
}

/** A second direct hit cuts the same opening through both walls. */
function opening(c: Cover, hit: Breach) {
  const { at, normal: n, radius: r } = hit;
  const width = n.x ? c.d : c.w;
  const along = n.z * (at.x - c.x) - n.x * (at.z - c.z);
  const x = T.MathUtils.clamp(
    along,
    -width / 2 + r * 0.59,
    width / 2 - r * 0.59,
  );
  const y = T.MathUtils.clamp(at.y, r * 0.46, c.h - r * 0.55);
  const center = new T.Vector3(
    (n.x * c.w) / 2 + n.z * x,
    y,
    (n.z * c.d) / 2 - n.x * x,
  );
  const matrix = new T.Matrix4()
    .makeRotationY(Math.atan2(n.x, n.z))
    .setPosition(center);
  const seed = c.id * 137 + Math.round(x * 13 + y * 19);
  const random = (i: number) => scatter(seed + i);
  function clampToWall(p: T.Vector3) {
    p.x = T.MathUtils.clamp(p.x, -width / 2 - x + 0.035, width / 2 - x - 0.035);
    p.y = T.MathUtils.clamp(p.y, -y + 0.025, c.h - y - 0.03);
    return p;
  }
  const rim = Array.from({ length: 10 }, (_, i) => {
    const angle = (i * Math.PI) / 5;
    const size = r * (0.9 + random(i) * 0.14);
    return clampToWall(
      new T.Vector3(Math.cos(angle) * size, Math.sin(angle) * size * 0.88, 0),
    );
  });
  const depth = hit.through ? (n.x ? c.w : c.d) : 0;
  const planes = depth ? [] : [new T.Plane(new T.Vector3(0, 0, -1), -0.95)];
  for (let i = 0; i < rim.length; i++) {
    const a = rim[i],
      b = rim[(i + 1) % rim.length];
    const outward = new T.Vector3(b.y - a.y, a.x - b.x, 0);
    if (outward.lengthSq() > 0.0001)
      planes.push(
        new T.Plane().setFromNormalAndCoplanarPoint(outward.normalize(), a),
      );
  }
  planes.forEach((p) => p.applyMatrix4(matrix));
  return { matrix, planes, rim, random, y, clampToWall, depth };
}

// One coloured batch for the dark interior, exposed courses, splintered
// timber and rubble. These do not compete with the transient fragment pool.
function lining(h: ReturnType<typeof opening>) {
  const pieces: T.BufferGeometry[] = [];
  const { rim, random } = h;
  function add(g: T.BufferGeometry, tint: number) {
    const color = new T.Color(tint);
    const colors = new T.Float32BufferAttribute(
      new Float32Array(g.attributes.position.count * 3),
      3,
    );
    for (let i = 0; i < colors.count; i++)
      colors.setXYZ(i, color.r, color.g, color.b);
    g.setAttribute('color', colors);
    pieces.push(g);
  }
  function block(
    x: number,
    y: number,
    z: number,
    w: number,
    height: number,
    d: number,
    tint: number,
    tilt: number,
    yaw = 0,
  ) {
    const g = new T.BoxGeometry(w, height, d).toNonIndexed();
    g.rotateZ(tilt).rotateY(yaw).translate(x, y, z);
    add(g, tint);
  }
  // The recess narrows into a charred interior. Use the actual cut outline
  // as the lip, with a ragged margin of stripped render and branching cracks.
  const chips: number[] = [];
  function tri(a: T.Vector3, b: T.Vector3, c: T.Vector3) {
    chips.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  }
  function strip(a: T.Vector3, b: T.Vector3, c: T.Vector3, d: T.Vector3) {
    tri(a, b, c);
    tri(a, c, d);
  }
  function batch(tint: number) {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(chips, 3));
    g.setAttribute(
      'uv',
      new T.Float32BufferAttribute(
        chips.flatMap((v, i) => (i % 3 === 2 ? [] : [v * 0.45])),
        2,
      ),
    );
    g.computeVertexNormals();
    add(g, tint);
    chips.length = 0;
  }
  const rear = rim.map((p) =>
    p
      .clone()
      .multiplyScalar(h.depth ? 1 : 0.84)
      .setZ(-(h.depth || 1.65)),
  );
  for (let i = 0; i < rim.length; i++) {
    const j = (i + 1) % rim.length;
    strip(rim[i], rim[j], rear[j], rear[i]);
    if (!h.depth) tri(rear[i], rear[j], new T.Vector3(0, 0, -1.7));
  }
  batch(0x231b16);
  const clay = [0x98452b, 0x86422d, 0xc27847, 0x633121, 0xac8464, 0x53382b];
  for (let i = 0; i < rim.length; i++) {
    const a = rim[i],
      b = rim[(i + 1) % rim.length];
    const count = Math.max(1, Math.ceil(a.distanceTo(b) / 0.29));
    let previous = a.clone().setZ(0.016);
    for (let j = 0; j < count; j++) {
      const k = 100 + i * 90 + j * 6;
      const p = a
        .clone()
        .lerp(b, j / count)
        .setZ(0.016);
      const q = a
        .clone()
        .lerp(b, (j + 1) / count)
        .setZ(0.016);
      const chipped = h.clampToWall(
        q.clone().multiplyScalar(j === count - 1 ? 1 : 1.04 + random(k) * 0.31),
      );
      strip(p, q, chipped, previous);
      previous = chipped;
      // Uneven surviving rows project into the opening.
      const brick = p
        .clone()
        .lerp(q, 0.5)
        .multiplyScalar(0.79 + random(k + 1) * 0.28);
      if (random(k + 2) > 0.14)
        block(
          brick.x,
          Math.round(brick.y / 0.3) * 0.3,
          -0.3 + random(k) * 0.14,
          0.42 + random(k + 3) * 0.54,
          0.27 + random(k) * 0.12,
          0.51,
          clay[Math.floor(random(k + 4) * clay.length)],
          (random(k) - 0.5) * 0.41,
          random(k + 1) * 0.39,
        );
      if (random(k + 4) > 0.37) continue;
      let tip = chipped;
      for (let step = 0; step < 5; step++) {
        const next = h.clampToWall(
          tip
            .clone()
            .addScaledVector(p, 0.06 + random(k + 5) * 0.12)
            .add(
              new T.Vector3(
                random(k + step + 8) * 0.38 - 0.19,
                random(k + step + 13) * 0.38 - 0.19,
                0,
              ),
            ),
        );
        const edge = tip
          .clone()
          .add(
            new T.Vector3(-p.y, p.x, 0)
              .normalize()
              .multiplyScalar(0.07 - step * 0.012),
          );
        tri(tip, next, h.clampToWall(edge));
        tip = next;
      }
    }
  }
  batch(0x49352a);
  const span = rim[0].x - rim[5].x;
  block(
    -span * 0.12,
    -span * 0.17,
    -0.85,
    0.17,
    span * 0.55,
    0.21,
    0x755241,
    0.32,
  );
  block(0, -span * 0.23, -0.9, span * 0.86, 0.15, 0.24, 0x72523f, -0.16);
  for (let i = 0; i < 43; i++) {
    const k = 600 + i * 4;
    const z = random(k) * 1.8;
    block(
      (random(k + 1) - 0.5) * span * 1.34,
      -h.y + 0.1 + random(k + 2) * (1 - z / 1.8) * 0.48,
      0.18 + z,
      0.3 + random(k + 2) * 0.47,
      0.24,
      0.37,
      clay[i % clay.length],
      random(k) * 0.72 - 0.36,
      random(k + 3) * Math.PI,
    );
  }
  const merged = mergeGeometries(pieces, false)!;
  pieces.forEach((g) => g.dispose());
  return merged.applyMatrix4(h.matrix);
}

export class HouseDamage {
  private originals = new Map<T.Mesh, T.BufferGeometry>();
  private details = new T.Group();
  private applied?: Breach[];
  constructor(
    private model: House,
    private art: TankArt,
  ) {
    model.root.add(this.details);
  }
  update(c: Cover) {
    this.details.visible = c.health > 0;
    if (this.applied === c.breaches) return;
    this.reset();
    this.applied = c.breaches;
    for (const hit of c.breaches ?? []) {
      const hole = opening(c, hit);
      for (const group of [this.model.intact, ...this.model.collapseParts]) {
        const planes = hole.planes.map((p) =>
          p.clone().translate(group.position.clone().negate()),
        );
        for (const mesh of group.children) {
          if (!(mesh instanceof T.Mesh)) continue;
          const old = mesh.geometry;
          if (!old.boundingBox) old.computeBoundingBox();
          if (
            planes.some(
              (p) =>
                !p.intersectsBox(old.boundingBox) &&
                p.distanceToPoint(old.boundingBox.min) > 0,
            )
          )
            continue;
          const result = cut(old, planes);
          if (result === old) continue;
          if (this.originals.has(mesh)) old.dispose();
          else this.originals.set(mesh, old);
          mesh.geometry = result;
        }
      }
      const mat = this.art.cachedMat('#fffefa', 0.99);
      mat.vertexColors = true;
      mat.color.setScalar(1.85);
      mat.side = T.DoubleSide;
      mat.map = this.art.stone.map;
      mat.normalMap = this.art.stone.normalMap;
      const debris = new T.Mesh(lining(hole), mat);
      debris.receiveShadow = true;
      this.details.add(debris);
    }
  }
  reset() {
    for (const [mesh, original] of this.originals) {
      mesh.geometry.dispose();
      mesh.geometry = original;
    }
    this.originals.clear();
    for (const child of this.details.children)
      if (child instanceof T.Mesh) child.geometry.dispose();
    this.details.clear();
    this.applied = undefined;
  }
}
