import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PerspectiveCamera, Raycaster, Vector2, Vector3 } from 'three';
import { BeachPhoneSight } from './phone-sight';
import { AIM_BOUNDS } from './types';

for (const [width, height] of [
  [320, 568],
  [390, 844],
  [844, 390],
  [667, 300],
]) {
  void test(`phone beach sight at ${width}×${height} keeps the shoreline readable and reachable`, () => {
    const sight = new BeachPhoneSight();
    sight.resize(width, height);
    const camera = new PerspectiveCamera();
    for (const zoom of [false, true]) {
      sight.configure(camera, zoom);
      for (const x of [AIM_BOUNDS.minX, 0, AIM_BOUNDS.maxX]) {
        for (const z of [AIM_BOUNDS.minZ, -140, AIM_BOUNDS.maxZ]) {
          const target = new Vector3(x, 1, z);
          const reference = target.clone().project(sight.reference);
          sight.followSwipe(
            camera,
            ((1 + reference.x) * width) / 2,
            ((1 - reference.y) * height) / 2,
          );
          camera.updateMatrixWorld();
          const ray = new Raycaster();
          ray.setFromCamera(new Vector2(), camera);
          assert.ok(
            ray.ray.distanceToPoint(target) < 1e-8,
            'crosshair follows the swipe even beyond the initial frame',
          );
          if (z === -140) {
            const head = new Vector3(x, 2.7, z).project(camera);
            assert.ok(
              (head.y * height) / 2 >= (zoom ? 17 : 8.5),
              'standing figure height at the landing ramps',
            );
          }
        }
      }
    }
  });
}
