import type { Aircraft, AirBattle, AirInput, Vec3 } from './types';
import { terrainHeight } from './targets';
export const SPEED = 65;
export const CORRIDOR = 220;
export const MIN_ALTITUDE = 34;
export const MAX_ALTITUDE = 140;
// Extend only the first run so the other passes and turn positions stay put.
export const APPROACH_SECONDS = 4;
export const passSeconds = (pass: number) => (pass === 0 ? 44 : 40);
const START_Z = (APPROACH_SECONDS + passSeconds(0)) * SPEED - 1300;
export const CRUISE_ALTITUDE = 72;
export const BOMBS_PER_PASS = 4;
/** A pointed aim slides the aircraft only this far off the route, by this share of the aim. */
export const SLIDE = 60;
export const SLIDE_SHARE = 0.3;
/** Pointed aim is held inside a forward cone so the guns stay believable. */
export const AIM_NEAR = 110;
export const AIM_FAR = 720;
/** How many times the snap radius a held lock survives. */
export const LOCK_HOLD = 2.4;
export const CENTERS = [-170, 130, -190];
export const GUNS: readonly Vec3[] = [
  { x: -5.2, y: -0.15, z: -1.4 },
  { x: 5.2, y: -0.15, z: -1.4 },
];
export const RACKS: readonly Vec3[] = [
  { x: -3.8, y: -1.35, z: 0.4 },
  { x: 3.8, y: -1.35, z: 0.4 },
];
export const clamp = (n: number, a: number, b: number) =>
  Math.min(b, Math.max(a, Number.isFinite(n) ? n : 0));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const distance = (a: Vec3, b: Vec3) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export function rotate(
  v: Vec3,
  f: Pick<Aircraft, 'heading' | 'pitch' | 'bank'>,
): Vec3 {
  const c = Math.cos(f.bank),
    s = Math.sin(f.bank),
    x = v.x * c - v.y * s,
    y = v.x * s + v.y * c;
  const p = Math.cos(f.pitch),
    q = Math.sin(f.pitch),
    yy = y * p - v.z * q,
    z = y * q + v.z * p;
  return {
    x: x * Math.cos(f.heading) - z * Math.sin(f.heading),
    y: yy,
    z: x * Math.sin(f.heading) + z * Math.cos(f.heading),
  };
}
export function hardpoint(f: Aircraft, local: Vec3): Vec3 {
  const r = rotate(local, f);
  return {
    x: r.x + f.position.x,
    y: r.y + f.position.y,
    z: r.z + f.position.z,
  };
}
export function createAircraft(): Aircraft {
  return {
    position: { x: CENTERS[0], y: CRUISE_ALTITUDE, z: START_Z },
    velocity: { x: 0, y: 0, z: -SPEED },
    heading: 0,
    pitch: 0,
    bank: 0,
    offset: 0,
    desiredOffset: 0,
    desiredAltitude: CRUISE_ALTITUDE,
    lateralSpeed: 0,
    aim: null,
    locked: null,
  };
}
export function steerRelative(
  b: AirBattle,
  dx: number,
  dy: number,
  precision = false,
) {
  if (b.status !== 'playing' || !['approach', 'attack'].includes(b.phase))
    return;
  const gain = precision ? 0.3 : 1;
  b.aircraft.desiredOffset = clamp(
    b.aircraft.desiredOffset + clamp(dx, -150, 150) * 0.8 * gain,
    -CORRIDOR,
    CORRIDOR,
  );
  b.aircraft.desiredAltitude = clamp(
    b.aircraft.desiredAltitude - clamp(dy, -150, 150) * 0.3 * gain,
    MIN_ALTITUDE,
    MAX_ALTITUDE,
  );
}
export function settleFlight(b: AirBattle) {
  b.aircraft.desiredOffset = b.aircraft.offset;
  b.aircraft.desiredAltitude = b.aircraft.position.y;
}
export function fly(b: AirBattle, input: AirInput, dt: number) {
  const f = b.aircraft,
    route = b.pass === 1 ? Math.PI : 0;
  if (b.phase === 'turn') {
    const t = clamp(b.phaseTime / 6, 0, 1),
      ease = t * t * (3 - 2 * t),
      next = b.pass + 1;
    const z = next === 1 ? -1300 : 1300;
    f.position = {
      x: mix(b.turnFrom.x, CENTERS[next], ease),
      y: mix(b.turnFrom.y, CRUISE_ALTITUDE, ease),
      z: z + (next === 1 ? -1 : 1) * Math.sin(Math.PI * t) * 180,
    };
    f.heading = b.turnHeading + Math.PI * ease;
    f.bank = -Math.sin(Math.PI * t) * 0.5;
    f.pitch = 0;
    f.velocity = { x: 0, y: 0, z: 0 };
    f.aim = null;
    f.locked = null;
    return;
  }
  const pointed = b.phase !== 'exit' ? resolveAim(b, input.aim) : null;
  if (!pointed) {
    f.aim = null;
    f.locked = null;
  }
  if (b.phase !== 'exit') {
    // A pointed aim steers the aircraft toward it; the stick remains a direct nudge.
    // The aircraft leans toward the sight rather than chasing it, so the view holds steady
    // and a target stays under the cursor that picked it.
    if (pointed)
      f.desiredOffset = clamp(
        (pointed.x - CENTERS[b.pass]) * Math.cos(route) * SLIDE_SHARE,
        -SLIDE,
        SLIDE,
      );
    f.desiredOffset = clamp(
      f.desiredOffset + clamp(input.x, -1, 1) * 65 * dt,
      -CORRIDOR,
      CORRIDOR,
    );
    f.desiredAltitude = clamp(
      f.desiredAltitude + clamp(input.y, -1, 1) * 24 * dt,
      MIN_ALTITUDE,
      MAX_ALTITUDE,
    );
  }
  const desired = pointed
    ? clamp((f.desiredOffset - f.offset) * 1.5, -52, 52)
    : clamp((f.desiredOffset - f.offset) * 2.4, -45, 45);
  f.lateralSpeed = mix(f.lateralSpeed, desired, 1 - Math.exp(-dt * 5));
  const vy = clamp((f.desiredAltitude - f.position.y) * 2, -20, 20);
  f.offset = clamp(f.offset + f.lateralSpeed * dt, -CORRIDOR, CORRIDOR);
  f.position.x = CENTERS[b.pass] + Math.cos(route) * f.offset;
  f.position.y = clamp(f.position.y + vy * dt, MIN_ALTITUDE, MAX_ALTITUDE);
  f.position.z -= Math.cos(route) * SPEED * dt;
  f.velocity = {
    x: Math.cos(route) * f.lateralSpeed,
    y: vy,
    z: -Math.cos(route) * SPEED,
  };
  f.heading = route + Math.atan2(f.lateralSpeed, SPEED) * 0.55;
  f.pitch = mix(f.pitch, Math.atan2(vy, SPEED), 1 - Math.exp(-dt * 4));
  f.bank = mix(f.bank, -f.lateralSpeed / 90, 1 - Math.exp(-dt * 5));
}

