import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { AirArt } from '../air/art';
import { createMuzzleFlashMesh } from '../vfx';
import { BARRELS, EYE_UP, PIVOT } from './simulation';

/** Merge static pieces by material. Propellers and the gun cradle stay separate. */
export function consolidate(root: T.Group, a: AirArt) {
  root.updateMatrixWorld(true);
  const groups = new Map<T.Material, T.BufferGeometry[]>();
  root.traverse((o) => {
    if (o instanceof T.Mesh && !(o instanceof T.InstancedMesh)) {
      const m = o.material as T.Material;
      const g = (
        o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()
      ).applyMatrix4(o.matrixWorld);
      const scale = m.userData.worldUVScale as number | undefined;
      if (scale) {
        const p = g.getAttribute('position');
        const n = g.getAttribute('normal');
        const uv = g.getAttribute('uv');
        if (p && n && uv) {
          for (let i = 0; i < p.count; i++) {
            const ax = Math.abs(n.getX(i)),
              ay = Math.abs(n.getY(i));
            uv.setXY(
              i,
              (ax > 0.6 ? p.getZ(i) : p.getX(i)) * scale,
              (ay > 0.6 ? p.getZ(i) : p.getY(i)) * scale,
            );
          }
          uv.needsUpdate = true;
        }
      }
      if (!groups.has(m)) groups.set(m, []);
      groups.get(m)!.push(g);
    }
  });
  root.clear();
  root.position.set(0, 0, 0);
  root.rotation.set(0, 0, 0);
  for (const [mat, geos] of groups) {
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (merged) {
      const mesh = new T.Mesh(a.geo(merged), mat);
      mesh.castShadow = !mat.transparent;
      mesh.receiveShadow = true;
      root.add(mesh);
    }
  }
}
function panelTexture(a: AirArt) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const c = canvas.getContext('2d')!;
  const img = c.createImageData(512, 512);
  const data = img.data;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 0xa9;
    data[i + 1] = 0xaa;
    data[i + 2] = 0xa1;
    data[i + 3] = 255;
  }
  let seed = 710;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 13000; i++) {
    const dark = rand() > 0.4;
    const alpha = rand() * 0.14;
    const inv = 1 - alpha;
    const sr = dark ? 20 : 240;
    const sg = dark ? 25 : 235;
    const sb = dark ? 18 : 207;
    const x = rand() * 512;
    const y = rand() * 512;
    const rw = rand() * 3 + 0.4;
    const rh = rand() * 5 + 0.2;
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(512, Math.ceil(x + rw));
    const y1 = Math.min(512, Math.ceil(y + rh));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const o = (py * 512 + px) * 4;
        data[o] = Math.round(data[o] * inv + sr * alpha);
        data[o + 1] = Math.round(data[o + 1] * inv + sg * alpha);
        data[o + 2] = Math.round(data[o + 2] * inv + sb * alpha);
      }
    }
  }
  c.putImageData(img, 0, 0);
  c.lineWidth = 1;
  c.strokeStyle = '#50574d';
  for (let row = 0; row < 4; row++)
    for (let col = 0; col < 3; col++) {
      const x = col * 171,
        y = row * 128;
      c.strokeRect(x, y, 171, 128);
      c.strokeStyle = '#c5c5ac';
      c.strokeRect(x + 2, y + 2, 167, 124);
      c.strokeStyle = '#50574d';
      for (let n = 8; n < 171; n += 12) {
        c.fillStyle = '#555c50';
        c.fillRect(x + n, y + 5, 2, 2);
        c.fillRect(x + n, y + 122, 2, 2);
      }
    }
  const t = new T.CanvasTexture(canvas);
  t.colorSpace = T.SRGBColorSpace;
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.anisotropy = 4;
  a.textures.add(t);
  return t;
}
function gunmetalPbr(a: AirArt) {
  const size = 128;
  const diffuse = new Uint8Array(size * size * 4);
  const normal = new Uint8Array(size * size * 4);
  const rough = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);
  let s = 19403;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const seam = x % 64 < 2 || y % 64 < 2;
      const brush =
        Math.sin(x * 0.32 + Math.cos(y * 0.19) * 1.4) * 0.14 +
        (rand() - 0.5) * 0.16;
      heights[idx] = brush + (seam ? -0.35 : 0);
      const c = Math.max(
        150,
        Math.min(250, Math.round(222 + heights[idx] * 46)),
      );
      const r = Math.max(
        85,
        Math.min(230, Math.round(145 - brush * 42 + (seam ? 45 : 0))),
      );
      const o = idx * 4;
      diffuse[o] = c;
      diffuse[o + 1] = c + 3;
      diffuse[o + 2] = c - 4;
      diffuse[o + 3] = 255;
      rough[o] = rough[o + 1] = rough[o + 2] = r;
      rough[o + 3] = 255;
    }
  }
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (heights[y * size + xp] - heights[y * size + xm]) * 2.2;
      const dy = (heights[yp * size + x] - heights[ym * size + x]) * 2.2;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const o = (y * size + x) * 4;
      normal[o] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      normal[o + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      normal[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      normal[o + 3] = 255;
    }
  }
  const make = (data: Uint8Array, srgb = false) => {
    const t = new T.DataTexture(data, size, size, T.RGBAFormat);
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.anisotropy = 4;
    if (srgb) t.colorSpace = T.SRGBColorSpace;
    t.needsUpdate = true;
    a.textures.add(t);
    return t;
  };
  return {
    map: make(diffuse, true),
    normalMap: make(normal, false),
    roughnessMap: make(rough, false),
  };
}

