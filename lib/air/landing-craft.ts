import * as THREE from 'three';
import type { AirArt } from './art';

/** Ramp lean while under way, and laid on the sand once beached. */
export const RAMP_CLOSED = -0.31;
export const RAMP_OPEN = -1.95;

type Station = {
  t: number;
  deck: number;
  chine: number;
  keel: number;
  yk: number;
  yc: number;
  ys: number;
  yf: number;
  rake: number;
};

// Stern to bow. Beams are fractions of the hull width, heights are scaled by
// the hull's size, and the keel rises out of the water into a spoon bow.
const KEYS: Station[] = [
  {
    t: 0,
    deck: 0.46,
    chine: 0.43,
    keel: 0.2,
    yk: -0.7,
    yc: 0.45,
    ys: 5,
    yf: 1.1,
    rake: 0,
  },
  {
    t: 0.07,
    deck: 0.5,
    chine: 0.47,
    keel: 0.24,
    yk: -1.3,
    yc: 0.15,
    ys: 5,
    yf: 1.1,
    rake: 0,
  },
  {
    t: 0.62,
    deck: 0.5,
    chine: 0.47,
    keel: 0.24,
    yk: -1.3,
    yc: 0.15,
    ys: 5,
    yf: 1.1,
    rake: 0,
  },
  {
    t: 0.86,
    deck: 0.49,
    chine: 0.44,
    keel: 0.2,
    yk: -0.8,
    yc: 0.6,
    ys: 5.3,
    yf: 1.3,
    rake: 0,
  },
  {
    t: 1,
    deck: 0.45,
    chine: 0.39,
    keel: 0.17,
    yk: 0.6,
    yc: 1.55,
    ys: 5.6,
    yf: 1.9,
    rake: -Math.tan(RAMP_CLOSED),
  },
];
const WALL = 0.045;
const BOOT = 0.95;
const SHEER = KEYS[1].ys;
const FLOOR = KEYS[1].yf;

export type P = [number, number, number];
export type Tone = [number, number, number];
const INNER: Tone = [0.86, 0.87, 0.86];
const CAP: Tone = [1.12, 1.12, 1.1];
const SIDE: Tone = [1, 1, 1];
const BOOT_TONE: Tone = [0.3, 0.3, 0.32];
const BOTTOM: Tone = [0.66, 0.36, 0.3];
const DECK: Tone = [0.7, 0.71, 0.7];
// One entry per profile segment, port inner wall round the keel to the floor.
const SEGMENTS: { hint: P; tone: Tone }[] = [
  { hint: [1, 0, 0], tone: INNER },
  { hint: [0, 1, 0], tone: CAP },
  { hint: [-1, 0, 0], tone: SIDE },
  { hint: [-1, 0, 0], tone: BOOT_TONE },
  { hint: [-0.3, -1, 0], tone: BOTTOM },
  { hint: [0, -1, 0], tone: BOTTOM },
  { hint: [0.3, -1, 0], tone: BOTTOM },
  { hint: [1, 0, 0], tone: BOOT_TONE },
  { hint: [1, 0, 0], tone: SIDE },
  { hint: [0, 1, 0], tone: CAP },
  { hint: [-1, 0, 0], tone: INNER },
  { hint: [0, 1, 0], tone: DECK },
];

function stationAt(t: number): Station {
  let i = 0;
  while (i < KEYS.length - 2 && t > KEYS[i + 1].t) i++;
  const a = KEYS[i],
    b = KEYS[i + 1],
    k = Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))),
    mix = (key: keyof Station) => a[key] + (b[key] - a[key]) * k;
  return {
    t,
    deck: mix('deck'),
    chine: mix('chine'),
    keel: mix('keel'),
    yk: mix('yk'),
    yc: mix('yc'),
    ys: mix('ys'),
    yf: mix('yf'),
    rake: mix('rake'),
  };
}

/** Half-beam of the outer skin, as a fraction of the width, at a height. */
function beamAt(s: Station, y: number) {
  const k = Math.max(0, Math.min(1, (y - s.yc) / (s.ys - s.yc)));
  return s.chine + (s.deck - s.chine) * k;
}

