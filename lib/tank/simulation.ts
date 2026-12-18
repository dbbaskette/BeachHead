import {
  village,
  props,
  ENEMY_SEEDS,
  BRIDGE,
  SUPPLY,
  PROP_RADIUS,
  SOLID_COVER,
  type Point,
  type Cover,
  type EnemyKind,
  type Prop,
} from './map';
/** Seconds between main-gun rounds; the HUD reload ring reads the same figure. */
export const CANNON_RELOAD = 3;
/** Seconds of stationary work needed to mend a track or turret ring. */
export const REPAIR_TIME = 3.5;
export const HOLD_TIME = 40;
/** Hold progress at which the armoured counterattack reaches the far bank. */
export const COUNTERATTACK_AT = 14;
export const DEMOLITION_TIME = 240;
export const KILL_SCORE: Record<EnemyKind, number> = {
  rocket: 100,
  gun: 200,
  tank: 500,
  demolition: 400,
};
export type TankInput = {
  drive: number;
  steer: number;
  turn: number;
  pitch: number;
  fire: boolean;
  repair: boolean;
  /** Center ray of the last rendered view. */
  sight?: { origin: Point; direction: Point };
};
export const emptyTankInput = (): TankInput => ({
  drive: 0,
  steer: 0,
  turn: 0,
  pitch: 0,
  fire: false,
  repair: false,
});
export type Enemy = Point & {
  id: number;
  kind: EnemyKind;
  health: number;
  yaw: number;
  cooldown: number;
  warning: number;
  active: boolean;
  reserve: boolean;
  wave: number;
  alerted: boolean;
  aim: Point;
};
export type Shell = Point & {
  direct?: boolean;
  id: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  enemy: boolean;
  mg: boolean;
  damage: number;
  source: EnemyKind | 'player';
};
export type TankEvent = {
  kind:
    | 'cannon'
    | 'mg'
    | 'impact'
    | 'ricochet'
    | 'destroy'
    | 'damage'
    | 'warning'
    | 'repair'
    | 'win'
    | 'crush'
    | 'reloaded'
    | 'wave'
    | 'secure';
  at: Point;
  strength: number;
  surface?: 'masonry' | 'wood' | 'metal' | 'earth' | 'soft' | 'leaf';
  coverId?: number;
  normal?: Point;
  /** Who fired: lets effects and sound tell friendly from hostile shots. */
  source?: EnemyKind | 'player';
  /** The enemy struck by a player round; with `kill` it was knocked out. */
  target?: EnemyKind;
  enemyId?: number;
  kill?: boolean;
  /** World bearing (same convention as yaw) from the tank to whoever hit it. */
  bearing?: number;
  /** Seconds of flight for an incoming enemy round. */
  flight?: number;
  propId?: number;
};
export type TankStats = {
  shots: number;
  hits: number;
  mgRounds: number;
  mgHits: number;
  damageTaken: number;
  hitsTaken: number;
  crushed: number;
  buildings: number;
  repairs: number;
};
const TOP_SPEED = 6.6;
const REVERSE_SPEED = 3.2;
const ROCKET_RANGE = 72;
const GUN_RANGE = 145;
export type TankState = {
  status: 'ready' | 'playing' | 'paused' | 'won' | 'lost';
  time: number;
  x: number;
  z: number;
  yaw: number;
  turret: number;
  pitch: number;
  speed: number;
  distance: number;
  health: number;
  track: number;
  turretDamage: number;
  repair: number;
  weapon: 'cannon' | 'mg';
  reload: number;
  mgCooldown: number;
  /** A cannon round is being rammed home; cleared when the breech closes. */
  loading: boolean;
  heat: number;
  recoil: number;
  serial: number;
  cover: Cover[];
  enemies: Enemy[];
  shells: Shell[];
  events: TankEvent[];
  phase: 'advance' | 'secure' | 'hold';
  demolition: number;
  wiring: boolean;
  delayed: boolean;
  hold: number;
  supplied: boolean;
  reason: string;
  kills: number;
  score: number;
  props: Prop[];
  stats: TankStats;
};
export const clamp = (n: number, a: number, b: number) =>
  Math.max(a, Math.min(b, n));
