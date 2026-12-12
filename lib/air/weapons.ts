import type { Aircraft, AirBattle, AirTarget, Projectile, Vec3 } from './types';
import { GUNS, RACKS, hardpoint, rotate, mix } from './flight';
import { targetFuture, terrainHeight } from './targets';
export const GRAVITY = 9.81;
export const CONVERGENCE = { x: 0, y: -155, z: -500 };
export const MUZZLE_SPEED = 640;
/** Bomb damage reaches zero here; inside LOCK_RADIUS a landing craft is certain to sink. */
export const BLAST_RADIUS = 54;
export const LOCK_RADIUS = 34;
/**
 * Both guns converge on the pointed aim when there is one, otherwise on the
 * fixed boresight. `spread` (radians) scatters a burst deterministically.
 */
export function gunSolutions(f: Aircraft, aim?: Vec3 | null, spread = 0) {
  const converge = aim ?? hardpoint(f, CONVERGENCE);
  return GUNS.map((local, i) => {
    const origin = hardpoint(f, local),
      d = {
        x: converge.x - origin.x,
        y: converge.y - origin.y,
        z: converge.z - origin.z,
      };
    const l = Math.hypot(d.x, d.y, d.z) || 1;
    // The aircraft's own motion is already in a pointed aim, so only the boresight inherits it.
    const carry = aim ? 0 : 1;
    const sx = spread * (i === 0 ? 1 : -0.7),
      sy = spread * (i === 0 ? -0.6 : 0.9);
    return {
      origin,
      velocity: {
        x: (d.x / l + sx * (d.z / l)) * MUZZLE_SPEED + f.velocity.x * carry,
        y: (d.y / l + sy) * MUZZLE_SPEED + f.velocity.y * carry,
        z: (d.z / l - sx * (d.x / l)) * MUZZLE_SPEED + f.velocity.z * carry,
      },
    };
  });
}
/** The live target a bomb released now would catch, nearest the impact first. */
export function bombLock(targets: AirTarget[], impact: Vec3, seconds = 0) {
  let best = LOCK_RADIUS,
    found: AirTarget | null = null;
  for (const t of targets) {
    if (!t.active || t.health <= 0) continue;
    const at = targetFuture(t, seconds);
    const gap = Math.hypot(
      Math.max(0, Math.abs(at.x - impact.x) - t.half.x),
      Math.max(0, Math.abs(at.z - impact.z) - t.half.z),
    );
    if (gap < best) {
      best = gap;
      found = t;
    }
  }
  return found;
}
/** Bombs can be thrown at the sight while it is inside this box ahead of the aircraft. */
export const TOSS_NEAR = 80;
export const TOSS_FAR = 560;
export const TOSS_SIDE = 150;
/**
 * Where a bomb released now is thrown: the pointed sight, held inside the toss
 * envelope, or a locked target's position when the bomb arrives. Null without a sight.
 */