function profile(s: Station, length: number, width: number, u: number): P[] {
  const z0 = length / 2 - s.t * length,
    inner = Math.min(s.deck - WALL, s.chine - 0.015) * width,
    yb = Math.max(BOOT, s.yc + 0.08),
    point = (x: number, y: number): P => [
      x,
      y * u,
      z0 - s.rake * Math.max(0, y - s.yf) * u,
    ],
    half: P[] = [
      point(-inner, s.yf),
      point(-inner, s.ys),
      point(-s.deck * width, s.ys),
      point(-beamAt(s, yb) * width, yb),
      point(-s.chine * width, s.yc),
      point(-s.keel * width, s.yk),
    ];
  return [
    ...half,
    ...half
      .slice()
      .reverse()
      .map(([x, y, z]): P => [-x, y, z]),
  ];
}

export class Skin {
  position: number[] = [];
  normal: number[] = [];
  uv: number[] = [];
  color: number[] = [];
  private seed = 9157;
  private vary() {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return 0.93 + (this.seed / 4294967296) * 0.14;
  }
  /** Fan-fills a convex outline, wound so its face follows the hint. */
  face(points: P[], hint: P, tone: Tone, uv?: number[][]) {
    const [a, b, c, d] = [
      points[0],
      points[1],
      points[2],
      points[points.length - 1],
    ];
    const e1 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
      e2 = [d[0] - b[0], d[1] - b[1], d[2] - b[2]];
    let n = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    const size = Math.hypot(n[0], n[1], n[2]) || 1;
    n = n.map((v) => v / size);
    const flip = n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] < 0;
    if (flip) n = n.map((v) => -v);
    const shade = this.vary();
    for (let i = 1; i < points.length - 1; i++)
      for (const index of flip ? [0, i + 1, i] : [0, i, i + 1]) {
        const p = points[index];
        this.position.push(p[0], p[1], p[2]);
        this.normal.push(n[0], n[1], n[2]);
        const st = uv?.[index] ?? [p[2] / 7, (p[0] + p[1]) / 7];
        this.uv.push(st[0], st[1]);
        this.color.push(tone[0] * shade, tone[1] * shade, tone[2] * shade);
      }
  }
  build() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(this.position, 3),
    );
    geometry.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(this.normal, 3),
    );
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geometry.setAttribute(
      'color',
      new THREE.Float32BufferAttribute(this.color, 3),
    );
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** Lofted steel hull: flared sides, hard chine, open well and a raked bow. */
export function landingHullGeometry(length: number, width: number) {
  const u = Math.sqrt(width / 12),
    skin = new Skin(),
    rings: P[][] = [];
  for (let i = 0; i < KEYS.length - 1; i++) {
    const a = KEYS[i].t,
      b = KEYS[i + 1].t,
      steps = Math.max(1, Math.round((b - a) * 13));
    for (let n = i === 0 ? 0 : 1; n <= steps; n++)
      rings.push(
        profile(stationAt(a + ((b - a) * n) / steps), length, width, u),
      );
  }
  for (let i = 0; i < rings.length - 1; i++) {
    const near = rings[i],
      far = rings[i + 1];
    let girth = 0;
    for (let j = 0; j < 12; j++) {
      const k = (j + 1) % 12,
        span = Math.hypot(near[k][0] - near[j][0], near[k][1] - near[j][1]),
        v0 = girth / 7,
        v1 = (girth + span) / 7;
      girth += span;
      skin.face(
        [near[j], near[k], far[k], far[j]],
        SEGMENTS[j].hint,
        SEGMENTS[j].tone,
        [
          [near[j][2] / 7, v0],
          [near[k][2] / 7, v1],
          [far[k][2] / 7, v1],
          [far[j][2] / 7, v0],
        ],
      );
    }
  }
  const stern = rings[0],
    bow = rings[rings.length - 1];
  skin.face([stern[2], stern[3], stern[8], stern[9]], [0, 0, 1], SIDE);
  skin.face(
    [stern[3], stern[4], stern[5], stern[6], stern[7], stern[8]],
    [0, 0, 1],
    BOOT_TONE,
  );
  skin.face(
    [bow[0], bow[3], bow[4], bow[5], bow[6], bow[7], bow[8], bow[11]],
    [0, 0, -1],
    BOTTOM,
  );
  // The side walls end in raked posts that the ramp closes against.
  skin.face([bow[0], bow[1], bow[2], bow[3]], [0, 0, -1], SIDE);
  skin.face([bow[11], bow[10], bow[9], bow[8]], [0, 0, -1], SIDE);
  return skin.build();
}

