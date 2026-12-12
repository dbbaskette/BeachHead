import { surfaceTexture } from '../surface-texture';
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { AirArt } from '../air/art';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Cover, EnemyKind, PropKind } from './map';
const _uvPos = new T.Vector3();
const _uvNorm = new T.Vector3();

function projectWorldUVs(
  geometry: T.BufferGeometry,
  scale: number,
): T.BufferGeometry {
  const pos = geometry.getAttribute('position');
  const norm = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  if (!pos || !norm || !uv) return geometry;
  for (let i = 0; i < pos.count; i++) {
    _uvPos.fromBufferAttribute(pos, i);
    _uvNorm.fromBufferAttribute(norm, i);
    const ax = Math.abs(_uvNorm.x),
      ay = Math.abs(_uvNorm.y),
      az = Math.abs(_uvNorm.z);
    if (ax >= ay && ax >= az) uv.setXY(i, _uvPos.z * scale, _uvPos.y * scale);
    else if (ay >= ax && ay >= az)
      uv.setXY(i, _uvPos.x * scale, _uvPos.z * scale);
    else uv.setXY(i, _uvPos.x * scale, _uvPos.y * scale);
  }
  uv.needsUpdate = true;
  return geometry;
}

/** Normalize indexed and beveled geometry before batching, projecting consistent world-space UVs. */
export function consolidateTank(root: T.Group, a: Pick<AirArt, 'geo'>) {
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert();
  const groups = new Map<T.Material, T.BufferGeometry[]>();
  root.traverse((o) => {
    if (o instanceof T.Mesh) {
      const g = o.geometry.index
        ? o.geometry.toNonIndexed()
        : o.geometry.clone();
      g.applyMatrix4(o.matrixWorld);
      const mat = o.material as T.Material;
      const preserveUV =
        !Array.isArray(mat) &&
        (mat.transparent ||
          mat.alphaTest > 0 ||
          mat.userData?.preserveUV === true);
      if (!preserveUV) {
        const scale =
          (!Array.isArray(mat) &&
            (mat.userData?.worldUVScale as number | undefined)) ||
          0.45;
        projectWorldUVs(g, scale);
      }
      g.applyMatrix4(inverse);
      const list = groups.get(mat) || [];
      list.push(g);
      groups.set(mat, list);
    }
  });
  root.clear();
  for (const [material, geometries] of groups) {
    const merged = mergeGeometries(geometries, false);
    geometries.forEach((g) => g.dispose());
    if (merged) {
      const m = new T.Mesh(a.geo(merged), material);
      m.castShadow = true;
      m.receiveShadow = true;
      root.add(m);
    }
  }
}

function createTilePbrTextures(addTex: (t: T.Texture) => void) {
  const size = 256;
  const diffuse = new Uint8Array(size * size * 4);
  const normal = new Uint8Array(size * size * 4);
  const rough = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);
  const hash = (x: number, y: number) => {
    const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const cols = 8;
  const rows = 8;
  const tileW = size / cols;
  const tileH = size / rows;
  for (let y = 0; y < size; y++) {
    const row = Math.floor(y / tileH);
    const vInTile = (y % tileH) / tileH;
    const xShift = (row % 2) * (tileW * 0.5);
    for (let x = 0; x < size; x++) {
      const sx = (x + xShift) % size;
      const col = Math.floor(sx / tileW);
      const uInTile = (sx % tileW) / tileW;
      const borderX = Math.min(uInTile, 1 - uInTile) * tileW;
      const borderY = Math.min(vInTile, 1 - vInTile) * tileH;
      const mortar = Math.min(borderX, borderY) < 2.2 ? -0.55 : 0;
      const lap = vInTile * 0.48;
      const tileSeed = hash(col * 17 + row, row * 31 + col);
      const grain = (hash(x, y) - 0.5) * 0.14;
      const h = lap + mortar + tileSeed * 0.18 + grain;
      heights[y * size + x] = h;
      const shade = Math.max(
        70,
        Math.min(
          240,
          Math.round(
            168 + (tileSeed - 0.5) * 44 + lap * 28 + mortar * 95 + grain * 24,
          ),
        ),
      );
      const o = (y * size + x) * 4;
      diffuse[o] = diffuse[o + 1] = diffuse[o + 2] = shade;
      diffuse[o + 3] = 255;
      const r = Math.max(
        115,
        Math.min(
          245,
          Math.round(195 - tileSeed * 25 + (mortar < 0 ? 35 : 0) + grain * 30),
        ),
      );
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
      const dx = (heights[y * size + xp] - heights[y * size + xm]) * 2.6;
      const dy = (heights[yp * size + x] - heights[ym * size + x]) * 2.6;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const o = (y * size + x) * 4;
      normal[o] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      normal[o + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      normal[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      normal[o + 3] = 255;
    }
  }
  const make = (data: Uint8Array, srgb: boolean) => {
    const t = surfaceTexture(data, size, srgb);
    t.anisotropy = 4;
    addTex(t);
    return t;
  };
  return {
    map: make(diffuse, true),
    normalMap: make(normal, false),
    roughnessMap: make(rough, false),
  };
}

function createArmorPbrTextures(addTex: (t: T.Texture) => void) {
  const size = 256;
  const diffuse = new Uint8Array(size * size * 4);
  const normal = new Uint8Array(size * size * 4);
  const rough = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);
  const hash = (x: number, y: number) => {
    const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const noise = (x: number, y: number) => {
    const ix = Math.floor(x),
      iy = Math.floor(y),
      fx = x - ix,
      fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx),
      uy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy),
      b = hash(ix + 1, iy),
      c = hash(ix, iy + 1),
      d = hash(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
  for (let y = 0; y < size; y++) {
    const weldY = Math.abs((y % 128) - 2) < 2;
    for (let x = 0; x < size; x++) {
      const cast =
        noise(x * 0.08, y * 0.08) * 0.55 +
        noise(x * 0.24, y * 0.24) * 0.3 +
        hash(x, y) * 0.15;
      const weld = weldY ? Math.sin(x * 0.45) * 0.25 + 0.3 : 0;
      const h = cast * 0.65 + weld;
      heights[y * size + x] = h;
      const base = Math.max(
        130,
        Math.min(242, Math.round(202 + (cast - 0.5) * 76 + weld * 26)),
      );
      const o = (y * size + x) * 4;
      diffuse[o] = diffuse[o + 1] = diffuse[o + 2] = base;
      diffuse[o + 3] = 255;
      const r = Math.max(
        105,
        Math.min(245, Math.round(178 - (cast - 0.5) * 50 + (weld ? 28 : 0))),
      );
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
      const dx = (heights[y * size + xp] - heights[y * size + xm]) * 1.9;
      const dy = (heights[yp * size + x] - heights[ym * size + x]) * 1.9;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const o = (y * size + x) * 4;
      normal[o] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      normal[o + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      normal[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      normal[o + 3] = 255;
    }
  }
  const make = (data: Uint8Array, srgb: boolean) => {
    const t = surfaceTexture(data, size, srgb);
    t.anisotropy = 4;
    addTex(t);
    return t;
  };
  return {
    map: make(diffuse, true),
    normalMap: make(normal, false),
    roughnessMap: make(rough, false),
  };
}

function applyArmorWeathering(mat: T.MeshStandardMaterial) {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = 'varying float vArmorY;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       #ifdef USE_INSTANCING
         vArmorY = transformed.y;
       #else
         vArmorY = (modelMatrix * vec4(transformed, 1.0)).y;
       #endif`,
    );
    shader.fragmentShader = 'varying float vArmorY;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
       // Reuse the cast-metal grain at different scales for streaks and dried soil.
       float streak = texture2D(map, vMapUv*vec2(1.6,.23)).r;
       float speckle = texture2D(map, vMapUv*2.4).r;
       float dirtLine = vArmorY + (streak-.6)*2.6 + (speckle-.6)*1.85;
       float armorMud = (1.0 - smoothstep(.56, 1.65, dirtLine)) * .72;
       diffuseColor.rgb *= .75 + streak*.5;
       diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.225,.16,.09)*(.45+speckle), armorMud);`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
       roughnessFactor = mix(roughnessFactor, 0.96, armorMud);`,
    );
  };
  mat.customProgramCacheKey = () => 'tank-armor-mud-v2';
}

export const SHOP_NAMES = ['BOULANGERIE', 'CAFÉ DU PONT', 'TABAC', 'ÉPICERIE'];
/** Painted fascia boards: four names stacked in one atlas. */
function shopSigns(a: Pick<AirArt, 'textures' | 'materials'>) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const c = canvas.getContext('2d')!;
  const grounds = ['#34463c', '#6b2f27', '#2f3f52', '#4a4032'];
  SHOP_NAMES.forEach((name, i) => {
    c.fillStyle = grounds[i];
    c.fillRect(0, i * 64, 512, 64);
    c.strokeStyle = '#d9c99a';
    c.lineWidth = 3;
    c.strokeRect(6, i * 64 + 6, 500, 52);
    c.fillStyle = '#e6d8ae';
    c.font = 'bold 38px Georgia, serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(name, 256, i * 64 + 34, 470);
  });
  // Years of weather: fine speckle keeps the lettering from looking printed.
  for (let i = 0; i < 2600; i++) {
    c.fillStyle = i % 2 ? '#0000001c' : '#ffffff12';
    c.fillRect((i * 97) % 512, (i * 57) % 256, 2, 1);
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  a.textures.add(texture);
  const material = new T.MeshStandardMaterial({
    map: texture,
    roughness: 0.85,
  });
  material.userData.preserveUV = true;
  a.materials.add(material);
  return material;
}

const _m4 = new T.Matrix4();
const _quat = new T.Quaternion();
const _euler = new T.Euler();
const _p3 = new T.Vector3();
const _s3 = new T.Vector3();
/** Merge tinted primitives into one vertex-coloured geometry for instancing. */
export class ColorBuilder {
  private parts: T.BufferGeometry[] = [];
  private tint = new T.Color();
  add(
    geo: T.BufferGeometry,
    color: string,
    p: number[],
    scale: number[],
    rotation: number[] = [0, 0, 0],
  ) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    _euler.set(rotation[0], rotation[1], rotation[2]);
    _m4.compose(
      _p3.set(p[0], p[1], p[2]),
      _quat.setFromEuler(_euler),
      _s3.set(scale[0], scale[1], scale[2]),
    );
    g.applyMatrix4(_m4);
    this.tint.set(color);
    const count = g.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = this.tint.r;
      colors[i * 3 + 1] = this.tint.g;
      colors[i * 3 + 2] = this.tint.b;
    }
    g.setAttribute('color', new T.BufferAttribute(colors, 3));
    this.parts.push(g);
    return this;
  }
  build() {
    const merged = mergeGeometries(this.parts, false);
    this.parts.forEach((g) => g.dispose());
    this.parts = [];
    if (!merged) throw new Error('Prop geometry could not be merged');
    return merged;
  }
}

