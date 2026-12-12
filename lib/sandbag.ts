import { surfaceTexture } from './surface-texture';
import * as THREE from 'three';

/** Filled canvas, long axis X. Flatten the resting faces and gather the ends. */
export function sandbagGeometry(length: number, height: number, depth: number) {
  const geo = new THREE.SphereGeometry(1, 12, 8).rotateZ(Math.PI / 2);
  const pos = geo.attributes.position;
  const square = (v: number) => Math.sign(v) * Math.abs(v) ** 0.63;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i);
    const pinch = 1 - 0.42 * Math.abs(x) ** 6;
    const crease = Math.sin(17 * x + z * 4) * 0.055;
    pos.setXYZ(
      i,
      (square(x) * length) / 2,
      ((square(y) * (pinch + crease) - 0.045 * x * x) * height) / 2,
      (square(z) * (1 - crease + 0.06 * (1 - Math.abs(y))) * depth) / 2,
    );
  }
  geo.computeVertexNormals();
  return geo;
}

/** Stained burlap with welts running down both sides of the sack. */
export function burlapMaps() {
  const size = 128;
  const color = new Uint8ClampedArray(size * size * 4);
  const bump = new Uint8ClampedArray(color.length);
  let seed = 7717;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const weave = (x + y) % 2 ? 18 : -18;
      const grain = ((seed >>> 24) - 128) * 0.23;
      const fold = Math.sin((x * Math.PI) / 8 + Math.sin(y * 0.18)) * 12;
      const seam = Math.abs((x % 64) - 32) <= 2;
      const stitch = seam && x % 64 === 32 && y % 7 < 4;
      const light =
        196 +
        weave +
        grain +
        fold +
        (stitch ? 42 : seam ? -62 : 0) -
        42 * Math.abs(y / 64 - 1) ** 3;
      const relief = 128 + weave * 2 + grain + fold + (seam ? 48 : 0);
      const offset = (y * size + x) * 4;
      color.set([light, light * 0.94, light * 0.78, 255], offset);
      bump.set([relief, relief, relief, 255], offset);
    }
  }
  return {
    bagMap: surfaceTexture(new Uint8Array(color.buffer), size, true),
    bagBump: surfaceTexture(new Uint8Array(bump.buffer), size),
  };
}
