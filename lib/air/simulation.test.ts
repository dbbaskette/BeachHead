import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createAirBattle, startAirBattle, stepAir } from './simulation';
import { NEUTRAL } from './types';
import { flightPad, flightSwipe } from './input';
import {
  bombSolution,
  CONVERGENCE,
  firstSurface,
  gunSolutions,
  predictImpact,
  projectilePoint,
  bombLock,
  releaseBomb,
} from './weapons';
import {
  BOMBS_PER_PASS,
  SPEED,
  steerToLane,
  CORRIDOR,
  CRUISE_ALTITUDE,
  MIN_ALTITUDE,
  MAX_ALTITUDE,
  GUNS,
  RACKS,
  hardpoint,
  steerRelative,
  settleFlight,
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

void test('both streams meet at the same point on the plane axis as it turns', () => {
  const b = startAirBattle();
  b.phase = 'attack';
  for (const heading of [0, 0.45, Math.PI]) {
    const f = b.aircraft;
    Object.assign(f, { heading, pitch: -0.2, bank: 0.3 });
    const fixed = hardpoint(f, CONVERGENCE);
    const shots = gunSolutions(f);
    for (const shot of shots) {
      const time =
        new THREE.Vector3().copy(fixed).distanceTo(shot.origin) /
        new THREE.Vector3().copy(shot.velocity).length();
      assert.ok(
        new THREE.Vector3()
          .copy(projectilePoint(shot, time))
          .distanceTo(fixed) < 1e-8,
      );
    }
    steerToLane(b, f.position.x + 100);
    assert.deepEqual(
      gunSolutions(f),
      shots,
      'a new course cannot move the sight ahead of the plane',
    );
  }
});

void test('a release keeps its original motion even when the plane changes course', () => {
  const b = startAirBattle();
  b.phase = 'attack';
  for (let i = 0; i < 30; i++) stepAir(b, { ...NEUTRAL, x: 1, y: -0.5 });
  const f = b.aircraft;
  const before = { ...f.velocity };
  const bomb = releaseBomb(b)!;
  assert.deepEqual(bomb.velocity, before);
  assert.notEqual(bomb.velocity, f.velocity);
  const expected = projectilePoint(bomb, 1);
  for (let i = 0; i < 60; i++) stepAir(b, { ...NEUTRAL, x: -1, y: 1 });
  assert.ok(f.velocity.x < 0 && before.x > 0);
  assert.ok(
    new THREE.Vector3().copy(bomb.position).distanceTo(expected) < 1e-7,
  );
  assert.ok(bomb.position.y < bomb.origin.y);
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

void test('first run leaves time to steer, and only a deliberate press fires', () => {
  const b = startAirBattle();
  const boat = b.targets.find((t) => t.id === 'craft-1')!;
  for (let i = 0; i < 300 && b.phase === 'approach'; i++) stepAir(b);
  assert.equal(b.phase, 'attack');
  assert.ok((b.aircraft.position.z - boat.position.z) / SPEED >= 8);
  steerToLane(b, boat.position.x);
  for (let i = 0; i < 60; i++) stepAir(b);
  assert.equal(b.shots, 0);
  stepAir(b, { ...NEUTRAL, fire: true });
  assert.equal(b.shots, 2);
  for (let i = 0; i < 60; i++) stepAir(b);
  assert.equal(b.shots, 2);
});

void test('one tap changes course once and the first boat crosses the natural drop ring', () => {
  const b = startAirBattle();
  for (let i = 0; i < 300 && b.phase === 'approach'; i++) stepAir(b);
  const boat = b.targets.find((t) => t.id === 'craft-1')!;
  const lane = boat.position.x;
  steerToLane(b, lane);
  const preview = () => predictImpact(bombSolution(b.aircraft, 0), b.targets)!;
  const early = preview();
  assert.equal(bombLock(b.targets, early.position, early.seconds), null);
  let window = 0;
  for (let i = 0; i < 330; i++) {
    stepAir(b);
    if (i % 3 !== 0) continue;
    const hit = preview();
    if (bombLock(b.targets, hit.position, hit.seconds)?.id === boat.id)
      window++;
    if (window === 7) break;
  }
  assert.equal(window, 7);
  assert.ok(Math.abs(b.aircraft.position.x - lane) < 1);
  assert.ok(boat.position.x - lane > 5);
  assert.ok(b.aircraft.position.z - boat.position.z > 180);
  assert.equal(b.bombs, BOMBS_PER_PASS);
  stepAir(b, { ...NEUTRAL, bomb: true });
  for (let i = 0; i < 260; i++) stepAir(b);
  assert.equal(b.bombs, BOMBS_PER_PASS - 1);
  assert.ok(boat.health <= 0);
});

void test('level steering ignores vertical drift and eases to a stop without reversing', () => {
  const b = startAirBattle();
  for (let i = 0; i < 60; i++)
    stepAir(b, { ...NEUTRAL, steering: 'level', x: 0.8, y: 1 });
  assert.equal(b.aircraft.position.y, CRUISE_ALTITUDE);
  const start = b.aircraft.offset;
  assert.ok(start > 20);
  settleFlight(b, 'level');
  for (let i = 0; i < 90; i++) {
    const previous = b.aircraft.offset;
    stepAir(b, { ...NEUTRAL, steering: 'level' });
    assert.ok(b.aircraft.offset >= previous - 1e-6);
  }
  assert.ok(b.aircraft.offset - start < 5);
  assert.ok(Math.abs(b.aircraft.lateralSpeed) < 0.02);
  steerRelative(b, -45, 0);
  const lane = b.aircraft.desiredOffset;
  for (let i = 0; i < 120; i++) stepAir(b, { ...NEUTRAL, steering: 'level' });
  assert.ok(Math.abs(b.aircraft.offset - lane) < 0.01);
});

void test('smooth thumb movement separates both axes and eases out at the selected altitude', () => {
  const b = startAirBattle();
  const f = b.aircraft;
  const neutral = { ...NEUTRAL, steering: 'smooth' } as const;
  for (const gain of [0.65, 1, 1.4]) {
    const x = flightPad(28, 8, 42, gain);
    const y = flightPad(4, -22, 42, gain);
    assert.ok(x.x > 0 && x.y === 0 && y.x === 0 && y.y < 0);
    assert.deepEqual(flightPad(28, -22, 42, gain), { x: x.x, y: y.y });
    assert.ok(Math.abs(y.y) < Math.abs(flightPad(4, -34, 42, gain).y));
  }
  steerToLane(b, f.position.x + 65);
  const target = f.desiredOffset;
  const swipe = flightSwipe(3, -65, 1);
  settleFlight(b, 'smooth', false, true);
  steerRelative(b, swipe.x, swipe.y);
  for (let i = 0; i < 180; i++) stepAir(b, neutral);
  assert.ok(Math.abs(f.offset - target) < 0.1);
  assert.ok(f.position.y > CRUISE_ALTITUDE + 10);
  const pad = flightPad(0, 30, 42, 1);
  for (let i = 0; i < 60; i++) stepAir(b, { ...neutral, y: -pad.y });
  const release = f.position.y;
  assert.ok(f.velocity.y < -4 && f.velocity.y > -8);
  settleFlight(b, 'smooth', false, true);
  for (let i = 0; i < 90; i++) {
    const oldHeight = f.position.y;
    stepAir(b, neutral);
    assert.ok(f.position.y <= oldHeight + 1e-6);
  }
  assert.ok(release - f.position.y < 1);
  assert.ok(Math.abs(f.velocity.y) < 0.01);
  assert.equal(b.bombs, BOMBS_PER_PASS);
  assert.equal(b.shots, 0);
});

void test('smooth altitude stays bounded and the pad can immediately reverse at either limit', () => {
  const b = startAirBattle();
  for (const y of [1, -1]) {
    const input = { ...NEUTRAL, steering: 'smooth', y } as const;
    for (let i = 0; i < 1050; i++) stepAir(b, input);
    const f = b.aircraft;
    assert.ok(
      Math.abs(f.position.y - (y === 1 ? MAX_ALTITUDE : MIN_ALTITUDE)) < 0.01,
    );
    assert.ok(Math.abs(f.velocity.y) < 0.01);
    stepAir(b, { ...input, y: -y });
    assert.ok(f.velocity.y * y < 0);
  }
});

void test('a vertical correction rescues a late mobile drop and a damaging splash registers as a hit', () => {
  function play(pixels: number) {
    const b = startAirBattle();
    const boat = b.targets[1];
    const pad = flightPad(0, pixels, 42, 1);
    const release = 568; // Late for level flight, before the next boat enters range.
    for (let i = 0; i < 900; i++) {
      if (i === 265) steerToLane(b, boat.position.x);
      if (i === release + 3) settleFlight(b, 'smooth', false, true);
      const events = stepAir(b, {
        ...NEUTRAL,
        steering: 'smooth',
        y: i > 510 && i < release + 3 ? -pad.y : 0,
        bomb: i === release,
      });
      const impact = events.find((e) => e.type === 'impact' && e.bomb);
      if (impact?.type === 'impact') {
        assert.equal(b.bombs, BOMBS_PER_PASS - 1);
        assert.equal(b.shots, 0);
        return {
          damaged: impact.damaged,
          water: impact.water,
          sunk: boat.health <= 0,
        };
      }
    }
    assert.fail('expected one manual drop');
  }
  assert.deepEqual(play(0), { damaged: false, water: true, sunk: false });
  assert.deepEqual(play(30), { damaged: true, water: true, sunk: true });
});

void test('pilots retain steering and can evade flak through extraction', () => {
  const b = startAirBattle();
  b.pass = 2;
  b.phase = 'exit';
  for (let i = 0; i < 60; i++) stepAir(b, { ...NEUTRAL, x: 1, y: 1 });
  assert.ok(b.aircraft.offset > 10);
  assert.ok(b.aircraft.position.y > CRUISE_ALTITUDE);
});
void test('denying cargo delays the southern flak on the last approach', () => {
  const b = startAirBattle();
  b.phase = 'turn';
  b.pass = 1;
  b.phaseTime = 5.999;
  b.deniedCargo = 2;
  stepAir(b);
  assert.equal(b.pass, 2);
  const guns = b.targets.filter((t) => t.kind === 'flak' && t.position.z < 0);
  assert.ok(guns.length && guns.every((t) => t.nextFire >= b.time + 24));
});
