import { MathUtils, Vector3, type Camera, type Ray } from 'three';
import { AIM_BOUNDS } from './types';

export const AIM_PLANE_HEIGHT = 1;

/** Keep the requested bearing when a swipe reaches the near or far edge of the beach. */
export function boundBeachSwipe(
  { origin, direction }: Ray,
  camera: Camera,
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
) {
  const groundDistance =
    direction.y < 0 ? (AIM_PLANE_HEIGHT - origin.y) / direction.y : Infinity;
  let distance = groundDistance;
  if (direction.z < 0) {
    distance = MathUtils.clamp(
      groundDistance,
      (AIM_BOUNDS.maxZ - origin.z) / direction.z,
      (AIM_BOUNDS.minZ - origin.z) / direction.z,
    );
  } else if (!Number.isFinite(distance)) {
    distance = 0;
  }
  const x = MathUtils.clamp(
    origin.x + direction.x * distance,
    AIM_BOUNDS.minX,
    AIM_BOUNDS.maxX,
  );
  const z = MathUtils.clamp(
    origin.z + direction.z * distance,
    AIM_BOUNDS.minZ,
    AIM_BOUNDS.maxZ,
  );
  const p = new Vector3(x, AIM_PLANE_HEIGHT, z).project(camera);
  return {
    x,
    z,
    cursor: {
      x: rect.left + ((p.x + 1) * rect.width) / 2,
      y: rect.top + ((1 - p.y) * rect.height) / 2,
    },
  };
}