function bladeGeometry(length: number, chord: number) {
  const s = new T.Shape();
  s.moveTo(-chord * 0.25, 0.14);
  s.lineTo(chord * 0.25, 0.14);
  s.quadraticCurveTo(chord * 0.55, length * 0.55, chord * 0.22, length);
  s.quadraticCurveTo(0, length + chord * 0.28, -chord * 0.22, length);
  s.quadraticCurveTo(-chord * 0.55, length * 0.55, -chord * 0.25, 0.14);
  const g = new T.ExtrudeGeometry(s, {
    depth: 0.03,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 1,
    steps: 1,
  });
  g.translate(0, 0, -0.015);
  return g;
}

function finGeometry(
  baseChord: number,
  tipChord: number,
  height: number,
  thick: number,
) {
  const s = new T.Shape();
  // rotateY(+PI/2) maps +X -> -Z (leading edge) and -X -> +Z (trailing rudder).
  s.moveTo(-baseChord * 0.5, 0);
  s.lineTo(baseChord * 0.5, 0);
  s.lineTo(tipChord * 0.15, height * 0.88);
  s.quadraticCurveTo(0, height * 1.05, -baseChord * 0.44, height);
  s.lineTo(-baseChord * 0.5, 0);
  const g = new T.ExtrudeGeometry(s, {
    depth: thick,
    bevelEnabled: true,
    bevelThickness: thick * 0.25,
    bevelSize: thick * 0.25,
    bevelSegments: 1,
    steps: 1,
  });
  g.translate(0, 0, -thick * 0.5);
  g.rotateY(Math.PI / 2);
  return g;
}

export class FlakArt extends AirArt {
  panels = panelTexture(this);
  olivePaint = this.mat('#62674e', 0.68);
  belly = this.mat('#969f99', 0.58);
  black = this.mat('#202622', 0.83);
  canopy: T.MeshPhysicalMaterial;
  brass = this.mat('#c5a263', 0.34);
  stripeLight = this.mat('#e4e1d2', 0.8);
  stripeDark = this.mat('#16191a', 0.8);
  insigniaPlate?: T.PlaneGeometry;
  insigniaMat?: T.MeshStandardMaterial;
  blurMat?: T.MeshBasicMaterial;
  fighterBlurGeo?: T.CircleGeometry;
  bomberBlurGeo?: T.CircleGeometry;
  fighterFinGeo?: T.BufferGeometry;
  transportFinGeo?: T.BufferGeometry;
  bomberFinGeo?: T.BufferGeometry;
  fighterBladeGeo?: T.BufferGeometry;
  twinBladeGeo?: T.BufferGeometry;
  trooperFabric?: T.MeshStandardMaterial;
  trooperDome?: T.SphereGeometry;
  trooperLineMat?: T.LineBasicMaterial;
  trooperLines?: T.BufferGeometry;
  constructor() {
    super();
    this.olivePaint.map = this.panels;
    this.belly.map = this.panels;
    this.canopy = new T.MeshPhysicalMaterial({
      color: '#729b9f',
      roughness: 0.12,
      metalness: 0.25,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
    });
    this.materials.add(this.canopy);
    this.brass.metalness = 0.85;
  }
}
function fuselage(transport: boolean) {
  const length = transport ? 19.5 : 16.1;
  const profile = [
    [0, 0.12],
    [0.035, 0.62],
    [0.1, 1.12],
    [0.22, 1.32],
    [0.4, 1.35],
    [0.63, 1.08],
    [0.83, 0.6],
    [0.97, 0.2],
    [1, 0.03],
  ];
  const geo = new T.LatheGeometry(
    profile.map(([t, r]) => new T.Vector2(r, (t - 0.5) * length)),
    24,
  );
  geo.rotateX(Math.PI / 2);
  return geo;
}
/** Closed airfoil loft with tapered tips and slight dihedral; coordinates in metres. */
function wing(span: number, chord: number) {
  const vertices: number[] = [],
    indices: number[] = [],
    uv: number[] = [];
  const stations = [-1, -0.94, -0.5, -0.17, 0, 0.17, 0.5, 0.94, 1];
  const n = 16;
  for (const x of stations) {
    const taper = 1 - Math.abs(x) * 0.62,
      center = Math.abs(x) * 1.1;
    for (let j = 0; j < n; j++) {
      const theta = (j / n) * Math.PI * 2,
        z = Math.cos(theta) * chord * 0.5 * taper + center,
        y = Math.sin(theta) * chord * 0.055 * taper + Math.abs(x) * 0.48;
      vertices.push(x * span * 0.5, y, z);
      uv.push((x + 1) * 0.5, j / n);
    }
  }
  for (let i = 0; i < stations.length - 1; i++)
    for (let j = 0; j < n; j++) {
      const k = i * n + j,
        l = i * n + ((j + 1) % n);
      indices.push(k, l, l + n, k, l + n, k + n);
    }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}