/** Crushable street furniture, origin on the ground, one geometry per kind. */
export function makePropGeometry(
  a: Pick<AirArt, 'box' | 'cylinder' | 'sphere'>,
  kind: PropKind,
) {
  const b = new ColorBuilder();
  const { box, cylinder, sphere } = a;
  if (kind === 'crate') {
    b.add(box, '#8d7653', [0, 0.45, 0], [0.9, 0.9, 0.9]);
    for (const y of [0.12, 0.45, 0.78])
      b.add(box, '#6f5b3f', [0, y, 0], [0.96, 0.09, 0.96]);
    b.add(box, '#d8d0b4', [0, 0.6, 0.455], [0.4, 0.18, 0.01]);
  } else if (kind === 'barrel') {
    b.add(cylinder, '#55604f', [0, 0.5, 0], [0.36, 1, 0.36]);
    for (const y of [0.2, 0.8])
      b.add(cylinder, '#3c4439', [0, y, 0], [0.385, 0.06, 0.385]);
    b.add(cylinder, '#30362e', [0.14, 1.01, 0.1], [0.06, 0.04, 0.06]);
  } else if (kind === 'sign') {
    b.add(cylinder, '#5c4c38', [0, 1.3, 0], [0.06, 2.6, 0.06]);
    b.add(box, '#ded8c2', [0.42, 2.25, 0], [1.25, 0.3, 0.05]);
    b.add(box, '#2c3430', [0.42, 2.25, 0.03], [0.95, 0.06, 0.02]);
    b.add(box, '#ded8c2', [-0.3, 1.82, 0], [1, 0.26, 0.05], [0, 0.5, 0]);
    b.add(box, '#2c3430', [-0.3, 1.82, 0.03], [0.7, 0.05, 0.02], [0, 0.5, 0]);
  } else if (kind === 'cart') {
    b.add(box, '#7f6a4b', [0, 0.95, 0], [1.4, 0.14, 2.5]);
    for (const x of [-0.7, 0.7])
      b.add(box, '#6b583e', [x, 1.25, 0], [0.08, 0.5, 2.5]);
    b.add(box, '#6b583e', [0, 1.25, 1.24], [1.4, 0.5, 0.08]);
    for (const x of [-0.84, 0.84]) {
      b.add(
        cylinder,
        '#4d4030',
        [x, 0.62, 0.1],
        [0.62, 0.09, 0.62],
        [0, 0, Math.PI / 2],
      );
      b.add(
        cylinder,
        '#2c2a26',
        [x, 0.62, 0.1],
        [0.12, 0.14, 0.12],
        [0, 0, Math.PI / 2],
      );
      b.add(
        box,
        '#6b583e',
        [x * 0.42, 0.78, -2.1],
        [0.08, 0.08, 1.9],
        [0.2, 0, 0],
      );
    }
    b.add(sphere, '#b59c58', [0, 1.35, 0.1], [0.62, 0.42, 1.05]);
  } else if (kind === 'lamp') {
    b.add(cylinder, '#27302c', [0, 0.25, 0], [0.13, 0.5, 0.13]);
    b.add(cylinder, '#27302c', [0, 1.9, 0], [0.055, 3.4, 0.055]);
    b.add(box, '#27302c', [0, 3.5, 0], [0.5, 0.05, 0.05]);
    b.add(box, '#d6cfae', [0, 3.82, 0], [0.3, 0.42, 0.3]);
    b.add(box, '#27302c', [0, 4.07, 0], [0.42, 0.08, 0.42]);
  } else if (kind === 'bale') {
    b.add(cylinder, '#b59c58', [0, 0.6, 0], [0.85, 1.2, 0.85]);
    b.add(sphere, '#c2aa63', [0, 1.3, 0], [0.84, 0.72, 0.84]);
    b.add(cylinder, '#8f7a45', [0, 0.1, 0], [0.95, 0.2, 0.95]);
  } else if (kind === 'sandbags') {
    for (let row = 0; row < 3; row++)
      for (let i = 0; i < 4 - (row % 2); i++)
        b.add(
          sphere,
          row % 2 ? '#a39570' : '#978963',
          [(i - (3 - (row % 2)) / 2) * 0.62, 0.17 + row * 0.3, 0],
          [0.34, 0.17, 0.24],
          [0, (i + row) * 0.13 - 0.2, 0],
        );
  } else {
    b.add(cylinder, '#8f9698', [0, 0.3, 0], [0.2, 0.6, 0.2]);
    b.add(cylinder, '#7c8385', [0, 0.66, 0], [0.13, 0.14, 0.13]);
    b.add(cylinder, '#8f9698', [0, 0.75, 0], [0.17, 0.05, 0.17]);
  }
  return b.build();
}

export class TankArt extends AirArt {
  private tread?: T.BufferGeometry;
  // One stamped pad with raised chevrons. Share it across all animated tracks.
  trackPad() {
    if (!this.tread) {
      const parts = [new T.BoxGeometry(1, 0.8, 0.92)];
      for (const side of [-1, 1]) {
        parts.push(
          new T.BoxGeometry(0.52, 0.22, 0.16)
            .rotateY(side * 0.38)
            .translate(side * 0.23, 0.45, 0),
        );
      }
      this.tread = this.geo(mergeGeometries(parts, false)!);
      for (const part of parts) part.dispose();
    }
    return this.tread;
  }
  rounded = this.geo(new RoundedBoxGeometry(1, 1, 1, 2, 0.08));
  round = this.geo(new T.SphereGeometry(1, 24, 16));
  /** Low-polygon mass for foliage that is only ever seen as a clump. */
  blob = this.geo(new T.IcosahedronGeometry(1, 1));
  stone = this.mat('#a79e89', 0.92);
  altStone = this.mat('#968e7e', 0.92);
  roof = this.mat('#5b666e', 0.88);
  terracottaRoof = this.mat('#875946', 0.88);
  enemyPaint = this.mat('#797663', 0.76);
  dirt = this.mat('#716d4f', 1);
  leaf = this.mat('#a9b88c', 0.94);
  foliage = this.geo(new T.PlaneGeometry(1, 1));
  leaves = this.mat('#aebd8e', 0.97);
  /** Rendered and limewashed fronts: the village is not one colour of stone. */
  walls: T.MeshStandardMaterial[] = [];
  /** Painted joinery for shutters and doors. */
  shutters: T.MeshStandardMaterial[] = [];
  mossRoof = this.mat('#6d7462', 0.9);
  charred = this.mat('#2b2724', 0.96);
  rust = this.mat('#644836', 0.9);
  awning = this.mat('#a8523f', 0.95);
  hay = this.mat('#b59c58', 1);
  playerPaint = this.mat('#79835a', 0.7);
  /** One vertex-coloured material draws every crushable prop kind. */
  propMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  signs?: T.MeshStandardMaterial;
  private cachedMaterials?: Map<string, T.MeshStandardMaterial>;
  constructor() {
    super();
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 256;
      const c = canvas.getContext('2d')!;
      for (let i = 0; i < 420; i++) {
        const x = 128 + Math.sin(i * 12.3) * Math.sqrt((i % 47) / 47) * 120,
          y = 128 + Math.cos(i * 8.1) * Math.sqrt((i % 53) / 53) * 120;
        const shade = 65 + ((i * 19) % 85);
        c.fillStyle = `rgb(${shade * 0.8},${shade},${shade * 0.55})`;
        c.beginPath();
        c.ellipse(x, y, 3 + (i % 5), 2 + (i % 3), i, 0, Math.PI * 2);
        c.fill();
      }
      const leafTexture = new T.CanvasTexture(canvas);
      leafTexture.colorSpace = T.SRGBColorSpace;
      this.textures.add(leafTexture);
      this.leaves.map = leafTexture;
      // Solid masses need an opaque ground under the leaf dabs or the gaps shade black.
      const solid = document.createElement('canvas');
      solid.width = solid.height = 256;
      const sc = solid.getContext('2d')!;
      sc.fillStyle = '#5f7345';
      sc.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 900; i++) {
        const shade = 78 + ((i * 23) % 80);
        sc.fillStyle = `rgb(${shade * 0.78},${shade},${shade * 0.5})`;
        sc.beginPath();
        sc.ellipse(
          (i * 97.3) % 256,
          (i * 61.7) % 256,
          4 + (i % 5),
          3 + (i % 3),
          i,
          0,
          Math.PI * 2,
        );
        sc.fill();
      }
      const solidTexture = new T.CanvasTexture(solid);
      solidTexture.colorSpace = T.SRGBColorSpace;
      solidTexture.wrapS = solidTexture.wrapT = T.RepeatWrapping;
      this.textures.add(solidTexture);
      this.leaf.map = solidTexture;
      this.leaf.bumpMap = solidTexture;
      this.leaf.bumpScale = 0.14;
    }
    this.leaves.alphaTest = 0.45;
    this.leaves.side = T.DoubleSide;
    this.leaves.userData.preserveUV = true;
    this.leaf.userData.worldUVScale = 0.55;

    const stoneDiffuse = this.texture('pillbox-concrete-diffuse.webp', true);
    const stoneNormal = this.texture('pillbox-concrete-normal.webp');
    const stoneRough = this.texture('pillbox-concrete-roughness.webp');
    for (const color of [
      '#d6cab0',
      '#aaa89c',
      '#cbb688',
      '#c3a692',
      '#d7d4c8',
      '#918d82',
    ])
      this.walls.push(this.mat(color, 0.93));
    // The concrete albedo is mid-grey; lift the tint so render reads as limewash.
    for (const wall of this.walls) wall.color.multiplyScalar(1.45);
    for (const s of [this.stone, this.altStone, ...this.walls]) {
      s.map = stoneDiffuse;
      s.normalMap = stoneNormal;
      s.roughnessMap = stoneRough;
      s.normalScale.set(0.65, 0.65);
      s.userData.worldUVScale = 0.36;
    }
    for (const color of ['#5d7b8a', '#6a7d59', '#87493b', '#3f5661', '#b7b29e'])
      this.shutters.push(this.mat(color, 0.82));
    this.materials.add(this.propMat);
    this.rust.metalness = 0.3;
    if (typeof document !== 'undefined') this.signs = shopSigns(this);

    this.wood.map = this.texture('deck-color.webp', true);
    this.wood.normalMap = this.texture('deck-normal.webp');
    this.wood.roughnessMap = this.texture('deck-roughness.webp');
    this.wood.normalScale.set(0.5, 0.5);
    this.wood.color.set('#9c8468');
    this.wood.roughness = 0.9;
    this.wood.userData.worldUVScale = 0.6;

    const tiles = createTilePbrTextures((t) => this.textures.add(t));
    for (const r of [this.roof, this.terracottaRoof, this.mossRoof]) {
      r.map = tiles.map;
      r.normalMap = tiles.normalMap;
      r.roughnessMap = tiles.roughnessMap;
      r.normalScale.set(0.75, 0.75);
      r.userData.worldUVScale = 0.55;
    }

    const armor = createArmorPbrTextures((t) => this.textures.add(t));
    this.canvas.color.set('#b09b70');
    this.canvas.map = armor.map;
    this.canvas.normalMap = armor.normalMap;
    this.canvas.normalScale.set(0.25, 0.25);
    this.canvas.userData.worldUVScale = 0.85;
    for (const p of [this.olive, this.enemyPaint, this.playerPaint]) {
      p.map = armor.map;
      p.normalMap = armor.normalMap;
      p.roughnessMap = armor.roughnessMap;
      p.normalScale.set(0.42, 0.42);
      p.metalness = 0.34;
      p.roughness = 0.72;
      p.userData.worldUVScale = 0.42;
      applyArmorWeathering(p);
    }
  }
  soft(root: T.Object3D, mat: T.Material, p: number[], size: number[]) {
    return this.mesh(root, this.rounded, mat, p, size);
  }
  cachedMat(color: string, roughness: number) {
    this.cachedMaterials ??= new Map();
    const key = `${color}:${roughness}`;
    let mat = this.cachedMaterials.get(key);
    if (!mat) {
      mat = this.mat(color, roughness);
      this.cachedMaterials.set(key, mat);
    }
    return mat;
  }
}

