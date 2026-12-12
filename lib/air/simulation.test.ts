import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createAirBattle, startAirBattle, stepAir } from './simulation';
import { NEUTRAL } from './types';
import {
  bombSolution,
  bombAim,
  firstSurface,
  gunSolutions,
  predictImpact,
  projectilePoint,
  bombLock,
  releaseBomb,
  TOSS_FAR,
} from './weapons';
import {
  BOMBS_PER_PASS,
  SPEED,
  AIM_NEAR,
  CORRIDOR,
  CRUISE_ALTITUDE,
  GUNS,
  RACKS,
  SLIDE,
  hardpoint,
  steerRelative,
} from './flight';
import { AirArt, makeAirframe } from './art';
import {
  STREAK_SECONDS,
  bombBlast,
  damageTarget,
  makeTarget,
  terrainHeight,
} from './targets';

void test('flight is bounded, finite, freezes, and repeat starts have independent state', () => {
  const b = startAirBattle();
  for (let i = 0; i < 1800; i++) stepAir(b, { ...NEUTRAL, x: 1, y: -1 });
  assert.ok(b.aircraft.offset <= CORRIDOR && b.aircraft.position.y >= 34);
  steerRelative(b, Infinity, NaN);
  assert.ok(Number.isFinite(b.aircraft.desiredOffset));
  b.status = 'paused';
  const before = JSON.stringify(b);
  stepAir(b, { x: -1, y: 1, fire: true, bomb: true }, 0.05);
  assert.equal(JSON.stringify(b), before);
  const next = startAirBattle();
  assert.equal(next.bombs, BOMBS_PER_PASS);
  assert.equal(next.time, 0);
  assert.notEqual(next.targets[0], b.targets[0]);
});
void test('modeled muzzles and racks agree with ballistic launch snapshots when banked and pitched', () => {
  const art = new AirArt(),
    model = makeAirframe(art),
    f = createAirBattle().aircraft;
  for (const [heading, pitch, bank] of [
    [0, 0, 0],
    [0.3, -0.2, 0.45],
    [Math.PI, 0.15, -0.4],
  ]) {
    Object.assign(f, { heading, pitch, bank });
    f.position = { x: 70, y: 90, z: -220 };
    model.root.position.copy(f.position);
    model.root.rotation.set(pitch, -heading, bank, 'YXZ');
    model.root.updateMatrixWorld(true);
    GUNS.forEach((p, i) => {
      const rendered = model.gunNodes[i].getWorldPosition(new THREE.Vector3());
      assert.ok(
        rendered.distanceTo(
          new THREE.Vector3(...Object.values(hardpoint(f, p))),
        ) < 1e-8,
      );
      assert.deepEqual(gunSolutions(f)[i].origin, hardpoint(f, p));
    });
    RACKS.forEach((p, i) => {
      const rendered = model.bombs[i].getWorldPosition(new THREE.Vector3());
      assert.ok(
        rendered.distanceTo(
          new THREE.Vector3(...Object.values(bombSolution(f, i).origin)),
        ) < 1e-8,
      );
    });
  }
  art.dispose();
});
void test('held bombs release once, alternate actual racks, and ignore subsequent steering', () => {
  const b = startAirBattle();
  b.phase = 'attack';
  stepAir(b, { ...NEUTRAL, bomb: true });
  const p = b.projectiles.find((p) => p.kind === 'bomb')!;
  const origin = { ...p.origin },
    velocity = { ...p.velocity };
  for (let i = 0; i < 50; i++) stepAir(b, { ...NEUTRAL, bomb: true });
  assert.equal(b.bombs, BOMBS_PER_PASS - 1);
  steerRelative(b, 80, 60);
  assert.deepEqual(p.origin, origin);
  assert.deepEqual(p.velocity, velocity);
  stepAir(b, NEUTRAL);
  stepAir(b, { ...NEUTRAL, bomb: true });
  assert.equal(b.bombs, BOMBS_PER_PASS - 2);
  assert.equal(b.projectiles.filter((p) => p.kind === 'bomb')[1].rack, 1);
  b.phase = 'turn';
  b.bombCooldown = 0;
  assert.equal(releaseBomb(b), null);
});
void test('prediction matches first swept bomb impact on water, dunes, and a moving deck', () => {
  for (const x of [-500, 250, -150]) {
    const b = startAirBattle();
    b.phase = 'attack';
    b.aircraft.position = { x, y: 90, z: 600 };
    b.aircraft.velocity = { x: 0, y: 0, z: -65 };
    const boat = makeTarget('carrier', 'test', -150, 335);
    boat.velocity.x = 1;
    const targets = x === -150 ? [boat] : [];
    const solution = bombSolution(b.aircraft, 0),
      predicted = predictImpact(solution, targets)!;
    let prior = solution.origin,
      actual = null;
    for (let age = 1 / 60; age < 8; age += 1 / 60) {
      const p = projectilePoint(solution, age);
      actual = firstSurface(prior, p, targets, age, 1 / 60);
      if (actual) break;
      prior = p;
    }
    assert.ok(actual);
    assert.ok(
      new THREE.Vector3(...Object.values(actual.position)).distanceTo(
        new THREE.Vector3(...Object.values(predicted.position)),
      ) < 0.08,
    );
    assert.equal(actual.water, x === -500);
    if (x === 250)
      assert.ok(
        actual.position.y >=
          terrainHeight(actual.position.x, actual.position.z) - 0.01,
      );
    if (x === -150) assert.equal(actual.target?.id, 'test');
  }
});
void test('swept bullets cannot tunnel, blasts award each destruction once and cancel only remaining cargo', () => {
  const b = startAirBattle(),
    t = makeTarget('carrier', 'c', -100, 0);
  b.targets = [t];
  assert.equal(
    firstSurface({ x: -200, y: 5, z: 0 }, { x: 0, y: 5, z: 0 }, [t])?.target
      ?.id,
    'c',
  );
  bombBlast(b, { x: -100, y: 3, z: 0 }, []);
  const score = b.score;
  assert.equal(b.deniedCargo, 3);
  bombBlast(b, { x: -100, y: 3, z: 0 }, []);
  assert.equal(b.score, score);
  damageTarget(b, t, 100, []);
  assert.equal(b.destroyed, 1);
});
void test('flak commits its endpoint, allows evasion, and destroyed batteries stay silent', () => {
  const b = startAirBattle();
  b.phase = 'attack';
  b.time = 9;
  const startZ = b.aircraft.position.z;
  const t = makeTarget('flak', 'f', -170, 1500);
  t.nextFire = 0;
  b.targets = [t];
  stepAir(b);
  assert.equal(b.flak.length, 1);
  const point = { ...b.flak[0].end };
  damageTarget(b, t, 100, []);
  for (let i = 0; i < 145; i++) stepAir(b, { ...NEUTRAL, x: 1 });
  assert.deepEqual(point, {
    x: -170,
    y: CRUISE_ALTITUDE,
    z: startZ - SPEED / 60 - SPEED * 2.35,
  });
  assert.equal(b.health, 100);
  assert.equal(b.flak.length, 0);
});
void test('final airborne bombs resolve before objective failure and aircraft loss overrides success', () => {
  const b = startAirBattle();
  b.phase = 'exit';
  b.pass = 2;
  b.phaseTime = 7.99;
  b.targets.forEach((t) => (t.health = 0));
  const command = b.targets.find((t) => t.kind === 'command')!;
  command.active = true;
  command.health = 150;
  command.position = { x: -200, y: 0, z: -1400 };
  b.projectiles.push({
    id: 1,
    kind: 'bomb',
    origin: { x: -200, y: 50, z: -1400 },
    position: { x: -200, y: 50, z: -1400 },
    velocity: { x: 0, y: 0, z: 0 },
    age: 0,
    life: 12,
    rack: 0,
  });
  stepAir(b);
  assert.equal(b.status, 'playing');
  for (let i = 0; i < 180; i++) stepAir(b);
  assert.equal(b.status, 'won');
  const dead = startAirBattle();
  dead.phase = 'exit';
  dead.phaseTime = 8;
  dead.health = 0;
  dead.targets.forEach((t) => (t.health = 0));
  stepAir(dead);
  assert.equal(dead.status, 'lost');
});
void test('unattended mission loses and a surviving aircraft cannot win with an intact command transport', () => {
  const b = startAirBattle();
  for (let i = 0; i < 10000 && b.status === 'playing'; i++) stepAir(b);
  assert.equal(b.status, 'lost');
  const miss = startAirBattle();
  miss.phase = 'exit';
  miss.pass = 2;
  miss.phaseTime = 8;
  miss.targets.forEach((t) => (t.nextFire = 999));
  stepAir(miss);
  assert.equal(miss.status, 'lost');
  assert.match(miss.outcome, /transport escaped/);
});