export const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
export function createTank(): TankState {
  return {
    status: 'ready',
    time: 0,
    x: 0,
    z: 18,
    yaw: 0,
    turret: 0,
    pitch: -0.015,
    speed: 0,
    distance: 0,
    health: 100,
    track: 0,
    turretDamage: 0,
    repair: 0,
    weapon: 'cannon',
    reload: 0,
    mgCooldown: 0,
    loading: false,
    heat: 0,
    recoil: 0,
    serial: 100,
    cover: village(),
    enemies: ENEMY_SEEDS.map((e, i) => ({
      ...e,
      id: i + 1,
      health:
        e.kind === 'tank'
          ? 210
          : e.kind === 'gun'
            ? 95
            : e.kind === 'demolition'
              ? 150
              : 32,
      cooldown: 2 + i * 0.17,
      warning: 0,
      active: !e.reserve,
      reserve: !!e.reserve,
      wave: e.reserve ? (e.wave ?? 1) : 0,
      alerted: false,
      aim: { x: 0, y: 1.7, z: 18 },
    })),
    shells: [],
    events: [],
    phase: 'advance',
    demolition: DEMOLITION_TIME,
    wiring: false,
    delayed: false,
    hold: 0,
    supplied: false,
    reason: '',
    kills: 0,
    score: 0,
    props: props(),
    stats: {
      shots: 0,
      hits: 0,
      mgRounds: 0,
      mgHits: 0,
      damageTaken: 0,
      hitsTaken: 0,
      crushed: 0,
      buildings: 0,
      repairs: 0,
    },
  };
}
export function aimTank(s: TankState, yaw: number, pitch: number) {
  if (s.status === 'playing') {
    s.turret = angle(s.turret + yaw * (s.turretDamage ? 0.4 : 1));
    s.pitch = clamp(s.pitch + pitch, -0.16, 0.35);
  }
}
export function tankMuzzle(s: TankState): Point {
  return {
    x: s.x + Math.sin(s.turret) * 4.25,
    y: 2.65 + Math.sin(s.pitch) * 3,
    z: s.z - Math.cos(s.turret) * 4.25,
  };
}
export function segmentBox(
  a: Point,
  b: Point,
  box: Point,
  half: Point,
): number | null {
  let lo = 0,
    hi = 1;
  for (const axis of ['x', 'y', 'z'] as const) {
    const d = b[axis] - a[axis],
      min = box[axis] - half[axis],
      max = box[axis] + half[axis];
    if (Math.abs(d) < 1e-9) {
      if (a[axis] < min || a[axis] > max) return null;
    } else {
      let t1 = (min - a[axis]) / d,
        t2 = (max - a[axis]) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      lo = Math.max(lo, t1);
      hi = Math.min(hi, t2);
      if (lo > hi) return null;
    }
  }
  return lo;
}
function coverHit(a: Point, b: Point, c: Cover) {
  if (c.health <= 0) return null;
  const bounds = { x: c.w / 2, y: c.h / 2, z: c.d / 2 };
  const entry = segmentBox(a, b, c, bounds);
  if (entry === null || !c.breaches?.some((h) => h.through)) return entry;
  // Check the full portion inside the house, including short shell steps
  // that begin inside an opening. Keep tank-body collision solid.
  const exit = 1 - (segmentBox(b, a, c, bounds) ?? 0);
  for (const h of c.breaches) {
    if (!h.through) continue;
    const along = h.normal.x ? 'z' : 'x';
    const inside = (t: number) => {
      const across = a[along] + (b[along] - a[along]) * t - h.at[along];
      const height = a.y + (b.y - a.y) * t - h.at.y;
      return Math.hypot(across, height / 0.88) < h.radius * 0.8;
    };
    if (inside(entry) && inside(exit)) return null;
  }
  return entry;
}
function event(
  s: TankState,
  kind: TankEvent['kind'],
  at: Point,
  strength = 1,
  detail: Partial<TankEvent> = {},
) {
  s.events.push({ ...detail, kind, at: { ...at }, strength });
}
export function coverNormal(c: Cover, at: Point): Point {
  const faces = [
    {
      distance: Math.abs(Math.abs(at.x - c.x) - c.w / 2),
      normal: { x: Math.sign(at.x - c.x) || 1, y: 0, z: 0 },
    },
    {
      distance: Math.abs(Math.abs(at.y - c.y) - c.h / 2),
      normal: { x: 0, y: Math.sign(at.y - c.y) || 1, z: 0 },
    },
    {
      distance: Math.abs(Math.abs(at.z - c.z) - c.d / 2),
      normal: { x: 0, y: 0, z: Math.sign(at.z - c.z) || 1 },
    },
  ];
  return faces.sort((a, b) => a.distance - b.distance)[0].normal;
}
function breakCover(s: TankState, c: Cover, damage: number, at: Point) {
  if (SOLID_COVER.has(c.kind)) {
    // Bocage, wrecks and the church soak up fire: the round is spent, nothing falls.
    event(s, 'impact', at, damage <= 2 ? 0.12 : 0.7, {
      surface:
        c.kind === 'hedge' ? 'leaf' : c.kind === 'wreck' ? 'metal' : 'masonry',
      normal: coverNormal(c, at),
    });
    return;
  }
  c.health -= damage;
  const normal = coverNormal(c, at);
  if (c.health <= 0 && c.kind === 'house') s.stats.buildings++;
  else if (c.kind === 'house' && damage > 2 && !normal.y) {
    const holes = c.breaches ?? [];
    const radius = Math.min(2.25, 0.85 + damage * 0.014);
    // Repeated hits tear out more of the same opening. Separate hits stay
    // separate, even around a corner of the same house.
    const previous = holes.find(
      (h) =>
        h.normal.x === normal.x &&
        h.normal.z === normal.z &&
        Math.hypot(at.x - h.at.x, at.y - h.at.y, at.z - h.at.z) <
          (radius + h.radius) * 0.65,
    );
    c.breaches = [
      ...holes.filter((h) => h !== previous),
      {
        at: previous?.at ?? { ...at },
        through: !!previous,
        normal,
        radius: previous
          ? Math.min(3.6, Math.hypot(previous.radius, radius) + 0.2)
          : radius,
      },
    ];
  }
  event(
    s,
    c.health <= 0 ? 'destroy' : 'impact',
    at,
    damage <= 2 ? 0.12 : c.kind === 'house' ? 2 : 1,
    {
      surface: c.kind === 'fence' ? 'wood' : 'masonry',
      coverId: c.id,
      normal,
    },
  );
}
export function damagePlayer(
  s: TankState,
  damage: number,
  from: Point,
  source: EnemyKind | 'player',
) {
  const bearing = Math.atan2(from.x - s.x, -(from.z - s.z));
  const incidence = Math.cos(angle(bearing - s.yaw));
  const before = s.health;
  // Front glacis is stronger; grazing front hits can glance off. Flanks stay vulnerable.
  if (source === 'gun' && incidence > 0.9) {
    s.health -= damage * 0.17;
    event(s, 'ricochet', { x: s.x, y: 1.8, z: s.z }, 0.8, { bearing, source });
  } else {
    s.health -=
      damage * (incidence > 0.65 ? 0.48 : incidence < -0.6 ? 1.15 : 0.85);
    event(s, 'damage', { x: s.x, y: 1.6, z: s.z }, 1, { bearing, source });
  }
  s.stats.damageTaken += before - Math.max(0, s.health);
  s.stats.hitsTaken++;
  // Rockets break a track only from the flank or rear: facing the threat is rewarded.
  if (source === 'rocket' && s.track === 0 && incidence <= 0.65) s.track = 1;
  if (source === 'tank' && s.turretDamage === 0 && incidence <= 0.65)
    s.turretDamage = 1;
}
const ENEMY_HALF: Record<EnemyKind, Point> = {
  tank: { x: 1.8, y: 1.6, z: 3 },
  demolition: { x: 2, y: 1.8, z: 2 },
  gun: { x: 1.5, y: 1.1, z: 1.5 },
  rocket: { x: 0.65, y: 1.1, z: 0.65 },
};

