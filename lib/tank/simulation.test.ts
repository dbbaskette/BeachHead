import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createTank,
  stepTank,
  emptyTankInput,
  aimTank,
  damagePlayer,
  segmentBox,
  objectivePoint,
  relativeBearing,
  debrief,
  COUNTERATTACK_AT,
  HOLD_TIME,
  CANNON_RELOAD,
  KILL_SCORE,
  type TankState,
  type TankEvent,
  type TankInput,
} from './simulation';
import { FlakControls } from '../flak/controls';
import { BRIDGE } from './map';
const active = () => {
  const s = createTank();
  s.status = 'playing';
  return s;
};
function advance(
  s: TankState,
  seconds: number,
  input: Partial<TankInput> = {},
) {
  for (let t = 0; t < seconds; t += 1 / 60)
    stepTank(s, 1 / 60, { ...emptyTankInput(), ...input });
}
/** Like `advance`, but keeps every event: the step clears its queue each call. */
function collect(
  s: TankState,
  seconds: number,
  input: Partial<TankInput> = {},
) {
  const events: TankEvent[] = [];
  for (let t = 0; t < seconds; t += 1 / 60) {
    stepTank(s, 1 / 60, { ...emptyTankInput(), ...input });
    events.push(...s.events);
  }
  return events;
}
function aimAt(s: TankState, x: number, y: number, z: number) {
  const d = Math.hypot(x - s.x, z - s.z);
  s.turret = Math.atan2(x - s.x, -(z - s.z));
  s.pitch = Math.atan2(y - 2.65 + 0.5 * 9.81 * (d / 260) ** 2, d - 4.25);
}
void test('independent hull steering and turret aiming, inertia, and pause/retry', () => {
  const s = active();
  advance(s, 2, { drive: 1, steer: 0.4 });
  assert.ok(s.z < 16 && s.x > 0);
  assert.equal(s.turret, 0);
  const yaw = s.yaw;
  aimTank(s, 0.5, 0.02);
  assert.equal(s.yaw, yaw);
  assert.equal(s.turret, 0.5);
  advance(s, 2);
  assert.ok(Math.abs(s.speed) < 0.02);
  s.status = 'paused';
  const before = structuredClone(s);
  before.events = [];
  advance(s, 1, { drive: 1, fire: true });
  assert.deepEqual(s, before);
  assert.equal(createTank().distance, 0);
});
void test('swept shell intersection detects thin cover and rejects misses', () => {
  assert.ok(
    Math.abs(
      segmentBox(
        { x: 0, y: 1, z: 5 },
        { x: 0, y: 1, z: -5 },
        { x: 0, y: 1, z: 0 },
        { x: 2, y: 1, z: 0.1 },
      )! - 0.49,
    ) < 1e-9,
  );
  assert.equal(
    segmentBox(
      { x: 3, y: 1, z: 5 },
      { x: 3, y: 1, z: -5 },
      { x: 0, y: 1, z: 0 },
      { x: 2, y: 1, z: 0.1 },
    ),
    null,
  );
});
void test('cannon destroys a wall before it can hit enemies behind it', () => {
  const s = active();
  s.cover = s.cover.filter((c) => c.kind === 'wall').slice(0, 1);
  const wall = s.cover[0];
  wall.x = 0;
  wall.z = -15;
  wall.y = 1.5;
  wall.h = 3;
  s.enemies = s.enemies.filter((e, i) => i === 0 || e.kind === 'demolition');
  const enemy = s.enemies[0];
  enemy.x = 0;
  enemy.y = 1;
  enemy.z = -23;
  enemy.cooldown = 999;
  aimAt(s, 0, 1, -23);
  advance(s, 0.6, { fire: true });
  assert.ok(wall.health <= 0);
  assert.equal(enemy.health, 32);
  advance(s, 3.7, { fire: true });
  assert.ok(enemy.health <= 0);
});
void test('MG is useful against infantry but cannot penetrate tank armor', () => {
  const s = active();
  s.cover = [];
  s.weapon = 'mg';
  s.enemies = s.enemies.filter(
    (e) => e.kind === 'tank' || e.kind === 'demolition',
  );
  const tank = s.enemies[0];
  tank.x = 0;
  tank.z = -30;
  tank.cooldown = 999;
  const hp = tank.health;
  aimAt(s, 0, 1.7, -30);
  advance(s, 2, { fire: true });
  assert.equal(tank.health, hp);
  assert.ok(s.heat > 0);
  assert.ok(s.shells.length < 30);
  const infantry = active();
  infantry.cover = [];
  infantry.weapon = 'mg';
  infantry.enemies = infantry.enemies.filter(
    (e, i) => i === 0 || e.kind === 'demolition',
  );
  Object.assign(infantry.enemies[0], { x: 0, y: 1, z: -25, cooldown: 999 });
  aimAt(infantry, 0, 1, -25);
  advance(infantry, 1, { fire: true });
  assert.ok(infantry.enemies[0].health <= 0);
});
void test('front armor reduces damage, side rockets damage tracks, stationary repair is interruptible', () => {
  const front = active(),
    side = active();
  damagePlayer(front, 30, { x: 0, y: 1, z: -30 }, 'gun');
  damagePlayer(side, 30, { x: 30, y: 1, z: 18 }, 'rocket');
  assert.ok(front.health > side.health);
  assert.equal(side.track, 1);
  advance(side, 2, { repair: true });
  assert.ok(side.repair >= 2);
  advance(side, 0.1, { drive: 1, repair: true });
  assert.equal(side.repair, 0);
  advance(side, 5, { repair: true });
  assert.equal(side.track, 0);
  damagePlayer(side, 20, { x: 30, y: 1, z: 18 }, 'tank');
  assert.equal(side.turretDamage, 1);
  const yaw = side.turret;
  aimTank(side, 1, 0);
  assert.ok(side.turret - yaw < 0.5);
});
void test('ambush gives warning before a ballistic shot and a killed crew cannot shoot', () => {
  const s = active();
  s.cover = [];
  s.enemies = s.enemies.filter((e, i) => i === 0 || e.kind === 'demolition');
  Object.assign(s.enemies[0], { x: 10, y: 2, z: -30, cooldown: 0 });
  advance(s, 0.1);
  assert.ok(s.enemies[0].warning > 2);
  assert.equal(s.shells.length, 0);
  advance(s, 2.4);
  assert.ok(s.shells.some((r) => r.enemy));
  const p = active();
  p.cover = [];
  p.enemies = p.enemies.filter((e, i) => i === 0 || e.kind === 'demolition');
  Object.assign(p.enemies[0], { x: 10, y: 2, z: -30, cooldown: 0 });
  advance(p, 0.1);
  p.enemies[0].health = 0;
  advance(p, 4);
  assert.equal(p.shells.length, 0);
});
void test('both routes are traversable and the tank crushes fences instead of passing through houses', () => {
  for (const x of [0, -44]) {
    const s = active();
    s.x = x;
    s.enemies.forEach((e) => (e.active = false));
    advance(s, 65, { drive: 1 });
    assert.ok(s.z < -275, `${x}: ${s.z}`);
    if (x === -44)
      assert.ok(
        s.cover.filter((c) => c.kind === 'fence').every((c) => c.health <= 0),
      );
  }
  const s = active();
  s.x = 25;
  s.enemies.forEach((e) => (e.active = false));
  advance(s, 20, { drive: 1 });
  assert.ok(s.z > -39);
});
void test('bridge water blocks off-road crossing, repair supply is consumed once', () => {
  const s = active();
  s.cover = [];
  s.enemies.forEach((e) => (e.active = false));
  s.x = 30;
  s.z = -304;
  advance(s, 5, { drive: 1 });
  assert.ok(s.z >= -310);
  const p = active();
  p.x = -43;
  p.z = -172;
  p.health = 50;
  advance(p, 0.1);
  assert.equal(p.health, 85);
  assert.equal(p.supplied, true);
  p.health = 60;
  advance(p, 0.1);
  assert.equal(p.health, 60);
});
void test('destroying the demolition post, reaching the square and clearing the holdout wins', () => {
  const s = active();
  s.x = 0;
  s.z = -287;
  s.cover = [];
  // Test the objective through actual gunfire, isolated from unrelated ambushes.
  s.enemies = s.enemies.filter((e) => e.kind === 'demolition' || e.reserve);
  const post = s.enemies[0];
  aimAt(s, post.x, post.y, post.z);
  advance(s, 5, { fire: true });
  assert.ok(post.health <= 0);
  assert.equal(s.phase, 'hold');
  const wave = (n: number) =>
    s.enemies.filter((e) => e.reserve && (e.wave ?? 1) === n);
  assert.ok(wave(1).length > 0 && wave(2).length > 0);
  assert.ok(wave(1).every((e) => e.active));
  // The counterattack is held back until the square has been contested for a while.
  assert.ok(wave(2).every((e) => !e.active));
  for (const e of wave(1)) {
    aimAt(s, e.x, e.y, e.z);
    advance(s, 8, { fire: true });
  }
  assert.ok(wave(1).every((e) => e.health <= 0));
  for (const e of wave(2)) e.active = false;
  s.hold = COUNTERATTACK_AT - 0.5;
  const alarm = collect(s, 1);
  assert.ok(wave(2).every((e) => e.active));
  assert.ok(alarm.some((e) => e.kind === 'wave' && e.strength === 2));
  // Time alone does not win while the counterattack still stands.
  s.hold = HOLD_TIME - 0.2;
  advance(s, 0.5);
  assert.equal(s.hold, HOLD_TIME);
  assert.equal(s.status, 'playing');
  for (const e of wave(2)) {
    s.health = 100;
    aimAt(s, e.x, e.y, e.z);
    advance(s, 12, { fire: true });
  }
  assert.ok(wave(2).every((e) => e.health <= 0));
  advance(s, 0.5);
  assert.equal(s.status, 'won');
  assert.ok(s.health > 0);
});
void test('demolition countdown and tank destruction lose; departing the square stops hold progress', () => {
  const s = active();
  s.z = -120;
  s.enemies.forEach((e) => (e.active = false));
  s.demolition = 0.1;
  advance(s, 0.2);
  assert.equal(s.status, 'lost');
  assert.match(s.reason, /bridge/);
  const p = active();
  p.health = 0;
  advance(p, 0.1);
  assert.equal(p.status, 'lost');
  const h = active();
  h.phase = 'hold';
  h.hold = 10;
  advance(h, 2);
  assert.equal(h.hold, 10);
});
void test('mobile drive, turret and fire fingers release independently including brief taps', () => {
  const c = new FlakControls();
  c.begin('move', 1, 0, 0, 'touch');
  c.begin('turn', 2, 100, 100, 'touch');
  c.begin('fire', 3, 200, 100, 'touch');
  c.move(1, 0, -40);
  c.move(2, 130, 100);
  assert.ok(c.axis.y < 0 && c.turn.x > 0 && c.takeFire());
  c.end(3);
  assert.equal(c.takeFire(), false);
  assert.ok(c.axis.y < 0);
  c.end(1);
  assert.equal(c.axis.y, 0);
  assert.ok(c.turn.x > 0);
  c.end(2);
  assert.equal(c.turn.x, 0);
  c.begin('fire', 4, 0, 0, 'touch');
  c.end(4);
  assert.equal(c.takeFire(), true);
  assert.equal(c.takeFire(), false);
  c.clear();
  assert.equal(c.firing, false);
});
void test('a complete high-street breakout can be won using driving, aiming, firing and repairs', () => {
  const s = active();
  let maxShells = 0;
  for (let i = 0; i < 8 * 60 * 60 && s.status === 'playing'; i++) {
    const target = s.enemies
      .filter((e) => e.active && e.health > 0)
      .sort(
        (a, b) =>
          Math.hypot(a.x - s.x, a.z - s.z) - Math.hypot(b.x - s.x, b.z - s.z),
      )[0];
    const input = emptyTankInput();
    if (s.track || s.turretDamage) input.repair = true;
    else if (target && Math.hypot(target.x - s.x, target.z - s.z) < 115) {
      aimAt(s, target.x, target.y, target.z);
      input.fire = true;
    } else if (s.z > -290) input.drive = 1;
    stepTank(s, 1 / 60, input);
    maxShells = Math.max(maxShells, s.shells.length);
  }
  assert.equal(
    s.status,
    'won',
    `${s.reason}, health ${s.health}, z ${s.z}, kills ${s.kills}, time ${s.time}`,
  );
  assert.ok(s.health > 0);
  assert.ok(s.kills >= 9);
  assert.ok(maxShells < 80);
});