export const TANK_WHEEL_Z = [-1.55, -0.93, -0.31, 0.31, 0.93, 1.55] as const;

export function makeTank(a: TankArt, enemy = false) {
  const root = new T.Group(),
    body = new T.Group(),
    turret = new T.Group(),
    barrel = new T.Group(),
    sprockets: T.Mesh[] = [];
  const paint = enemy
    ? (a.enemyPaint ?? a.mat('#797663', 0.76))
    : (a.playerPaint ?? a.olive);

  let hullGeo: T.BufferGeometry | undefined;
  if (enemy) {
    // Angular Panzer silhouette: wider hull, sloped front glacis, armored side skirts, twin exhausts.
    a.block(body, a.dark, [0, 0.72, 0], [2.44, 0.78, 5.5]);
    a.block(body, paint, [0, 1.24, 0.05], [2.88, 0.78, 5.15]);
    const glacis = a.block(body, paint, [0, 1.32, -2.35], [2.84, 0.88, 1.15]);
    glacis.rotation.x = -0.58;
    a.block(body, paint, [0, 1.66, 1.25], [2.68, 0.2, 2.35]);
    for (let i = 0; i < 6; i++) {
      a.block(body, a.dark, [0, 1.78, 0.55 + i * 0.26], [1.45, 0.04, 0.09]);
    }
    for (const side of [-1, 1]) {
      a.block(body, paint, [side * 1.54, 1.36, 0], [0.42, 0.12, 5.65]);
      // Side armor skirts (Schürzen) and hanging brackets.
      a.block(body, paint, [side * 1.72, 0.96, 0.08], [0.06, 0.88, 4.9]);
      for (const z of [-1.8, 0.1, 1.9]) {
        a.block(body, a.dark, [side * 1.64, 1.18, z], [0.16, 0.12, 0.14]);
      }
      a.mesh(
        body,
        a.round,
        a.pale,
        [side * 1.25, 1.62, -2.42],
        [0.12, 0.12, 0.08],
      );
      const exhaust = a.mesh(
        body,
        a.cylinder,
        a.dark,
        [side * 0.72, 1.05, 2.68],
        [0.14, 0.62, 0.14],
      );
      exhaust.rotation.x = 0.12;
      a.soft(body, a.wood, [side * 1.45, 1.48, 0.55], [0.14, 0.14, 2.1]);
    }
    // Extruded angular hexagonal Panzer turret: tapered narrow front cheeks (-Z), wider flanks, rear storage bin (+Z).
    const turretShape = new T.Shape();
    turretShape.moveTo(-0.56, -1.02);
    turretShape.lineTo(0.56, -1.02);
    turretShape.lineTo(1.02, -0.25);
    turretShape.lineTo(0.94, 1.08);
    turretShape.lineTo(-0.94, 1.08);
    turretShape.lineTo(-1.02, -0.25);
    turretShape.closePath();
    hullGeo = new T.ExtrudeGeometry(turretShape, {
      depth: 0.68,
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.06,
      bevelSegments: 2,
    });
    hullGeo.rotateX(Math.PI / 2);
    a.mesh(turret, hullGeo, paint, [0, 0.72, 0], [1, 1, 1]);
    a.mesh(turret, a.cylinder, a.dark, [0, 0.02, 0], [1.1, 0.16, 1.1]);
    a.block(turret, paint, [0, 0.34, 1.38], [1.45, 0.54, 0.48]);
    a.mesh(turret, a.cylinder, paint, [0.36, 0.86, 0.32], [0.34, 0.26, 0.34]);
    a.mesh(turret, a.cylinder, a.dark, [0.36, 0.94, 0.32], [0.35, 0.06, 0.35]);
    a.block(turret, paint, [0, 0.36, -1.08], [1.15, 0.46, 0.42]);
    // Long 75mm cannon with double-baffle muzzle brake.
    a.block(barrel, paint, [0, 0, -0.15], [0.38, 0.32, 0.65]);
    const tube = a.mesh(
      barrel,
      a.cylinder,
      paint,
      [0, 0, -2.15],
      [0.095, 4.3, 0.095],
    );
    tube.rotation.x = Math.PI / 2;
    const collar = a.mesh(
      barrel,
      a.cylinder,
      a.dark,
      [0, 0, -0.75],
      [0.145, 0.9, 0.145],
    );
    collar.rotation.x = Math.PI / 2;
    const brake = a.mesh(
      barrel,
      a.cylinder,
      a.dark,
      [0, 0, -4.35],
      [0.18, 0.38, 0.18],
    );
    brake.rotation.x = Math.PI / 2;
    a.block(barrel, paint, [0, 0, -4.35], [0.42, 0.24, 0.14]);
    barrel.position.set(0, 0.38, -1.12);
  } else {
    // Player M4 Sherman cast-hull silhouette.
    a.soft(body, a.dark, [0, 0.72, 0], [2.4, 0.84, 5.4]);
    a.soft(body, paint, [0, 1.24, 0], [2.72, 0.96, 5]);
    const glacis = a.soft(body, paint, [0, 1.52, -2], [2.65, 0.7, 1.25]);
    glacis.rotation.x = -0.32;
    a.soft(body, paint, [0, 1.74, 0.8], [2.6, 0.24, 3]);
    for (const x of [-0.76, 0.76]) {
      a.mesh(body, a.cylinder, paint, [x, 1.94, -1], [0.43, 0.1, 0.48]);
      a.soft(body, a.dark, [x, 2.02, -1.23], [0.27, 0.1, 0.1]);
      a.soft(body, paint, [x * 1.9, 1.32, 0], [0.25, 0.2, 5.9]);
      for (let z = -1; z <= 1; z++)
        a.soft(body, a.dark, [x * 1.9, 1.48, z * 1.1], [0.12, 0.12, 0.7]);
      a.mesh(
        body,
        a.round,
        a.pale,
        [x * 1.55, 1.56, -2.46],
        [0.13, 0.13, 0.09],
      );
    }
    for (let i = 0; i < 8; i++)
      a.block(body, a.dark, [0, 1.89, 0.4 + i * 0.18], [1.35, 0.04, 0.06]);
    for (const side of [-1, 1]) {
      for (const z of [-1.48, 0, 1.48])
        a.soft(body, paint, [side * 1.59, 1.06, z], [0.22, 0.52, 0.65]);
      a.soft(body, a.wood, [side * 1.45, 1.58, 0.6], [0.16, 0.16, 2.2]);
      // Twin exhausts, jerrycans and tail lamps dress the plate the camera sees most.
      const pipe = a.mesh(
        body,
        a.cylinder,
        a.dark,
        [side * 0.62, 0.98, 2.66],
        [0.1, 0.5, 0.1],
      );
      pipe.rotation.x = Math.PI / 2 - 0.2;
      a.soft(body, a.dark, [side * 1.08, 1.5, 2.6], [0.32, 0.46, 0.17]);
      a.block(body, a.dark, [side * 1.08, 1.76, 2.6], [0.1, 0.06, 0.1]);
      a.block(body, a.pale, [side * 1.24, 1.02, 2.53], [0.1, 0.1, 0.04]);
    }
    a.soft(body, a.wood, [0, 1.98, 2.25], [1.9, 0.26, 0.45]);
    // Strapped stowage, buckles and a slatted rear grille in the existing batches.
    for (const side of [-1, 1]) {
      a.block(body, a.dark, [side * 0.57, 1.98, 2.25], [0.09, 0.28, 0.47]);
      a.block(body, a.pale, [side * 0.57, 1.97, 2.49], [0.105, 0.06, 0.02]);
    }
    for (const side of [-1, 1]) {
      a.block(body, a.dark, [side * 0.57, 1.38, 2.52], [0.44, 0.34, 0.04]);
      for (let i = 0; i < 4; i++)
        a.block(
          body,
          paint,
          [side * 0.57, 1.25 + i * 0.085, 2.56],
          [0.4, 0.038, 0.09],
        ).rotation.x = 0.3;
    }
    a.soft(body, a.dark, [0, 0.86, 2.58], [1.5, 0.14, 0.16]);
    // Spare bogie wheel and track links on the glacis.
    const spare = a.mesh(
      body,
      a.cylinder,
      a.rubber ?? a.dark,
      [0, 1.72, -2.28],
      [0.36, 0.14, 0.36],
    );
    spare.rotation.x = Math.PI / 2 - 0.32;
    for (let i = 0; i < 6; i++)
      a.block(
        body,
        a.dark,
        [-0.92 + i * 0.165 + (i > 2 ? 0.86 : 0), 1.5, -2.42],
        [0.15, 0.3, 0.07],
      ).rotation.x = -0.32;
    a.mesh(turret, a.cylinder, paint, [0, 0, 0], [1.08, 0.22, 1.08]);
    a.mesh(turret, a.round, paint, [0, 0.35, 0.15], [1.2, 0.65, 1.48]);
    a.soft(turret, paint, [0, 0.34, -0.99], [1.1, 0.72, 0.65]);
    a.mesh(turret, a.cylinder, paint, [0.38, 0.96, 0.15], [0.39, 0.14, 0.39]);
    a.soft(turret, a.dark, [0.38, 1.02, -0.05], [0.3, 0.1, 0.15]);
    a.mesh(turret, a.cylinder, a.dark, [-0.48, 0.95, 0.5], [0.018, 1.8, 0.018]);
    // A rolled tarp with compressed ends and buckled webbing sits on the rear rack.
    const cloth = a.canvas;
    a.block(turret, a.dark, [0, 0.09, 1.49], [1.96, 0.07, 0.48]);
    a.mesh(
      turret,
      a.cylinder,
      cloth,
      [0, 0.38, 1.5],
      [0.29, 1.82, 0.29],
    ).rotation.z = Math.PI / 2;
    for (const side of [-1, 1]) {
      a.mesh(
        turret,
        a.round,
        cloth,
        [side * 0.87, 0.38, 1.5],
        [0.16, 0.276, 0.27],
      );
      for (const x of [0.36, 0.8])
        a.mesh(
          turret,
          a.cylinder,
          cloth,
          [side * x, 0.38, 1.5],
          [0.298, 0.045, 0.298],
        ).rotation.z = Math.PI / 2;
      a.mesh(
        turret,
        a.cylinder,
        a.dark,
        [side * 0.6, 0.38, 1.5],
        [0.304, 0.09, 0.304],
      ).rotation.z = Math.PI / 2;
      a.block(turret, paint, [side * 0.6, 0.4, 1.81], [0.117, 0.105, 0.025]);
      a.block(turret, a.dark, [side * 0.6, 0.4, 1.827], [0.072, 0.057, 0.015]);
      a.block(body, paint, [side * 0.96, 0.76, 2.68], [0.28, 0.55, 0.13]);
      for (let i = 0; i < 4; i++)
        a.mesh(
          body,
          a.cylinder,
          paint,
          [side * (0.18 + i * 0.2), 0.64, 2.721],
          [0.04, 0.042, 0.04],
        ).rotation.x = Math.PI / 2;
    }
    a.block(turret, cloth, [0, 0.32, 1.78], [1.69, 0.071, 0.034]);
    // Open commander's hatch, pintle-mounted .50 cal and spare track on the cheeks.
    const hatch = a.mesh(
      turret,
      a.cylinder,
      paint,
      [0.38, 1.24, 0.52],
      [0.36, 0.05, 0.36],
    );
    hatch.rotation.x = Math.PI / 2 - 0.25;
    a.mesh(
      turret,
      a.fender,
      a.dark,
      [0.38, 1.24, 0.55],
      [0.42, 0.42, 0.13],
    ).rotation.x = -0.25;
    a.block(turret, paint, [0.38, 1.24, 0.61], [0.29, 0.06, 0.06]);
    a.mesh(turret, a.cylinder, a.dark, [-0.3, 1.12, -0.2], [0.035, 0.4, 0.035]);
    a.block(turret, a.dark, [-0.3, 1.36, -0.32], [0.11, 0.13, 0.62]);
    const fifty = a.mesh(
      turret,
      a.cylinder,
      a.dark,
      [-0.3, 1.38, -1.02],
      [0.028, 0.9, 0.028],
    );
    fifty.rotation.x = Math.PI / 2;
    a.block(turret, cloth, [-0.47, 1.33, -0.22], [0.2, 0.2, 0.3]);
    for (const side of [-1, 1])
      for (let i = 0; i < 4; i++)
        a.block(
          turret,
          a.dark,
          [side * 1.13, 0.3, -0.55 + i * 0.2],
          [0.07, 0.3, 0.17],
        );
    a.mesh(barrel, a.round, paint, [0, 0, 0], [0.48, 0.37, 0.5]);
    const tube = a.mesh(
      barrel,
      a.cylinder,
      paint,
      [0, 0, -1.75],
      [0.12, 3.5, 0.12],
    );
    tube.rotation.x = Math.PI / 2;
    const bore = a.mesh(
      barrel,
      a.cylinder,
      a.dark,
      [0, 0, -3.51],
      [0.087, 0.025, 0.087],
    );
    bore.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.4, -1.03);
  }

  const wheelMesh = new T.InstancedMesh(a.cylinder, a.rubber, 12);
  wheelMesh.castShadow = true;
  wheelMesh.receiveShadow = true;
  wheelMesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  const wheelObj = new T.Object3D();
  let wi = 0;
  for (const side of [-1, 1]) {
    // 6 road wheels rest inside the lower track run (y = 0.52, r = 0.40 -> bottom at y = 0.12).
    for (const z of TANK_WHEEL_Z) {
      wheelObj.position.set(side * 1.43, 0.52, z);
      wheelObj.rotation.set(0, 0, Math.PI / 2);
      wheelObj.scale.set(0.4, 0.28, 0.4);
      wheelObj.updateMatrix();
      wheelMesh.setMatrixAt(wi++, wheelObj.matrix);
    }
    // Front drive sprocket & rear idler aligned with the track arc centers at y = 0.62, z = ±2.15.
    for (const z of [-2.15, 2.15]) {
      const sprocket = a.mesh(
        root,
        a.cylinder,
        paint,
        [side * 1.43, 0.62, z],
        [0.47, 0.36, 0.47],
      );
      sprocket.rotation.z = Math.PI / 2;
      sprocket.castShadow = true;
      sprocket.receiveShadow = true;
      sprockets.push(sprocket);
    }
  }
  wheelMesh.instanceMatrix.needsUpdate = true;
  wheelMesh.computeBoundingBox();
  wheelMesh.computeBoundingSphere();
  root.add(wheelMesh);

  turret.position.set(0, 2, 0);
  consolidateTank(barrel, a);
  consolidateTank(turret, a);
  hullGeo?.dispose();
  turret.add(barrel);
  // Raised bolts, tow eyes and rolled canvas break up the silhouette.
  for (const x of [-1, 1])
    for (const z of [-2.42, 2.42]) {
      const eye = a.mesh(body, a.fender, paint, [x, 1, z], [0.17, 0.17, 0.17]);
      eye.rotation.y = Math.PI / 2;
    }
  for (const x of [-0.8, 0.8])
    a.mesh(
      body,
      a.cylinder,
      a.wood,
      [x, 2.02, 2],
      [0.24, 0.8, 0.24],
    ).rotation.z = Math.PI / 2;

  let texture: T.Texture | null = null;
  if (typeof document !== 'undefined') {
    const mark = document.createElement('canvas');
    mark.width = 128;
    mark.height = 128;
    const c = mark.getContext('2d')!;
    c.fillStyle = '#dadcc7';
    if (enemy) {
      c.fillRect(48, 17, 32, 94);
      c.fillRect(17, 48, 94, 32);
      c.fillStyle = '#293028';
      c.fillRect(55, 17, 18, 94);
      c.fillRect(17, 55, 94, 18);
    } else {
      c.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 22 : 51,
          angle = (i * Math.PI) / 5 - Math.PI / 2;
        c.lineTo(64 + Math.cos(angle) * r, 64 + Math.sin(angle) * r);
      }
      c.closePath();
      c.fill();
    }
    texture = new T.CanvasTexture(mark);
    texture.colorSpace = T.SRGBColorSpace;
    a.textures.add(texture);
  }
  const material = new T.MeshStandardMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    roughness: 0.9,
  });
  a.materials.add(material);
  for (const side of [-1, 1]) {
    if (enemy) {
      const m = a.mesh(
        turret,
        a.geo(new T.PlaneGeometry(0.58, 0.58)),
        material,
        [side * 1.08, 0.38, 0.25],
        [1, 1, 1],
      );
      m.rotation.y = (side * Math.PI) / 2 + side * 0.06;
    } else {
      // Conform the star decal cleanly 2.5 cm proud of the curved Sherman turret ellipsoid.
      const patch = a.geo(new T.PlaneGeometry(0.62, 0.62, 8, 6));
      patch.rotateY((side * Math.PI) / 2);
      const pos = patch.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const py = 0.35 + pos.getY(i);
        const pz = 0.15 + pos.getZ(i);
        const dy = (py - 0.35) / 0.65;
        const dz = (pz - 0.15) / 1.48;
        const radial = Math.min(0.88, dy * dy + dz * dz);
        const surfX = 1.2 * Math.sqrt(1 - radial);
        const nx = surfX / (1.2 * 1.2);
        const ny = (py - 0.35) / (0.65 * 0.65);
        const nz = (pz - 0.15) / (1.48 * 1.48);
        const inv = 0.025 / Math.hypot(nx, ny, nz);
        pos.setXYZ(i, side * (surfX + nx * inv), py + ny * inv, pz + nz * inv);
      }
      pos.needsUpdate = true;
      patch.computeVertexNormals();
      a.mesh(turret, patch, material, [0, 0, 0], [1, 1, 1]);
    }
  }
  if (!enemy) {
    // Recognition star on the tail plate, where the chase camera reads it at a glance.
    const tail = a.mesh(
      body,
      a.geo(new T.PlaneGeometry(0.72, 0.72)),
      material,
      [0, 1.34, 2.525],
      [1, 1, 1],
    );
    tail.renderOrder = 1;
    if (a.propMat && a.sphere) {
      const crew = new ColorBuilder()
        .add(a.sphere, '#6b6a4c', [0.38, 0.98, 0.15], [0.3, 0.3, 0.2])
        .add(a.sphere, '#a98d72', [0.38, 1.3, 0.13], [0.13, 0.16, 0.13])
        .add(a.sphere, '#4f5a3f', [0.38, 1.4, 0.15], [0.17, 0.11, 0.18])
        .build();
      const commander = new T.Mesh(a.geo(crew), a.propMat);
      commander.castShadow = true;
      commander.name = 'commander';
      turret.add(commander);
    }
  }
  consolidateTank(body, a);
  turret.traverse((o) => {
    if (o instanceof T.Mesh) {
      const transparent = !Array.isArray(o.material) && o.material.transparent;
      o.castShadow = !transparent;
      o.receiveShadow = true;
    }
  });
  // Keep barrel and turret independent from the static hull.
  root.add(body, turret);
  const tracks = new T.InstancedMesh(
    a.trackPad(),
    a.cachedMat('#3b3d37', 0.62),
    88,
  );
  tracks.castShadow = true;
  tracks.receiveShadow = true;
  tracks.instanceMatrix.setUsage(T.DynamicDrawUsage);
  // Covers the complete animated loop, including the ends and the pad corners.
  tracks.boundingSphere = new T.Sphere(new T.Vector3(0, 0.62, 0), 3.5);
  root.add(tracks);
  return { root, turret, barrel, wheelMesh, sprockets, tracks };
}
/** Norman parish church: buttressed nave, square tower and a slate spire seen for miles. */
function buildChurch(
  a: TankArt,
  c: Cover,
  root: T.Group,
  temp: <G extends T.BufferGeometry>(g: G) => G,
) {
  const stone = a.walls[1] ?? a.stone,
    slate = a.roof;
  const naveW = 10.4,
    wallH = 8,
    z0 = -c.d / 2 + 0.4,
    z1 = 4.6,
    naveD = z1 - z0,
    zc = (z0 + z1) / 2;
  a.soft(root, stone, [0, wallH / 2, zc], [naveW, wallH, naveD]);
  a.block(root, a.stone, [0, 0.45, zc], [naveW + 0.3, 0.9, naveD + 0.3]);
  const profile = new T.Shape();
  profile.moveTo(-naveW / 2 - 0.4, 0);
  profile.lineTo(0, 5.4);
  profile.lineTo(naveW / 2 + 0.4, 0);
  profile.closePath();
  const gable = temp(
    new T.ExtrudeGeometry(profile, {
      depth: naveD,
      bevelEnabled: false,
      steps: 1,
    }),
  );
  a.mesh(root, gable, stone, [0, wallH, z0], [1, 1, 1]);
  const pitch = Math.atan2(5.4, naveW / 2 + 0.4),
    slope = Math.hypot(5.4, naveW / 2 + 0.4);
  for (const side of [-1, 1]) {
    const roof = a.block(
      root,
      slate,
      [side * (naveW / 4 + 0.2), wallH + 2.82, zc],
      [slope + 0.5, 0.24, naveD + 0.8],
    );
    roof.rotation.z = -side * pitch;
    for (let i = 0; i < 4; i++) {
      const z = z0 + 2 + i * ((naveD - 4) / 3);
      // Stepped buttresses with tall lancet windows between them.
      a.soft(root, a.stone, [side * (naveW / 2 + 0.45), 2.6, z], [0.9, 5.2, 1]);
      a.soft(
        root,
        a.stone,
        [side * (naveW / 2 + 0.28), 5.9, z],
        [0.56, 1.6, 0.9],
      );
      if (i < 3) {
        const wz = z + (naveD - 4) / 6;
        a.block(
          root,
          a.dark,
          [side * (naveW / 2 + 0.02), 4.3, wz],
          [0.1, 3.4, 1.05],
        );
        const arch = a.mesh(
          root,
          a.cylinder,
          a.dark,
          [side * (naveW / 2 + 0.02), 6, wz],
          [0.525, 0.1, 0.525],
        );
        arch.rotation.z = Math.PI / 2;
        a.block(
          root,
          a.stone,
          [side * (naveW / 2 + 0.1), 2.5, wz],
          [0.3, 0.16, 1.5],
        );
      }
    }
  }
  // Tower at the south end faces the advancing column.
  const tw = 5.8,
    th = 23,
    tz = c.d / 2 - tw / 2 - 0.2;
  a.soft(root, stone, [0, th / 2, tz], [tw, th, tw]);
  for (const y of [0.5, 8.4, 15.6, 21.2, th])
    a.block(
      root,
      a.stone,
      [0, y, tz],
      [tw + 0.36, y === th ? 0.5 : 0.3, tw + 0.36],
    );
  for (const sx of [-1, 1])
    for (const sz of [-1, 1])
      a.soft(
        root,
        a.stone,
        [sx * (tw / 2 - 0.2), 7, tz + sz * (tw / 2 - 0.2)],
        [1, 14, 1],
      );
  for (let face = 0; face < 4; face++) {
    const nx = face === 0 ? 1 : face === 1 ? -1 : 0,
      nz = face === 2 ? 1 : face === 3 ? -1 : 0;
    const out = tw / 2 + 0.03;
    // Louvred belfry openings on every face.
    for (const off of [-0.85, 0.85]) {
      a.block(
        root,
        a.dark,
        [nx * out + nz * off, 18.4, tz + nz * out + nx * off],
        [nx ? 0.1 : 1.05, 3.5, nz ? 0.1 : 1.05],
      );
      for (let k = 0; k < 5; k++)
        a.block(
          root,
          a.stone,
          [
            nx * (out + 0.03) + nz * off,
            17 + k * 0.7,
            tz + nz * (out + 0.03) + nx * off,
          ],
          [nx ? 0.1 : 1.15, 0.1, nz ? 0.1 : 1.15],
        );
    }
    const dial = a.mesh(
      root,
      a.cylinder,
      a.pale,
      [nx * (out + 0.04), 12.6, tz + nz * (out + 0.04)],
      [1.1, 0.08, 1.1],
    );
    dial.rotation.set(nz ? Math.PI / 2 : 0, 0, nx ? Math.PI / 2 : 0);
    const hand = a.block(
      root,
      a.dark,
      [nx * (out + 0.1), 12.9, tz + nz * (out + 0.1)],
      [nx ? 0.05 : 0.1, 0.8, nz ? 0.05 : 0.1],
    );
    hand.rotation.set(nx ? 0.5 : 0, 0, nz ? 0.5 : 0);
  }
  // West door under a pointed hood.
  a.soft(root, a.wood, [0, 1.7, tz + tw / 2 + 0.05], [2, 3.4, 0.12]);
  a.soft(root, a.stone, [0, 3.6, tz + tw / 2 + 0.12], [2.7, 0.45, 0.3]);
  for (const sx of [-1, 1])
    a.soft(
      root,
      a.stone,
      [sx * 1.2, 1.8, tz + tw / 2 + 0.12],
      [0.35, 3.6, 0.3],
    );
  const spire = temp(new T.ConeGeometry(tw * 0.74, 12.5, 4, 1));
  spire.rotateY(Math.PI / 4);
  a.mesh(root, spire, slate, [0, th + 6.5, tz], [1, 1, 1]);
  a.block(root, a.dark, [0, th + 13.6, tz], [0.12, 2.2, 0.12]);
  a.block(root, a.dark, [0, th + 14, tz], [0.9, 0.12, 0.12]);
  // Churchyard: leaning headstones along the south wall.
  for (let i = 0; i < 7; i++) {
    const stoneMarker = a.soft(
      root,
      a.stone,
      [-c.w / 2 + 0.5 + (i % 2) * 0.2, 0.5, -6 + i * 1.9],
      [0.16, 1 + (i % 3) * 0.2, 0.6],
    );
    stoneMarker.rotation.z = Math.sin(i * 3.1) * 0.14;
  }
}

