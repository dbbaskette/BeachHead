export type Point = { x: number; y: number; z: number };
export type Breach = {
  at: Point;
  normal: Point;
  radius: number;
  through?: boolean;
};
export type Cover = Point & {
  /** Damage to the facade survives the short-lived hit effects. */
  breaches?: Breach[];
  id: number;
  kind: 'house' | 'wall' | 'fence' | 'hedge' | 'church' | 'wreck';
  w: number;
  h: number;
  d: number;
  health: number;
  maxHealth: number;
  /** Visual model selector for wrecks; collision stays an axis-aligned box. */
  variant?: number;
};
/** Indestructible scenery still stops shells and blocks sight lines. */
export const SOLID_COVER: ReadonlySet<Cover['kind']> = new Set([
  'hedge',
  'church',
  'wreck',
]);
export type EnemyKind = 'rocket' | 'gun' | 'tank' | 'demolition';
export type EnemySeed = Point & {
  kind: EnemyKind;
  yaw: number;
  reserve?: boolean;
  /** Reserve wave: 1 answers the capture, 2 is the armoured counterattack. */
  wave?: number;
};
export type PropKind =
  | 'crate'
  | 'barrel'
  | 'sign'
  | 'cart'
  | 'lamp'
  | 'bale'
  | 'sandbags'
  | 'churn';
