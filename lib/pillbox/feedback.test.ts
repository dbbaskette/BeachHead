import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aimPillbox, createPillboxBattle, stepPillbox } from './simulation';
import { chooseSupplies, stopInfantry } from './combat-actions';
import { damagePosition, RIFLE_DAMAGE_RANGE } from './squad-tactics';
import {
  GRENADE_DAMAGE,
  GRENADE_FLIGHT,
  JEEP_FIRST_DELAY,
  MORTAR_DAMAGE,
  STREAK_BONUS,
  STREAK_BONUS_CAP,
  STREAK_WINDOW,
  carriesGrenade,
  grenadeFlight,
  type Infantry,
  type PillboxEvent,
} from './types';

function playing() {
  const b = createPillboxBattle();
  b.status = 'playing';
  b.spawnTimer = 1000;
  b.landingCraft.forEach((c) => (c.gunnerHealth = 0));
  return b;
}
function troop(id: number, x = 0, z = -60): Infantry {
  return {
    id,
    x,
    z,
    lane: 2,
    health: 2,
    phase: 'advance',
    timer: 0,
    coverIndex: 2,
    waypoint: 0,
    offset: 0,
    speed: 3.5,
    grenadeState: 'spent',
    grenadeTimer: 0,
  };
}

void test('every loss of bunker integrity names its source and where it came from', () => {
  const b = playing();
  b.grenades.push(
    { id: 11, x: 20, z: -35, age: GRENADE_FLIGHT - 0.01 },
    {
      id: 12,
      x: -30,
      z: -116,
      age: grenadeFlight({ id: 12, x: 0, z: 0, age: 0, kind: 'mortar' }) - 0.01,
      kind: 'mortar',
    },
  );
  const events = stepPillbox(b, 0.02, false);
  const damage = events.filter((e) => e.type === 'bunker-damage');
  assert.deepEqual(
    damage.map((e) => [e.source, e.amount]),
    [
      ['grenade', GRENADE_DAMAGE],
      ['mortar', MORTAR_DAMAGE],
    ],
  );
  assert.equal(b.health, 100 - GRENADE_DAMAGE - MORTAR_DAMAGE);
  assert.equal(b.waveStats.damage, GRENADE_DAMAGE + MORTAR_DAMAGE);

  const direct: PillboxEvent[] = [];
  damagePosition(b, 3, direct, 'machine-gun', -22, -90);
  assert.deepEqual(direct, [
    { type: 'bunker-damage', amount: 3, source: 'machine-gun', x: -22, z: -90 },
  ]);
  damagePosition(b, 0, direct, 'rifle', 0, -50);
  assert.equal(direct.length, 1, 'a miss reports no damage');
});

void test('a breach is reported as damage from the soldier who got through', () => {
  const b = playing();
  b.jeepSpawned = 1;
  const s = troop(5, 2, -11.9);
  s.waypoint = 99;
  b.soldiers = [s];
  const events = stepPillbox(b, 0.02, false);
  assert.ok(events.some((e) => e.type === 'breach'));
  const hit = events.find((e) => e.type === 'bunker-damage');
  assert.ok(hit && hit.type === 'bunker-damage');
  assert.equal(hit.source, 'breach');
  assert.equal(hit.amount, 100 - b.health);
});

void test('the final blow still reports its damage before the loss', () => {
  const b = playing();
  b.health = 2;
  const events: PillboxEvent[] = [];
  damagePosition(b, 5, events, 'grenade', 4, -14);
  assert.deepEqual(
    events.map((e) => e.type),
    ['bunker-damage', 'lost'],
  );
  assert.equal(b.status, 'lost');
  damagePosition(b, 5, events, 'grenade', 4, -14);
  assert.equal(events.length, 2, 'a fallen bunker takes no further damage');
});

void test('quick successive kills build a streak with a capped score bonus', () => {
  const b = playing();
  const events: PillboxEvent[] = [];
  const base = 100 + b.wave * 25;
  for (let i = 0; i < STREAK_BONUS_CAP + 3; i++) {
    b.time += STREAK_WINDOW * 0.5;
    stopInfantry(b, troop(100 + i), events);
  }
  const downs = events.filter((e) => e.type === 'down');
  assert.deepEqual(
    downs.map((e) => e.streak),
    Array.from({ length: STREAK_BONUS_CAP + 3 }, (_, i) => i + 1),
  );
  assert.equal(downs[0].points, base);
  assert.equal(downs[2].points, base + 2 * STREAK_BONUS);
  assert.equal(downs.at(-1)!.points, base + STREAK_BONUS_CAP * STREAK_BONUS);
  assert.equal(
    b.score,
    downs.reduce((sum, e) => sum + e.points, 0),
  );
  assert.equal(b.bestStreak, STREAK_BONUS_CAP + 3);

  b.time += STREAK_WINDOW + 0.1;
  stopInfantry(b, troop(200), events);
  assert.equal(b.streak, 1, 'a pause between kills starts a new streak');
  assert.equal(b.bestStreak, STREAK_BONUS_CAP + 3);

  const specialist = troop(201);
  specialist.role = 'mortar';
  b.time += STREAK_WINDOW + 0.1;
  stopInfantry(b, specialist, events);
  const last = events.at(-1)!;
  assert.ok(last.type === 'down');
  assert.equal(last.role, 'mortar');
  assert.equal(last.points, base + 150);
});