/** Clamp a pointed aim to the forward cone and snap it to a nearby live target. */
export function resolveAim(b: AirBattle, aim: AirInput['aim']) {
  const f = b.aircraft;
  if (
    !aim ||
    !Number.isFinite(aim.x) ||
    !Number.isFinite(aim.z) ||
    b.phase === 'turn'
  )
    return null;
  const dir = b.pass === 1 ? -1 : 1;
  const ahead = clamp((f.position.z - aim.z) * dir, AIM_NEAR, AIM_FAR);
  const reach = ahead * 0.62 + 24;
  const lateral = clamp((aim.x - f.position.x) * dir, -reach, reach);
  const point = {
    x: f.position.x + lateral * dir,
    y: 0,
    z: f.position.z - ahead * dir,
  };
  point.y = terrainHeight(point.x, point.z);
  const assist = clamp(aim.assist ?? 14, 0, 60);
  let best = assist,
    locked: AirBattle['targets'][number] | null = null;
  if (assist > 0)
    for (const t of b.targets) {
      if (!t.active || t.health <= 0) continue;
      if ((f.position.z - t.position.z) * dir < AIM_NEAR) continue;
      // A lock is sticky: the sight has to move well clear before it lets go.
      const gap =
        Math.hypot(
          Math.max(0, Math.abs(t.position.x - point.x) - t.half.x),
          Math.max(0, Math.abs(t.position.z - point.z) - t.half.z),
        ) / (t.id === f.locked ? LOCK_HOLD : 1);
      if (gap < best) {
        best = gap;
        locked = t;
      }
    }
  if (locked) {
    // Lead the deck by the bullet's short flight so a held burst stays on a moving craft.
    const flight =
      Math.hypot(
        locked.position.x - f.position.x,
        locked.position.z - f.position.z,
      ) / 640;
    f.aim = {
      x: locked.position.x + locked.velocity.x * flight,
      y: locked.position.y + locked.half.y,
      z: locked.position.z + locked.velocity.z * flight,
    };
    f.locked = locked.id;
  } else {
    f.aim = point;
    f.locked = null;
  }
  return point;
}