/** Small street furniture: no collision, flattened when the tank drives over it. */
export type Prop = {
  id: number;
  kind: PropKind;
  x: number;
  z: number;
  yaw: number;
  crushed: boolean;
};
export const PROP_RADIUS: Record<PropKind, number> = {
  crate: 0.7,
  barrel: 0.5,
  sign: 0.4,
  cart: 1.3,
  lamp: 0.3,
  bale: 0.9,
  sandbags: 1.1,
  churn: 0.4,
};
/** Shell holes left by the naval bombardment: decoration shared by the scene and map. */
export const CRATERS: ReadonlyArray<readonly [number, number, number]> = [
  [14, 6, 3.4],
  [-16, -8, 2.6],
  [44, -30, 4.2],
  [-9.5, -66, 2.2],
  [38, -122, 3.8],
  [-11, -160, 2.8],
  [9.5, -196, 2.3],
  [-56, -150, 3.2],
  [46, -196, 4.4],
  [-36, -268, 2.4],
  [13, -236, 2.6],
  [-18, -296, 3],
  [52, -64, 3],
  [-60, -30, 3.6],
];
export const BRIDGE = { x: 0, z: -307 };
export const SUPPLY = { x: -43, z: -172 };
export function village(): Cover[] {
  const rows: Cover[] = [];
  const add = (
    kind: Cover['kind'],
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    health: number,
  ) =>
    rows.push({
      id: rows.length + 1,
      kind,
      x,
      y: h / 2,
      z,
      w,
      d,
      h,
      health,
      maxHealth: health,
    });
  // The high street and western orchard lane meet in the bridge square.
  for (const [x, z, w, d, h] of [
    [-24, -49, 17, 22, 8],
    [25, -53, 18, 26, 9],
    [-24, -96, 17, 23, 9],
    [25, -104, 18, 24, 7],
    [-24, -144, 17, 24, 7],
    [25, -153, 18, 25, 9],
    [-24, -200, 17, 25, 9],
    [25, -210, 18, 25, 8],
    [-28, -254, 18, 24, 10],
    [29, -259, 20, 25, 8],
    [-62, -93, 13, 18, 6],
    [-62, -224, 14, 24, 7],
  ])
    add('house', x, z, w, d, h, 230);
  for (const [x, z, w, d] of [
    [-12, -30, 18, 1.1],
    [9, -85, 12, 1.1],
    [-12, -125, 14, 1.1],
    [11, -183, 13, 1.1],
    [-12, -237, 15, 1.1],
    [20, -282, 21, 1.1],
    [-45, -120, 15, 1],
  ])
    add('wall', x, z, w, d, 1.35, 75);
  for (const z of [-58, -153, -212]) add('fence', -44, z, 17, 0.35, 1.1, 18);
  for (const z of [-42, -83, -134, -195, -248])
    add('hedge', -74, z, 5, 34, 3, 99999);
  // Bocage closes the eastern fields; cross hedges divide the plots behind the houses.
  for (const z of [-30, -72, -121, -168, -219, -262])
    add('hedge', 61, z, 5, z === -30 ? 44 : 36, 3.2, 99999);
  for (const z of [-79, -128, -181, -234])
    add('hedge', 47, z, 22, 4.6, 3, 99999);
  for (const z of [-66, -176]) add('hedge', -63, z, 14, 4.6, 3, 99999);
  // The west side of the high street has already taken shellfire.
  for (const c of rows) {
    if (c.kind !== 'house' || c.x > 0 || c.z > -80 || c.x < -40) continue;
    c.breaches = [
      {
        at: { x: c.x + c.w / 2, y: 2.6 + (c.id % 3), z: c.z + c.d * 0.21 },
        normal: { x: 1, y: 0, z: 0 },
        radius: 1.7 + (c.id % 4) * 0.35,
      },
    ];
  }
  // The church by the bridge is the landmark visible down the whole high street.
  add('church', 46, -291, 14, 22, 11, 99999);
  // Burnt-out vehicles on the verges: hard cover for either side.
  for (const [x, z, w, d, h, variant] of [
    [-11.6, 3, 2.8, 6.4, 2.5, 0],
    [11.2, -139, 3.1, 6.2, 2.6, 1],
    [-52.4, -203, 2.2, 4.4, 1.7, 2],
    [-11.4, -226, 2.8, 6.4, 2.5, 0],
  ]) {
    add('wreck', x, z, w, d, h, 99999);
    rows[rows.length - 1].variant = variant;
  }
  return rows;
}
export function props(): Prop[] {
  const rows: Prop[] = [];
  const add = (kind: PropKind, x: number, z: number, yaw = 0) =>
    rows.push({ id: rows.length + 1, kind, x, z, yaw, crushed: false });
  // Street lamps and signposts line the kerbs; everything else spills out of yards.
  for (let i = 0; i < 7; i++) {
    add('lamp', i % 2 ? 8.3 : -8.3, -36 - i * 38);
  }
  add('sign', 8.8, -9, -0.3);
  add('sign', -9.2, -24, 0.5);
  add('sign', -37.4, -272, 1.2);
  add('sign', 8.6, -268, -0.2);
  for (const [x, z] of [
    [9.4, -44],
    [-9.6, -52],
    [9.8, -98],
    [-10.2, -108],
    [-9.4, -148],
    [9.6, -160],
    [-9.8, -206],
    [10, -214],
    [12, -290],
    [21, -292],
    [20, -301],
    [-36.8, -70],
    [-51, -118],
    [-37, -188],
    [-50.8, -244],
  ]) {
    const seed = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;
    add(seed > 0.5 ? 'crate' : 'barrel', x, z, seed * 6);
    add(seed > 0.5 ? 'barrel' : 'crate', x + 0.9, z + 1.1 - seed, seed * 3);
    if (seed > 0.3) add('churn', x - 0.5, z - 1.2, seed * 9);
  }
  for (const [x, z, yaw] of [
    [-10.6, -80, 0.4],
    [10.8, -176, 2.6],
    [-38, -132, 1.5],
    [-12, -276, 0.2],
  ])
    add('cart', x, z, yaw);
  for (const [x, z] of [
    [40, -18],
    [44, -22],
    [48, -98],
    [-58, -128],
    [-54, -134],
    [42, -150],
    [50, -206],
    [-60, -196],
    [38, -244],
  ])
    add('bale', x, z, x * 0.7);
  // Abandoned sandbag checkpoints the retreating garrison never manned.
  for (const [x, z, yaw] of [
    [6.4, -24, 0.1],
    [-6.6, -172, -0.1],
    [-40.2, -44, 0.2],
    [6.2, -280, 0],
  ])
    add('sandbags', x, z, yaw);
  return rows;
}
export const ENEMY_SEEDS: EnemySeed[] = [
  { kind: 'rocket', x: 15.55, y: 2.3, z: -61.3, yaw: -0.3 },
  { kind: 'gun', x: 9, y: 1.1, z: -114, yaw: 0 },
  { kind: 'rocket', x: -33, y: 2.3, z: -96, yaw: 0.6 },
  { kind: 'rocket', x: -15.05, y: 2.3, z: -200, yaw: 0.2 },
  { kind: 'gun', x: -47, y: 1.1, z: -228, yaw: 0 },
  { kind: 'tank', x: 8, y: 1.7, z: -257, yaw: Math.PI },
  { kind: 'demolition', x: 17, y: 1.4, z: -297, yaw: 0 },
  { kind: 'rocket', x: 13, y: 0.8, z: -349, yaw: 0, reserve: true },
  { kind: 'rocket', x: -16, y: 0.8, z: -345, yaw: 0, reserve: true },
  { kind: 'gun', x: 0, y: 1.1, z: -364, yaw: 0, reserve: true },
  // The counterattack: a second tank rolls down to the far bridgehead.
  {
    kind: 'tank',
    x: 3.2,
    y: 1.7,
    z: -374,
    yaw: Math.PI,
    reserve: true,
    wave: 2,
  },
  { kind: 'rocket', x: -9, y: 0.8, z: -352, yaw: 0, reserve: true, wave: 2 },
];