/** A hull-number plate lying just off the topside plating near the bow. */
function numberPlate(
  length: number,
  width: number,
  side: number,
  cell: number,
) {
  const u = Math.sqrt(width / 12),
    corner = (t: number, y: number): P => {
      const s = stationAt(t);
      return [
        side * (beamAt(s, y) * width + 0.06),
        y * u,
        length / 2 - t * length,
      ];
    },
    // Read from outside the hull, text runs toward the stern on the port side.
    fore = 0.82,
    aft = 0.82 - (3.4 * u) / length,
    left = side < 0 ? fore : aft,
    right = side < 0 ? aft : fore,
    u0 = (cell % 2) * 0.5,
    v0 = 1 - (Math.floor(cell / 2) % 4) * 0.25 - 0.25,
    skin = new Skin();
  skin.face(
    [
      corner(left, 2.7),
      corner(right, 2.7),
      corner(right, 4.3),
      corner(left, 4.3),
    ],
    [side, 0, 0],
    SIDE,
    [
      [u0, v0],
      [u0 + 0.5, v0],
      [u0 + 0.5, v0 + 0.25],
      [u0, v0 + 0.25],
    ],
  );
  const geometry = skin.build();
  geometry.deleteAttribute('color');
  return geometry;
}

/** A canvas-tilt cargo truck facing -z with its wheels on y = 0. */
export function buildTruck(
  a: AirArt,
  root: THREE.Object3D,
  detail: THREE.Object3D,
  body: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
) {
  const at = (p: number[]) => [p[0] + x, p[1] + y, p[2] + z];
  a.block(root, a.dark, at([0, 1.45, 0.2]), [1.7, 0.45, 9.6]);
  a.block(root, body, at([0, 2.6, -4.05]), [2.7, 1.35, 1.9]);
  a.block(root, body, at([0, 3.3, -2.15]), [4.4, 2.9, 1.9]);
  a.block(root, a.canvas, at([0, 4.84, -2.15]), [4.5, 0.16, 2.05]);
  a.block(root, a.wood, at([0, 2.3, 2.3]), [4.6, 0.4, 6.3]);
  a.block(root, a.canvas, at([0, 4.2, 2.3]), [4.5, 1.9, 6.1]);
  const tilt = a.mesh(
    root,
    a.cylinder,
    a.canvas,
    at([0, 5.1, 2.3]),
    [2.25, 6.1, 0.85],
  );
  tilt.rotation.x = Math.PI / 2;
  for (const side of [-1, 1]) {
    a.block(root, body, at([side * 2.25, 2.95, 2.3]), [0.16, 1.1, 6.3]);
    a.block(root, body, at([side * 1.95, 2.05, -3.9]), [1.05, 0.22, 2.3]);
    a.block(detail, a.dark, at([side * 2.22, 3.95, -2.15]), [0.06, 0.9, 1.2]);
    a.mesh(
      detail,
      a.helmet,
      a.pale,
      at([side * 1.55, 2.85, -5.05]),
      [0.26, 0.26, 0.16],
    );
    for (const wz of [-3.5, 2.2, 4.1]) {
      const wheel = a.mesh(
        root,
        a.cylinder,
        a.rubber,
        at([side * 2.05, 1.05, wz]),
        [1.05, 0.7, 1.05],
      );
      wheel.rotation.z = Math.PI / 2;
    }
  }
  a.block(detail, a.glass, at([0, 3.95, -3.12]), [3.8, 1.05, 0.06]);
  a.block(detail, a.dark, at([0, 2.55, -5.02]), [2.2, 1.05, 0.08]);
  a.block(detail, a.steel, at([0, 1.4, -5.3]), [4.6, 0.36, 0.26]);
  a.block(detail, body, at([0, 2.95, 5.42]), [4.6, 1.1, 0.16]);
  for (const rib of [0.2, 2.3, 4.4])
    a.block(detail, a.wood, at([0, 5.0, rib]), [4.56, 0.9, 0.14]);
}