/** A sleeve hugging the wing between two spanwise stations: one invasion stripe. */
function wingBand(span: number, chord: number, from: number, to: number) {
  const vertices: number[] = [],
    indices: number[] = [];
  const n = 16;
  for (const x of [from, to]) {
    const taper = 1 - Math.abs(x) * 0.62,
      center = Math.abs(x) * 1.1;
    for (let j = 0; j < n; j++) {
      const theta = (j / n) * Math.PI * 2;
      vertices.push(
        x * span * 0.5,
        Math.sin(theta) * (chord * 0.055 * taper + 0.025) + Math.abs(x) * 0.48,
        Math.cos(theta) * (chord * 0.5 * taper + 0.02) + center,
      );
    }
  }
  const flip = (to - from) * from < 0 || from < 0;
  for (let j = 0; j < n; j++) {
    const k = j,
      l = (j + 1) % n;
    if (flip) indices.push(k, l + n, l, k, k + n, l + n);
    else indices.push(k, l, l + n, k, l + n, k + n);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  g.setAttribute(
    'uv',
    new T.Float32BufferAttribute(new Float32Array(n * 4), 2),
  );
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}
/** Five alternating recognition stripes on each wing, as painted for the invasion. */
function invasionStripes(
  a: FlakArt,
  body: T.Group,
  temp: <G extends T.BufferGeometry>(g: G) => G,
  span: number,
  chord: number,
  at: number[],
  start: number,
  width: number,
) {
  for (const side of [-1, 1])
    for (let i = 0; i < 5; i++) {
      const from = side * (start + (i * width) / (span * 0.5)),
        to = side * (start + ((i + 1) * width) / (span * 0.5));
      a.mesh(
        body,
        temp(wingBand(span, chord, from, to)),
        i % 2 ? a.stripeDark : a.stripeLight,
        at,
        [1, 1, 1],
      );
    }
}
function insignia(a: FlakArt) {
  if (a.insigniaMat) return a.insigniaMat;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#e2e1d0';
  c.fillRect(18, 44, 220, 40);
  c.fillStyle = '#1c2a36';
  c.fillRect(18, 49, 220, 30);
  c.beginPath();
  c.arc(128, 64, 57, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#e2e1d0';
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5,
      r = i % 2 ? 20 : 49;
    c.lineTo(128 + Math.cos(angle) * r, 64 + Math.sin(angle) * r);
  }
  c.closePath();
  c.fill();
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  a.textures.add(map);
  const m = new T.MeshStandardMaterial({
    map,
    transparent: true,
    roughness: 0.8,
    side: T.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  a.materials.add(m);
  a.insigniaMat = m;
  return m;
}
function blurDisc(a: FlakArt) {
  if (!a.blurMat) {
    a.blurMat = new T.MeshBasicMaterial({
      color: '#c4c0ab',
      transparent: true,
      opacity: 0.095,
      side: T.DoubleSide,
      depthWrite: false,
    });
    a.materials.add(a.blurMat);
  }
  return a.blurMat;
}
/** Compact single-engine fighter: tapered airfoils, radial cowling and framed canopy. */
function fighter(a: FlakArt) {
  const root = new T.Group(),
    body = new T.Group(),
    prop = new T.Group();
  const temps: T.BufferGeometry[] = [];
  const temp = <G extends T.BufferGeometry>(g: G) => {
    temps.push(g);
    return g;
  };
  prop.name = 'prop-0';
  a.mesh(
    body,
    temp(fuselage(false)),
    a.olivePaint,
    [0, 0, 0],
    [0.63, 0.68, 0.62],
  );
  a.mesh(body, a.sphere, a.belly, [0, -0.27, -0.4], [0.7, 0.55, 3.8]);
  a.mesh(
    body,
    temp(wing(11.2, 2.65)),
    a.olivePaint,
    [0, -0.28, -0.6],
    [1, 1, 1],
  );
  invasionStripes(a, body, temp, 11.2, 2.65, [0, -0.28, -0.6], 0.3, 0.42);
  a.mesh(body, temp(wing(4.4, 1.65)), a.olivePaint, [0, 0.2, 3.6], [1, 1, 1]);
  a.fighterFinGeo ??= a.geo(finGeometry(2.1, 1.0, 2.25, 0.14));
  a.mesh(body, a.fighterFinGeo, a.olivePaint, [0, 0.08, 3.65], [1, 1, 1]);
  a.mesh(body, a.sphere, a.canopy, [0, 0.8, -0.45], [0.57, 0.62, 1.2]);
  for (const z of [-1.1, -0.35, 0.4]) {
    const frame = a.mesh(
      body,
      temp(new T.TorusGeometry(0.57, 0.035, 6, 16, Math.PI)),
      a.olivePaint,
      [0, 0.81, z],
      [1, 1, 1],
    );
    frame.rotation.z = 0;
  }
  a.block(body, a.olivePaint, [0, 1.36, -0.4], [0.05, 0.06, 1.55]);
  const cowling = a.mesh(
    body,
    a.cylinder,
    a.olivePaint,
    [0, 0, -3.95],
    [0.95, 1.35, 0.95],
  );
  cowling.rotation.x = Math.PI / 2;
  const face = a.mesh(
    body,
    a.cylinder,
    a.black,
    [0, 0, -4.64],
    [0.8, 0.07, 0.8],
  );
  face.rotation.x = Math.PI / 2;
  for (let i = 0; i < 9; i++) {
    const angle = (i * Math.PI * 2) / 9;
    const cylinder = a.mesh(
      body,
      a.cylinder,
      a.steel,
      [Math.cos(angle) * 0.49, Math.sin(angle) * 0.49, -4.7],
      [0.12, 0.35, 0.12],
    );
    cylinder.rotation.z = angle - Math.PI / 2;
  }
  a.mesh(body, a.sphere, a.black, [0, -0.7, -3.4], [0.35, 0.2, 0.6]);
  const marking = insignia(a),
    plate = (a.insigniaPlate ??= a.geo(new T.PlaneGeometry(1, 1)));
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const barrel = a.mesh(
        body,
        a.cylinder,
        a.dark,
        [side * (1.9 + i * 0.25), -0.21, -2.1 + i * 0.08],
        [0.035, 0.9, 0.035],
      );
      barrel.rotation.x = Math.PI / 2;
    }
    a.block(body, a.dark, [side * 3.9, -0.02, 0.63], [2.4, 0.025, 0.035]);
    const mark = a.mesh(
      body,
      plate,
      marking,
      [side * 3.8, 0.08, -0.2],
      [1.7, 0.85, 1],
    );
    mark.rotation.x = -Math.PI / 2;
    const underside = a.mesh(
      body,
      plate,
      marking,
      [side * 3.8, -0.5, -0.2],
      [1.7, 0.85, 1],
    );
    underside.rotation.x = Math.PI / 2;
    const flank = a.mesh(
      body,
      plate,
      marking,
      [side * 0.52, 0.13, 2],
      [1.5, 0.75, 1],
    );
    flank.rotation.y = (side * Math.PI) / 2;
    a.block(body, a.dark, [side * 0.72, -0.15, -2.65], [0.12, 0.15, 0.55]);
  }
  a.mesh(prop, a.sphere, a.steel, [0, 0, 0], [0.23, 0.23, 0.35]);
  a.fighterBladeGeo ??= a.geo(bladeGeometry(1.5, 0.22));
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2;
    const blade = a.mesh(
      prop,
      a.fighterBladeGeo,
      a.black,
      [0, 0, 0],
      [1, 1, 1],
    );
    blade.rotation.z = -angle;
  }
  consolidate(prop, a);
  prop.position.set(0, 0, -4.9);
  a.fighterBlurGeo ??= a.geo(new T.CircleGeometry(1.65, 32));
  a.mesh(body, a.fighterBlurGeo, blurDisc(a), [0, 0, -4.86], [1, 1, 1]);
  consolidate(body, a);
  temps.forEach((g) => g.dispose());
  root.add(body, prop);
  return { root, props: [prop] };
}
export function aircraft(a: FlakArt, kind: 'bomber' | 'transport' | 'fighter') {
  if (kind === 'fighter') return fighter(a);
  const root = new T.Group(),
    body = new T.Group(),
    props: T.Group[] = [];
  const temps: T.BufferGeometry[] = [];
  const temp = <G extends T.BufferGeometry>(g: G) => {
    temps.push(g);
    return g;
  };
  const transport = kind === 'transport',
    length = transport ? 19.5 : 16.1,
    span = transport ? 29.1 : 20.6;
  a.mesh(body, temp(fuselage(transport)), a.olivePaint, [0, 0, 0], [1, 1, 1]);
  a.mesh(body, a.sphere, a.belly, [0, -0.32, -0.4], [1.18, 0.82, length * 0.4]);
  a.mesh(
    body,
    temp(wing(span, transport ? 4.5 : 4)),
    a.olivePaint,
    [0, -0.32, -0.7],
    [1, 1, 1],
  );
  invasionStripes(
    a,
    body,
    temp,
    span,
    transport ? 4.5 : 4,
    [0, -0.32, -0.7],
    transport ? 0.42 : 0.5,
    0.62,
  );
  a.mesh(
    body,
    temp(wing(transport ? 8.5 : 7, 2.6)),
    a.olivePaint,
    [0, 0.35, length * 0.39],
    [1, 1, 1],
  );
  if (transport) {
    a.transportFinGeo ??= a.geo(finGeometry(3.8, 1.9, 3.6, 0.18));
    a.mesh(
      body,
      a.transportFinGeo,
      a.olivePaint,
      [0, 0.25, length * 0.37],
      [1, 1, 1],
    );
  } else {
    a.bomberFinGeo ??= a.geo(finGeometry(2.9, 1.5, 2.85, 0.18));
    for (const side of [-1, 1])
      a.mesh(
        body,
        a.bomberFinGeo,
        a.olivePaint,
        [side * 2.8, 0.15, length * 0.38],
        [1, 1, 1],
      );
  }
  // Framed cockpit and glazed bomber nose.
  a.mesh(
    body,
    a.sphere,
    a.canopy,
    [0, 0.64, -length * 0.32],
    [1.04, 0.74, 1.85],
  );
  for (const x of [-0.65, 0, 0.65])
    a.block(body, a.olivePaint, [x, 0.93, -length * 0.33], [0.055, 0.065, 2.4]);
  for (const z of [-length * 0.4, -length * 0.32, -length * 0.25])
    a.block(body, a.olivePaint, [0, 1.16, z], [1.45, 0.07, 0.08]);
  if (!transport) {
    a.mesh(
      body,
      a.sphere,
      a.canopy,
      [0, 0.02, -length * 0.435],
      [0.75, 0.72, 1.25],
    );
    for (const x of [-0.43, 0, 0.43])
      a.block(body, a.olivePaint, [x, 0.53, -length * 0.44], [0.05, 0.05, 1.6]);
    a.mesh(body, a.sphere, a.canopy, [0, 1.15, -1], [0.62, 0.7, 0.65]);
    a.block(body, a.dark, [0.2, 1.5, -2.2], [0.09, 0.09, 2.4]);
  }
  if (transport)
    for (const side of [-1, 1])
      for (let i = 0; i < 7; i++)
        a.block(
          body,
          a.canopy,
          [side * 1.28, 0.3, -2 + i * 0.83],
          [0.025, 0.46, 0.42],
        );
  const marking = insignia(a),
    plate = (a.insigniaPlate ??= a.geo(new T.PlaneGeometry(1, 1)));
  a.twinBladeGeo ??= a.geo(bladeGeometry(1.78, 0.24));
  a.bomberBlurGeo ??= a.geo(new T.CircleGeometry(2, 32));
  for (const side of [-1, 1]) {
    const m = a.mesh(
      body,
      plate,
      marking,
      [side * 1.02, 0.05, 3],
      [2.7, 1.35, 1],
    );
    m.rotation.y = (side * Math.PI) / 2;
    const top = a.mesh(
      body,
      plate,
      marking,
      [side * span * 0.34, 0.22, -0.1],
      [3.5, 1.75, 1],
    );
    top.rotation.x = -Math.PI / 2;
    const engineX = side * (transport ? 4.35 : 3.8);
    a.mesh(
      body,
      a.sphere,
      a.olivePaint,
      [engineX, -0.1, -1.3],
      [1.04, 1.1, 3.15],
    );
    const cowling = a.mesh(
      body,
      a.cylinder,
      a.olivePaint,
      [engineX, 0, -3.4],
      [1.12, 1.65, 1.12],
    );
    cowling.rotation.x = Math.PI / 2;
    const face = a.mesh(
      body,
      a.cylinder,
      a.black,
      [engineX, 0, -4.25],
      [0.92, 0.08, 0.92],
    );
    face.rotation.x = Math.PI / 2;
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      const cylinder = a.mesh(
        body,
        a.cylinder,
        a.steel,
        [engineX + Math.cos(angle) * 0.58, Math.sin(angle) * 0.58, -4.32],
        [0.13, 0.4, 0.13],
      );
      cylinder.rotation.z = angle - Math.PI / 2;
    }
    const prop = new T.Group();
    prop.name = `prop-${props.length}`;
    a.mesh(prop, a.sphere, a.steel, [0, 0, 0], [0.25, 0.25, 0.45]);
    for (let i = 0; i < 3; i++) {
      const blade = a.mesh(prop, a.twinBladeGeo, a.black, [0, 0, 0], [1, 1, 1]);
      blade.rotation.z = -i * 2.094;
    }
    consolidate(prop, a);
    prop.position.set(engineX, 0, -4.6);
    props.push(prop);
    a.mesh(body, a.bomberBlurGeo, blurDisc(a), [engineX, 0, -4.58], [1, 1, 1]);
    // Exhaust outlet, nacelle seams and wing aileron hinge.
    a.block(body, a.dark, [engineX + side * 0.8, -0.45, -2.2], [0.2, 0.2, 1]);
    a.block(
      body,
      a.dark,
      [side * span * 0.34, -0.04, 1.15],
      [span * 0.21, 0.025, 0.035],
    );
  }
  consolidate(body, a);
  temps.forEach((g) => g.dispose());
  root.add(body, ...props);
  return { root, props };
}
/** One barrel with recoil-spring sleeve, cooling collars and a conical flash hider, along −Z from the receiver face. */
function barrelGeometry() {
  const p: [number, number][] = [
    [0.0, 0.0],
    [0.052, 0.0],
    [0.052, 0.42],
    [0.058, 0.43],
    [0.058, 0.47],
    [0.04, 0.48],
    [0.04, 0.52],
    [0.033, 1.9],
    [0.039, 1.91],
    [0.039, 1.95],
    [0.033, 1.96],
    [0.034, 1.98],
    [0.07, 2.2],
    [0.073, 2.22],
    [0.058, 2.22],
    [0.026, 2.0],
  ];
  const g = new T.LatheGeometry(
    p.map(([r, l]) => new T.Vector2(r, l)),
    14,
  );
  g.rotateX(-Math.PI / 2);
  g.computeVertexNormals();
  return g;
}
/** Side cheek of the upper carriage: a triangular plate rising to the trunnion. */
function cheekGeometry() {
  const s = new T.Shape();
  s.moveTo(-0.62, -1.3);
  s.lineTo(0.7, -1.3);
  s.lineTo(0.3, -0.05);
  s.quadraticCurveTo(0.22, 0.24, 0, 0.26);
  s.quadraticCurveTo(-0.22, 0.24, -0.28, -0.05);
  s.lineTo(-0.62, -1.3);
  const hole = new T.Path();
  hole.moveTo(-0.3, -1.05);
  hole.lineTo(0.38, -1.05);
  hole.lineTo(0.16, -0.38);
  hole.lineTo(-0.14, -0.38);
  hole.lineTo(-0.3, -1.05);
  s.holes.push(hole);
  const g = new T.ExtrudeGeometry(s, {
    depth: 0.05,
    bevelEnabled: false,
    steps: 1,
  });
  g.translate(0, 0, -0.025);
  // Shape X runs fore-and-aft: turn it so the plate faces sideways.
  g.rotateY(Math.PI / 2);
  return g;
}
/** Armour plate with a clipped upper outer corner, facing −Z. */
function shieldGeometry(side: number) {
  const s = new T.Shape();
  s.moveTo(0, -1.05);
  s.lineTo(side * 0.8, -1.05);
  s.lineTo(side * 0.8, 0.02);
  s.lineTo(side * 0.58, 0.3);
  s.lineTo(0, 0.3);
  s.lineTo(0, -1.05);
  const g = new T.ExtrudeGeometry(s, {
    depth: 0.022,
    bevelEnabled: false,
    steps: 1,
  });
  return g;
}
export type FlakGun = {
  root: T.Group;
  yaw: T.Group;
  cradle: T.Group;
  /** Recoiling barrel assemblies in firing order (see BARRELS). */
  barrels: T.Group[];
  /** Additive flash cards at each muzzle, hidden between shots. */
  flashes: T.Mesh[];
};
/**
 * 2 cm Flakvierling 38: four barrels in two rows on a common cradle, side-fed
 * box magazines, a ring sight on the gunner's eye line and low side shields.
 * The yaw group sits on the trunnion axis; the cradle elevates about it.
 */