/** Burnt-out vehicles: 0 supply truck, 1 knocked-out Sherman, 2 staff car. */
function buildWreck(a: TankArt, c: Cover, root: T.Group) {
  const body = new T.Group();
  root.add(body);
  const char = a.charred,
    rust = a.rust;
  const wheel = (x: number, y: number, z: number, r: number, lean = 0) => {
    const w = a.mesh(body, a.cylinder, a.rubber, [x, y, z], [r, 0.26, r]);
    w.rotation.set(0, lean, Math.PI / 2 + lean * 0.4);
    return w;
  };
  if (c.variant === 1) {
    a.soft(body, char, [0, 0.72, 0], [2.4, 0.84, 5.4]);
    a.soft(body, rust, [0, 1.24, 0], [2.72, 0.96, 5]);
    const glacis = a.soft(body, char, [0, 1.52, -2], [2.65, 0.7, 1.25]);
    glacis.rotation.x = -0.32;
    a.soft(body, char, [0, 1.74, 0.8], [2.6, 0.24, 3]);
    // Turret blown askew, gun drooping into the road.
    const turret = a.mesh(
      body,
      a.round,
      rust,
      [0.45, 2.2, 0.5],
      [1.2, 0.62, 1.45],
    );
    turret.rotation.set(0.12, 0.9, 0.2);
    const gun = a.mesh(
      body,
      a.cylinder,
      char,
      [1.75, 1.95, -0.55],
      [0.12, 3.3, 0.12],
    );
    gun.rotation.set(Math.PI / 2 - 0.28, 0, -0.95);
    for (const side of [-1, 1]) {
      a.soft(
        body,
        char,
        [side * 1.43, 0.6, side > 0 ? 0 : 0.5],
        [0.52, 1.1, side > 0 ? 5.2 : 3.6],
      );
      for (const z of [-1.5, -0.5, 0.5, 1.5]) wheel(side * 1.43, 0.5, z, 0.4);
    }
    // A thrown track lies unrolled beside the hull.
    for (let i = 0; i < 9; i++)
      a.block(
        body,
        char,
        [-2.05 - Math.sin(i * 0.7) * 0.2, 0.07, -2.6 + i * 0.34],
        [0.52, 0.1, 0.3],
      ).rotation.y = i * 0.07;
    a.soft(body, char, [0.5, 1.95, 1.7], [1.2, 0.3, 1.2]);
    body.rotation.set(0.02, 0.1, -0.04);
  } else if (c.variant === 2) {
    a.soft(body, rust, [0, 0.72, 0], [1.6, 0.6, 3.7]);
    a.soft(body, char, [0, 0.98, -1.25], [1.5, 0.3, 1.15]);
    a.block(body, char, [0, 1.1, 0.3], [1.56, 0.5, 1.8]);
    a.block(body, char, [0, 1.42, -0.62], [1.5, 0.5, 0.05]).rotation.x = 0.9;
    wheel(-0.86, 0.36, -1.2, 0.36);
    wheel(0.86, 0.36, -1.2, 0.36);
    wheel(-0.86, 0.36, 1.25, 0.36);
    const loose = wheel(1.7, 0.14, 1.9, 0.36);
    loose.rotation.set(0, 0, 0);
    a.mesh(
      body,
      a.cylinder,
      a.rubber,
      [0, 1.12, -1.95],
      [0.34, 0.2, 0.34],
    ).rotation.x = Math.PI / 2 - 0.3;
    body.rotation.set(0, -0.35, 0.09);
  } else {
    // Chassis rails, gutted cab and the charred ribs of a canvas tilt.
    a.block(body, char, [0, 0.82, 0], [1.9, 0.26, 6]);
    a.soft(body, rust, [0, 1.55, -2.05], [2.1, 1.35, 1.5]);
    a.soft(body, char, [0, 1.25, -3], [1.7, 0.8, 0.9]);
    a.block(body, a.dark, [0, 1.85, -2.78], [1.7, 0.55, 0.06]);
    a.block(body, rust, [0, 1.02, 0.85], [2.3, 0.14, 3.9]);
    for (const side of [-1, 1]) {
      a.block(body, char, [side * 1.14, 1.4, 0.85], [0.07, 0.7, 3.9]);
      wheel(side * 1.02, 0.46, -2.3, 0.46, side * 0.12);
      if (side > 0) wheel(side * 1.02, 0.46, 1.7, 0.46);
    }
    for (let i = 0; i < 5; i++) {
      // Bare hoops of the burnt canvas tilt, one buckled by the heat.
      const z = -0.75 + i * 0.82,
        lean = i === 3 ? 0.22 : 0;
      for (const side of [-1, 1])
        a.block(
          body,
          char,
          [side * 1.1, 2.2, z],
          [0.06, 1.2, 0.06],
        ).rotation.z = lean;
      a.block(body, char, [0, 2.8 - lean, z], [2.26, 0.06, 0.06]).rotation.z =
        lean * 0.6;
    }
    a.soft(body, char, [-0.5, 1.25, 1.2], [0.9, 0.4, 1.3]).rotation.y = 0.4;
    body.rotation.set(0, c.id % 2 ? 0.12 : -0.1, -0.11);
  }
  // Scorched ground and scattered plate around the hulk.
  for (let i = 0; i < 7; i++) {
    const scrap = a.block(
      root,
      i % 2 ? char : rust,
      [
        Math.sin(i * 2.4) * (c.w * 0.5 + 1.1),
        0.06,
        Math.cos(i * 1.7) * (c.d * 0.5 + 0.6),
      ],
      [0.5 + (i % 3) * 0.3, 0.07, 0.4 + (i % 2) * 0.4],
    );
    scrap.rotation.y = i * 1.9;
  }
}