void test('pointed aim steers the aircraft, converges the guns and snaps to a nearby target', () => {
  const b = startAirBattle();
  b.phase = 'attack';
  const f = b.aircraft,
    target = makeTarget('craft', 'c', f.position.x + 30, f.position.z - 300);
  target.velocity.x = 0;
  b.targets = [target];
  // An aim a few metres off the hull still locks on; the guns then converge there.
  stepAir(b, {
    ...NEUTRAL,
    aim: { x: target.position.x + 20, z: target.position.z, assist: 16 },
  });
  assert.equal(f.locked, 'c');
  assert.ok(f.aim);
  const shots = gunSolutions(f, f.aim);
  for (const shot of shots) {
    const flight =
        Math.abs(f.aim.z - shot.origin.z) / Math.abs(shot.velocity.z),
      x = shot.origin.x + shot.velocity.x * flight;
    assert.ok(Math.abs(x - f.aim.x) < 1.5);
  }
  const start = f.position.x;
  for (let i = 0; i < 120; i++)
    stepAir(b, {
      ...NEUTRAL,
      aim: { x: start + 150, z: f.position.z - 300, assist: 0 },
    });
  assert.ok(f.position.x > start + 20, 'the aircraft leans toward the sight');
  assert.ok(
    f.position.x < start + SLIDE + 0.01,
    'but never chases it across the bay',
  );
  assert.ok(Math.abs(f.position.y - CRUISE_ALTITUDE) < 0.01);
  // With no pointer the legacy stick still works and the lock clears.
  stepAir(b, NEUTRAL);
  assert.equal(f.locked, null);
});