export function gun(a: FlakArt): FlakGun {
  const base = new T.Group(),
    yaw = new T.Group(),
    cradle = new T.Group();
  const maps = gunmetalPbr(a);
  const finish = (
    color: string,
    roughness: number,
    metalness: number,
    textured = true,
  ) => {
    const m = a.mat(color, roughness);
    m.metalness = metalness;
    if (textured) {
      m.map = maps.map;
      m.normalMap = maps.normalMap;
      m.roughnessMap = maps.roughnessMap;
      m.normalScale.set(0.22, 0.22);
      m.userData.worldUVScale = 0.9;
    }
    return m;
  };
  // Late-war dark yellow over the carriage and shields; blued steel on the guns.
  const paint = finish('#b9ad7c', 0.9, 0.05);
  const steel = finish('#8a9296', 0.55, 0.45);
  const bright = finish('#c3c7c5', 0.36, 0.8, false);
  const blued = finish('#5a6268', 0.46, 0.55, false);
  const black = a.mat('#1b1e21', 0.7);
  const leather = a.mat('#4b3a2a', 0.9);
  const temps: T.BufferGeometry[] = [];
  const temp = <G extends T.BufferGeometry>(g: G) => {
    temps.push(g);
    return g;
  };
  const rod = (
    parent: T.Object3D,
    mat: T.Material,
    p: number[],
    radius: number,
    length: number,
    axis: 'x' | 'y' | 'z' = 'z',
  ) => {
    const m = a.mesh(parent, a.cylinder, mat, p, [radius, length, radius]);
    if (axis === 'z') m.rotation.x = Math.PI / 2;
    if (axis === 'x') m.rotation.z = Math.PI / 2;
    return m;
  };
  // Fixed triangular ground mount on the emplacement floor (4.5 m).
  const { x: px, y: py, z: pz } = PIVOT;
  rod(base, paint, [px, 4.62, pz], 0.78, 0.24, 'y');
  rod(base, steel, [px, 4.78, pz], 0.62, 0.1, 'y');
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI * 2 + Math.PI / 6;
    const leg = a.block(
      base,
      paint,
      [px + Math.sin(angle) * 1.25, 4.6, pz + Math.cos(angle) * 1.25],
      [0.26, 0.16, 1.3],
    );
    leg.rotation.y = angle;
    rod(
      base,
      steel,
      [px + Math.sin(angle) * 1.82, 4.58, pz + Math.cos(angle) * 1.82],
      0.2,
      0.16,
      'y',
    );
    rod(
      base,
      bright,
      [px + Math.sin(angle) * 1.82, 4.72, pz + Math.cos(angle) * 1.82],
      0.045,
      0.28,
      'y',
    );
  }
  for (let i = 0; i < 18; i++) {
    const angle = (i / 18) * Math.PI * 2;
    rod(
      base,
      bright,
      [px + Math.cos(angle) * 0.7, 4.75, pz + Math.sin(angle) * 0.7],
      0.028,
      0.05,
      'y',
    );
  }
  // Upper carriage: turntable, pillar, side cheeks and trunnion bearings.
  rod(yaw, paint, [0, -1.42, 0], 0.58, 0.14, 'y');
  rod(yaw, steel, [0, -1.33, 0], 0.5, 0.06, 'y');
  a.block(yaw, paint, [0, -1.28, 0.1], [1.5, 0.07, 1.7]);
  const cheek = temp(cheekGeometry());
  for (const side of [-1, 1]) {
    a.mesh(yaw, cheek, paint, [side * 0.72, 0, 0], [1, 1, 1]);
    rod(yaw, steel, [side * 0.76, 0, 0], 0.2, 0.1, 'x');
    rod(yaw, bright, [side * 0.82, 0, 0], 0.07, 0.06, 'x');
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      rod(
        yaw,
        bright,
        [side * 0.815, Math.sin(angle) * 0.15, Math.cos(angle) * 0.15],
        0.016,
        0.03,
        'x',
      );
    }
    // Low armour either side of the barrels, with a raked outer wing.
    const plate = a.mesh(
      yaw,
      temp(shieldGeometry(side)),
      paint,
      [side * 0.66, 0, -1.0],
      [1, 1, 1],
    );
    plate.rotation.y = -side * 0.28;
    // Rivet lines along the top and inner edges, on the gunner's side.
    for (let i = 0; i < 9; i++) {
      const top = i < 5;
      const rx = top ? 0.06 + i * 0.12 : 0.05;
      const y = top ? 0.24 : 0.12 - (i - 5) * 0.26;
      a.mesh(
        yaw,
        a.sphere,
        bright,
        [
          side * (0.66 + rx * Math.cos(0.28)),
          y,
          -1.0 + 0.026 + rx * Math.sin(0.28),
        ],
        [0.016, 0.016, 0.009],
      );
    }
    // Shield stay back to the cheek.
    const stay = a.block(
      yaw,
      steel,
      [side * 0.98, -0.5, -0.42],
      [0.03, 0.03, 0.86],
    );
    stay.rotation.y = side * 0.42;
  }
  // The two laying handwheels, low on the carriage and clear of the gunner's view.
  const wheelGeo = temp(new T.TorusGeometry(0.17, 0.016, 6, 20));
  for (const side of [-1, 1]) {
    const wheel = a.mesh(
      yaw,
      wheelGeo,
      blued,
      [side * 0.52, -0.78, 0.3],
      [1, 1, 1],
    );
    wheel.rotation.y = Math.PI / 2;
    for (let i = 0; i < 3; i++) {
      const spoke = a.block(
        yaw,
        steel,
        [side * 0.52, -0.78, 0.3],
        [0.018, 0.33, 0.018],
      );
      spoke.rotation.x = (i * Math.PI) / 3;
    }
    rod(yaw, steel, [side * 0.62, -0.78, 0.3], 0.022, 0.22, 'x');
    rod(yaw, leather, [side * 0.52, -0.63, 0.3], 0.02, 0.09, 'x');
  }
  // Cradle: saddle, trunnion tube and the elevating arcs.
  rod(cradle, steel, [0, 0, 0], 0.085, 1.5, 'x');
  rod(cradle, steel, [0, 0.06, 0.02], 0.035, 1.16, 'x');
  rod(cradle, steel, [0, 0.06, -0.4], 0.03, 1.16, 'x');
  a.block(cradle, paint, [0, 0.05, -0.36], [0.12, 0.44, 0.84]);
  a.block(cradle, steel, [0, 0.05, -0.8], [1.1, 0.07, 0.06]);
  a.block(cradle, steel, [0, 0.21, -0.8], [0.62, 0.05, 0.05]);
  const arcGeo = temp(new T.TorusGeometry(0.5, 0.03, 6, 20, Math.PI * 0.62));
  for (const side of [-1, 1]) {
    const arc = a.mesh(cradle, arcGeo, steel, [side * 0.6, 0, 0], [1, 1, 1]);
    arc.rotation.set(0, Math.PI / 2, 0);
    arc.rotation.x = Math.PI * 0.86;
  }
  const barrelGeo = a.geo(barrelGeometry());
  const barrels: T.Group[] = [];
  const flashes: T.Mesh[] = [];
  for (const [x, y] of BARRELS) {
    {
      const out = Math.sign(x);
      // Receiver, top cover, cocking slide and rear buffer.
      a.block(cradle, blued, [x, y, -0.36], [0.15, 0.17, 0.98]);
      a.block(cradle, steel, [x, y + 0.092, -0.3], [0.11, 0.02, 0.62]);
      a.block(
        cradle,
        bright,
        [x + out * 0.08, y + 0.02, -0.12],
        [0.02, 0.03, 0.3],
      );
      rod(cradle, steel, [x, y, 0.17], 0.05, 0.12);
      rod(cradle, black, [x, y, 0.24], 0.036, 0.03);
      rod(cradle, bright, [x + out * 0.1, y + 0.03, 0.02], 0.012, 0.07, 'x');
      for (let i = 0; i < 4; i++)
        a.mesh(
          cradle,
          a.sphere,
          bright,
          [x - out * 0.03, y + 0.104, -0.56 + i * 0.16],
          [0.011, 0.006, 0.011],
        );
      // Side-fed twenty-round box magazine, curved slightly rearward.
      const mag = a.block(
        cradle,
        steel,
        [x + out * 0.235, y - 0.005, -0.5],
        [0.32, 0.055, 0.14],
      );
      mag.rotation.y = out * 0.08;
      a.block(
        cradle,
        black,
        [x + out * 0.4, y - 0.005, -0.487],
        [0.012, 0.065, 0.15],
      ).rotation.y = out * 0.08;
      a.block(cradle, blued, [x + out * 0.095, y, -0.5], [0.05, 0.09, 0.19]);
      // Ejection chute under the receiver.
      a.block(cradle, black, [x, y - 0.1, -0.42], [0.09, 0.04, 0.2]);
      const barrel = new T.Group();
      const tube = new T.Mesh(barrelGeo, blued);
      tube.castShadow = tube.receiveShadow = true;
      barrel.add(tube);
      barrel.position.set(x, y, -0.8);
      const flash = createMuzzleFlashMesh(1.55);
      flash.position.set(0, 0, -2.2);
      flash.visible = false;
      flash.frustumCulled = false;
      a.geometries.add(flash.geometry);
      a.materials.add(flash.material as T.Material);
      barrel.add(flash);
      barrels.push(barrel);
      flashes.push(flash);
    }
  }
  // Ring sight on the gunner's eye line above the trunnion axis.
  const eyeLine = EYE_UP;
  const sightZ = -0.3;
  a.block(cradle, steel, [0, 0.54, sightZ], [0.026, 0.55, 0.026]);
  a.block(cradle, steel, [0, 0.29, sightZ + 0.12], [0.03, 0.03, 0.26]);
  const ringGeo = temp(new T.TorusGeometry(0.105, 0.0042, 6, 48));
  const innerGeo = temp(new T.TorusGeometry(0.045, 0.0034, 6, 32));
  a.mesh(cradle, ringGeo, black, [0, eyeLine, sightZ], [1, 1, 1]);
  a.mesh(cradle, innerGeo, black, [0, eyeLine, sightZ], [1, 1, 1]);
  for (const side of [-1, 1]) {
    a.block(
      cradle,
      black,
      [side * 0.075, eyeLine, sightZ],
      [0.06, 0.0034, 0.0034],
    );
    a.block(
      cradle,
      black,
      [0, eyeLine + side * 0.075, sightZ],
      [0.0034, 0.06, 0.0034],
    );
  }
  consolidate(base, a);
  consolidate(yaw, a);
  consolidate(cradle, a);
  temps.forEach((g) => g.dispose());
  cradle.add(...barrels);
  yaw.add(cradle);
  yaw.position.set(px, py, pz);
  base.add(yaw);
  return { root: base, yaw, cradle, barrels, flashes };
}
/** Distance from the paratrooper's origin down to the soles of the boots. */
export const TROOPER_FEET = 1.19;
/**
 * A paratrooper facing −Z: helmet, pack, slung rifle and legs that swing from
 * the hip, so the same figure hangs under a canopy and runs once it is down.
 */