/** Resolve third-person parallax at the surface under the crosshair.
 * Use collision bounds without snapping to object centers. */
function sightPoint(
  s: TankState,
  { origin, direction }: NonNullable<TankInput['sight']>,
) {
  const distance =
    direction.y < 0 ? Math.min(600, -origin.y / direction.y) : 600;
  const pointAt = (d: number) => ({
    x: origin.x + direction.x * d,
    y: origin.y + direction.y * d,
    z: origin.z + direction.z * d,
  });
  const end = pointAt(distance);
  let t = 1;
  for (const c of s.cover) t = Math.min(t, coverHit(origin, end, c) ?? 1);
  for (const e of s.enemies)
    if (e.active && e.health > 0)
      t = Math.min(t, segmentBox(origin, end, e, ENEMY_HALF[e.kind]) ?? 1);
  return pointAt(distance * t);
}

function fire(s: TankState, sight: TankInput['sight']) {
  const mg = s.weapon === 'mg';
  if (s.repair > 0 || (mg ? s.mgCooldown > 0 || s.heat >= 0.98 : s.reload > 0))
    return;
  const p = tankMuzzle(s),
    v = mg ? 410 : 260;
  let dx = Math.sin(s.turret) * Math.cos(s.pitch),
    dy = Math.sin(s.pitch),
    dz = -Math.cos(s.turret) * Math.cos(s.pitch);
  if (sight) {
    const point = sightPoint(s, sight);
    const x = point.x - p.x,
      y = point.y - p.y,
      z = point.z - p.z;
    // A wall between the camera and player must never reverse a shot.
    if (x * dx + z * dz > 0) {
      const length = Math.hypot(x, y, z);
      dx = x / length;
      dy = y / length;
      dz = z / length;
    }
  }
  s.shells.push({
    ...p,
    id: ++s.serial,
    vx: dx * v,
    vy: dy * v,
    vz: dz * v,
    age: 0,
    enemy: false,
    direct: !!sight,
    mg,
    damage: mg ? 12 : 95,
    source: 'player',
  });
  if (mg) {
    s.mgCooldown = 0.095;
    s.heat = Math.min(1, s.heat + 0.045);
    s.stats.mgRounds++;
  } else {
    s.reload = CANNON_RELOAD;
    s.recoil = 1;
    s.stats.shots++;
    s.loading = true;
  }
  event(s, mg ? 'mg' : 'cannon', p, 1, { source: 'player' });
}
function enemyHit(s: TankState, e: Enemy, r: Shell, at: Point) {
  if (e.health <= 0) return;
  let damage = r.damage;
  if (e.kind === 'tank') {
    if (r.mg) {
      event(s, 'ricochet', at, 0.25, {
        surface: 'metal',
        normal: { x: -r.vx / 410, y: 0, z: -r.vz / 410 },
      });
      return;
    }
    const incoming = Math.atan2(-r.vx, r.vz),
      front = Math.cos(angle(incoming - e.yaw));
    damage *= front > 0.65 ? 0.65 : 1.3;
  } else if (e.kind === 'gun' && r.mg) damage *= 0.4;
  e.health -= damage;
  if (e.kind === 'demolition' && !r.mg && e.health > 0 && !s.delayed) {
    s.delayed = true;
    s.demolition += 20;
  }
  if (r.mg) s.stats.mgHits++;
  else s.stats.hits++;
  // Being shot at wakes a crew that had not yet spotted the tank.
  if (e.health > 0 && !e.alerted) {
    e.alerted = true;
    e.cooldown = Math.min(e.cooldown, 1.2);
  }
  event(
    s,
    e.health <= 0 ? 'destroy' : 'impact',
    at,
    e.health <= 0
      ? e.kind === 'tank' || e.kind === 'demolition'
        ? 3
        : e.kind === 'gun'
          ? 2
          : 1
      : r.mg
        ? 0.12
        : e.kind === 'tank'
          ? 2
          : 1,
    {
      surface:
        e.kind === 'tank' || e.kind === 'gun'
          ? 'metal'
          : e.kind === 'demolition'
            ? 'wood'
            : 'soft',
      normal: { x: -r.vx / 260, y: 0.2, z: -r.vz / 260 },
      target: e.kind,
      enemyId: e.id,
      kill: e.health <= 0,
    },
  );
  if (e.health <= 0) {
    e.warning = 0;
    s.kills++;
    s.score += KILL_SCORE[e.kind];
  }
}
function updateEnemies(s: TankState, dt: number) {
  for (const e of s.enemies) {
    if (!e.active || e.health <= 0 || e.kind === 'demolition') continue;
    const distance = Math.hypot(e.x - s.x, e.z - s.z);
    const player = { x: s.x, y: 1.7, z: s.z };
    const visible =
      distance < (e.kind === 'rocket' ? ROCKET_RANGE : GUN_RANGE) &&
      !s.cover.some((c) => coverHit(e, player, c) !== null);
    if (e.kind === 'tank' && visible) {
      e.yaw +=
        angle(Math.atan2(s.x - e.x, -(s.z - e.z)) - e.yaw) *
        Math.min(1, dt * 0.45);
      if (distance > 48) e.z += dt * 1.6;
    }
    if (e.warning > 0) {
      e.warning -= dt;
      if (e.warning <= 0) {
        const p = { x: e.x, y: e.y + 0.2, z: e.z },
          speed = e.kind === 'rocket' ? 53 : 140;
        const dx = e.aim.x - p.x,
          dz = e.aim.z - p.z,
          flight = Math.hypot(dx, dz) / speed,
          dy = e.aim.y - p.y + 0.5 * 9.81 * flight * flight;
        const length = Math.hypot(dx, dy, dz);
        s.shells.push({
          ...p,
          id: ++s.serial,
          vx: (dx / length) * speed,
          vy: (dy / length) * speed,
          vz: (dz / length) * speed,
          age: 0,
          enemy: true,
          mg: false,
          damage: e.kind === 'tank' ? 26 : e.kind === 'gun' ? 20 : 18,
          source: e.kind,
        });
        event(s, 'cannon', p, 0.65, { source: e.kind, enemyId: e.id, flight });
        e.cooldown = e.kind === 'rocket' ? 7 : 9;
      }
    } else if (visible) {
      e.cooldown -= dt;
      if (e.cooldown <= 0) {
        e.warning = e.kind === 'rocket' ? 2.3 : 1.8;
        e.alerted = true;
        e.aim = player;
        event(s, 'warning', e, 0.4, { source: e.kind, enemyId: e.id });
      }
    }
  }
}
/** Flatten street furniture under the hull; purely for the pleasure of it. */
function crushProps(s: TankState) {
  if (Math.abs(s.speed) < 0.35) return;
  const sin = Math.sin(s.yaw),
    cos = Math.cos(s.yaw);
  for (const p of s.props) {
    if (p.crushed) continue;
    const dx = p.x - s.x,
      dz = p.z - s.z;
    if (Math.abs(dx) > 5 || Math.abs(dz) > 5) continue;
    const radius = PROP_RADIUS[p.kind];
    // Hull-local offsets: `along` runs nose to tail, `across` track to track.
    const along = dx * sin - dz * cos,
      across = dx * cos + dz * sin;
    if (Math.abs(across) < 1.7 + radius && Math.abs(along) < 2.7 + radius) {
      p.crushed = true;
      s.stats.crushed++;
      s.score += 5;
      event(s, 'crush', { x: p.x, y: 0.4, z: p.z }, 0.5, {
        surface:
          p.kind === 'barrel' || p.kind === 'churn' || p.kind === 'lamp'
            ? 'metal'
            : p.kind === 'sandbags' || p.kind === 'bale'
              ? 'soft'
              : 'wood',
        propId: p.id,
      });
    }
  }
}
function step(s: TankState, dt: number, input: TankInput) {
  s.time += dt;
  s.reload = Math.max(0, s.reload - dt);
  s.mgCooldown = Math.max(0, s.mgCooldown - dt);
  if (s.loading && s.reload === 0) {
    s.loading = false;
    event(s, 'reloaded', tankMuzzle(s), 0.3);
  }
  s.heat = Math.max(0, s.heat - dt * 0.14);
  s.recoil = Math.max(0, s.recoil - dt * 3);
  aimTank(s, input.turn * dt * 0.72, input.pitch * dt * 0.24);
  const driving = Math.abs(input.drive) + Math.abs(input.steer) > 0.08;
  if (input.repair && (s.track || s.turretDamage) && !driving && !input.fire) {
    s.repair += dt;
    s.speed *= Math.max(0, 1 - dt * 8);
    if (s.repair >= REPAIR_TIME) {
      s.track = 0;
      s.turretDamage = 0;
      s.repair = 0;
      s.stats.repairs++;
      event(s, 'repair', { x: s.x, y: 1, z: s.z });
    }
  } else s.repair = 0;
  // A thrown track still lets the tank limp to cover rather than stranding it.
  const target =
    input.drive *
    (input.drive < 0 ? REVERSE_SPEED : TOP_SPEED) *
    (s.track ? 0.3 : 1) *
    (s.repair > 0 ? 0 : 1);
  s.speed += (target - s.speed) * Math.min(1, dt * (input.drive ? 1.5 : 2.8));
  s.yaw = angle(s.yaw + input.steer * dt * 0.66 * (s.track ? 0.4 : 1));
  const nx = s.x + Math.sin(s.yaw) * s.speed * dt,
    nz = s.z - Math.cos(s.yaw) * s.speed * dt;
  let blocked =
    nx < -83 ||
    nx > 65 ||
    nz > 30 ||
    nz < -375 ||
    (nz < -309 && nz > -335 && Math.abs(nx) > 5.4);
  for (const c of s.cover) {
    if (c.health <= 0) continue;
    if (
      Math.abs(nx - c.x) < c.w / 2 + 1.7 &&
      Math.abs(nz - c.z) < c.d / 2 + 2.1
    ) {
      if (
        (c.kind === 'fence' || c.kind === 'wall') &&
        Math.abs(s.speed) > 1.2
      ) {
        breakCover(s, c, Math.abs(s.speed) * dt * 48, { x: nx, y: 1, z: nz });
        s.speed *= 0.98;
        if (c.health > 0) blocked = true;
      } else blocked = true;
    }
  }
  if (!blocked) {
    s.x = nx;
    s.z = nz;
    s.distance += Math.abs(s.speed) * dt;
  } else s.speed *= Math.max(0, 1 - dt * 4);
  crushProps(s);
  if (input.fire) fire(s, input.sight);
  updateEnemies(s, dt);
  for (const r of s.shells) {
    const old = { x: r.x, y: r.y, z: r.z };
    r.age += dt;
    r.x += r.vx * dt;
    // A shot aimed through the HUD should reach the sampled crosshair surface.
    const gravity = r.direct ? 0 : 9.81;
    r.y += r.vy * dt - 0.5 * gravity * dt * dt;
    r.z += r.vz * dt;
    r.vy -= gravity * dt;
    // Stop at the ground crossing within this frame, before any object beyond it.
    const ground = r.y <= 0 ? old.y / (old.y - r.y || 1) : 2;
    let nearest = ground;
    let victim: Cover | Enemy | 'player' | null = null;
    for (const c of s.cover) {
      const t = coverHit(old, r, c);
      if (t !== null && t < nearest) {
        nearest = t;
        victim = c;
      }
    }
    if (r.enemy) {
      const t = segmentBox(
        old,
        r,
        { x: s.x, y: 1.5, z: s.z },
        { x: 1.8, y: 1.5, z: 2.7 },
      );
      if (t !== null && t < nearest) {
        nearest = t;
        victim = 'player';
      }
    } else
      for (const e of s.enemies) {
        if (!e.active || e.health <= 0) continue;
        const t = segmentBox(old, r, e, ENEMY_HALF[e.kind]);
        if (t !== null && t < nearest) {
          nearest = t;
          victim = e;
        }
      }
    if (victim) {
      const at = {
        x: old.x + (r.x - old.x) * nearest,
        y: old.y + (r.y - old.y) * nearest,
        z: old.z + (r.z - old.z) * nearest,
      };
      if (victim === 'player')
        damagePlayer(
          s,
          r.damage,
          { x: old.x - r.vx, y: old.y, z: old.z - r.vz },
          r.source,
        );
      else if ('maxHealth' in victim)
        breakCover(s, victim, r.mg ? 2 : r.damage, at);
      else enemyHit(s, victim, r, at);
      r.age = 99;
    } else if (ground <= 1) {
      const at = {
        x: old.x + (r.x - old.x) * ground,
        y: 0,
        z: old.z + (r.z - old.z) * ground,
      };
      event(s, 'impact', at, r.mg ? 0.12 : 0.7, {
        surface: 'earth',
        normal: { x: 0, y: 1, z: 0 },
      });
      r.age = 99;
    }
  }
  s.shells = s.shells.filter((r) => r.age < 5);
  const demo = s.enemies.find((e) => e.kind === 'demolition')!;
  if (demo.health <= 0 && s.phase === 'advance') {
    s.phase = 'secure';
    s.score += Math.round(s.demolition) * 2;
    event(s, 'secure', demo, 1);
  }
  // The first gun crew can call ahead. Once warned the engineers keep working.
  if (
    s.z < -100 ||
    demo.alerted ||
    s.enemies.some((e) => e.kind === 'gun' && e.alerted && !e.reserve)
  )
    s.wiring = true;
  if (s.wiring && demo.health > 0) {
    s.demolition = Math.max(0, s.demolition - dt);
    if (!s.demolition) {
      s.status = 'lost';
      s.reason = 'The engineers demolished the bridge.';
      event(s, 'destroy', { x: 0, y: 0, z: -320 }, 4, { surface: 'masonry' });
    }
  }
  const nearBridge = Math.hypot(s.x - BRIDGE.x, s.z - BRIDGE.z) < 23;
  if (s.phase === 'secure' && nearBridge) {
    s.phase = 'hold';
    for (const e of s.enemies) if (e.reserve && e.wave <= 1) e.active = true;
    event(s, 'wave', { x: BRIDGE.x, y: 1, z: BRIDGE.z - 40 }, 1);
  }
  if (s.phase === 'hold' && nearBridge) {
    const before = s.hold;
    s.hold = Math.min(HOLD_TIME, s.hold + dt);
    if (before < COUNTERATTACK_AT && s.hold >= COUNTERATTACK_AT) {
      for (const e of s.enemies) if (e.reserve && e.wave === 2) e.active = true;
      event(s, 'wave', { x: BRIDGE.x, y: 1, z: BRIDGE.z - 65 }, 2);
    }
    if (
      s.hold >= HOLD_TIME &&
      !s.enemies.some(
        (e) => e.active && e.health > 0 && Math.hypot(e.x, e.z + 320) < 65,
      )
    ) {
      s.status = 'won';
      s.score += Math.round(s.health) * 10;
      event(s, 'win', { x: s.x, y: 2, z: s.z });
    }
  }
  if (
    !s.supplied &&
    Math.hypot(s.x - SUPPLY.x, s.z - SUPPLY.z) < 7 &&
    Math.abs(s.speed) < 1
  ) {
    s.health = Math.min(100, s.health + 35);
    s.supplied = true;
    event(s, 'repair', { x: s.x, y: 1, z: s.z }, 2);
  }
  s.health = clamp(s.health, 0, 100);
  if (!s.health) {
    s.status = 'lost';
    s.reason = 'Your Sherman was knocked out.';
  }
}
export function stepTank(
  s: TankState,
  seconds: number,
  input = emptyTankInput(),
) {
  s.events = [];
  if (s.status !== 'playing') return;
  let remaining = clamp(seconds, 0, 0.15);
  while (remaining > 1e-8 && s.status === 'playing') {
    const dt = Math.min(1 / 60, remaining);
    remaining -= dt;
    step(s, dt, input);
  }
}
export function objective(s: TankState) {
  return s.phase === 'advance'
    ? 'Destroy the demolition post by the bridge'
    : s.phase === 'secure'
      ? 'Move into the bridge square'
      : s.hold < HOLD_TIME
        ? `Hold the bridge · ${Math.ceil(HOLD_TIME - s.hold)}s`
        : 'Clear the remaining bridge defenders';
}
/** Where the in-view objective cue should point right now. */
export function objectivePoint(s: TankState): Point {
  if (s.phase === 'advance') {
    const post = s.enemies.find((e) => e.kind === 'demolition')!;
    return { x: post.x, y: post.y, z: post.z };
  }
  if (s.phase === 'hold') {
    // Once inside the square the cue leads to whoever still contests the bridge.
    let best: Enemy | null = null,
      nearest = Infinity;
    for (const e of s.enemies) {
      if (!e.active || e.health <= 0) continue;
      const d = Math.hypot(e.x - s.x, e.z - s.z);
      if (d < nearest) {
        nearest = d;
        best = e;
      }
    }
    if (best && Math.hypot(s.x - BRIDGE.x, s.z - BRIDGE.z) < 23)
      return { x: best.x, y: best.y, z: best.z };
  }
  return { x: BRIDGE.x, y: 1, z: BRIDGE.z };
}
export const bearingTo = (s: TankState, p: { x: number; z: number }) =>
  Math.atan2(p.x - s.x, -(p.z - s.z));
/** Signed angle from where the gunner is looking to a world point (right is positive). */
export const relativeBearing = (s: TankState, p: { x: number; z: number }) =>
  angle(bearingTo(s, p) - s.turret);
export type Debrief = {
  score: number;
  accuracy: number;
  medal: string;
  time: number;
};
/** End-of-mission tally: the score rewards speed, marksmanship and a surviving tank. */
export function debrief(s: TankState): Debrief {
  const accuracy = s.stats.shots ? s.stats.hits / s.stats.shots : 0;
  const won = s.status === 'won';
  const score = Math.round(
    s.score + (won ? accuracy * 500 + Math.max(0, 360 - s.time) * 4 : 0),
  );
  const medal = !won
    ? ''
    : score >= 5200 && s.health >= 50
      ? 'Distinguished Service Cross'
      : score >= 4300
        ? 'Silver Star'
        : score >= 3400
          ? 'Bronze Star'
          : 'Combat Infantryman Badge';
  return { score, accuracy, medal, time: s.time };
}