export function soldier(
  a: AirArt,
  parent: THREE.Object3D,
  x: number,
  y: number,
  z: number,
  turn: number,
) {
  const body = a.block(parent, a.drab, [x, y + 1.35, z], [1.05, 2.7, 0.72]);
  body.rotation.y = turn;
  const pack = a.block(
    parent,
    a.canvas,
    [x, y + 1.9, z + 0.5],
    [0.8, 1.1, 0.4],
  );
  pack.rotation.y = turn;
  a.mesh(parent, a.helmet, a.olive, [x, y + 3.0, z], [0.6, 0.44, 0.66]);
}

export function gunTub(
  a: AirArt,
  root: THREE.Object3D,
  detail: THREE.Object3D,
  trim: THREE.Material,
  x: number,
  y: number,
  z: number,
  r: number,
  u: number,
) {
  a.mesh(root, a.cylinder, trim, [x, y + 0.6 * u, z], [r, 1.2 * u, r]);
  a.mesh(
    detail,
    a.cylinder,
    a.dark,
    [x, y + 1.22 * u, z],
    [r * 0.86, 0.06, r * 0.86],
  );
  a.mesh(
    detail,
    a.cylinder,
    a.steel,
    [x, y + 1.5 * u, z],
    [0.14, 1.5 * u, 0.14],
  );
  const barrel = a.block(
    detail,
    a.dark,
    [x, y + 2.55 * u, z - 0.9 * u],
    [0.16, 0.16, 2.8 * u],
  );
  barrel.rotation.x = 0.42;
  const shield = a.block(
    detail,
    a.steel,
    [x, y + 2.25 * u, z - 0.25 * u],
    [1.5 * u, 1.1 * u, 0.08],
  );
  shield.rotation.x = 0.25;
}

