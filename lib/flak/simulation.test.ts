import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createFlak,
  stepFlak,
  aimFlak,
  ellipsoidHit,
  spawnAircraft,
  eyePosition,
  leadPoint,
  flakSummary,
  accuracy,
  MAGAZINE,
  EYE_BACK,
  EYE_UP,
  MAX_PITCH,
  MIN_PITCH,
  PIVOT,
  RELOAD,
  RAIDS,
  TOUCH_FUSE,
  cradlePoint,
  muzzle,
  aimDirection,
  type FlakState,
} from './simulation';
/** Lay the sight on the firing solution for a target, as a perfect gunner would. */
function layOn(s: FlakState, p: Parameters<typeof leadPoint>[1]) {
  const eye = eyePosition(s);
  // The eye rides the cradle, so settle the solution over a few passes.
  for (let n = 0; n < 4; n++) {
    const aim = leadPoint(eyePosition(s, eye), p);
    s.yaw = Math.atan2(aim.x - eye.x, -(aim.z - eye.z));
    s.pitch = Math.atan2(
      aim.y - eye.y,
      Math.hypot(aim.x - eye.x, aim.z - eye.z),
    );
  }
}
function active() {
  const s = createFlak();
  s.status = 'playing';
  return s;
}
function advance(s: ReturnType<typeof active>, seconds: number, fire = false) {
  for (let t = 0; t < seconds; t += 1 / 60) stepFlak(s, 1 / 60, fire);
}
void test('swept collision finds a fast round crossing a thin wing, and rejects a near miss', () => {
  assert.equal(
    ellipsoidHit(
      { x: 0, y: 0, z: -30 },
      { x: 0, y: 0, z: 30 },
      { x: 12, y: 1, z: 2 },
    ),
    28 / 60,
  );
  assert.equal(
    ellipsoidHit(
      { x: 0, y: 2, z: -30 },
      { x: 0, y: 2, z: 30 },
      { x: 12, y: 1, z: 2 },
    ),
    null,
  );
});
void test('pause freezes simulation, ammo and pending raid; restart creates clean state', () => {
  const s = active();
  advance(s, 2, true);
  s.status = 'paused';
  const saved = structuredClone(s);
  saved.events = [];
  stepFlak(s, 0.1, true);
  assert.deepEqual(s, saved);
  const fresh = createFlak();
  assert.equal(fresh.fired, 0);
  assert.equal(fresh.planes.length, 0);
  assert.equal(fresh.integrity, 100);
});
void test('magazine changes stop firing then restore ammunition; release stops new rounds', () => {
  const s = active();
  advance(s, 6.1, true);
  assert.equal(s.fired, 80);
  assert.ok(s.reload > 0);
  advance(s, 3.3, false);
  assert.equal(s.magazine, 80);
  assert.equal(s.reload, 0);
  assert.equal(s.fired, 80);
  advance(s, 0.2, true);
  assert.ok(s.fired > 80);
  const fired = s.fired;
  advance(s, 0.5);
  assert.equal(s.fired, fired);
});
void test('unattended transports deploy four descending troops; downing a transport stops later drops', () => {
  const s = active();
  advance(s, 14);
  assert.ok(s.troops.length >= 4);
  assert.ok(s.troops.every((t) => t.vy < 0));
  assert.ok(s.troops[0].y < 140);
  const blocked = active();
  blocked.next = RAIDS.length;
  spawnAircraft(blocked, 0);
  stepFlak(blocked, 0.01);
  blocked.planes[0].health = 0;
  advance(blocked, 8);
  assert.equal(blocked.troops.length, 0);
});
void test('bombs inherit aircraft velocity, fall under gravity and damage the defended position', () => {
  const s = active();
  s.next = RAIDS.length;
  spawnAircraft(s, 2);
  advance(s, 11);
  assert.equal(s.bombs.length, 1);
  const b = s.bombs[0],
    oldY = b.y,
    oldVy = b.vy;
  advance(s, 0.5);
  assert.ok(b.y < oldY);
  assert.ok(b.vy < oldVy);
  assert.equal(b.vx, s.planes[0].vx);
  advance(s, 7);
  assert.ok(s.integrity < 85);
});
void test('unattended full mission loses with bounded entities', () => {
  const s = active();
  let maxRounds = 0,
    maxPlanes = 0,
    maxTroops = 0;
  for (let i = 0; i < 180 * 60 && s.status === 'playing'; i++) {
    stepFlak(s, 1 / 60, true);
    maxRounds = Math.max(maxRounds, s.rounds.length);
    maxPlanes = Math.max(maxPlanes, s.planes.length);
    maxTroops = Math.max(maxTroops, s.troops.length);
  }
  assert.equal(s.status, 'lost');
  assert.ok(maxRounds <= 32);
  assert.ok(maxPlanes <= 6);
  assert.ok(maxTroops <= 20);
});
void test('leading aircraft with ballistic shots can win all three raids without direct damage cheats', () => {
  const s = active();
  for (let i = 0; i < 180 * 60 && s.status === 'playing'; i++) {
    const p = s.planes.find((p) => p.health > 0);
    if (p) layOn(s, p);
    stepFlak(s, 1 / 60, !!p);
  }
  assert.equal(s.status, 'won');
  assert.equal(s.downed, RAIDS.length);
  assert.ok(s.integrity >= 90);
  assert.ok(s.fired > 55);
  assert.ok(s.time > 92 && s.time < 135);
});
void test('aim wraps smoothly around the horizon and cannot invert over the zenith', () => {
  const s = active();
  aimFlak(s, Math.PI * 12, 9);
  assert.ok(Math.abs(s.yaw) < Math.PI);
  assert.equal(s.pitch, MAX_PITCH);
  aimFlak(s, 0, -10);
  assert.equal(s.pitch, MIN_PITCH);
});
void test('every aircraft type approaches from the same offshore bearing', () => {
  const s = active();
  RAIDS.forEach((_, i) => spawnAircraft(s, i));
  assert.deepEqual(
    new Set(s.planes.map((p) => p.kind)),
    new Set(['transport', 'bomber', 'fighter']),
  );
  for (const p of s.planes) {
    assert.ok(p.x < 0 && p.z < 0 && p.vx > 0 && p.vz > 0);
    assert.equal(p.vz / p.vx, 0.6875);
    if (p.kind !== 'transport')
      assert.ok(Math.abs(p.z - p.x * 0.6875 - 4) < 1e-8);
  }
});
void test('fighters strafe the battery with bounded ballistic rounds and climb away', () => {
  const s = active();
  s.next = RAIDS.length;
  spawnAircraft(s, 3);
  const p = s.planes[0];
  let shots = 0,
    strikes = 0,
    maxRounds = 0,
    minHeight = p.y;
  for (let i = 0; i < 12 * 60; i++) {
    stepFlak(s, 1 / 60);
    shots += s.events.filter((e) => e.kind === 'strafe').length;
    strikes += s.events.filter((e) => e.kind === 'strike').length;
    maxRounds = Math.max(maxRounds, s.enemyRounds.length);
    minHeight = Math.min(minHeight, p.y);
  }
  assert.equal(shots, 12);
  assert.equal(strikes, 12);
  assert.ok(maxRounds <= 8);
  assert.ok(s.integrity < 100 && s.integrity >= 70);
  assert.ok(minHeight < 100 && p.y > 108 && p.vy > 0);
  assert.equal(s.enemyRounds.length, 0);
});
void test('downing a strafing fighter stops future shots while released rounds still land', () => {
  const s = active();
  s.next = RAIDS.length;
  spawnAircraft(s, 3);
  while (!s.enemyRounds.length) stepFlak(s, 1 / 60);
  const p = s.planes[0],
    payload = p.payload;
  p.health = 0;
  let impacts = 0;
  for (let i = 0; i < 120; i++) {
    stepFlak(s, 1 / 60);
    assert.ok(!s.events.some((e) => e.kind === 'strafe'));
    impacts += s.events.filter((e) => e.kind === 'strike').length;
  }
  assert.equal(p.payload, payload);
  assert.ok(impacts > 0);
});
void test('pending hostile fire prevents victory and pauses with the rest of the simulation', () => {
  const s = active();
  s.next = RAIDS.length;
  s.enemyRounds.push({
    id: 1,
    x: 0,
    y: 10,
    z: 4,
    vx: 0,
    vy: -20,
    vz: 0,
    age: 0,
  });
  stepFlak(s, 0.1);
  assert.equal(s.status, 'playing');
  s.status = 'paused';
  const before = structuredClone(s.enemyRounds);
  stepFlak(s, 0.1);
  assert.deepEqual(s.enemyRounds, before);
  s.status = 'playing';
  advance(s, 1);
  assert.equal(s.status, 'won');
  assert.equal(s.integrity, 97.5);
});
void test('the complete unattended raid schedule fits the aircraft and tracer render pools', () => {
  const s = active();
  for (let i = 0; i < 150 * 60 && s.status === 'playing'; i++) {
    // Isolate pool capacity from battery defeat; do not skip any wave or attack.
    s.integrity = 100;
    stepFlak(s, 1 / 60);
    for (const kind of ['transport', 'bomber', 'fighter'])
      assert.ok(s.planes.filter((p) => p.kind === kind).length <= 3, kind);
    assert.ok(s.enemyRounds.length <= 24);
  }
  assert.equal(s.next, RAIDS.length);
  assert.equal(s.status, 'won');
});

