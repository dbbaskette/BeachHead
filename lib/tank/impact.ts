export const COLLAPSE_SECONDS = 2.9;
/** Failure travels away from the struck bay. Lower walls buckle at the
 * footings while the upper courses and roof fall and twist independently. */
export function collapsePose(
  seconds: number,
  part: number,
  height: number,
  seed: number,
  distance = 0,
) {
  const upper = part >= 18;
  const face = upper ? (part - 18) % 4 : part % 6;
  const roof = face >= 4;
  const side = face % 2 ? 1 : -1;
  const variation = Math.sin(2.4 * part + seed * 3.7);
  const delay =
    Math.min(0.54, distance * 0.022) +
    (roof
      ? 0.12 + (face - 4) * 0.16
      : upper
        ? 0.16 + 0.09 * variation
        : 0.22 + ((part + seed) % 4) * 0.11);
  const t = Math.max(0, seconds - delay);
  const drop = roof ? height - 0.7 : upper ? height / 2 : 0.7;
  const fall = Math.min(drop, 4.905 * t * t);
  const angle = Math.min(
    1.32 + 0.24 * variation,
    t * t * (upper ? 1.55 : 1.95),
  );
  const roll = roof ? -side * t * (0.24 + 0.13 * variation) : 0;
  const slide = Math.min(t * t, 1.6) * (upper ? 1.55 : roof ? 0.95 : 0.16);
  // Sink each section into the rubble separately as its dust plume rolls out.
  const settle = Math.max(0, t - (roof ? Math.sqrt(drop / 4.905) : 0.87));
  return {
    y: -fall,
    sink: settle * settle * 21,
    dx: slide * (face === 2 || face === 3 ? variation : -side),
    dz: slide * (face === 2 || face === 3 ? -side : variation),
    yaw: angle * 0.18 * variation,
    x: roof ? roll : face < 2 ? angle * 0.12 * variation : -side * angle,
    z: roof ? roll : face < 2 ? side * angle : angle * 0.12 * variation,
    visible: settle < 0.62,
  };
}
export type Fragment = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
};
/** Ballistic fragments lose vertical energy and skid to a stop on first contact. */
export function stepFragment(p: Fragment, dt: number, floor = 0.08) {
  p.vy -= 9.81 * dt;
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  p.z += p.vz * dt;
  if (p.y < floor) {
    p.y = floor;
    p.vy = Math.abs(p.vy) > 0.8 ? -p.vy * 0.22 : 0;
    const friction = Math.exp(-dt * 14);
    p.vx *= friction;
    p.vz *= friction;
  }
}