void test('a bomb lands on the pointed sight, a lock holds, and the toss has a limit', () => {
  const b = startAirBattle();
  b.phase = 'attack';
  const f = b.aircraft,
    land = (aim: { x: number; z: number; assist: number }) => {
      b.projectiles = [];
      b.bombs = BOMBS_PER_PASS;
      b.bombCooldown = 0;
      stepAir(b, { ...NEUTRAL, aim });
      const bomb = releaseBomb(b);
      assert.ok(bomb);
      return predictImpact(bomb, b.targets)?.position;
    };
  b.targets = [];
  // Open water well off to one side: the bomb goes where the sight is, not under the nose.
  const open = { x: f.position.x - 90, z: f.position.z - 260, assist: 0 },
    splash = land(open);
  assert.ok(splash);
  assert.ok(Math.hypot(splash.x - open.x, splash.z - open.z) < 3);
  // Past the envelope the throw stops at its far edge instead of following the sight.
  const far = land({ x: f.position.x, z: f.position.z - 700, assist: 0 });
  assert.ok(far);
  assert.ok(Math.abs(f.position.z - far.z - TOSS_FAR) < 12);
  // A moving craft is led for the bomb's whole fall once the sight has locked it.
  const craft = makeTarget('craft', 'c', f.position.x - 60, f.position.z - 300);
  craft.velocity = { x: 6, y: 0, z: 0 };
  b.targets = [craft];
  const hit = land({ x: craft.position.x, z: craft.position.z, assist: 16 });
  assert.equal(f.locked, 'c');
  assert.ok(hit);
  const seconds = Math.sqrt((2 * f.position.y) / 9.81),
    met = craft.position.x + craft.velocity.x * seconds;
  assert.ok(Math.abs(hit.x - met) < craft.half.x + 2);
  // The sight can drift well off the hull before the lock lets go.
  stepAir(b, {
    ...NEUTRAL,
    aim: {
      x: craft.position.x + craft.half.x + 30,
      z: craft.position.z,
      assist: 16,
    },
  });
  assert.equal(f.locked, 'c');
  stepAir(b, {
    ...NEUTRAL,
    aim: {
      x: craft.position.x + craft.half.x + 60,
      z: craft.position.z,
      assist: 16,
    },
  });
  assert.equal(f.locked, null);
});

