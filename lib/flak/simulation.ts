export type Vec = { x: number; y: number; z: number };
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
};
export type Trooper = Vec & {
  id: number;
  age: number;
  health: number;
  vy: number;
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
    | 'escape'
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
  /** Event magnitude: streak length, battery damage or raid number. */
  value?: number;
};
export type FlakState = {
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
export const RAIDS = [
  0, 3.5, 9, 15, 20, 34, 37, 42, 47, 53, 64, 67, 72, 77, 82, 87, 92,
];
/** Index of the first aircraft in each of the three raids. */
export const RAID_STARTS = [0, 5, 10];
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
export const FUSE = 1.3;
/** Wider allowance for touch aiming. */
export const TOUCH_FUSE = 2.6;
/** A shell that passes within this distance bursts beside the aircraft. */
export const NEAR_MISS = 30;
/** Trunnion axis of the mount; the cradle elevates about it. */
export const PIVOT = { x: 0, y: 6.3, z: 4 };
/** The gunner's eye rides the cradle: above the breeches and behind the trunnion. */
export const EYE_UP = 0.92;
export const EYE_BACK = 1.9;
export const MIN_PITCH = 0.04;
export const MAX_PITCH = 1.25;
/** Bore positions on the cradle (right, up) in firing order; the upper pair sits wider. */
export const BARRELS: readonly (readonly [number, number])[] = [
  [-0.24, -0.08],
  [0.52, 0.2],
  [0.24, -0.08],
  [-0.52, 0.2],
];
export const BARREL_LENGTH = 3.02;
export const SCORE: Record<TargetKind, number> = {
  fighter: 300,
  bomber: 250,
  transport: 200,
  bomb: 150,
  trooper: 75,
};
export const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));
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
export function createFlak(fuse = FUSE): FlakState {
  return {
    status: 'ready',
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
export const raidOf = (index: number) =>
  index >= RAID_STARTS[2] ? 3 : index >= RAID_STARTS[1] ? 2 : 1;
export function aircraftKind(index: number): AircraftKind {
  return [0, 1, 4, 6, 9, 11, 14].includes(index)
    ? 'transport'
    : [3, 7, 10, 13, 16].includes(index)
      ? 'fighter'
      : 'bomber';
}
export function spawnAircraft(s: FlakState, index: number) {
  const kind = aircraftKind(index);
  // Every raid follows the same offshore-to-inland bearing. Transports use
  // an offset drop corridor; attack aircraft pass over the battery. They
  // appear far enough out that the gunner has time to find the range.
  const x = kind === 'transport' ? -520 : kind === 'fighter' ? -760 : -700;
  const vx = kind === 'transport' ? 43 : kind === 'fighter' ? 82 : 44;
  s.planes.push({
    id: ++s.serial,
    kind,
    x,
    y:
      kind === 'bomber'
        ? 180
        : kind === 'fighter'
          ? 108
          : 155 + (index % 3) * 9,
    z: x * 0.6875 + (kind === 'transport' ? -190 : 4),
    vx,
    vy: 0,
    vz: vx * 0.6875,
    health: kind === 'bomber' ? 5 : kind === 'fighter' ? 3 : 4,
    age: 0,
    falling: 0,
    payload: kind === 'bomber' ? 1 : kind === 'fighter' ? 12 : 4,
    dropClock: 0,
    hit: null,
  });
}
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
  const stars = !won
    ? 0
    : s.integrity >= 80 && s.downed >= RAIDS.length - 2
      ? 3
      : s.integrity >= 50
        ? 2
        : 1;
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
    while (s.next < RAIDS.length && s.time >= RAIDS[s.next]) {
      const raid = raidOf(s.next);
      if (raid !== s.raid) {
        // The crew patches the emplacement in the lull between raids.
        if (s.raid) s.integrity = Math.min(100, s.integrity + 10);
        s.raid = raid;
        s.events.push({ kind: 'raid', at: { ...PIVOT }, value: raid });
      }
      spawnAircraft(s, s.next++);
    }
    if (firing) shoot(s);
    for (const p of s.planes) {
      p.age += dt;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      if (p.health <= 0) {
        p.falling += dt;
        p.y -= (8 + p.falling * GRAVITY) * dt;
        if (p.y <= 0) {
          p.y = -999;
          s.events.push({
            kind: 'crash',
            at: { x: p.x, y: 0, z: p.z },
            target: p.kind,
          });
        }
        continue;
      }
      if (p.kind === 'fighter') {
        // Shallow attack dive, then climb out over the battery along the same heading.
        const desired = p.x > -90 ? 24 : p.x > -400 ? -7 : 0;
        p.vy += (desired - p.vy) * Math.min(1, dt * 2);
        p.y += p.vy * dt;
        const range = Math.hypot(p.x, p.z - 4);
        p.dropClock -= dt;
        if (p.payload && p.x < -90 && range < 390 && p.dropClock <= 0) {
          const flight = Math.hypot(range, p.y) / 440;
          // A short beaten zone sweeps toward the emplacement; some rounds miss.
          const offset = (p.payload - 6) * 2.2;
          const dx = offset - p.x,
            dz = 4 + Math.sin(p.payload * 2.4) * 8 - p.z;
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
      }
      if (
        p.kind === 'bomber' &&
        p.payload &&
        p.z + p.vz * Math.sqrt((2 * (p.y - 1)) / GRAVITY) >= 4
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
      if (p.kind === 'transport' && p.payload && Math.abs(p.x) < 150) {
        p.dropClock -= dt;
        if (p.dropClock <= 0) {
          s.troops.push({
            id: ++s.serial,
            x: p.x,
            y: p.y - 3,
            z: p.z,
            age: 0,
            health: 1,
            vy: 0,
          });
          p.payload--;
          p.dropClock = 1.1;
        }
      }
      if (Math.abs(p.x) > 850 || p.z > 260) {
        if (p.kind === 'transport') {
          s.integrity -= 3;
          s.escaped++;
          s.events.push({
            kind: 'escape',
            at: { x: p.x, y: p.y, z: p.z },
            target: p.kind,
            value: 3,
          });
        }
        p.y = -999;
      }
    }
    for (const p of s.troops) {
      p.age += dt;
      p.vy =
        p.health <= 0
          ? p.vy - GRAVITY * dt
          : p.age < 0.65
            ? p.vy - GRAVITY * dt
            : -5.8;
      p.y += p.vy * dt;
      p.x += dt * (p.health > 0 ? 2.8 : 1);
      p.z += dt * (p.health > 0 ? 6 : 2);
      if (p.y <= 0 && p.health > 0) {
        s.integrity -= 6;
        s.landed++;
        p.health = 0;
        p.y = -999;
        s.events.push({
          kind: 'landing',
          at: { x: p.x, y: 0, z: p.z },
          value: 6,
        });
      }
    }
    for (const b of s.bombs) {
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      b.y += b.vy * dt - 0.5 * GRAVITY * dt * dt;
      b.vy -= GRAVITY * dt;
      if (b.y <= 0 && b.age !== -1) {
        const distance = Math.hypot(b.x, b.z - 4);
        const damage = Math.max(0, 24 - distance * 0.5);
        s.integrity -= damage;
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
        const near = Math.hypot(r.x, r.z - 4) < 10;
        if (near) s.integrity -= 2.5;
        s.events.push({
          kind: 'strike',
          at: { x: r.x, y: 0, z: r.z },
          value: near ? 2.5 : 0,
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
      for (const p of s.troops)
        if (p.health > 0) {
          const open = p.age > 0.65;
          const t = sphereishHit(
            _old,
            r,
            p.x,
            p.y + (open ? 3.4 * TROOPER_SCALE : 0),
            p.z,
            (open ? 3.8 * TROOPER_SCALE : 1.6) + s.fuse - FUSE,
            (open ? 4.4 * TROOPER_SCALE : 2) + s.fuse - FUSE,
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
            3.2 + s.fuse,
            3.2 + s.fuse,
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
          award(s, 'chute', 'trooper', at);
        }
        continue;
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
    compactInPlace(s.planes, (p) => p.y > 0);
    compactInPlace(s.troops, (p) => p.y > 0);
    compactInPlace(s.bombs, (p) => p.age !== -1);
    compactInPlace(s.enemyRounds, (r) => r.age < 3);
    compactInPlace(s.rounds, (r) => r.age < 3);
    s.integrity = clamp(s.integrity, 0, 100);
    if (!s.integrity) s.status = 'lost';
    else if (
      s.next === RAIDS.length &&
      !s.planes.length &&
      !s.troops.length &&
      !s.bombs.length &&
      !s.enemyRounds.length
    )
      s.status = 'won';
  }
}