void test('driving over street furniture flattens it once, scores it and reports its material', () => {
  const s = active();
  s.cover = [];
  s.enemies = s.enemies.filter((e) => e.kind === 'demolition');
  const lamp = s.props.find((p) => p.kind === 'lamp')!;
  s.x = lamp.x;
  s.z = lamp.z + 6;
  // Parked beside a prop does nothing: it takes a moving hull to crush it.
  advance(s, 0.5);
  assert.equal(lamp.crushed, false);
  const seen = collect(s, 3, { drive: 1 });
  assert.equal(lamp.crushed, true);
  const crushes = seen.filter(
    (e) => e.kind === 'crush' && e.propId === lamp.id,
  );
  assert.equal(crushes.length, 1);
  assert.equal(crushes[0].surface, 'metal');
  assert.ok(s.stats.crushed >= 1 && s.score >= 5);
  for (const p of createTank().props) {
    // Nothing is scattered where the tank spawns or inside a building.
    assert.ok(Math.hypot(p.x, p.z - 18) > 6, `${p.kind} blocks the start`);
    assert.equal(p.crushed, false);
  }
});

void test('rockets only break a track from the flank and every hit reports where it came from', () => {
  const s = active();
  damagePlayer(s, 20, { x: 0, y: 1, z: -60 }, 'rocket');
  assert.equal(s.track, 0);
  const front = s.events.find((e) => e.kind === 'damage')!;
  assert.ok(Math.abs(front.bearing!) < 1e-6);
  assert.equal(front.source, 'rocket');
  damagePlayer(s, 20, { x: 40, y: 1, z: 18 }, 'rocket');
  assert.equal(s.track, 1);
  const flank = s.events.filter((e) => e.kind === 'damage')[1];
  assert.ok(Math.abs(flank.bearing! - Math.PI / 2) < 1e-6);
  assert.equal(s.stats.hitsTaken, 2);
  assert.ok(s.stats.damageTaken > 0);
  // A broken track slows the tank but no longer strands it.
  advance(s, 4, { drive: 1 });
  assert.ok(s.z < 16, 'limping tank still makes headway');
});