void test('the bomb sight locks inside its ring, streaks pay more, and each pass rearms', () => {
  const near = makeTarget('craft', 'near', -400, 0),
    far = makeTarget('craft', 'far', -200, 0);
  near.velocity.x = far.velocity.x = 0;
  assert.equal(bombLock([near, far], { x: -370, y: 0, z: 0 }, 0)?.id, 'near');
  assert.equal(bombLock([far], { x: -370, y: 0, z: 0 }, 0), null);
  near.health = 0;
  assert.equal(bombLock([near], { x: -400, y: 0, z: 0 }, 0), null);

  const b = startAirBattle();
  b.time = 10;
  const first = makeTarget('truck', 'a', 0, 0),
    second = makeTarget('truck', 'b', 0, 0),
    events: Parameters<typeof damageTarget>[3] = [];
  b.targets = [first, second];
  damageTarget(b, first, 999, events);
  b.time += STREAK_SECONDS - 1;
  damageTarget(b, second, 999, events);
  assert.equal(b.streak, 2);
  assert.equal(b.score, 80 + 100);
  b.time += STREAK_SECONDS + 1;
  const third = makeTarget('truck', 'c', 0, 0);
  damageTarget(b, third, 999, events);
  assert.equal(b.streak, 1);
  assert.equal(b.bestStreak, 2);

  const pass = startAirBattle();
  pass.phase = 'turn';
  pass.bombs = 0;
  let rearmed = false;
  for (let i = 0; i < 3600 && pass.phase === 'turn'; i++)
    rearmed ||= stepAir(pass).some((event) => event.type === 'rearm');
  assert.equal(pass.phase === 'turn', false);
  assert.equal(pass.bombs, BOMBS_PER_PASS);
  assert.ok(rearmed);
});

void test('first run leaves time to line up the nearest boat and a lock alone never fires', () => {
  const b = startAirBattle();
  const boat = b.targets
    .filter((t) => t.kind === 'craft')
    .sort((a, b) => b.position.z - a.position.z)[0];
  const start = b.aircraft.position.z;
  for (let i = 0; i < 300 && b.phase === 'approach'; i++) stepAir(b);
  assert.equal(b.phase, 'attack');
  assert.ok(start > 1690);
  assert.ok((b.aircraft.position.z - boat.position.z - AIM_NEAR) / SPEED >= 6);
  const input = {
    ...NEUTRAL,
    aim: { x: boat.position.x, z: boat.position.z, assist: 30 },
  };
  for (let i = 0; i < 60; i++) stepAir(b, input);
  assert.equal(b.aircraft.locked, boat.id);
  assert.equal(b.shots, 0);
  stepAir(b, { ...input, fire: true });
  assert.ok(b.shots > 0);
  const shots = b.shots;
  for (let i = 0; i < 60; i++) stepAir(b, input);
  assert.equal(b.shots, shots);
});

void test('the first boat can be selected and bombed well ahead of the aircraft', () => {
  const b = startAirBattle();
  for (let i = 0; i < 300 && b.phase === 'approach'; i++) stepAir(b, NEUTRAL);
  assert.equal(b.phase, 'attack');
  const boat = b.targets.find((t) => t.id === 'craft-1')!;
  const track = () => ({
    ...NEUTRAL,
    aim: { x: boat.position.x, z: boat.position.z, assist: 30 },
  });
  for (let i = 0; i < 60; i++) stepAir(b, track());
  assert.equal(b.aircraft.locked, boat.id);
  assert.ok(b.aircraft.position.z - boat.position.z > 250);
  const hit = predictImpact(bombSolution(b.aircraft, 0, bombAim(b)), b.targets);
  assert.ok(hit);
  assert.equal(bombLock(b.targets, hit.position, hit.seconds)?.id, boat.id);
  assert.equal(b.bombs, BOMBS_PER_PASS);
  stepAir(b, { ...track(), bomb: true });
  for (let i = 0; i < 250; i++) stepAir(b, NEUTRAL);
  assert.equal(b.bombs, BOMBS_PER_PASS - 1);
  assert.ok(boat.health <= 0);
});
