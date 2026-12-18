import { COVER_ROWS, LANES } from './types';
import { FOXHOLES } from './foxholes';

export type BeachObstacle = {
  x: number;
  z: number;
  halfX: number;
  halfZ: number;
  yaw?: number;
  width?: number;
  kind: 'steel' | 'cover' | 'wire';
};
export type RoutePoint = {
  x: number;
  z: number;
  cover?: boolean;
  foxhole?: number;
};
// Rendering and routing share these footprints; padding includes a soldier's body.
export const BEACH_OBSTACLES: BeachObstacle[] = [
  ...Array.from({ length: 20 }, (_, i) => ({
    x: [
      -49, -39, -31, -22, -4, 5, 17, 26, 32, 46, -46, -34, -27, -19, -5, 3, 16,
      28, 39, 49,
    ][i],
    z: [
      -104, -100, -107, -105, -110, -101, -101, -109, -102, -104, -119, -121,
      -122, -120, -123, -121, -121, -122, -120, -125,
    ][i],
    halfX: 2.2,
    halfZ: 2.2,
    kind: 'steel' as const,
  })),
  ...[-54, -27, -9, 9, 27, 54].map((x, i) => ({
    x,
    z: -70.5 + [4, -1, 0, 1, -3, 2][i],
    halfX: 4,
    halfZ: 3.5,
    kind: 'wire' as const,
  })),
  ...COVER_ROWS.flatMap((depth, row) =>
    LANES.map((center, lane) => {
      const i = row * LANES.length + lane;
      const z = depth + [-4, 2, -3, 0, 6, 4, -2, 3, -4, 1][i];
      const x = center + [-1, 1, -1, 0, 2, 2, -1, 0, 1, -2][i];
      const width = [7, 5, 6.5, 8, 7, 5.5, 8, 6, 7, 5][i];
      const yaw = [
        0.32, -0.21, 0.13, -0.09, -0.4, 0.1, 0.19, -0.28, 0.17, -0.35,
      ][i];
      const c = Math.cos(yaw),
        s = Math.abs(Math.sin(yaw));
      return {
        x,
        z,
        yaw,
        width,
        halfX: (c * width) / 2 + s * 0.75,
        halfZ: (s * width) / 2 + c * 0.75,
        kind: 'cover' as const,
      };
    }),
  ),
];
export const BARRIERS = BEACH_OBSTACLES.filter((o) => o.kind === 'cover');
const CLEARANCE = 0.7;

export function clearSegment(a: RoutePoint, b: RoutePoint): boolean {
  return BEACH_OBSTACLES.every((o) => {
    let enter = 0,
      leave = 1;
    for (const [start, delta, low, high] of [
      [a.x, b.x - a.x, o.x - o.halfX - CLEARANCE, o.x + o.halfX + CLEARANCE],
      [a.z, b.z - a.z, o.z - o.halfZ - CLEARANCE, o.z + o.halfZ + CLEARANCE],
    ]) {
      if (Math.abs(delta) < 1e-9) {
        if (start <= low || start >= high) return true;
      } else {
        const t1 = (low - start) / delta,
          t2 = (high - start) / delta;
        enter = Math.max(enter, Math.min(t1, t2));
        leave = Math.min(leave, Math.max(t1, t2));
      }
    }
    return enter >= leave;
  });
}
const corners = BEACH_OBSTACLES.flatMap((o) =>
  [-1, 1].flatMap((sx) =>
    [-1, 1].map((sz) => ({
      x: o.x + sx * (o.halfX + CLEARANCE + 0.08),
      z: o.z + sz * (o.halfZ + CLEARANCE + 0.08),
    })),
  ),
);
let edges: number[][] | undefined;
function path(a: RoutePoint, b: RoutePoint): RoutePoint[] {
  edges ??= corners.map((p, i) =>
    corners.map((q, j) =>
      i !== j && clearSegment(p, q)
        ? Math.hypot(p.x - q.x, p.z - q.z)
        : Infinity,
    ),
  );
  const points = [...corners, a, b],
    start = points.length - 2,
    end = start + 1;
  const distances = points.map(() => Infinity),
    previous = points.map(() => -1),
    visited = new Set<number>();
  distances[start] = 0;
  while (!visited.has(end)) {
    let current = -1;
    for (let i = 0; i < points.length; i++)
      if (!visited.has(i) && (current < 0 || distances[i] < distances[current]))
        current = i;
    if (current < 0 || !Number.isFinite(distances[current]))
      throw new Error('Beach route is blocked');
    visited.add(current);
    for (let i = 0; i < points.length; i++) {
      if (visited.has(i)) continue;
      const cost =
        current < start && i < start
          ? edges[current][i]
          : clearSegment(points[current], points[i])
            ? Math.hypot(
                points[current].x - points[i].x,
                points[current].z - points[i].z,
              )
            : Infinity;
      if (distances[current] + cost < distances[i]) {
        distances[i] = distances[current] + cost;
        previous[i] = current;
      }
    }
  }
  const result: RoutePoint[] = [];
  for (let i = end; i !== start; i = previous[i]) result.unshift(points[i]);
  return result;
}
const routes = new Map<string, RoutePoint[]>();
export function infantryRoute(
  lane: number,
  offset: number,
  useFoxhole = false,
): RoutePoint[] {
  const key = `${lane}:${offset}:${useFoxhole}`;
  let route = routes.get(key);
  if (!route) {
    let from: RoutePoint = { x: LANES[lane] + offset, z: -132 };
    route = [];
    for (const z of COVER_ROWS) {
      if (useFoxhole && z === COVER_ROWS[1]) {
        const hole = FOXHOLES[lane];
        const refuge = {
          x: hole.x + offset * 0.25,
          z: hole.z,
          foxhole: hole.id,
        };
        route.push(...path(from, refuge));
        from = refuge;
      }
      const wall = BARRIERS[COVER_ROWS.indexOf(z) * LANES.length + lane];
      const to = {
        x: wall.x + offset,
        z: wall.z - Math.max(2.1, wall.halfZ + 0.8),
        cover: true,
      };
      route.push(...path(from, to));
      from = to;
    }
    route.push(...path(from, { x: offset * 0.5, z: -12 }));
    routes.set(key, route);
  }
  return route;
}