void test('objective cue points at the post, then the square, then the nearest holdout', () => {
  const s = active();
  const post = s.enemies.find((e) => e.kind === 'demolition')!;
  assert.deepEqual(objectivePoint(s), { x: post.x, y: post.y, z: post.z });
  // Hull heading does not matter: the cue is relative to where the gunner looks.
  s.turret = 0;
  assert.ok(Math.abs(relativeBearing(s, { x: s.x, z: s.z - 50 })) < 1e-6);
  assert.ok(relativeBearing(s, { x: s.x + 50, z: s.z }) > 1.5);
  assert.ok(relativeBearing(s, { x: s.x - 50, z: s.z }) < -1.5);
  s.turret = Math.PI / 2;
  assert.ok(Math.abs(relativeBearing(s, { x: s.x + 50, z: s.z })) < 1e-6);
  s.phase = 'hold';
  const square = objectivePoint(s);
  assert.deepEqual([square.x, square.z], [BRIDGE.x, BRIDGE.z]);
  s.x = square.x;
  s.z = square.z;
  const reserve = s.enemies.find((e) => e.reserve)!;
  reserve.active = true;
  for (const e of s.enemies) if (e !== reserve) e.health = 0;
  const target = objectivePoint(s);
  assert.equal(target.x, reserve.x);
  assert.equal(target.z, reserve.z);
});