void test('the gunner sits behind and above the breeches at every elevation, clear of the floor', () => {
  for (const pitch of [MIN_PITCH, 0.4, 0.9, MAX_PITCH])
    for (const yaw of [-2, 0, 1.3]) {
      const s = { yaw, pitch };
      const eye = eyePosition(s),
        d = aimDirection(s);
      const back =
        (PIVOT.x - eye.x) * d.x +
        (PIVOT.y - eye.y) * d.y +
        (PIVOT.z - eye.z) * d.z;
      assert.ok(Math.abs(back - EYE_BACK) < 1e-9);
      assert.ok(
        Math.abs(
          Math.hypot(eye.x - PIVOT.x, eye.y - PIVOT.y, eye.z - PIVOT.z) -
            Math.hypot(EYE_BACK, EYE_UP),
        ) < 1e-9,
      );
      // The concrete floor of the emplacement is at 4.5 m.
      assert.ok(eye.y > 4.7);
    }
  const s = active();
  const muzzles = new Set<string>();
  for (let i = 0; i < 4; i++) {
    const m = muzzle(s);
    muzzles.add(`${m.x.toFixed(3)},${m.y.toFixed(3)},${m.z.toFixed(3)}`);
    s.fired++;
  }
  assert.equal(muzzles.size, 4);
  const ahead = cradlePoint(s, 0, 0, 10);
  const d = aimDirection(s);
  assert.ok(Math.abs(ahead.x - PIVOT.x - d.x * 10) < 1e-9);
  assert.ok(Math.abs(ahead.y - PIVOT.y - d.y * 10) < 1e-9);
});
void test('the lead solution puts shells on a crossing aircraft; aiming straight at it falls behind', () => {
  const led = active();
  led.next = RAIDS.length;
  spawnAircraft(led, 2);
  for (let i = 0; i < 4 * 60 && led.planes[0].health > 0; i++) {
    layOn(led, led.planes[0]);
    stepFlak(led, 1 / 60, true);
  }
  assert.equal(led.planes[0].health, 0);
  assert.equal(led.kills.bomber, 1);
  const direct = active();
  direct.next = RAIDS.length;
  spawnAircraft(direct, 0);
  let bursts = 0;
  for (let i = 0; i < 3 * 60; i++) {
    const p = direct.planes[0],
      eye = eyePosition(direct);
    direct.yaw = Math.atan2(p.x - eye.x, -(p.z - eye.z));
    direct.pitch = Math.atan2(
      p.y - eye.y,
      Math.hypot(p.x - eye.x, p.z - eye.z),
    );
    stepFlak(direct, 1 / 60, true);
    bursts += direct.events.filter((e) => e.kind === 'burst').length;
  }
  assert.equal(direct.hits, 0);
  // Near misses burst beside the aircraft so the gunner can correct.
  assert.ok(bursts > 10);
});
void test('kills in quick succession build a scoring streak that lapses after a lull', () => {
  const s = active();
  s.next = RAIDS.length;
  spawnAircraft(s, 0);
  spawnAircraft(s, 1);
  s.planes[1].x += 60;
  s.planes[1].z += 41.25;
  // A distant third aircraft keeps the battle running after the two kills.
  spawnAircraft(s, 2);
  const points: number[] = [];
  for (let i = 0; i < 8 * 60 && s.downed < 2; i++) {
    const p = s.planes.find((p) => p.health > 0);
    if (p) layOn(s, p);
    stepFlak(s, 1 / 60, !!p);
    for (const e of s.events) if (e.kind === 'down') points.push(e.points!);
  }
  assert.deepEqual(points, [200, 250]);
  assert.equal(s.score, 450);
  assert.equal(s.bestStreak, 2);
  assert.ok(accuracy(s) > 0.1 && accuracy(s) <= 1);
  advance(s, 7.2);
  assert.equal(s.streak, 0);
  assert.equal(s.bestStreak, 2);
});
void test('a falling bomb can be shot out of the air before it reaches the battery', () => {
  const s = active();
  s.next = RAIDS.length;
  spawnAircraft(s, 2);
  let dropped = 0;
  while (!s.bombs.length) {
    stepFlak(s, 1 / 60);
    dropped += s.events.filter((e) => e.kind === 'bombdrop').length;
  }
  assert.equal(dropped, 1);
  s.planes.length = 0;
  let saved = 0;
  for (let i = 0; i < 6 * 60 && s.bombs.length; i++) {
    layOn(s, s.bombs[0]);
    stepFlak(s, 1 / 60, true);
    saved += s.events.filter((e) => e.kind === 'bombkill').length;
  }
  assert.equal(saved, 1);
  assert.equal(s.bombsStopped, 1);
  assert.equal(s.integrity, 100);
  assert.equal(s.score, 150);
});
void test('the gunner can change magazines early; the trigger clicks dry until the new one is in', () => {
  const s = active();
  advance(s, 0.5, true);
  const fired = s.fired;
  assert.ok(fired > 0 && fired < MAGAZINE);
  stepFlak(s, 1 / 60, false, true);
  assert.ok(s.events.some((e) => e.kind === 'reload'));
  assert.ok(s.reload > 0);
  let dry = 0,
    ready = 0;
  for (let i = 0; i < (RELOAD + 0.1) * 60; i++) {
    stepFlak(s, 1 / 60, i < (RELOAD - 0.3) * 60, true);
    dry += s.events.filter((e) => e.kind === 'dry').length;
    ready += s.events.filter((e) => e.kind === 'ready').length;
  }
  assert.equal(s.fired, fired);
  assert.ok(dry >= 3 && dry <= 12);
  assert.equal(ready, 1);
  assert.equal(s.magazine, MAGAZINE);
  // A full magazine is never thrown away.
  stepFlak(s, 1 / 60, false, true);
  assert.equal(s.reload, 0);
});
void test('each raid is announced once and the lull between raids repairs the battery', () => {
  const s = active();
  const raids: number[] = [];
  s.integrity = 40;
  for (let i = 0; i < 70 * 60; i++) {
    const before = s.integrity;
    stepFlak(s, 1 / 60);
    for (const e of s.events)
      if (e.kind === 'raid') {
        raids.push(e.value!);
        if (e.value! > 1) assert.ok(s.integrity >= before + 9);
      }
    s.integrity = Math.max(s.integrity, 40);
  }
  assert.deepEqual(raids, [1, 2, 3]);
  assert.equal(s.raid, 3);
});
void test('landings, escapes and bomb blasts are reported with the damage they cause', () => {
  const s = active();
  let landings = 0,
    escapes = 0,
    blasts = 0;
  for (let i = 0; i < 60 * 60; i++) {
    s.integrity = 100;
    stepFlak(s, 1 / 60);
    for (const e of s.events) {
      if (e.kind === 'landing') landings += e.value!;
      if (e.kind === 'escape') escapes += e.value!;
      if (e.kind === 'blast') blasts += e.value!;
    }
  }
  assert.ok(landings >= 12 * 6);
  assert.ok(escapes >= 6);
  assert.ok(blasts > 20);
  assert.ok(s.landed >= 12 && s.escaped >= 2);
});
void test('a wider fuse allowance turns near misses into hits for touch players', () => {
  const tally = (fuse: number) => {
    const s = createFlak(fuse);
    s.status = 'playing';
    s.next = RAIDS.length;
    spawnAircraft(s, 0);
    for (let i = 0; i < 4 * 60; i++) {
      const p = s.planes[0];
      if (!p || p.health <= 0) break;
      layOn(s, p);
      // Hold the sight a little high: outside the mouse fuse, inside the touch one.
      s.pitch += 0.0095;
      stepFlak(s, 1 / 60, true);
    }
    return s.hits;
  };
  assert.equal(tally(1.3), 0);
  assert.ok(tally(TOUCH_FUSE) >= 4);
});
void test('the summary rewards a clean defence and gives nothing for a lost battery', () => {
  const s = active();
  s.status = 'won';
  s.integrity = 90;
  s.downed = RAIDS.length;
  s.fired = 200;
  s.hits = 50;
  s.score = 5000;
  const clean = flakSummary(s);
  assert.equal(clean.stars, 3);
  assert.equal(clean.total, 5000 + 1800 + 375);
  s.integrity = 55;
  assert.equal(flakSummary(s).stars, 2);
  s.integrity = 20;
  assert.equal(flakSummary(s).stars, 1);
  s.status = 'lost';
  s.integrity = 0;
  const lost = flakSummary(s);
  assert.equal(lost.stars, 0);
  assert.equal(lost.integrityBonus, 0);
});
void test('an imprecise gunner following the lead mark scores early and comes through the first raid', () => {
  for (const seed of [7919, 15838, 23757]) {
    const s = active();
    let r = seed;
    const rand = () =>
      (r = (Math.imul(r, 1664525) + 1013904223) >>> 0) / 4294967296;
    const gauss = () =>
      Math.sqrt(-2 * Math.log(rand() + 1e-9)) * Math.cos(6.283 * rand());
    const sigma = (2.5 * Math.PI) / 180,
      dt = 1 / 60;
    let ex = 0,
      ey = 0,
      firstKill = -1,
      last = -1,
      reaction = 0;
    while (s.status === 'playing' && s.time < 34) {
      ex += -ex * 2 * dt + gauss() * sigma * Math.sqrt(4 * dt);
      ey += -ey * 2 * dt + gauss() * sigma * Math.sqrt(4 * dt);
      const eye = eyePosition(s);
      const p = s.planes.find((p) => p.health > 0);
      let fire = false;
      if (p) {
        if (p.id !== last) {
          last = p.id;
          reaction = 0.45;
        }
        reaction -= dt;
        if (reaction <= 0) {
          const aim = leadPoint(eye, p);
          const yaw = Math.atan2(aim.x - eye.x, -(aim.z - eye.z)) + ex;
          const pitch =
            Math.atan2(
              aim.y - eye.y,
              Math.hypot(aim.x - eye.x, aim.z - eye.z),
            ) + ey;
          const dy = Math.atan2(Math.sin(yaw - s.yaw), Math.cos(yaw - s.yaw)),
            dp = pitch - s.pitch;
          const miss = Math.hypot(dy, dp),
            step = Math.min(miss, 0.9 * dt);
          if (miss > 1e-6) aimFlak(s, (dy / miss) * step, (dp / miss) * step);
          fire = miss < 0.07;
        }
      }
      stepFlak(s, dt, fire);
      if (firstKill < 0 && s.downed) firstKill = s.time;
    }
    assert.ok(firstKill > 0 && firstKill < 15, `first kill at ${firstKill}`);
    assert.ok(s.integrity >= 55, `integrity ${s.integrity}`);
  }
});