export function paratrooper(a: FlakArt) {
  const root = new T.Group(),
    body = new T.Group();
  // Jump smock, shoulders and hips.
  a.mesh(body, a.sphere, a.olivePaint, [0, 0.02, 0], [0.27, 0.46, 0.18]);
  a.mesh(body, a.sphere, a.olivePaint, [0, 0.3, 0], [0.33, 0.17, 0.19]);
  a.mesh(body, a.sphere, a.olivePaint, [0, -0.34, 0], [0.25, 0.16, 0.18]);
  // Head under a steel helmet with a low brim.
  a.mesh(body, a.sphere, a.wood, [0, 0.55, -0.03], [0.13, 0.15, 0.14]);
  a.mesh(body, a.sphere, a.olivePaint, [0, 0.63, 0], [0.19, 0.13, 0.2]);
  a.mesh(body, a.cylinder, a.olivePaint, [0, 0.585, 0], [0.205, 0.022, 0.215]);
  for (const side of [-1, 1]) {
    // Arms bent to the rifle.
    const upper = a.block(
      body,
      a.olivePaint,
      [side * 0.36, 0.14, -0.04],
      [0.13, 0.4, 0.14],
    );
    upper.rotation.set(-0.5, 0, -side * 0.3);
    const fore = a.block(
      body,
      a.olivePaint,
      [side * 0.26, -0.06, -0.24],
      [0.11, 0.11, 0.36],
    );
    fore.rotation.y = side * 0.75;
    a.mesh(
      body,
      a.sphere,
      a.wood,
      [side * 0.13, -0.05, -0.36],
      [0.06, 0.06, 0.07],
    );
    // Harness risers and webbing.
    a.block(body, a.pale, [side * 0.13, 0.08, -0.19], [0.05, 0.66, 0.03]);
  }
  a.block(body, a.pale, [0, -0.2, -0.185], [0.5, 0.06, 0.03]);
  // Reserve chute on the chest, main pack and bedroll on the back.
  a.block(body, a.olivePaint, [0, -0.02, -0.2], [0.3, 0.2, 0.12]);
  a.block(body, a.olivePaint, [0, 0.04, 0.22], [0.42, 0.56, 0.17]);
  const roll = a.mesh(
    body,
    a.cylinder,
    a.olivePaint,
    [0, 0.36, 0.24],
    [0.085, 0.46, 0.085],
  );
  roll.rotation.z = Math.PI / 2;
  // Rifle carried across the chest: stock, receiver and barrel.
  const rifle = new T.Group();
  a.block(rifle, a.wood, [0.2, -0.03, 0], [0.34, 0.085, 0.05]);
  a.block(rifle, a.dark, [-0.08, 0, 0], [0.3, 0.06, 0.045]);
  a.mesh(
    rifle,
    a.cylinder,
    a.dark,
    [-0.44, 0.012, 0],
    [0.016, 0.46, 0.016],
  ).rotation.z = Math.PI / 2;
  rifle.position.set(0, -0.08, -0.34);
  rifle.rotation.z = 0.5;
  body.add(rifle);
  rifle.updateMatrix();
  consolidate(body, a);
  root.add(body);
  for (const side of [-1, 1]) {
    // Each leg hangs from the hip so it can swing: thigh, bloused trouser, boot.
    const leg = new T.Group();
    leg.name = side < 0 ? 'leg-0' : 'leg-1';
    a.mesh(leg, a.cylinder, a.olivePaint, [0, -0.19, 0], [0.105, 0.4, 0.11]);
    a.mesh(leg, a.cylinder, a.olivePaint, [0, -0.5, 0.005], [0.09, 0.3, 0.095]);
    a.mesh(leg, a.sphere, a.olivePaint, [0, -0.6, 0], [0.11, 0.07, 0.115]);
    a.block(leg, a.olivePaint, [0, -0.72, -0.05], [0.14, 0.14, 0.3]);
    consolidate(leg, a);
    leg.position.set(side * 0.14, -0.4, 0);
    root.add(leg);
  }
  const canopy = new T.Group();
  canopy.name = 'canopy';
  if (!a.trooperFabric) {
    a.trooperFabric = a.mat('#e9e4cc', 0.95);
    a.trooperFabric.side = T.DoubleSide;
  }
  a.trooperDome ??= a.geo(
    new T.SphereGeometry(3.6, 24, 12, 0, Math.PI * 2, 0.08, Math.PI * 0.47),
  );
  a.mesh(canopy, a.trooperDome, a.trooperFabric, [0, 3.9, 0], [1, 0.65, 1]);
  if (!a.trooperLines) {
    const points: T.Vector3[] = [];
    for (let i = 0; i < 24; i++) {
      const angle = (i / 24) * Math.PI * 2;
      points.push(
        new T.Vector3(Math.cos(angle) * 3.58, 4.05, Math.sin(angle) * 3.58),
        new T.Vector3(Math.cos(angle) * 0.26, 0.42, Math.sin(angle) * 0.22),
      );
      for (let j = 1; j < 10; j++) {
        const t = (j / 10) * Math.PI * 0.47,
          u = ((j + 1) / 10) * Math.PI * 0.47;
        points.push(
          new T.Vector3(
            Math.cos(angle) * Math.sin(t) * 3.61,
            3.9 + Math.cos(t) * 2.35,
            Math.sin(angle) * Math.sin(t) * 3.61,
          ),
          new T.Vector3(
            Math.cos(angle) * Math.sin(u) * 3.61,
            3.9 + Math.cos(u) * 2.35,
            Math.sin(angle) * Math.sin(u) * 3.61,
          ),
        );
      }
    }
    a.trooperLines = a.geo(new T.BufferGeometry().setFromPoints(points));
  }
  if (!a.trooperLineMat) {
    a.trooperLineMat = new T.LineBasicMaterial({ color: '#777a65' });
    a.materials.add(a.trooperLineMat);
  }
  canopy.add(new T.LineSegments(a.trooperLines, a.trooperLineMat));
  root.add(canopy);
  const legs = root.children.filter((c) => c.name.startsWith('leg-'));
  return { root, canopy, legs };
}