void test('kills score by threat, hits are confirmed, the loader reports ready and the debrief awards a medal', () => {
  const s = active();
  s.cover = [];
  const crew = s.enemies.find((e) => e.kind === 'rocket')!;
  s.enemies = [crew, s.enemies.find((e) => e.kind === 'demolition')!];
  s.x = crew.x;
  s.z = crew.z + 40;
  aimAt(s, crew.x, crew.y, crew.z);
  const shot = collect(s, 1, { fire: true });
  const hit = shot.find((e) => e.target === 'rocket');
  assert.ok(hit, 'the strike names what it hit');
  assert.equal(hit.kill, true);
  assert.equal(hit.enemyId, crew.id);
  assert.equal(s.score, KILL_SCORE.rocket);
  assert.equal(s.stats.shots, 1);
  assert.equal(s.stats.hits, 1);
  assert.ok(s.reload > 0 && s.loading);
  const loading = collect(s, CANNON_RELOAD);
  assert.equal(loading.filter((e) => e.kind === 'reloaded').length, 1);
  assert.equal(debrief(s).medal, '', 'no decoration before the bridge is held');
  s.status = 'won';
  s.time = 150;
  s.score = 5000;
  const best = debrief(s);
  assert.equal(best.accuracy, 1);
  assert.equal(best.medal, 'Distinguished Service Cross');
  s.health = 20;
  assert.equal(debrief(s).medal, 'Silver Star');
  s.score = 0;
  s.time = 400;
  s.stats.hits = 0;
  assert.equal(debrief(s).medal, 'Combat Infantryman Badge');
});

