export type Vec = { x: number; y: number; z: number };
export const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));
export type AircraftKind = 'bomber' | 'transport' | 'fighter';
export type TargetKind = AircraftKind | 'trooper' | 'bomb';
export type Aircraft = Vec & {
  id: number;
  kind: AircraftKind;
  vx: number;
  vy: number;
  vz: number;
  health: number;
  age: number;
  falling: number;
  payload: number;
  dropClock: number;
  hit: Vec | null;
  /** Fighters escort a bomber group, then dive on the battery and climb away. */
  mode: 'cruise' | 'escort' | 'dive' | 'climb';
  /** Formation track point, cruise velocity and weave phase (escorts). */
  tx: number;
  ty: number;
  tz: number;
  cvx: number;
  cvz: number;
  phase: number;
  /** Horizontal range from the battery at which an escort peels off. */
  peel: number;
  /** Bank angle in radians, positive to the right of the heading. */
  roll: number;
};
export type Trooper = Vec & {
  id: number;
  age: number;
  health: number;
  vx: number;
  vy: number;
  vz: number;
  /** Under canopy, running for the battery, or gone to ground after the assault. */
  state: 'air' | 'ground' | 'spent';
  /** Seconds on the ground. */
  ground: number;
};
export type Round = Vec & {
  id: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
};
export type FlakEvent = {
  kind:
    | 'shot'
    | 'hit'
    | 'burst'
    | 'down'
    | 'chute'
    | 'crash'
    | 'bombdrop'
    | 'bombkill'
    | 'blast'
    | 'landing'
    | 'assault'
    | 'ground'
    | 'dive'
    | 'strafe'
    | 'strike'
    | 'reload'
    | 'ready'
    | 'dry'
    | 'raid';
  at: Vec;
  /** What was struck or destroyed, when the event has a victim. */
  target?: TargetKind;
  /** Score awarded by this event. */
  points?: number;
  /** Event magnitude: streak length, battery damage, raid number, or 1 for a sea splash. */
  value?: number;
};
export type FlakState = {
  flank: number;
  damage: { bomb: number; fighter: number; infantry: number };
  status: 'ready' | 'playing' | 'paused' | 'won' | 'lost';
  time: number;
  yaw: number;
  pitch: number;
  integrity: number;
  /** Shell fuse allowance in metres; thumbs get a wider one than a mouse. */
  fuse: number;
  magazine: number;
  reload: number;
  cooldown: number;
  dryClock: number;
  fired: number;
  hits: number;
  downed: number;
  stopped: number;
  bombsStopped: number;
  landed: number;
  /** Landed paratroopers that reached the battery and assaulted it. */
  assaults: number;
  escaped: number;
  kills: Record<AircraftKind, number>;
  score: number;
  streak: number;
  bestStreak: number;
  streakClock: number;
  raid: number;
  next: number;
  serial: number;
  planes: Aircraft[];
  troops: Trooper[];
  rounds: Round[];
  bombs: Round[];
  enemyRounds: Round[];
  events: FlakEvent[];
};
export type Sortie = {
  /** Seconds into the battle. */
  at: number;
  kind: AircraftKind;
  raid: number;
  /** Metres to the right of the track that passes over the battery. */
  lane: number;
  /** Formation station for escorts: 0 right wing, 1 left wing, 2 top cover. */
  slot: number;
};
export const RAID_COUNT = 3;
/** Battery repair, in percent, during the lull before raids two and three. */
export const REPAIR = 6;
function plan(): Sortie[] {
  const list: Sortie[] = [];
  const transports = (raid: number, at: number, lanes: number[]) =>
    lanes.forEach((lane, i) =>
      list.push({ at: at + i * 2.5, kind: 'transport', raid, lane, slot: 0 }),
    );
  /** A bomber group in trail, with its escort formed on the leader. */
  const bombers = (
    raid: number,
    at: number,
    lanes: number[],
    escorts: number,
  ) => {
    lanes.forEach((lane, i) =>
      list.push({ at: at + i * 2.2, kind: 'bomber', raid, lane, slot: 0 }),
    );
    for (let slot = 0; slot < escorts; slot++)
      list.push({ at, kind: 'fighter', raid, lane: lanes[0], slot });
  };
  // Raid 1 teaches each threat in turn: parachutes, a lone bomber, an escort.
  transports(1, 0, [-150, -195]);
  bombers(1, 11, [0], 0);
  bombers(1, 21, [12], 2);
  transports(1, 26, [-165]);
  // Raid 2 overlaps them.
  bombers(2, 46, [-14, 14], 2);
  transports(2, 50, [-150, -195]);
  bombers(2, 61, [0, 22], 3);
  transports(2, 66, [-175]);
  // Raid 3 keeps two groups in the sky at once.
  transports(3, 88, [-150, -195]);
  bombers(3, 90, [-16, 16, 0], 3);
  transports(3, 102, [-165, -210]);
  bombers(3, 105, [0, 24, -24], 3);
  return list
    .map((sortie, order) => ({ sortie, order }))
    .sort((a, b) => a.sortie.at - b.sortie.at || a.order - b.order)
    .map((entry) => entry.sortie);
}
/** Every aircraft of the three raids, in order of arrival. */
export const SORTIES: readonly Sortie[] = plan();
/** Most aircraft of each kind alive at once; the renderer pools this many. */
export const POOL: Record<AircraftKind, number> = {
  bomber: 6,
  transport: 5,
  fighter: 9,
};
/** Most paratroopers alive at once, in the air and on the ground. */
export const TROOP_POOL = 36;
export const SPEED = 820;
export const GRAVITY = 9.81;
export const MAGAZINE = 80;
export const RELOAD = 2.6;
/** Range at which the four bores and the sight line meet. */
export const ZERO = 600;
/** Aircraft are drawn and collided larger than life so they read at range. */
export const PLANE_SCALE = 1.6;
export const TROOPER_SCALE = 1.6;
/** Time-fused 20 mm shells are forgiving: a close pass counts as a hit. */
export const FUSE = 1.1;
/** Wider allowance for touch aiming. */
export const TOUCH_FUSE = 2.4;
/** A shell that passes within this distance bursts beside the aircraft. */
export const NEAR_MISS = 30;
/** Trunnion axis of the mount; the cradle elevates about it. */
export const PIVOT = { x: 0, y: 6.3, z: 4 };
/** The gunner's eye rides the cradle: above the breeches and behind the trunnion. */
export const EYE_UP = 0.92;
export const EYE_BACK = 1.9;
/** Ten degrees of depression, as on the real mount, reaches landed troops on the beach and dunes. */
export const MIN_PITCH = -0.17;
export const MAX_PITCH = 1.25;
/** Bore positions on the cradle (right, up) in firing order; the upper pair sits wider. */
export const BARRELS: readonly (readonly [number, number])[] = [
  [-0.24, -0.08],
  [0.52, 0.2],
  [0.24, -0.08],
  [-0.52, 0.2],
];
export const BARREL_LENGTH = 3.02;
/** The battery the raids are after: the centre of the emplacement at ground level. */
export const BATTERY = { x: 0, z: 4 };
/** Unit vector of the offshore-to-inland track every raid flies, and its right-hand normal. */
const TRACK = {
  x: 1 / Math.hypot(1, 0.6875),
  z: 0.6875 / Math.hypot(1, 0.6875),
};
const ACROSS = { x: -TRACK.z, z: TRACK.x };
/** Ground speeds in metres per second. */
export const CRUISE: Record<AircraftKind, number> = {
  bomber: 60,
  transport: 52,
  fighter: 60,
};
export const DIVE_SPEED = 104;
/** Seconds between a fighter rolling in and its first burst. */
export const DIVE_WARNING = 1.8;
/** Battery damage from each strafing round that lands inside the emplacement. */
export const STRAFE_DAMAGE = 1.25;
/** A diving fighter holds its fire until it is this close. */
export const STRAFE_RANGE = 310;
/** Rounds in a strafing pass. */
export const STRAFE_ROUNDS = 8;
/** Parachute descent, wind drift and the pace of troops once they are down. */
export const DESCENT = 6.2;
export const WIND = { x: 5.9, z: 8.2 };
/** The first paratrooper jumps this soon after a transport appears, the rest at this interval. */
export const JUMP_DELAY = 0.8;
export const JUMP_INTERVAL = 0.9;
export const RUN = 4.6;
export const WADE = 2.4;
/** Landed troops throw their charges from this far out. */
export const ASSAULT_RANGE = 15;
export const ASSAULT_DAMAGE = 6;
/** A falling bomb is a small target: this plus the fuse allowance. */
export const BOMB_RADIUS = 1.2;
/** A shell bursting on the ground cuts down troops this close. */
export const SPLASH = 3.6;
const smoothstep = (x: number, lo: number, hi: number) => {
  const t = clamp((x - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Coastal dune profile: level around the battery, sloping below sea level offshore. */
export function groundHeight(x: number, z: number): number {
  const dune =
    2.3 +
    Math.sin(x * 0.008) *
      Math.sin(z * 0.013) *
      Math.min(17, Math.max(0, z) * 0.08) +
    Math.sin(x * 0.021 + z * 0.019) * 1.3;
  const shoreZ = -82 + Math.sin(x * 0.015) * 6;
  const t = smoothstep(z, shoreZ - 38, shoreZ + 52);
  return -2.4 + (dune + 2.4) * t;
}
export const SCORE: Record<TargetKind, number> = {
  fighter: 300,
  bomber: 250,
  transport: 200,
  bomb: 150,
  trooper: 75,
};
/** Cradle-space offset (right, up, forward) to world space. */
export function cradlePoint(
  s: Pick<FlakState, 'yaw' | 'pitch'>,
  right: number,
  up: number,
  forward: number,
  out: Vec = { x: 0, y: 0, z: 0 },
): Vec {
  const sy = Math.sin(s.yaw),
    cy = Math.cos(s.yaw),
    sp = Math.sin(s.pitch),
    cp = Math.cos(s.pitch);
  out.x = PIVOT.x + cy * right - sy * sp * up + sy * cp * forward;
  out.y = PIVOT.y + cp * up + sp * forward;
  out.z = PIVOT.z + sy * right + cy * sp * up - cy * cp * forward;
  return out;
}
export function eyePosition(
  s: Pick<FlakState, 'yaw' | 'pitch'>,
  out: Vec = { x: 0, y: 0, z: 0 },
): Vec {
  return cradlePoint(s, 0, EYE_UP, -EYE_BACK, out);
}
export function createFlak(fuse = FUSE, flank = 1): FlakState {
  return {
    status: 'ready',
    flank,
    damage: { bomb: 0, fighter: 0, infantry: 0 },
    time: 0,
    yaw: -0.82,
    pitch: 0.27,
    integrity: 100,
    fuse,
    magazine: MAGAZINE,
    reload: 0,
    cooldown: 0,
    dryClock: 0,
    fired: 0,
    hits: 0,
    downed: 0,
    stopped: 0,
    bombsStopped: 0,
    landed: 0,
    assaults: 0,
    escaped: 0,
    kills: { bomber: 0, transport: 0, fighter: 0 },
    score: 0,
    streak: 0,
    bestStreak: 0,
    streakClock: 0,
    raid: 0,
    next: 0,
    serial: 0,
    planes: [],
    troops: [],
    rounds: [],
    bombs: [],
    enemyRounds: [],
    events: [],
  };
}
export function aimFlak(s: FlakState, yaw: number, pitch: number) {
  s.yaw = Math.atan2(Math.sin(s.yaw + yaw), Math.cos(s.yaw + yaw));
  s.pitch = clamp(s.pitch + pitch, MIN_PITCH, MAX_PITCH);
}
export function aimDirection(
  s: Pick<FlakState, 'yaw' | 'pitch'>,
  out: Vec = { x: 0, y: 0, z: 0 },
): Vec {
  out.x = Math.sin(s.yaw) * Math.cos(s.pitch);
  out.y = Math.sin(s.pitch);
  out.z = -Math.cos(s.yaw) * Math.cos(s.pitch);
  return out;
}
/** Which of the four barrels fires the given round: 0–3, alternating sides and rows. */
export const barrelIndex = (fired: number) => fired % 4;
export function muzzle(s: FlakState, out: Vec = { x: 0, y: 0, z: 0 }): Vec {
  const [side, height] = BARRELS[barrelIndex(s.fired)];
  return cradlePoint(s, side, height, BARREL_LENGTH, out);
}
/**
 * Where the sight must point for a shell fired now to meet a target moving at a
 * constant velocity, allowing for shell flight time and the gun's ballistic zero.
 */
export function leadPoint(
  eye: Vec,
  p: Vec & { vx: number; vy: number; vz: number },
  out: Vec = { x: 0, y: 0, z: 0 },
): Vec {
  let t = Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z) / SPEED;
  for (let n = 0; n < 5; n++)
    t =
      Math.hypot(
        p.x + p.vx * t - eye.x,
        p.y + p.vy * t - eye.y,
        p.z + p.vz * t - eye.z,
      ) / SPEED;
  out.x = p.x + p.vx * t;
  out.y = p.y + p.vy * t + 0.5 * GRAVITY * t * (t - ZERO / SPEED);
  out.z = p.z + p.vz * t;
  return out;
}
const _eye: Vec = { x: 0, y: 0, z: 0 };
const _dir: Vec = { x: 0, y: 0, z: 0 };
function shoot(s: FlakState) {
  if (s.cooldown > 1e-7) return;
  if (s.reload > 0) {
    if (s.dryClock <= 0) {
      s.events.push({ kind: 'dry', at: muzzle(s) });
      s.dryClock = 0.32;
    }
    return;
  }
  const p = muzzle(s),
    d = aimDirection(s, _dir);
  // Converge the four bores at the sight's zero, including gravity drop.
  const eye = eyePosition(s, _eye);
  const dx = eye.x + d.x * ZERO - p.x,
    dy = eye.y + d.y * ZERO + 0.5 * GRAVITY * (ZERO / SPEED) ** 2 - p.y,
    dz = eye.z + d.z * ZERO - p.z;
  const length = Math.hypot(dx, dy, dz);
  s.rounds.push({
    ...p,
    id: ++s.serial,
    vx: (dx / length) * SPEED,
    vy: (dy / length) * SPEED,
    vz: (dz / length) * SPEED,
    age: 0,
  });
  s.events.push({ kind: 'shot', at: p, value: barrelIndex(s.fired) });
  s.fired++;
  s.magazine--;
  s.cooldown = 0.075;
  if (!s.magazine) startReload(s);
}
function startReload(s: FlakState) {
  if (s.reload > 0 || s.magazine >= MAGAZINE) return;
  s.reload = RELOAD;
  s.events.push({ kind: 'reload', at: { ...PIVOT } });
}
/** Escort stations relative to the lead bomber: metres right, up and ahead. */
const STATIONS: readonly (readonly [number, number, number])[] = [
  [44, 20, -34],
  [-44, 26, -34],
  [0, 46, 26],
];
/** Along-track distance from the battery at which each kind appears. */
const ENTRY: Record<AircraftKind, number> = {
  bomber: -930,
  transport: -440,
  fighter: -930,
};
export function spawnAircraft(s: FlakState, index: number) {
  const { kind, lane, slot } = SORTIES[index];
  const station = kind === 'fighter' ? STATIONS[slot % STATIONS.length] : null;
  const across =
      (SORTIES[index].raid === 2 ? s.flank : 1) *
      (lane + (station ? station[0] : 0)),
    along = ENTRY[kind] + (station ? station[2] : 0);
  // Every raid follows the same offshore-to-inland bearing. Bombers pass over
  // the battery, transports run in along the shore, and all of them appear far
  // enough out that the gunner has time to find the range.
  const x = BATTERY.x + TRACK.x * along + ACROSS.x * across,
    z = BATTERY.z + TRACK.z * along + ACROSS.z * across;
  const y =
    kind === 'bomber'
      ? 180 + (index % 3) * 8
      : kind === 'transport'
        ? 150 + (index % 3) * 9
        : 180 + station![1];
  const vx = TRACK.x * CRUISE[kind],
    vz = TRACK.z * CRUISE[kind];
  s.planes.push({
    id: ++s.serial,
    kind,
    x,
    y,
    z,
    vx,
    vy: 0,
    vz,
    health: kind === 'bomber' ? 5 : kind === 'fighter' ? 2 : 5,
    age: 0,
    falling: 0,
    payload: kind === 'bomber' ? 1 : kind === 'fighter' ? STRAFE_ROUNDS : 4,
    dropClock: kind === 'transport' ? JUMP_DELAY : 0,
    hit: null,
    mode: kind === 'fighter' ? 'escort' : 'cruise',
    tx: x,
    ty: y,
    tz: z,
    cvx: vx,
    cvz: vz,
    phase: index * 2.4 + slot * 2.1,
    // Wingmen roll in one after another rather than all at once.
    peel: 600 - slot * 80,
    roll: 0,
  });
}
/** Signed distance along the raid track from the point abeam of the battery. */
const alongTrack = (p: Vec) =>
  (p.x - BATTERY.x) * TRACK.x + (p.z - BATTERY.z) * TRACK.z;
const _phFrom: Vec = { x: 0, y: 0, z: 0 };
const _phTo: Vec = { x: 0, y: 0, z: 0 };
const _phRadius: Vec = { x: 0, y: 0, z: 0 };
const _old: Vec = { x: 0, y: 0, z: 0 };

function compactInPlace<T>(items: T[], keep: (item: T) => boolean) {
  let write = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (keep(item)) items[write++] = item;
  }
  items.length = write;
}

function writePlaneLocal(
  out: Vec,
  v: Vec,
  p: Aircraft,
  fx: number,
  fz: number,
  cosPitch: number,
  sinPitch: number,
  oldDt: number,
) {
  const x = v.x - p.x + p.vx * oldDt,
    z = v.z - p.z + p.vz * oldDt;
  const dy = v.y - p.y + p.vy * oldDt;
  const forward = fx * x + fz * z;
  out.x = -fz * x + fx * z;
  out.y = dy * cosPitch - forward * sinPitch;
  out.z = forward * cosPitch + dy * sinPitch;
}

/** First segment intersection with an ellipsoid; tests swept rounds rather than frame endpoints. */
export function ellipsoidHit(a: Vec, b: Vec, radius: Vec): number | null {
  const px = a.x / radius.x,
    py = a.y / radius.y,
    pz = a.z / radius.z;
  const dx = (b.x - a.x) / radius.x,
    dy = (b.y - a.y) / radius.y,
    dz = (b.z - a.z) / radius.z;
  const A = dx * dx + dy * dy + dz * dz,
    B = 2 * (px * dx + py * dy + pz * dz),
    C = px * px + py * py + pz * pz - 1;
  if (C <= 0) return 0;
  if (A < 1e-12) return null;
  const disc = B * B - 4 * A * C;
  if (disc < 0) return null;
  const t = (-B - Math.sqrt(disc)) / (2 * A);
  return t >= 0 && t <= 1 ? t : null;
}
/** Fuselage and wing half-extents in metres, before scale and fuse allowance. */
const BODY: Record<AircraftKind, [number, number, number]> = {
  fighter: [0.9, 1, 5],
  bomber: [1.6, 1.7, 8],
  transport: [1.6, 1.7, 10],
};
const WING: Record<AircraftKind, [number, number, number]> = {
  fighter: [5.6, 0.9, 2.2],
  bomber: [10.5, 1, 2.4],
  transport: [14.7, 1, 2.6],
};
function planeHit(a: Vec, b: Vec, p: Aircraft, dt: number, fuse: number) {
  const length = Math.hypot(p.vx, p.vz),
    fx = p.vx / length,
    fz = p.vz / length;
  const pitch = Math.atan2(p.vy, length),
    cosPitch = Math.cos(pitch),
    sinPitch = Math.sin(pitch);
  writePlaneLocal(_phFrom, a, p, fx, fz, cosPitch, sinPitch, dt);
  writePlaneLocal(_phTo, b, p, fx, fz, cosPitch, sinPitch, 0);
  const body = BODY[p.kind],
    wing = WING[p.kind];
  _phRadius.x = body[0] * PLANE_SCALE + fuse;
  _phRadius.y = body[1] * PLANE_SCALE + fuse;
  _phRadius.z = body[2] * PLANE_SCALE + fuse;
  const fuselageHit = ellipsoidHit(_phFrom, _phTo, _phRadius);
  _phRadius.x = wing[0] * PLANE_SCALE + fuse;
  _phRadius.y = wing[1] * PLANE_SCALE + fuse;
  _phRadius.z = wing[2] * PLANE_SCALE + fuse;
  const wingHit = ellipsoidHit(_phFrom, _phTo, _phRadius);
  if (fuselageHit === null) return wingHit;
  if (wingHit === null) return fuselageHit;
  return Math.min(fuselageHit, wingHit);
}
/** Sphere test in the target's frame; `lift` raises the centre above the entity origin. */
function sphereishHit(
  a: Vec,
  b: Vec,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
) {
  _phFrom.x = a.x - cx;
  _phFrom.y = a.y - cy;
  _phFrom.z = a.z - cz;
  _phTo.x = b.x - cx;
  _phTo.y = b.y - cy;
  _phTo.z = b.z - cz;
  _phRadius.x = _phRadius.z = rx;
  _phRadius.y = ry;
  return ellipsoidHit(_phFrom, _phTo, _phRadius);
}
function award(
  s: FlakState,
  kind: 'down' | 'chute' | 'bombkill',
  target: TargetKind,
  at: Vec,
) {
  s.streak = s.streakClock > 0 ? s.streak + 1 : 1;
  s.streakClock = 7;
  s.bestStreak = Math.max(s.bestStreak, s.streak);
  const points = Math.round(
    SCORE[target] * Math.min(3, 1 + (s.streak - 1) * 0.25),
  );
  s.score += points;
  s.events.push({ kind, at, target, points, value: s.streak });
}
export function accuracy(s: Pick<FlakState, 'fired' | 'hits'>) {
  return s.fired ? Math.min(1, s.hits / s.fired) : 0;
}
/** End-of-battle tally: what the battery saved is worth as much as what it shot down. */
export function flakSummary(s: FlakState) {
  const won = s.status === 'won';
  const hitRate = accuracy(s);
  const integrityBonus = won ? Math.round(s.integrity) * 20 : 0;
  const accuracyBonus = Math.round(hitRate * 1500);
  const total = s.score + integrityBonus + accuracyBonus;
  const stars = !won ? 0 : s.integrity >= 70 ? 3 : s.integrity >= 40 ? 2 : 1;
  return {
    won,
    score: s.score,
    integrityBonus,
    accuracyBonus,
    total,
    stars,
    accuracy: hitRate,
  };
}
const GONE = -999;
/** A strafing round from a diving fighter: a short beaten zone that sweeps the emplacement. */
function strafe(s: FlakState, p: Aircraft) {
  const range = Math.hypot(p.x - BATTERY.x, p.z - BATTERY.z);
  const flight = Math.hypot(range, p.y) / 440;
  // Some rounds fall short or wide of the emplacement.
  const dx = BATTERY.x + (p.payload - STRAFE_ROUNDS / 2) * 3.2 - p.x,
    dz = BATTERY.z + Math.sin(p.payload * 2.4) * 8 - p.z;
  const dy = -p.y + 0.5 * GRAVITY * flight * flight;
  const length = Math.hypot(dx, dy, dz);
  const at = { x: p.x, y: p.y - 0.8, z: p.z };
  s.enemyRounds.push({
    ...at,
    id: ++s.serial,
    vx: (dx / length) * 440,
    vy: (dy / length) * 440,
    vz: (dz / length) * 440,
    age: 0,
  });
  s.events.push({ kind: 'strafe', at });
  p.payload--;
  p.dropClock = 0.13;
}
function flyFighter(s: FlakState, p: Aircraft, dt: number) {
  const pvx = p.vx,
    pvz = p.vz;
  const range = Math.hypot(p.x - BATTERY.x, p.z - BATTERY.z);
  if (p.mode === 'escort') {
    // Hold station on the bomber track, weaving across it.
    p.tx += p.cvx * dt;
    p.tz += p.cvz * dt;
    const a = p.age * 0.85 + p.phase,
      b = p.age * 0.6 + p.phase * 1.7;
    const right = Math.sin(a) * 15,
      rightRate = Math.cos(a) * 15 * 0.85;
    p.x = p.tx + ACROSS.x * right;
    p.z = p.tz + ACROSS.z * right;
    p.y = p.ty + Math.sin(b) * 6;
    p.vx = p.cvx + ACROSS.x * rightRate;
    p.vz = p.cvz + ACROSS.z * rightRate;
    p.vy = Math.cos(b) * 6 * 0.6;
    if (range < p.peel) {
      p.mode = 'dive';
      p.dropClock = DIVE_WARNING;
      s.events.push({
        kind: 'dive',
        at: { x: p.x, y: p.y, z: p.z },
        target: 'fighter',
      });
    }
  } else {
    let wx: number, wy: number, wz: number;
    if (p.mode === 'dive') {
      // Nose onto the emplacement and build speed.
      const dx = BATTERY.x - p.x,
        dy = 8 - p.y,
        dz = BATTERY.z - p.z;
      const length = Math.hypot(dx, dy, dz);
      wx = (dx / length) * DIVE_SPEED;
      wy = (dy / length) * DIVE_SPEED;
      wz = (dz / length) * DIVE_SPEED;
      p.dropClock -= dt;
      if (p.payload && p.dropClock <= 0 && length < STRAFE_RANGE) strafe(s, p);
      if (!p.payload || length < 105 || p.y < 34) p.mode = 'climb';
    } else {
      // Pull out along the same heading and climb away inland.
      const speed = Math.hypot(p.vx, p.vz) || 1;
      wx = (p.vx / speed) * DIVE_SPEED * 0.96;
      wz = (p.vz / speed) * DIVE_SPEED * 0.96;
      wy = 26;
    }
    const turn = Math.min(1, dt * 2.4);
    p.vx += (wx - p.vx) * turn;
    p.vy += (wy - p.vy) * turn;
    p.vz += (wz - p.vz) * turn;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
  }
  // Bank into the turn: lateral acceleration against gravity.
  const speed = Math.hypot(p.vx, p.vz) || 1;
  const lateral =
    (((p.vx - pvx) / dt) * -p.vz + ((p.vz - pvz) / dt) * p.vx) / speed;
  const bank = clamp(Math.atan2(lateral, GRAVITY), -1.15, 1.15);
  p.roll += (bank - p.roll) * Math.min(1, dt * 5);
}
function flyTrooper(s: FlakState, p: Trooper, dt: number) {
  p.age += dt;
  if (p.state === 'spent') {
    p.ground += dt;
    if (p.ground > 6) p.y = GONE;
    return;
  }
  if (p.state === 'air') {
    const live = p.health > 0;
    p.vx = live ? WIND.x : 1;
    p.vz = live ? WIND.z : 2;
    p.vy = live && p.age >= 0.65 ? -DESCENT : p.vy - GRAVITY * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
    const floor = Math.max(0, groundHeight(p.x, p.z));
    if (p.y > floor) return;
    if (!live) {
      p.y = GONE;
      return;
    }
    p.y = floor;
    p.state = 'ground';
    p.ground = 0;
    s.landed++;
    s.events.push({ kind: 'landing', at: { x: p.x, y: floor, z: p.z } });
    return;
  }
  // On the ground: make for the battery and put a charge into it.
  p.ground += dt;
  const dx = BATTERY.x - p.x,
    dz = BATTERY.z - p.z;
  const range = Math.hypot(dx, dz);
  if (range <= ASSAULT_RANGE) {
    s.integrity -= ASSAULT_DAMAGE;
    s.damage.infantry += ASSAULT_DAMAGE;
    s.assaults++;
    p.state = 'spent';
    p.ground = 0;
    p.vx = p.vz = 0;
    s.events.push({
      kind: 'assault',
      at: {
        x: p.x + (dx / range) * 6,
        y: p.y + 1.5,
        z: p.z + (dz / range) * 6,
      },
      value: ASSAULT_DAMAGE,
    });
    return;
  }
  const ground = groundHeight(p.x, p.z);
  const pace = ground < -0.3 ? WADE : RUN;
  p.vx = (dx / range) * pace;
  p.vz = (dz / range) * pace;
  p.vy = 0;
  p.x += p.vx * dt;
  p.z += p.vz * dt;
  // Chest deep in the surf at worst.
  p.y = Math.max(-1, groundHeight(p.x, p.z));
}
export function stepFlak(
  s: FlakState,
  seconds: number,
  firing = false,
  reload = false,
) {
  s.events = [];
  if (s.status !== 'playing') return;
  if (reload) startReload(s);
  // Bounded substeps preserve fire rate and ballistic collisions through slow frames.
  let remaining = clamp(seconds, 0, 0.15);
  while (remaining > 1e-7 && s.status === 'playing') {
    const dt = Math.min(remaining, 1 / 120);
    remaining -= dt;
    s.time += dt;
    s.cooldown = Math.max(0, s.cooldown - dt);
    s.dryClock = Math.max(0, s.dryClock - dt);
    if (s.streakClock > 0) {
      s.streakClock = Math.max(0, s.streakClock - dt);
      if (!s.streakClock) s.streak = 0;
    }
    if (s.reload > 0) {
      s.reload = Math.max(0, s.reload - dt);
      if (!s.reload) {
        s.magazine = MAGAZINE;
        s.events.push({ kind: 'ready', at: { ...PIVOT } });
      }
    }
    while (s.next < SORTIES.length && s.time >= SORTIES[s.next].at) {
      const raid = SORTIES[s.next].raid;
      if (raid !== s.raid) {
        // The crew patches the emplacement in the lull between raids.
        if (s.raid) s.integrity = Math.min(100, s.integrity + REPAIR);
        s.raid = raid;
        s.events.push({ kind: 'raid', at: { ...PIVOT }, value: raid });
      }
      spawnAircraft(s, s.next++);
    }
    if (firing) shoot(s);
    for (const p of s.planes) {
      p.age += dt;
      if (p.health <= 0) {
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        p.falling += dt;
        p.y -= (8 + p.falling * GRAVITY) * dt;
        if (p.y <= 0) {
          p.y = GONE;
          s.events.push({
            kind: 'crash',
            at: { x: p.x, y: 0, z: p.z },
            target: p.kind,
          });
        }
        continue;
      }
      if (p.kind === 'fighter') flyFighter(s, p, dt);
      else {
        p.x += p.vx * dt;
        p.z += p.vz * dt;
      }
      if (
        p.kind === 'bomber' &&
        p.payload &&
        // Released so the bomb lands abeam of the battery on this bomber's lane.
        alongTrack(p) + CRUISE.bomber * Math.sqrt((2 * (p.y - 1)) / GRAVITY) >=
          0
      ) {
        const at = { x: p.x, y: p.y - 1, z: p.z };
        s.bombs.push({
          ...at,
          id: ++s.serial,
          vx: p.vx,
          vy: 0,
          vz: p.vz,
          age: 0,
        });
        s.events.push({ kind: 'bombdrop', at });
        p.payload = 0;
      }
      // Transports are already over their drop run when they come into view, so
      // some of each stick is always in the air before the guns can stop it.
      if (p.kind === 'transport' && p.payload) {
        p.dropClock -= dt;
        if (p.dropClock <= 0) {
          s.troops.push({
            id: ++s.serial,
            x: p.x,
            y: p.y - 3,
            z: p.z,
            age: 0,
            health: 1,
            vx: WIND.x,
            vy: 0,
            vz: WIND.z,
            state: 'air',
            ground: 0,
          });
          p.payload--;
          p.dropClock = JUMP_INTERVAL;
        }
      }
      if (
        Math.hypot(p.x - BATTERY.x, p.z - BATTERY.z) > 1000 ||
        (alongTrack(p) > 420 && p.mode !== 'dive')
      ) {
        // Aircraft that get past are counted, but the harm they did is already done.
        if (p.kind !== 'fighter') s.escaped++;
        p.y = GONE;
      }
    }
    for (const p of s.troops) flyTrooper(s, p, dt);
    for (const b of s.bombs) {
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      b.y += b.vy * dt - 0.5 * GRAVITY * dt * dt;
      b.vy -= GRAVITY * dt;
      if (b.y <= 0 && b.age !== -1) {
        const distance = Math.hypot(b.x - BATTERY.x, b.z - BATTERY.z);
        const damage = Math.max(0, 24 - distance * 0.5);
        s.integrity -= damage;
        s.damage.bomb += damage;
        s.events.push({
          kind: 'blast',
          at: { x: b.x, y: 0, z: b.z },
          value: damage,
        });
        b.age = -1;
      }
    }
    for (const r of s.enemyRounds) {
      r.age += dt;
      r.x += r.vx * dt;
      r.z += r.vz * dt;
      r.y += r.vy * dt - 0.5 * GRAVITY * dt * dt;
      r.vy -= GRAVITY * dt;
      if (r.y <= 0) {
        const near = Math.hypot(r.x - BATTERY.x, r.z - BATTERY.z) < 10;
        if (near) {
          s.integrity -= STRAFE_DAMAGE;
          s.damage.fighter += STRAFE_DAMAGE;
        }
        s.events.push({
          kind: 'strike',
          at: { x: r.x, y: 0, z: r.z },
          value: near ? STRAFE_DAMAGE : 0,
        });
        r.age = 99;
      }
    }
    for (const r of s.rounds) {
      _old.x = r.x;
      _old.y = r.y;
      _old.z = r.z;
      r.age += dt;
      r.x += r.vx * dt;
      r.z += r.vz * dt;
      r.y += r.vy * dt - 0.5 * GRAVITY * dt * dt;
      r.vy -= GRAVITY * dt;
      let nearest = 2;
      let victim: Aircraft | Trooper | Round | null = null;
      let target: TargetKind = 'bomber';
      for (const p of s.planes)
        if (p.health > 0) {
          const t = planeHit(_old, r, p, dt, s.fuse);
          if (t !== null && t < nearest) {
            nearest = t;
            victim = p;
            target = p.kind;
          }
        }
      const extra = s.fuse - FUSE;
      for (const p of s.troops)
        if (p.health > 0 && p.state !== 'spent') {
          const open = p.state === 'air' && p.age > 0.65;
          const t =
            p.state === 'ground'
              ? sphereishHit(
                  _old,
                  r,
                  p.x,
                  p.y + 1.4,
                  p.z,
                  2 + extra,
                  2.2 + extra,
                )
              : sphereishHit(
                  _old,
                  r,
                  p.x,
                  p.y + (open ? 3.4 * TROOPER_SCALE : 0),
                  p.z,
                  (open ? 3.8 * TROOPER_SCALE : 1.6) + extra,
                  (open ? 4.4 * TROOPER_SCALE : 2) + extra,
                );
          if (t !== null && t < nearest) {
            nearest = t;
            victim = p;
            target = 'trooper';
          }
        }
      for (const b of s.bombs)
        if (b.age !== -1) {
          const t = sphereishHit(
            _old,
            r,
            b.x,
            b.y,
            b.z,
            BOMB_RADIUS + s.fuse,
            BOMB_RADIUS + s.fuse,
          );
          if (t !== null && t < nearest) {
            nearest = t;
            victim = b;
            target = 'bomb';
          }
        }
      if (victim) {
        const at = {
          x: _old.x + (r.x - _old.x) * nearest,
          y: _old.y + (r.y - _old.y) * nearest,
          z: _old.z + (r.z - _old.z) * nearest,
        };
        r.age = 99;
        s.hits++;
        if (target === 'bomb') {
          victim.age = -1;
          s.bombsStopped++;
          award(s, 'bombkill', 'bomb', at);
          continue;
        }
        const struck = victim as Aircraft | Trooper;
        struck.health--;
        s.events.push({ kind: 'hit', at, target });
        if ('kind' in struck) {
          struck.hit = {
            x: at.x - struck.x,
            y: at.y - struck.y,
            z: at.z - struck.z,
          };
          if (struck.health === 0) {
            s.downed++;
            s.kills[struck.kind]++;
            award(s, 'down', struck.kind, {
              x: struck.x,
              y: struck.y,
              z: struck.z,
            });
          }
        } else if (struck.health === 0) {
          s.stopped++;
          if (struck.state === 'ground') struck.y = GONE;
          award(s, 'chute', 'trooper', at);
        }
        continue;
      }
      // Low shots end on the beach, the dunes or the sea, and a shell bursting
      // on the ground cuts down any landed troops beside it.
      if (r.y < 24 && r.age > 0.04) {
        const ground = groundHeight(r.x, r.z);
        if (r.y <= Math.max(0, ground)) {
          const at = { x: r.x, y: Math.max(0, ground), z: r.z };
          let felled = 0;
          for (const p of s.troops)
            if (
              p.state === 'ground' &&
              p.health > 0 &&
              Math.hypot(p.x - at.x, p.y - at.y, p.z - at.z) < SPLASH + extra
            ) {
              p.health = 0;
              p.y = GONE;
              s.stopped++;
              felled++;
              award(s, 'chute', 'trooper', { x: p.x, y: at.y + 1, z: p.z });
            }
          if (felled) s.hits++;
          s.events.push({ kind: 'ground', at, value: ground < 0 ? 1 : 0 });
          r.age = 99;
          continue;
        }
      }
      // A shell that slips past an aircraft bursts at its closest approach, so
      // the gunner can read whether the lead was long or short.
      let burst = r.age > 1.7;
      if (!burst)
        for (const p of s.planes) {
          if (p.health <= 0) continue;
          const sx = r.x - _old.x,
            sy = r.y - _old.y,
            sz = r.z - _old.z;
          const tx = p.x - _old.x,
            ty = p.y - _old.y,
            tz = p.z - _old.z;
          const along =
            (tx * sx + ty * sy + tz * sz) / (sx * sx + sy * sy + sz * sz);
          if (along < 0 || along >= 1) continue;
          const cx = _old.x + sx * along,
            cy = _old.y + sy * along,
            cz = _old.z + sz * along;
          if (Math.hypot(p.x - cx, p.y - cy, p.z - cz) < NEAR_MISS) {
            r.x = cx;
            r.y = cy;
            r.z = cz;
            burst = true;
            break;
          }
        }
      if (burst) {
        s.events.push({ kind: 'burst', at: { x: r.x, y: r.y, z: r.z } });
        r.age = 99;
      }
    }
    compactInPlace(s.planes, (p) => p.y > GONE);
    compactInPlace(s.troops, (p) => p.y > GONE);
    compactInPlace(s.bombs, (p) => p.age !== -1);
    compactInPlace(s.enemyRounds, (r) => r.age < 3);
    compactInPlace(s.rounds, (r) => r.age < 3);
    s.integrity = clamp(s.integrity, 0, 100);
    if (!s.integrity) s.status = 'lost';
    else if (
      s.next === SORTIES.length &&
      !s.planes.length &&
      // Troops that have already made their attack no longer hold up the result.
      s.troops.every((p) => p.state === 'spent') &&
      !s.bombs.length &&
      !s.enemyRounds.length
    )
      s.status = 'won';
  }
}