export function makeCover(a: TankArt, c: Cover) {
  const root = new T.Group(),
    intact = new T.Group(),
    ruin = new T.Group();
  const temps: T.BufferGeometry[] = [];
  const temp = <G extends T.BufferGeometry>(g: G) => {
    temps.push(g);
    return g;
  };
  const collapseParts: T.Group[] = [];
  const fractured = new T.Group();
  fractured.visible = false;
  root.add(fractured);
  root.position.set(c.x, 0, c.z);
  root.add(intact, ruin);
  ruin.visible = false;
  if (c.kind === 'house') {
    // Each house draws its own render, roof and joinery from the village palette.
    const wall = a.walls?.length
      ? a.walls[(c.id * 5 + 1) % a.walls.length]
      : c.id % 3 === 0
        ? (a.altStone ?? a.stone)
        : a.stone;
    const roofMat =
      [a.roof, a.terracottaRoof, a.roof, a.mossRoof, a.terracottaRoof][
        c.id % 5
      ] ?? a.roof;
    const joinery = a.shutters?.length
      ? a.shutters[(c.id * 3) % a.shutters.length]
      : a.wood;
    const street = c.x > 0 ? -1 : 1;
    const shop = [2, 3, 6, 9].indexOf(c.id);
    // Shared, uneven fracture lines keep the plaster continuous until the hit.
    // The same geometry is batched into the intact house and the moving pieces.
    for (let face = 0; face < 4; face++) {
      const side = face % 2 ? 1 : -1;
      const length = face < 2 ? c.d : c.w;
      for (let col = 0; col < 3; col++) {
        for (let row = 0; row < 2; row++) {
          const panel = temp(
            new T.BoxGeometry(length / 3, c.h / 2, 0.7, 4, 4, 1),
          );
          const pos = panel.getAttribute('position');
          for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i),
              y = pos.getY(i);
            const u = col + 0.5 + (x * 3) / length;
            const v = row + 0.5 + (y * 2) / c.h;
            const phase = c.id + face * 4.3 + u * 4 + v * 7;
            pos.setXY(
              i,
              x + (u < 0.01 || u > 2.99 ? 0 : 0.42 * Math.sin(phase)),
              y + (v < 0.01 || v > 1.99 ? 0 : 0.36 * Math.cos(phase * 1.7)),
            );
          }
          panel.computeVertexNormals();
          const along = ((col - 1) * length) / 3;
          const y = ((row + 0.5) * c.h) / 2;
          const m = a.mesh(
            intact,
            panel,
            wall,
            face < 2
              ? [side * (c.w / 2 - 0.35), y, along]
              : [along, y, side * (c.d / 2 - 0.35)],
            [1, 1, 1],
          );
          if (face < 2) m.rotation.y = -Math.PI / 2;
        }
      }
    }
    const profile = new T.Shape();
    profile.moveTo(-c.w / 2 - 0.5, 0);
    profile.lineTo(0, 3.3);
    profile.lineTo(c.w / 2 + 0.5, 0);
    profile.closePath();
    const gable = temp(
      new T.ExtrudeGeometry(profile, {
        depth: 0.5,
        bevelEnabled: false,
        steps: 1,
      }),
    );
    for (const side of [-1, 1]) {
      a.mesh(
        intact,
        gable,
        wall,
        [0, c.h, (side * c.d) / 2 - (side > 0 ? 0.5 : 0)],
        [1, 1, 1],
      );
      for (let section = -1; section <= 1; section++) {
        const roof = a.block(
          intact,
          roofMat,
          [side * (c.w / 4 + 0.25), c.h + 1.65, (section * (c.d + 1)) / 3],
          [Math.hypot(c.w / 2 + 0.5, 3.3), 0.23, (c.d + 1) / 3],
        );
        roof.rotation.z = -side * Math.atan2(3.3, c.w / 2 + 0.5);
      }
    }
    a.soft(intact, a.stone, [c.w * 0.27, c.h + 2.5, 0], [1, 3, 1.1]);
    a.block(intact, roofMat, [c.w * 0.27, c.h + 4.15, 0], [0.5, 0.5, 0.5]);
    if (c.id % 2 === 0) {
      a.soft(
        intact,
        a.stone,
        [-c.w * 0.2, c.h + 2.9, c.d * 0.3],
        [0.9, 2.4, 1],
      );
      a.block(
        intact,
        roofMat,
        [-c.w * 0.2, c.h + 4.25, c.d * 0.3],
        [0.45, 0.45, 0.45],
      );
    }
    // Dressed-stone plinth and corner quoins frame the rendered walls.
    for (const side of [-1, 1]) {
      a.block(
        intact,
        a.stone,
        [side * (c.w / 2 + 0.05), 0.4, 0],
        [0.12, 0.8, c.d + 0.1],
      );
      a.block(
        intact,
        a.stone,
        [0, 0.4, side * (c.d / 2 + 0.05)],
        [c.w + 0.1, 0.8, 0.12],
      );
      for (const end of [-1, 1])
        for (let y = 1.05, k = 0; y < c.h - 0.5; y += 0.62, k++) {
          const sx = k % 2 ? 0.4 : 0.72,
            sz = k % 2 ? 0.72 : 0.4;
          a.block(
            intact,
            a.stone,
            [
              side * (c.w / 2 + 0.05 - sx / 2),
              y,
              end * (c.d / 2 + 0.05 - sz / 2),
            ],
            [sx, 0.5, sz],
          );
        }
    }
    if (c.id % 3 !== 0)
      for (const z of [-c.d * 0.22, c.d * 0.22]) {
        // Dormers break the long roof slope on the street side.
        const dx = street * (c.w / 4 + 0.25);
        a.soft(intact, wall, [dx, c.h + 1.75, z], [1.5, 1.4, 1.35]);
        a.block(
          intact,
          a.dark,
          [dx + street * 0.76, c.h + 1.8, z],
          [0.06, 0.8, 0.78],
        );
        const cap = a.block(
          intact,
          roofMat,
          [dx + street * 0.1, c.h + 2.52, z],
          [1.9, 0.14, 1.7],
        );
        cap.rotation.z = -street * 0.16;
      }
    if (shop >= 0) {
      // Ground-floor shopfront: display window, painted fascia and a canvas awning.
      const span = c.d * 0.4,
        zc = -c.d * 0.16;
      a.block(
        intact,
        a.dark,
        [street * (c.w / 2 + 0.02), 1.55, zc],
        [0.08, 2.1, span],
      );
      for (const dz of [-span / 2, 0, span / 2])
        a.block(
          intact,
          joinery,
          [street * (c.w / 2 + 0.07), 1.55, zc + dz],
          [0.1, 2.2, 0.14],
        );
      a.block(
        intact,
        joinery,
        [street * (c.w / 2 + 0.07), 0.42, zc],
        [0.12, 0.34, span + 0.14],
      );
      if (a.signs) {
        const board = temp(new T.PlaneGeometry(1, 1));
        const uv = board.getAttribute('uv');
        for (let i = 0; i < uv.count; i++)
          uv.setY(i, 1 - (shop + 1 - uv.getY(i)) / SHOP_NAMES.length);
        const sign = a.mesh(
          intact,
          board,
          a.signs,
          [street * (c.w / 2 + 0.16), 3.08, zc],
          [span + 0.4, 0.78, 1],
        );
        sign.rotation.y = (street * Math.PI) / 2;
        a.block(
          intact,
          joinery,
          [street * (c.w / 2 + 0.08), 3.08, zc],
          [0.12, 0.9, span + 0.55],
        );
      }
      if (a.awning) {
        const shade = a.block(
          intact,
          a.awning,
          [street * (c.w / 2 + 0.85), 2.58, zc],
          [1.7, 0.07, span + 0.2],
        );
        shade.rotation.z = -street * 0.28;
      }
    }
    if (c.id % 4 === 1 && a.leaf && a.round)
      for (let i = 0; i < 26; i++) {
        // Ivy has climbed one gable end, thick at the footing and thinning upward.
        const end = c.id % 8 === 1 ? 1 : -1;
        const rise = ((i * 0.618) % 1) ** 1.3;
        a.mesh(
          intact,
          a.blob ?? a.round,
          a.leaf,
          [
            (-0.14 +
              (((i * 0.381 + c.id * 0.17) % 1) - 0.5) * (0.5 - rise * 0.34)) *
              c.w,
            0.5 + rise * (c.h - 1.2),
            end * (c.d / 2 + 0.08),
          ],
          [0.8 + (i % 3) * 0.3, 0.7 + (i % 2) * 0.35, 0.22],
        );
      }
    if (c.id % 5 === 0) {
      // An old shell strike: a blackened breach under the eaves and spill at the footing.
      a.soft(
        intact,
        a.dark,
        [street * (c.w / 2 + 0.03), c.h - 2.9, c.d * 0.16],
        [0.1, 2.3, 2.9],
      );
      if (a.charred)
        a.soft(
          intact,
          a.charred,
          [street * (c.w / 2 + 0.05), c.h - 1.2, c.d * 0.16],
          [0.06, 1.6, 3.6],
        );
      for (let i = 0; i < 9; i++) {
        const lump = a.soft(
          intact,
          i % 3 ? wall : a.stone,
          [
            street * (c.w / 2 + 0.6 + (i % 3) * 0.5),
            0.2 + (i % 2) * 0.14,
            c.d * 0.16 + Math.sin(i * 2.1) * 1.8,
          ],
          [0.6 + (i % 3) * 0.25, 0.4, 0.7],
        );
        lump.rotation.y = i * 1.3;
      }
    }
    // Flat boxes for joinery: thirteen houses of bevelled shutters cost more than the tank.
    for (const side of [-1, 1]) {
      for (const z of [-c.d * 0.32, 0, c.d * 0.32])
        for (const y of [2.3, c.h - 2]) {
          if (shop >= 0 && side === street && y < 3 && z <= 0) continue;
          a.block(
            intact,
            a.dark,
            [side * (c.w / 2 + 0.015), y, z],
            [0.07, 1.65, 1.35],
          );
          a.block(
            intact,
            a.stone,
            [side * (c.w / 2 + 0.13), y - 0.89, z],
            [0.45, 0.18, 1.75],
          );
          for (const dz of [-0.85, 0.85]) {
            const shutter = a.block(
              intact,
              joinery,
              [side * (c.w / 2 + 0.18), y, z + dz],
              [0.12, 1.8, 0.39],
            );
            shutter.rotation.y = side * 0.22;
          }
          a.block(
            intact,
            a.wood,
            [side * (c.w / 2 + 0.08), y, z],
            [0.1, 0.07, 1.4],
          );
        }
      a.block(
        intact,
        joinery,
        [side * (c.w / 2 + 0.04), 1.35, c.d * 0.25],
        [0.13, 2.7, 1.3],
      );
      a.block(
        intact,
        a.stone,
        [side * (c.w / 2 + 0.3), 0.1, c.d * 0.25],
        [0.6, 0.2, 1.7],
      );
      a.block(
        intact,
        a.stone,
        [side * (c.w / 2 + 0.12), c.h - 0.2, 0],
        [0.3, 0.22, c.d + 0.6],
      );
    }
    for (const side of [-1, 1])
      for (const x of [-c.w * 0.27, c.w * 0.27])
        for (const y of [2.3, c.h - 2]) {
          a.soft(
            intact,
            a.dark,
            [x, y, side * (c.d / 2 + 0.03)],
            [1.3, 1.65, 0.08],
          );
          a.soft(
            intact,
            a.stone,
            [x, y - 0.89, side * (c.d / 2 + 0.11)],
            [1.7, 0.18, 0.35],
          );
          const front = side * (c.d / 2 + 0.085);
          a.block(intact, a.stone, [x, y, front], [0.075, 1.62, 0.05]);
          a.block(intact, a.stone, [x, y + 0.16, front], [1.31, 0.075, 0.05]);
          a.block(intact, a.stone, [x, y + 0.88, front], [1.62, 0.18, 0.24]);
          for (const dx of [-0.8, 0.8])
            a.soft(
              intact,
              joinery,
              [x + dx, y, side * (c.d / 2 + 0.09)],
              [0.35, 1.8, 0.13],
            );
        }
    for (const side of [-1, 1])
      for (let i = 0; i < 12; i++) {
        const t = (i + 0.5) / 12;
        const beam = a.block(
          intact,
          roofMat,
          [side * c.w * 0.25, c.h + 1.68, -c.d / 2 + t * c.d],
          [c.w * 0.56, 0.09, 0.08],
        );
        beam.rotation.z = -side * Math.atan2(3.3, c.w / 2);
      }
    const clay = a.cachedMat('#ba694d', 0.98);
    clay.map = a.stone.map;
    clay.normalMap = a.stone.normalMap;
    // Jagged masonry courses leave uneven openings, rather than a rectangular fence.
    for (let side = 0; side < 4; side++) {
      const width = side < 2 ? c.d : c.w;
      const profile = new T.Shape();
      profile.moveTo(-width / 2, 0);
      profile.lineTo(width / 2, 0);
      const sections = Math.ceil(width / 0.72);
      const edge = (side % 2 ? 1 : -1) * (side < 2 ? c.w : c.d) * 0.45;
      for (let j = sections; j > 0; j--) {
        const phase = j * 0.39 + side * 1.9 + c.id;
        const height =
          0.4 + Math.abs(Math.sin(phase)) * 1.85 + Math.sin(phase * 18) * 0.32;
        const x = (j / sections - 0.5) * width;
        profile.lineTo(x, height);
        profile.lineTo(x - width / sections, height + 0.14 * Math.sin(j));
        const along = x - width / sections / 2;
        const brick = a.block(
          ruin,
          j % 3 ? clay : a.stone,
          side < 2 ? [edge + 0.4, height, -along] : [along, height, edge + 0.4],
          [0.72, 0.33, 0.73],
        );
        brick.rotation.set(
          0.22 * Math.sin(j),
          0.28 * Math.cos(j),
          Math.cos(phase * 4) * 0.25,
        );
      }
      profile.closePath();
      const broken = temp(
        new T.ExtrudeGeometry(profile, {
          depth: 0.8,
          bevelEnabled: false,
          steps: 1,
        }),
      );
      const stub = a.mesh(
        ruin,
        broken,
        wall,
        side < 2 ? [edge, 0, 0] : [0, 0, edge],
        [1, 1, 1],
      );
      if (side < 2) stub.rotation.y = Math.PI / 2;
    }
    for (let i = 0; i < 32; i++) {
      const tile = a.block(
        ruin,
        roofMat,
        [
          Math.sin(i * 5.2) * c.w * 0.4,
          0.17 + Math.abs(Math.sin(i * 3.1)) * 0.6,
          Math.cos(i * 2.1) * c.d * 0.4,
        ],
        [0.55 + (i % 3) * 0.3, 0.09, 0.85],
      );
      tile.rotation.set(Math.sin(i) * 0.6, i * 1.7, Math.cos(i) * 0.35);
    }
    for (let i = 0; i < 18; i++) {
      const b = a.soft(
        ruin,
        i % 3 ? wall : roofMat,
        [
          Math.sin(i * 5.2) * c.w * 0.46,
          0.25 + (i % 3) * 0.16,
          Math.cos(i * 2.1) * c.d * 0.44,
        ],
        [1 + (i % 3) * 0.5, 0.45, 1.4],
      );
      b.rotation.set(i * 0.2, i * 1.7, 0.2);
    }
    for (let i = 0; i < 4; i++) {
      const beam = a.soft(
        ruin,
        a.wood,
        [-c.w * 0.3 + i * 2.3, 1, 0],
        [0.24, 0.25, c.d * 0.8],
      );
      beam.rotation.set((i - 1.5) * 0.1, Math.sin(i * 2.3) * 0.75, i * 0.22);
    }
    // Broken brickwork spills past the remaining footings into the road.
    for (let i = 0; i < 92; i++) {
      const phase = i * 2.399 + c.id;
      const edge = (i % 4 < 2 ? c.w : c.d) * (i % 2 ? -0.5 : 0.5);
      const along = Math.sin(phase) * (i % 4 < 2 ? c.d : c.w) * 0.48;
      const out = edge + Math.cos(phase * 3.6) * 1.9;
      const brick = a.block(
        ruin,
        i % 3 ? clay : a.stone,
        i % 4 < 2 ? [out, 0.15, along] : [along, 0.15, out],
        [0.55 + 0.13 * (i % 3), 0.26, 0.36],
      );
      brick.rotation.set(0.22 * Math.cos(i), phase, 0.38 * Math.sin(i));
    }
  } else if (c.kind === 'church') {
    buildChurch(a, c, intact, temp);
  } else if (c.kind === 'wreck') {
    buildWreck(a, c, intact);
  } else if (c.kind === 'hedge') {
    // Normandy bocage: earthen bank beneath irregular shrub clusters and overhanging leafy cards.
    a.soft(intact, a.dirt, [0, 0.45, 0], [c.w * 0.85, 0.9, c.d]);
    const bushGeo = new T.IcosahedronGeometry(1, 1);
    const bPos = bushGeo.getAttribute('position');
    for (let k = 0; k < bPos.count; k++) {
      const vx = bPos.getX(k),
        vy = bPos.getY(k),
        vz = bPos.getZ(k);
      const bump = 0.86 + 0.24 * Math.sin(vx * 5.1 + vy * 3.7 + vz * 4.3);
      bPos.setXYZ(k, vx * bump, vy * bump, vz * bump);
    }
    bushGeo.computeVertexNormals();
    temp(bushGeo);
    // Hedges run north-south or east-west; lay the planting along the long axis.
    const alongX = c.w > c.d;
    const length = alongX ? c.w : c.d,
      width = alongX ? c.d : c.w;
    const place = (across: number, y: number, along: number) =>
      alongX ? [along, y, across] : [across, y, along];
    const shrubs = Math.max(8, Math.round(length / 2.4));
    for (let i = 0; i < shrubs; i++) {
      const t = (i + 0.5) / shrubs - 0.5;
      const girth = width * (0.28 + (i % 3) * 0.08),
        run = (length / shrubs) * (1.25 + (i % 2) * 0.45);
      const lobe = a.mesh(
        intact,
        bushGeo,
        a.leaf,
        place(
          Math.sin(i * 3.7 + c.id) * width * 0.24,
          1.15 + (i % 3) * 0.36 + (i % 5 === 0 ? 0.5 : 0),
          t * length * 0.92,
        ),
        [alongX ? run : girth, 0.85 + (i % 4) * 0.25, alongX ? girth : run],
      );
      lobe.rotation.set(Math.sin(i) * 0.2, i * 1.1, Math.cos(i) * 0.2);
    }
    if (a.foliage) {
      const cards = Math.round(shrubs * 1.7);
      for (let i = 0; i < cards; i++) {
        const t = (i + 0.5) / cards - 0.5;
        const side = i % 2 ? 1 : -1;
        const card = a.mesh(
          intact,
          a.foliage,
          a.leaves,
          place(
            side * width * (0.22 + (i % 3) * 0.12),
            1.2 + (i % 4) * 0.35,
            t * length * 0.94,
          ),
          [1.6 + (i % 3) * 0.4, 1.6 + (i % 3) * 0.4, 1],
        );
        card.rotation.set(0.35 + (i % 3) * 0.3, i * 2.1, side * 0.4);
      }
    }
  } else if (c.kind === 'fence') {
    for (let x = -c.w / 2; x < c.w / 2; x += 1.5)
      a.soft(intact, a.wood, [x, 0.65, 0], [0.12, 1.3, 0.13]);
    for (const y of [0.4, 0.95])
      a.soft(intact, a.wood, [0, y, 0], [c.w, 0.1, 0.1]);
    for (let i = 0; i < 8; i++) {
      const b = a.soft(
        ruin,
        a.wood,
        [(i - 3.5) * 1.8, 0.15, Math.sin(i) * 0.5],
        [1.5, 0.1, 0.13],
      );
      b.rotation.y = i;
    }
  } else {
    a.soft(intact, a.stone, [0, c.h / 2, 0], [c.w, c.h, c.d]);
    for (let x = -c.w / 2; x < c.w / 2; x += 1.1)
      a.soft(intact, a.stone, [x, c.h + 0.1, 0], [1, 0.2, c.d + 0.15]);
    for (let i = 0; i < 12; i++) {
      const b = a.soft(
        ruin,
        a.stone,
        [((i - 5.5) * c.w) / 12, 0.19, Math.sin(i * 4) * 0.6],
        [0.8, 0.4, 0.7],
      );
      b.rotation.y = i;
    }
  }
  if (c.kind === 'house') {
    // Three bays of six pieces (four lower walls and two roof slopes),
    // followed by the twelve independent upper wall sections.
    for (let i = 0; i < 30; i++) {
      const group = new T.Group();
      const upper = i >= 18;
      const face = upper ? (i - 18) % 4 : i % 6;
      const bay = Math.floor(upper ? (i - 18) / 4 : i / 6) - 1;
      const side = face % 2 ? 1 : -1;
      if (face < 2) group.position.set((side * c.w) / 2, 0, (bay * c.d) / 3);
      else if (face < 4)
        group.position.set((bay * c.w) / 3, 0, (side * c.d) / 2);
      else group.position.set((side * c.w) / 4, c.h, (bay * c.d) / 3);
      if (upper) group.position.y = c.h / 2;
      collapseParts.push(group);
    }
    for (const child of intact.children.slice()) {
      const p = child.position;
      const gable = p.y === c.h && Math.abs(p.z) >= c.d / 2 - 0.51;
      const face =
        p.y >= c.h && !gable
          ? p.x < 0
            ? 4
            : 5
          : Math.abs(p.x / c.w) > Math.abs(p.z / c.d)
            ? p.x < 0
              ? 0
              : 1
            : p.z < 0
              ? 2
              : 3;
      const along = face === 2 || face === 3 ? p.x / c.w : p.z / c.d;
      const bay = Math.min(2, Math.max(0, Math.round(along * 3) + 1));
      const index =
        face < 4 && p.y >= c.h / 2 ? 18 + bay * 4 + face : bay * 6 + face;
      child.position.sub(collapseParts[index].position);
      collapseParts[index].add(child);
    }
    for (const group of collapseParts) {
      fractured.add(group);
      consolidateTank(group, a);
      intact.add(group.clone(true));
    }
    // Ordinary gameplay retains one draw per material; fracture batches render only during collapse.
    consolidateTank(intact, a);
  } else consolidateTank(intact, a);
  consolidateTank(ruin, a);
  temps.forEach((g) => g.dispose());
  return {
    root,
    intact,
    ruin,
    collapseParts,
    origins: collapseParts.map((part) => part.position.clone()),
    fractured,
  };
}
/** Field-grey infantryman, optionally kneeling behind a gun shield. */
function enemySoldier(
  a: TankArt,
  soldier: T.Group,
  x = 0,
  z = 0,
  crouch = false,
) {
  const uniform = a.cachedMat('#5c6255', 0.96);
  const drop = crouch ? 0.42 : 0;
  a.mesh(soldier, a.round, uniform, [x, 0.9 - drop, z], [0.34, 0.52, 0.22]);
  a.mesh(
    soldier,
    a.round,
    a.cachedMat('#a58b70', 0.94),
    [x, 1.56 - drop, z - 0.03],
    [0.17, 0.23, 0.17],
  );
  a.mesh(soldier, a.round, a.olive, [x, 1.72 - drop, z], [0.24, 0.13, 0.24]);
  for (const side of [-1, 1]) {
    const arm = a.mesh(
      soldier,
      a.cylinder,
      uniform,
      [x + side * 0.31, 1.15 - drop, z - 0.23],
      [0.11, 0.64, 0.11],
    );
    arm.rotation.x = -0.8;
    arm.rotation.z = side * 0.28;
    const leg = a.mesh(
      soldier,
      a.cylinder,
      uniform,
      [x + side * 0.2, crouch ? 0.22 : 0.34, z + (crouch ? 0.2 : 0.03)],
      [0.14, crouch ? 0.5 : 0.62, 0.14],
    );
    leg.rotation.x = crouch ? 1.1 : side * 0.17;
    a.soft(
      soldier,
      a.dark,
      [x + side * 0.2, 0.05, z - 0.08],
      [0.22, 0.15, 0.39],
    );
  }
}
export function makeEnemy(a: TankArt, kind: EnemyKind, raised = false) {
  const root = new T.Group(),
    soldier = new T.Group(),
    weapon = new T.Group(),
    perch = new T.Group();
  root.add(soldier, weapon);
  if (kind === 'gun') {
    // PaK behind a splayed shield, split trails dug in, two crew kneeling at the breech.
    const shield = a.soft(weapon, a.enemyPaint, [0, 0.95, 0], [2.7, 1.3, 0.12]);
    shield.rotation.x = -0.18;
    a.soft(weapon, a.enemyPaint, [0, 1.62, 0.1], [1.5, 0.35, 0.1]).rotation.x =
      -0.5;
    const barrel = a.mesh(
      weapon,
      a.cylinder,
      a.dark,
      [0, 1.25, -1.7],
      [0.11, 3.7, 0.11],
    );
    barrel.rotation.x = Math.PI / 2;
    const brake = a.mesh(
      weapon,
      a.cylinder,
      a.dark,
      [0, 1.25, -3.5],
      [0.17, 0.4, 0.17],
    );
    brake.rotation.x = Math.PI / 2;
    a.block(weapon, a.dark, [0, 1.2, 0.5], [0.4, 0.4, 1.1]);
    for (const x of [-1, 1]) {
      const wheel = a.mesh(
        weapon,
        a.cylinder,
        a.rubber,
        [x * 1.05, 0.48, 0.3],
        [0.48, 0.2, 0.48],
      );
      wheel.rotation.z = Math.PI / 2;
      const trail = a.soft(
        weapon,
        a.enemyPaint,
        [x * 0.75, 0.2, 1.7],
        [0.16, 0.2, 2.9],
      );
      trail.rotation.y = -x * 0.3;
    }
    for (let i = 0; i < 3; i++)
      a.soft(
        weapon,
        a.wood,
        [1.9, 0.18 + i * 0.01, 0.9 + i * 0.5],
        [0.7, 0.34, 0.42],
      );
    enemySoldier(a, soldier, -0.75, 1.05, true);
    enemySoldier(a, soldier, 0.8, 1.3, true);
  } else if (kind === 'demolition') {
    // Charges stacked under a tarpaulin, plunger on its table, and a pennant on a mast.
    for (const x of [-1, 1])
      a.soft(weapon, a.wood, [x, 0.45, 0], [1.5, 0.9, 1.5]);
    a.soft(weapon, a.wood, [0, 1.25, 0.2], [1.4, 0.7, 1.2]);
    a.soft(weapon, a.dark, [0, 1.75, 0.2], [0.7, 0.34, 0.6]);
    a.mesh(weapon, a.cylinder, a.steel, [0, 2.2, 0.2], [0.04, 0.6, 0.04]);
    a.soft(weapon, a.wood, [0, 2.5, 0.2], [0.65, 0.1, 0.1]);
    for (let i = 0; i < 5; i++)
      a.mesh(
        weapon,
        a.cylinder,
        a.red,
        [-1.2 + i * 0.6, 0.98, -0.5],
        [0.11, 0.5, 0.11],
      ).rotation.z = Math.PI / 2;
    a.mesh(weapon, a.cylinder, a.dark, [1.75, 3.2, 0.9], [0.05, 6.4, 0.05]);
    a.block(weapon, a.red, [2.25, 6, 0.9], [1, 0.6, 0.03]);
    a.block(weapon, a.pale, [2.25, 6, 0.9], [0.36, 0.62, 0.035]);
    for (let i = 0; i < 9; i++) {
      const angle = -0.9 + i * 0.22;
      a.mesh(
        weapon,
        a.round,
        a.cachedMat('#978963', 1),
        [
          Math.sin(angle) * 2.5,
          0.2 + (i % 2) * 0.32,
          -Math.cos(angle) * 2.5 + 0.6,
        ],
        [0.36, 0.18, 0.26],
      ).rotation.y = -angle;
    }
  } else {
    enemySoldier(a, soldier);
    const tube = a.mesh(
      weapon,
      a.cylinder,
      a.olive,
      [0, 0, -0.4],
      [0.065, 1.3, 0.065],
    );
    tube.rotation.x = Math.PI / 2;
    const head = a.mesh(
      weapon,
      a.cylinder,
      a.dark,
      [0, 0, -1.12],
      [0.11, 0.3, 0.11],
    );
    head.rotation.x = Math.PI / 2;
    weapon.position.set(0.22, 1.32, -0.03);
    if (raised) {
      // Scaffold hide: a plank deck on poles with sandbags along the lip.
      a.soft(perch, a.wood, [0, -0.08, 0], [1.9, 0.14, 1.7]);
      for (const x of [-0.85, 0.85])
        for (const z of [-0.75, 0.75])
          a.mesh(perch, a.cylinder, a.wood, [x, -1.2, z], [0.07, 2.4, 0.07]);
      a.soft(perch, a.wood, [0, -1, 0.78], [1.9, 0.1, 0.08]).rotation.z = 0.5;
      for (let i = 0; i < 4; i++)
        for (const z of [-0.78, 0.78])
          a.mesh(
            perch,
            a.round,
            a.cachedMat('#978963', 1),
            [-0.66 + i * 0.44, 0.14, z],
            [0.26, 0.15, 0.2],
          );
      consolidateTank(perch, a);
    }
  }
  consolidateTank(soldier, a);
  consolidateTank(weapon, a);
  return { root, soldier, weapon, perch };
}