void test('switching to MG during reload works without resetting the cannon timer', () => {
  const s = active();
  advance(s, 1 / 60, { fire: true });
  s.weapon = 'mg';
  advance(s, 1 / 60, { fire: true });
  assert.equal(s.stats.mgRounds, 1);
  assert.ok(s.reload > 2.9);
  s.weapon = 'cannon';
  advance(s, 0.2, { fire: true });
  assert.equal(s.stats.shots, 1);
  advance(s, CANNON_RELOAD, { fire: true });
  assert.equal(s.stats.shots, 2);
});

void test('the chase view uses the crosshair surface and does not snap a wide miss', () => {
  for (const z of [-12, -170, -280])
    for (const weapon of ['cannon', 'mg'] as const)
      for (const offset of [0, 3]) {
        const s = active();
        s.cover = [];
        const target = s.enemies[0];
        s.weapon = weapon;
        s.enemies = [target, s.enemies.find((e) => e.kind === 'demolition')!];
        Object.assign(target, { x: 0, y: 1, z, cooldown: 999 });
        const health = target.health;
        const origin = { x: 0, y: 5.32, z: 30 };
        const length = Math.hypot(offset, -4.32, z - origin.z);
        const direction = {
          x: offset / length,
          y: -4.32 / length,
          z: (z - origin.z) / length,
        };
        s.pitch = -0.09;
        advance(s, 1 / 60, { fire: true, sight: { origin, direction } });
        advance(s, 1.3);
        assert.equal(
          target.health < health,
          offset === 0,
          [weapon, z, offset].join(' '),
        );
      }
});

void test('a sideways swipe places the ground impact on the marker while the hull stays straight', () => {
  for (const turn of [-0.58, 0.29]) {
    const s = active();
    s.cover = [];
    s.enemies = s.enemies.filter((e) => e.kind === 'demolition');
    aimTank(s, turn, -0.09);
    const dx = Math.sin(turn),
      dz = -Math.cos(turn);
    const origin = { x: s.x - 10 * dx, y: 4.34, z: s.z - 10 * dz };
    const length = Math.hypot(38, origin.y);
    const direction = {
      x: (dx * 38) / length,
      y: -origin.y / length,
      z: (dz * 38) / length,
    };
    const hit = collect(s, 0.3, {
      fire: true,
      sight: { origin, direction },
    }).find((e) => e.kind === 'impact');
    assert.ok(hit);
    assert.equal(s.yaw, 0);
    assert.ok(Math.abs(hit.at.x - (s.x + 28 * dx)) < 0.0001);
    assert.ok(Math.abs(hit.at.z - (s.z + 28 * dz)) < 0.0001);
  }
});

void test('a retreat cannot freeze the engineers and an accurate shell buys time only once', () => {
  const s = active();
  s.z = -105;
  s.enemies = s.enemies.filter((e) => e.kind === 'demolition');
  advance(s, 0.1);
  const clock = s.demolition;
  s.z = -90;
  advance(s, 1);
  assert.ok(s.demolition < clock - 0.95);
  const post = s.enemies[0];
  s.cover = [];
  s.shells.push({
    id: 999,
    x: post.x,
    y: post.y,
    z: post.z + 3,
    vx: 0,
    vy: 0,
    vz: -200,
    age: 0,
    enemy: false,
    mg: false,
    damage: 95,
    source: 'player',
  });
  advance(s, 0.1);
  assert.ok(s.delayed && s.demolition > clock + 18);
});