void test('wave tallies follow the gun and reset with the next wave', () => {
  const b = playing();
  b.jeepSpawned = 1;
  const s = troop(7, 4, -40);
  s.health = 1;
  b.soldiers = [s, troop(8, -30, -100)];
  aimPillbox(b, 4, -40);
  stepPillbox(b, 0.02, true);
  assert.equal(b.waveStats.shots, 1);
  assert.equal(b.waveStats.hits, 1);
  assert.equal(b.waveStats.kills, 1);
  assert.equal(b.waveStats.bestStreak, 1);
  b.status = 'resupply';
  assert.ok(chooseSupplies(b, 'repair'));
  assert.deepEqual(b.waveStats, {
    kills: 0,
    shots: 0,
    hits: 0,
    damage: 0,
    vehicles: 0,
    bestStreak: 0,
  });
  assert.equal(b.streak, 0);
  assert.equal(b.jeepTimer, JEEP_FIRST_DELAY[1]);
  assert.equal(b.shots, 1, 'campaign totals are kept');
});

void test('the first wave gives a new gunner time before the first jeep, and announces it', () => {
  const b = createPillboxBattle();
  b.status = 'playing';
  assert.equal(b.jeepTimer, JEEP_FIRST_DELAY[0]);
  assert.ok(JEEP_FIRST_DELAY[0] >= 15);
  assert.ok(JEEP_FIRST_DELAY[0] > JEEP_FIRST_DELAY[1]);
  assert.ok(JEEP_FIRST_DELAY[1] > JEEP_FIRST_DELAY[2]);
  let announced = -1;
  for (let t = 0; t < JEEP_FIRST_DELAY[0] + 1 && announced < 0; t += 0.05)
    for (const e of stepPillbox(b, 0.05, false))
      if (e.type === 'jeep-inbound') {
        announced = b.time;
        assert.equal(e.side, Math.sign(e.x));
      }
  assert.ok(Math.abs(announced - JEEP_FIRST_DELAY[0]) < 0.11);
  assert.equal(b.jeeps.length, 1);
});

void test('only half the landing riflemen carry a grenade, and a throw is announced', () => {
  const b = createPillboxBattle();
  b.status = 'playing';
  b.jeepTimer = 1000;
  const thrown = new Set<number>();
  for (let t = 0; t < 70 && b.status === 'playing'; t += 0.05) {
    b.health = 100;
    for (const e of stepPillbox(b, 0.05, false))
      if (e.type === 'grenade-thrown') thrown.add(e.id);
  }
  assert.ok(thrown.size > 0);
  for (const id of thrown) assert.ok(carriesGrenade(id), `soldier ${id}`);
  const landed = b.soldiers.filter((s) => s.id < 1000);
  assert.ok(landed.some((s) => !carriesGrenade(s.id)));
});

void test('distant rifle fire suppresses without damaging the bunker', () => {
  assert.ok(RIFLE_DAMAGE_RANGE < -80 && RIFLE_DAMAGE_RANGE > -132);
  const b = createPillboxBattle();
  b.status = 'playing';
  b.jeepTimer = 1000;
  b.landingCraft.forEach((c) => (c.gunnerHealth = 0));
  let shots = 0;
  for (let t = 0; t < 60 && b.status === 'playing'; t += 0.05) {
    // Hold every soldier at the waterline, beyond damaging rifle range.
    for (const s of b.soldiers) {
      if (s.landingCraftId !== undefined || s.role !== 'rifle') continue;
      s.z = Math.min(s.z, RIFLE_DAMAGE_RANGE - 2);
    }
    for (const e of stepPillbox(b, 0.05, false)) {
      if (e.type === 'enemy-fire' && !e.heavy) shots++;
      if (e.type === 'bunker-damage')
        assert.notEqual(e.source, 'rifle', `rifle damage from z=${e.z}`);
    }
  }
  assert.ok(shots > 0, 'suppressive fire is still visible');
});

void test('landing craft announce the ramp dropping once each', () => {
  const b = createPillboxBattle();
  b.status = 'playing';
  b.jeepTimer = 1000;
  const ramps: number[] = [];
  for (let t = 0; t < 14; t += 0.05) {
    b.health = 100;
    for (const e of stepPillbox(b, 0.05, false))
      if (e.type === 'ramp-down') ramps.push(e.x);
  }
  assert.deepEqual(
    [...ramps].sort((a, c) => a - c),
    b.landingCraft.map((c) => c.x).sort((a, c) => a - c),
  );
});