export function bombAim(b: AirBattle): Vec3 | null {
  const f = b.aircraft;
  if (!f.aim) return null;
  const dir = b.pass === 1 ? -1 : 1,
    fall = (y: number) =>
      Math.sqrt((2 * Math.max(4, f.position.y - y)) / GRAVITY);
  let point = f.aim;
  const locked =
    f.locked === null ? null : b.targets.find((t) => t.id === f.locked);
  if (locked) {
    const top = locked.position.y + locked.half.y,
      at = targetFuture(locked, fall(top));
    point = { x: at.x, y: at.y + locked.half.y, z: at.z };
  }
  const ahead = (f.position.z - point.z) * dir,
    side = (point.x - f.position.x) * dir;
  if (ahead >= TOSS_NEAR && ahead <= TOSS_FAR && Math.abs(side) <= TOSS_SIDE)
    return point;
  const x =
      f.position.x + Math.max(-TOSS_SIDE, Math.min(TOSS_SIDE, side)) * dir,
    z = f.position.z - Math.max(TOSS_NEAR, Math.min(TOSS_FAR, ahead)) * dir;
  return { x, y: terrainHeight(x, z), z };
}
/** A release that inherits the aircraft's motion, or one thrown to land on `toward`. */
export function bombSolution(f: Aircraft, rack: number, toward?: Vec3 | null) {
  const origin = hardpoint(f, RACKS[rack % 2]);
  if (!toward) return { origin, velocity: { ...f.velocity } };
  const seconds = Math.sqrt((2 * Math.max(4, origin.y - toward.y)) / GRAVITY);
  return {
    origin,
    velocity: {
      x: (toward.x - origin.x) / seconds,
      y: 0,
      z: (toward.z - origin.z) / seconds,
    },
  };
}
export function projectilePoint(
  p: Pick<Projectile, 'origin' | 'velocity'>,
  age: number,
): Vec3 {
  return {
    x: p.origin.x + p.velocity.x * age,
    y: p.origin.y + p.velocity.y * age - 0.5 * GRAVITY * age * age,
    z: p.origin.z + p.velocity.z * age,
  };
}
function boxHit(a: Vec3, b: Vec3, t: AirTarget, start: Vec3, end: Vec3) {
  let low = 0,
    high = 1;
  for (const key of ['x', 'y', 'z'] as const) {
    const offset = key === 'y' ? t.half.y : 0;
    const from = a[key] - start[key] - offset,
      delta = b[key] - end[key] - offset - from;
    if (Math.abs(delta) < 1e-9) {
      if (Math.abs(from) > t.half[key]) return null;
      continue;
    }
    const u = (-t.half[key] - from) / delta,
      v = (t.half[key] - from) / delta;
    low = Math.max(low, Math.min(u, v));
    high = Math.min(high, Math.max(u, v));
    if (low > high) return null;
  }
  return low;
}
export type SurfaceHit = {
  position: Vec3;
  target?: AirTarget;
  water: boolean;
  fraction: number;
};
/** Earliest swept intersection, including target motion over the segment. */
export function firstSurface(
  a: Vec3,
  b: Vec3,
  targets: AirTarget[],
  future = 0,
  dt = 0,
): SurfaceHit | null {
  let best = 2,
    target: AirTarget | undefined;
  for (const t of targets) {
    if (
      !t.active ||
      (t.health <= 0 && ['craft', 'carrier', 'command'].includes(t.kind))
    )
      continue;
    const start = targetFuture(t, Math.max(0, future - dt)),
      end = targetFuture(t, future);
    const hit = boxHit(a, b, t, start, end);
    if (hit !== null && hit < best) {
      best = hit;
      target = t;
    }
  }
  const at = (t: number) => ({
    x: mix(a.x, b.x, t),
    y: mix(a.y, b.y, t),
    z: mix(a.z, b.z, t),
  });
  const above = (t: number) => {
    const p = at(t);
    return p.y - terrainHeight(p.x, p.z);
  };
  let previous = 0;
  for (let i = 0; i <= 8; i++) {
    const f = i / 8;
    if (above(f) <= 0) {
      let lo = previous,
        hi = f;
      for (let j = 0; j < 12; j++) {
        const mid = (lo + hi) / 2;
        if (above(mid) > 0) lo = mid;
        else hi = mid;
      }
      if (hi < best) {
        best = hi;
        target = undefined;
      }
      break;
    }
    previous = f;
  }
  if (best > 1) return null;
  const position = at(best);
  return {
    position,
    target,
    water: !target && terrainHeight(position.x, position.z) === 0,
    fraction: best,
  };
}
export function predictImpact(
  solution: Pick<Projectile, 'origin' | 'velocity'>,
  targets: AirTarget[],
  max = 12,
) {
  let a = solution.origin;
  for (let age = 1 / 30; age <= max; age += 1 / 30) {
    const b = projectilePoint(solution, age),
      hit = firstSurface(a, b, targets, age, 1 / 30);
    if (hit) return { ...hit, seconds: age - (1 - hit.fraction) / 30 };
    a = b;
  }
  return null;
}
export function gunAim(f: Aircraft) {
  const dir = rotate(CONVERGENCE, f);
  return {
    x: f.position.x + dir.x,
    y: f.position.y + dir.y,
    z: f.position.z + dir.z,
  };
}
export function releaseBomb(b: AirBattle) {
  if (
    b.status !== 'playing' ||
    b.phase !== 'attack' ||
    b.bombs <= 0 ||
    b.bombCooldown > 0
  )
    return null;
  const rack = b.released % 2,
    solution = bombSolution(b.aircraft, rack, bombAim(b));
  const p: Projectile = {
    ...solution,
    position: { ...solution.origin },
    id: ++b.serial,
    kind: 'bomb',
    age: 0,
    life: 12,
    rack,
  };
  b.projectiles.push(p);
  b.bombs--;
  b.released++;
  b.bombCooldown = 0.55;
  return p;
}