/** Articulated US GI supporter distinct from German anti-tank squads. */
export function makeAlly(a: TankArt) {
  const root = new T.Group();
  const torso = new T.Group();
  const leftLeg = new T.Group();
  const rightLeg = new T.Group();
  const leftArm = new T.Group();
  const rightArm = new T.Group();

  const khaki = a.cachedMat('#6f6a4f', 0.95);
  const trousers = a.cachedMat('#615c46', 0.96);
  const helmet = a.cachedMat('#4c563f', 0.78);
  const pack = a.cachedMat('#9b8e6c', 0.95);
  const skin = a.cachedMat('#ab8e72', 0.92);

  a.mesh(torso, a.round, khaki, [0, 1.0, 0], [0.32, 0.48, 0.21]);
  a.soft(torso, pack, [0, 0.98, 0.16], [0.28, 0.38, 0.14]);
  a.soft(torso, pack, [0, 0.76, 0], [0.35, 0.08, 0.25]);
  a.mesh(torso, a.round, skin, [0, 1.56, -0.02], [0.16, 0.22, 0.16]);
  a.mesh(torso, a.round, helmet, [0, 1.71, 0], [0.24, 0.15, 0.25]);
  consolidateTank(torso, a);
  root.add(torso);

  for (const [side, group] of [
    [-1, leftLeg],
    [1, rightLeg],
  ] as const) {
    group.position.set(side * 0.13, 0.68, 0);
    a.mesh(group, a.cylinder, trousers, [0, -0.31, 0], [0.12, 0.62, 0.12]);
    a.soft(group, a.dark, [0, -0.63, -0.06], [0.18, 0.12, 0.34]);
    consolidateTank(group, a);
    root.add(group);
  }

  leftArm.position.set(-0.24, 1.24, 0);
  a.mesh(
    leftArm,
    a.cylinder,
    khaki,
    [0, -0.22, -0.1],
    [0.095, 0.52, 0.095],
  ).rotation.x = -0.55;
  consolidateTank(leftArm, a);

  rightArm.position.set(0.24, 1.24, 0);
  a.mesh(
    rightArm,
    a.cylinder,
    khaki,
    [0, -0.2, -0.14],
    [0.095, 0.52, 0.095],
  ).rotation.x = -0.75;
  // M1 Garand rifle carried at ready in right arm.
  a.soft(rightArm, a.wood, [0, -0.22, -0.34], [0.055, 0.09, 0.65]).rotation.x =
    -0.4;
  a.mesh(
    rightArm,
    a.cylinder,
    a.dark,
    [0, -0.09, -0.66],
    [0.025, 0.52, 0.025],
  ).rotation.x = Math.PI / 2 - 0.4;
  consolidateTank(rightArm, a);

  root.add(leftArm, rightArm);
  return { root, leftLeg, rightLeg, leftArm, rightArm };
}
