import {
  LANES,
  WAVE_COUNTS,
  type LandingCraft,
  type PillboxBattle,
  type PillboxEvent,
} from './types';
import { beachHeight } from './terrain';
export const BERTH_Z = -140;
export const RAMP_END_Z = -132;
export const RAMP_LENGTH = Math.hypot(
  RAMP_END_Z - (BERTH_Z + 6),
  0.72 - beachHeight(0, RAMP_END_Z),
);
export const RAMP_ANGLE = Math.atan2(
  RAMP_END_Z - (BERTH_Z + 6),
  beachHeight(0, RAMP_END_Z) - 0.72,
);
export function nextInfantryId(wave: number, spawned: number) {
  return (
    WAVE_COUNTS.slice(0, wave - 1).reduce((sum, n) => sum + n, 0) + spawned + 1
  );
}
export function infantryLane(id: number, wave: number) {
  return (id * 2 + wave) % LANES.length;
}
export function createLandingCraft(wave: number): LandingCraft[] {
  return LANES.map((x, lane) => {
    const capacity = Array.from({ length: WAVE_COUNTS[wave - 1] }, (_, i) =>
      infantryLane(nextInfantryId(wave, i), wave),
    ).filter((l) => l === lane).length;
    const z = [-187, -171, -195, -162, -180][lane];
    const berth = BERTH_Z + [-1.6, 0, 1.25, 0, -0.8][lane];
    const heading = [0.105, -0.08, 0, 0.07, -0.145][lane];
    return {
      id: wave * 10 + lane,
      lane,
      x: x - Math.tan(heading) * (berth - z + 6),
      z,
      berth,
      heading,
      unloadIn: 0,
      wake: 1,
      capacity,
      passengers: capacity,
      ramp: 0,
      phase: 'approach',
      rampHealth: 8,
      jamTimer: 0,
      gunnerHealth: 2,
      attackTimer: 1.7 + lane * 0.22,
    };
  });
}
export function updateLandingCraft(
  battle: PillboxBattle,
  dt: number,
  events?: PillboxEvent[],
) {
  for (const craft of battle.landingCraft) {
    const moving =
      craft.phase === 'approach' ||
      (craft.phase === 'withdrawing' && craft.ramp === 0);
    craft.wake += ((moving ? 1 : 0) - craft.wake) * (1 - Math.exp(-dt * 1.35));
    if (craft.jamTimer > 0) {
      craft.jamTimer = Math.max(0, craft.jamTimer - dt);
      if (craft.phase === 'lowering' || craft.phase === 'unloading') continue;
    }
    if (craft.phase === 'approach') {
      const speed = Math.min(
        8 + (craft.lane % 3) * 0.8,
        3.5 + (craft.berth - craft.z) * 0.7,
      );
      craft.z = Math.min(craft.berth, craft.z + dt * speed);
      craft.x =
        LANES[craft.lane] -
        Math.tan(craft.heading) * (craft.berth - craft.z + 6);
      if (craft.z === craft.berth) craft.phase = 'lowering';
    } else if (craft.phase === 'lowering') {
      craft.ramp = Math.min(1, craft.ramp + dt / 1.2);
      if (craft.ramp === 1) {
        craft.phase = 'unloading';
        events?.push({
          type: 'ramp-down',
          x: LANES[craft.lane],
          z: craft.berth + 8,
        });
      }
    } else if (
      craft.phase === 'unloading' &&
      craft.passengers === 0 &&
      !carriesJeep(battle, craft.lane) &&
      !battle.soldiers.some(
        (s) => s.landingCraftId === craft.id && s.phase === 'advance',
      )
    ) {
      craft.phase = 'withdrawing';
    } else if (craft.phase === 'withdrawing') {
      craft.ramp = Math.max(0, craft.ramp - dt);
      // Raise the ramp before applying reverse thrust.
      if (craft.ramp === 0) {
        craft.z -= dt * 5;
        craft.x -= Math.tan(craft.heading) * dt * 5;
      }
      if (craft.z <= -225) craft.phase = 'gone';
    }
  }
}
// Keep a vehicle ramp open until the last scheduled jeep clears the bow.
function carriesJeep(b: PillboxBattle, lane: number) {
  for (let i = b.jeepSpawned; i < b.wave; i++)
    if (lane === (i % 2 ? 1 : 3)) return true;
  return b.jeeps.some(
    (j) =>
      j.phase === 'driving' && j.z < -130 && lane === (j.side === 1 ? 3 : 1),
  );
}

export function landingDeckHeight(z: number, x: number, berth = BERTH_Z) {
  const progress = Math.max(0, Math.min(1, (z - (berth + 6)) / 2));
  return 0.72 + (beachHeight(x, berth + 8) - 0.72) * progress;
}