/** Fills root and detail with an open-well landing craft whose bow is at -z. */
export function buildLandingCraft(
  a: AirArt,
  root: THREE.Group,
  detail: THREE.Group,
  skin: THREE.Material,
  trim: THREE.Material,
  length: number,
  width: number,
  carrier: boolean,
  serial: number,
) {
  const u = Math.sqrt(width / 12),
    stern = length / 2,
    bow = -length / 2,
    sheer = SHEER * u,
    floor = FLOOR * u,
    aft = 0.3 * length,
    wellEnd = stern - aft;
  a.mesh(root, landingHullGeometry(length, width), skin, [0, 0, 0], [1, 1, 1]);
  // Engine room: decked over, with a bulkhead closing off the troop well.
  a.block(
    root,
    trim,
    [0, sheer - 0.1, stern - aft / 2],
    [width * 0.9, 0.3, aft],
  );
  a.block(
    root,
    trim,
    [0, (floor + sheer) / 2, wellEnd],
    [width * 0.9, sheer - floor, 0.34],
  );
  a.block(
    detail,
    a.dark,
    [width * 0.2, floor + 1.35 * u, wellEnd - 0.2],
    [1.3 * u, 2.5 * u, 0.06],
  );
  for (const side of [-1, 1]) {
    a.block(
      root,
      a.dark,
      [side * width * 0.492, 3.3 * u, stern - length * 0.345],
      [0.22, 0.3, length * 0.55],
    );
    for (let i = 0; i < 7; i++) {
      const z = wellEnd - 1.4 - i * ((length * 0.34) / 6);
      a.block(
        detail,
        a.steel,
        [side * (width * 0.455 - 0.12), (floor + sheer) / 2, z],
        [0.24, sheer - floor, 0.2],
      );
    }
    for (const t of [0.16, 0.36, 0.56]) {
      const z = stern - t * length;
      const tyre = a.mesh(
        detail,
        a.fender,
        a.rubber,
        [side * (width * 0.5 + 0.28), 2.2 * u, z],
        [1, 1, 1],
      );
      tyre.rotation.y = Math.PI / 2;
      a.block(
        detail,
        a.dark,
        [side * (width * 0.5 + 0.1), 3.7 * u, z],
        [0.07, 2.7 * u, 0.07],
      );
      a.mesh(
        detail,
        a.cylinder,
        a.dark,
        [side * width * 0.478, sheer + 0.25, z + 1.2],
        [0.17, 0.5, 0.17],
      );
    }
    if (a.numbers)
      a.mesh(
        detail,
        numberPlate(length, width, side, serial),
        a.numbers,
        [0, 0, 0],
        [1, 1, 1],
      );
  }
  for (let i = 0; i < 9; i++)
    a.block(
      detail,
      a.dark,
      [0, floor + 0.05, wellEnd - 1.6 - i * ((length * 0.5) / 8)],
      [width * 0.8, 0.09, 0.2],
    );

  // Bow ramp: a ribbed steel door hinged at the well floor.
  const hinge = KEYS[KEYS.length - 1],
    rampWidth =
      Math.min(hinge.deck - WALL, hinge.chine - 0.015) * width * 2 - 0.1,
    rampHeight = (hinge.ys - hinge.yf) * u + 0.45,
    ramp = new THREE.Group();
  ramp.name = 'ramp';
  ramp.position.set(0, hinge.yf * u, bow + 0.12);
  ramp.rotation.x = RAMP_CLOSED;
  root.add(ramp);
  a.block(ramp, trim, [0, rampHeight / 2, 0], [rampWidth, rampHeight, 0.34]);
  for (let i = 0; i < 5; i++)
    a.block(
      ramp,
      a.steel,
      [(i / 4 - 0.5) * rampWidth * 0.9, rampHeight / 2, -0.24],
      [0.2, rampHeight * 0.96, 0.16],
    );
  for (const k of [0.06, 0.5, 0.94])
    a.block(ramp, a.steel, [0, rampHeight * k, -0.24], [rampWidth, 0.2, 0.18]);
  for (let i = 0; i < 6; i++)
    a.block(
      ramp,
      a.dark,
      [0, rampHeight * (0.12 + i * 0.15), 0.19],
      [rampWidth * 0.9, 0.1, 0.06],
    );

  if (carrier) {
    // Wheelhouse, searchlight and two gun tubs over the engine room.
    const house = stern - aft * 0.56;
    a.block(
      root,
      trim,
      [0, sheer + 1.9 * u, house],
      [width * 0.46, 3.8 * u, aft * 0.5],
    );
    a.block(
      root,
      a.steel,
      [0, sheer + 3.9 * u, house],
      [width * 0.52, 0.26, aft * 0.6],
    );
    a.block(
      detail,
      a.dark,
      [0, sheer + 2.9 * u, house - aft * 0.25 - 0.04],
      [width * 0.4, 0.8 * u, 0.08],
    );
    for (const side of [-1, 1]) {
      a.block(
        detail,
        a.dark,
        [side * (width * 0.23 + 0.04), sheer + 2.9 * u, house - aft * 0.06],
        [0.08, 0.8 * u, aft * 0.26],
      );
      const ring = a.mesh(
        detail,
        a.fender,
        a.lifering,
        [side * (width * 0.23 + 0.16), sheer + 1.5 * u, house + aft * 0.12],
        [1.1, 1.1, 1.1],
      );
      ring.rotation.y = Math.PI / 2;
      a.mesh(
        detail,
        a.cylinder,
        a.dark,
        [side * width * 0.12, sheer + 5.1 * u, house + aft * 0.2],
        [0.34 * u, 2.2 * u, 0.34 * u],
      );
      gunTub(
        a,
        root,
        detail,
        trim,
        side * width * 0.33,
        sheer,
        stern - aft * 0.86,
        width * 0.085,
        u,
      );
      a.block(
        detail,
        a.pale,
        [side * width * 0.36, sheer + 0.55 * u, stern - aft * 0.2],
        [1.5 * u, 0.8 * u, 2.6 * u],
      );
    }
    a.mesh(
      detail,
      a.cylinder,
      a.steel,
      [0, sheer + 6.3 * u, house],
      [0.12, 4.6 * u, 0.12],
    );
    a.block(detail, a.steel, [0, sheer + 7.6 * u, house], [3.2 * u, 0.1, 0.1]);
    a.mesh(
      detail,
      a.helmet,
      a.pale,
      [0, sheer + 4.5 * u, house - aft * 0.2],
      [0.55 * u, 0.55 * u, 0.4 * u],
    );
    // Three trucks ride in the well, one for each load put ashore.
    buildTruck(a, detail, detail, a.olive, -3.4, floor, wellEnd - 18);
    buildTruck(a, detail, detail, a.olive, 3.4, floor, wellEnd - 18);
    buildTruck(a, detail, detail, a.olive, 0, floor, wellEnd - 6.2);
  } else {
    // Engine cover, an armoured conning shield to port and two gun rings aft.
    const engine = stern - aft * 0.62;
    a.block(
      root,
      a.steel,
      [width * 0.12, sheer + 0.5 * u, engine],
      [width * 0.36, 0.95 * u, aft * 0.44],
    );
    for (let i = 0; i < 4; i++)
      a.block(
        detail,
        a.dark,
        [width * 0.12, sheer + 0.99 * u, engine - aft * 0.15 + i * aft * 0.1],
        [width * 0.3, 0.05, 0.16],
      );
    a.mesh(
      detail,
      a.cylinder,
      a.dark,
      [width * 0.33, sheer + 1.1 * u, engine + aft * 0.1],
      [0.2 * u, 2.2 * u, 0.2 * u],
    );
    const con = stern - aft * 0.8;
    a.block(
      root,
      trim,
      [-width * 0.27, sheer + 1.4 * u, con],
      [width * 0.3, 2.8 * u, 0.2],
    );
    a.block(
      detail,
      a.dark,
      [-width * 0.27, sheer + 2.15 * u, con - 0.12],
      [width * 0.2, 0.24 * u, 0.06],
    );
    for (const x of [-width * 0.42, -width * 0.12])
      a.block(
        root,
        trim,
        [x, sheer + 1.2 * u, con + aft * 0.12],
        [0.2, 2.4 * u, aft * 0.24],
      );
    soldier(a, detail, -width * 0.27, sheer + 0.05, con + aft * 0.12, 0);
    const ring = a.mesh(
      detail,
      a.fender,
      a.lifering,
      [-width * 0.42 - 0.2, sheer + 1.4 * u, con + aft * 0.12],
      [0.9, 0.9, 0.9],
    );
    ring.rotation.y = Math.PI / 2;
    for (const side of [-1, 1])
      gunTub(
        a,
        root,
        detail,
        trim,
        side * width * 0.28,
        sheer,
        stern - aft * 0.2,
        width * 0.1,
        u,
      );
    a.mesh(
      detail,
      a.cylinder,
      a.dark,
      [width * 0.42, sheer + 3 * u, stern - 1],
      [0.05, 6 * u, 0.05],
    );
    // Four files of infantry packed into the well, helmets below the gunwale.
    for (let row = 0; row < 6; row++)
      for (let file = 0; file < 4; file++) {
        const jitter = Math.sin(row * 12.9898 + file * 78.233 + serial) * 0.5;
        soldier(
          a,
          detail,
          (file - 1.5) * width * 0.2 + jitter * 0.4,
          floor,
          wellEnd - 2.6 - row * ((length * 0.44) / 5) + jitter * 0.3,
          jitter * 0.5,
        );
      }
  }
  return ramp;
}
