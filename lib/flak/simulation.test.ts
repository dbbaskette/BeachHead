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
  groundHeight,
  ASSAULT_DAMAGE,
  ASSAULT_RANGE,
  BATTERY,
  DIVE_WARNING,
  FUSE,
  MAGAZINE,
  EYE_BACK,
  EYE_UP,
  MAX_PITCH,
  MIN_PITCH,
  PIVOT,
  POOL,
  RAID_COUNT,
  RELOAD,
  REPAIR,
  SORTIES,
  STRAFE_DAMAGE,
  STRAFE_RANGE,
  STRAFE_ROUNDS,
  TOUCH_FUSE,
  TROOP_POOL,
  cradlePoint,
  muzzle,
  aimDirection,
  type AircraftKind,
  type FlakState,
  type Trooper,
} from './simulation';
/** Index of the first sortie of a kind: a transport, a lone bomber, an escort. */
const first = (kind: AircraftKind) => SORTIES.findIndex((s) => s.kind === kind);
const TRANSPORT = first('transport'),
  BOMBER = first('bomber'),
  FIGHTER = first('fighter');
const rangeOf = (p: { x: number; z: number }) =>
  Math.hypot(p.x - BATTERY.x, p.z - BATTERY.z);
/** A battle with no more aircraft due, for testing one thing at a time. */
function empty(fuse = FUSE) {
  const s = createFlak(fuse);
  s.status = 'playing';
  s.next = SORTIES.length;
  return s;
}
/** Put a paratrooper on the ground at a point, as if it had just landed. */
function land(s: FlakState, x: number, z: number): Trooper {
  const t: Trooper = {
    id: ++s.serial,
    x,
    y: Math.max(0, groundHeight(x, z)),
    z,
    age: 30,
    health: 1,
    vx: 0,
    vy: 0,
    vz: 0,
    state: 'ground',
    ground: 0,
  };
  s.troops.push(t);
  return t;
}
type Skill = {
  /** Aim wander in degrees. */
  error: number;
  /** Seconds to pick up a new target. */
  reaction: number;
  /** Traverse rate in radians per second. */
  slew: number;
  /** Whether the gunner lowers the guns onto landed troops. */
  ground: boolean;
  /** Which aircraft of a mixed group to go for first, if not the nearest threat. */
  prefer?: AircraftKind;
};
/**
 * A gunner who follows the lead marks with a wandering aim, taking the most
 * urgent target first: bombs, diving fighters, loaded bombers and transports,
 * escorts, parachutes, then troops on the beach.
 */
function gunner(s: FlakState, skill: Skill, seed: number, until = 400) {
  let r = (seed * 7919) >>> 0;
  const rand = () =>
    (r = (Math.imul(r, 1664525) + 1013904223) >>> 0) / 4294967296;
  const gauss = () =>
    Math.sqrt(-2 * Math.log(rand() + 1e-9)) * Math.cos(6.283 * rand());
  const sigma = (skill.error * Math.PI) / 180,
    dt = 1 / 60;
  let ex = 0,
    ey = 0,
    last = -1,
    reaction = 0,
    firstKill = -1,
    firstScore = -1,
    strafed = 0,
    bombed = 0,
    drops = 0;
  const afterRaid: number[] = [];
  while (s.status === 'playing' && s.time < until) {
    ex += -ex * 2 * dt + gauss() * sigma * Math.sqrt(4 * dt);
    ey += -ey * 2 * dt + gauss() * sigma * Math.sqrt(4 * dt);
    const eye = eyePosition(s);
    let target: Parameters<typeof leadPoint>[1] | null = null,
      id = -1,
      urgency = -Infinity;
    const consider = (
      t: Parameters<typeof leadPoint>[1],
      tid: number,
      score: number,
    ) => {
      if (tid === last) score += 6;
      if (score > urgency) {
        urgency = score;
        target = t;
        id = tid;
      }
    };
    for (const b of s.bombs) consider(b, b.id, 100);
    for (const p of s.planes) {
      if (p.health <= 0) continue;
      const d = Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z);
      if (d > 1000) continue;
      const boost = skill.prefer === p.kind ? 40 : 0;
      if (p.kind === 'fighter')
        consider(
          p,
          p.id,
          p.mode === 'dive'
            ? 90 + boost
            : p.mode === 'escort'
              ? 58 - d / 100 + boost
              : 5,
        );
      else if (p.kind === 'bomber')
        consider(p, p.id, p.payload ? 70 - d / 100 + boost : 8);
      else consider(p, p.id, p.payload ? 64 - d / 100 : 18);
    }
    for (const t of s.troops) {
      if (t.health <= 0 || t.state === 'spent') continue;
      if (t.state === 'air') {
        if (t.age > 0.7)
          consider({ ...t, y: t.y + 5 }, t.id, 40 + (160 - t.y) / 12);
      } else if (skill.ground) {
        const d = rangeOf(t);
        if (Math.atan2(t.y + 1.4 - eye.y, d) > MIN_PITCH + 0.01)
          consider({ ...t, y: t.y + 1.2 }, t.id, 55 - d / 40);
      }
    }
    let fire = false;
    if (target) {
      if (id !== last) {
        last = id;
        reaction = skill.reaction;
      }
      reaction -= dt;
      if (reaction <= 0) {
        const aim = leadPoint(eye, target);
        const yaw = Math.atan2(aim.x - eye.x, -(aim.z - eye.z)) + ex;
        const pitch =
          Math.atan2(aim.y - eye.y, Math.hypot(aim.x - eye.x, aim.z - eye.z)) +
          ey;
        const dy = Math.atan2(Math.sin(yaw - s.yaw), Math.cos(yaw - s.yaw)),
          dp = pitch - s.pitch;
        const miss = Math.hypot(dy, dp),
          step = Math.min(miss, skill.slew * dt);
        if (miss > 1e-6) aimFlak(s, (dy / miss) * step, (dp / miss) * step);
        fire = miss < 0.07;
      }
    }
    const raid = s.raid;
    stepFlak(s, dt, fire);
    if (s.raid !== raid && raid) afterRaid.push(s.integrity - REPAIR);
    if (firstKill < 0 && s.downed) firstKill = s.time;
    if (firstScore < 0 && s.score) firstScore = s.time;
    for (const e of s.events) {
      if (e.kind === 'strike') strafed += e.value!;
      if (e.kind === 'blast') bombed += e.value!;
      if (e.kind === 'bombdrop') drops++;
    }
  }
  return { firstKill, firstScore, afterRaid, strafed, bombed, drops };
}
const SLOPPY: Skill = { error: 4, reaction: 0.7, slew: 0.8, ground: false };
const CASUAL: Skill = { error: 2.5, reaction: 0.55, slew: 0.9, ground: false };
const COMPETENT: Skill = { error: 1.5, reaction: 0.45, slew: 1, ground: true };
/** Metres high of the target that a mouse fuse misses by and a touch fuse does not. */
const HIGH = 6;
/** Sorties that arrive together at a given time, spawned into an otherwise empty sky. */
function group(s: FlakState, at: number) {
  SORTIES.forEach((sortie, i) => {
    if (sortie.at === at) spawnAircraft(s, i);
  });
}
const count = (s: FlakState, kind: string) =>
  s.events.filter((e) => e.kind === kind).length;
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
void test('unattended transports drop four paratroopers each along the shore; downing one stops its drops', () => {
  const s = active();
  advance(s, 14);
  assert.equal(s.troops.length, 8);
  assert.ok(s.troops.every((t) => t.state === 'air' && t.vy < 0));
  assert.ok(s.troops[0].y < 140);
  // They come down well out from the battery, not on top of it.
  assert.ok(s.troops.every((t) => rangeOf(t) > 100));
  const blocked = empty();
  spawnAircraft(blocked, TRANSPORT);
  stepFlak(blocked, 0.01);
  blocked.planes[0].health = 0;
  advance(blocked, 8);
  assert.equal(blocked.troops.length, 0);
  // The stick starts leaving as soon as the transport is in view, so even a
  // quick kill leaves parachutes in the air: they are never simply absent.
  const late = empty();
  spawnAircraft(late, TRANSPORT);
  advance(late, 2);
  late.planes[0].health = 0;
  advance(late, 8);
  assert.equal(late.troops.length, 2);
  assert.ok(late.troops.every((t) => t.state === 'air' && t.health > 0));
});
void test('bombs inherit aircraft velocity, fall under gravity and damage the defended position', () => {
  const s = empty();
  spawnAircraft(s, BOMBER);
  let dropped = -1;
  for (let i = 0; i < 14 * 60 && !s.bombs.length; i++) stepFlak(s, 1 / 60);
  dropped = s.time;
  // The faster bombers of this round are over the battery sooner than before.
  assert.ok(dropped > 8 && dropped < 10.5, `dropped at ${dropped}`);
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
void test('unattended full mission loses in the second raid with bounded entities', () => {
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
  assert.equal(s.raid, 2);
  assert.ok(maxRounds <= 32);
  assert.ok(maxPlanes <= POOL.bomber + POOL.transport + POOL.fighter);
  assert.ok(maxTroops <= TROOP_POOL);
});
void test('a steady gunner who takes the most urgent target can win all three raids without direct damage cheats', () => {
  const s = active();
  gunner(s, { error: 0, reaction: 0.1, slew: 1.6, ground: true }, 1);
  assert.equal(s.status, 'won');
  assert.equal(s.raid, RAID_COUNT);
  assert.ok(s.downed >= SORTIES.length - 6, `downed ${s.downed}`);
  assert.ok(s.integrity >= 85, `integrity ${s.integrity}`);
  assert.ok(s.fired > 200);
});
void test('aim wraps smoothly around the horizon and cannot invert over the zenith', () => {
  const s = active();
  aimFlak(s, Math.PI * 12, 9);
  assert.ok(Math.abs(s.yaw) < Math.PI);
  assert.equal(s.pitch, MAX_PITCH);
  aimFlak(s, 0, -10);
  assert.equal(s.pitch, MIN_PITCH);
  // Ten degrees of depression: enough to rake the beach, not to shoot the floor.
  assert.ok(MIN_PITCH < -0.1 && MIN_PITCH >= -0.18);
});
void test('every aircraft type approaches from the same offshore bearing', () => {
  const s = active();
  SORTIES.forEach((_, i) => spawnAircraft(s, i));
  assert.deepEqual(
    new Set(s.planes.map((p) => p.kind)),
    new Set(['transport', 'bomber', 'fighter']),
  );
  s.planes.forEach((p, i) => {
    assert.ok(p.x < 0 && p.z < 0 && p.vx > 0 && p.vz > 0);
    assert.ok(Math.abs(p.vz / p.vx - 0.6875) < 1e-12);
    // A bomber on the centre lane is tracking straight over the battery.
    if (p.kind === 'bomber' && SORTIES[i].lane === 0)
      assert.ok(Math.abs(p.z - p.x * 0.6875 - BATTERY.z) < 1e-8);
    // Transports run in along the shore, well to seaward of the bomber track.
    if (p.kind === 'transport') assert.ok(SORTIES[i].lane <= -150);
  });
});
void test('the raid schedule grows: more aircraft each raid, every bomber group after the first escorted, bigger escorts later', () => {
  const of = (raid: number, kind?: AircraftKind) =>
    SORTIES.filter((s) => s.raid === raid && (!kind || s.kind === kind));
  assert.equal(SORTIES.at(-1)!.raid, RAID_COUNT);
  for (let raid = 1; raid <= RAID_COUNT; raid++)
    for (const kind of ['transport', 'bomber', 'fighter'] as const)
      assert.ok(of(raid, kind).length > 0, `raid ${raid} ${kind}`);
  assert.ok(of(1).length < of(2).length && of(2).length < of(3).length);
  assert.ok(of(1, 'fighter').length < of(2, 'fighter').length);
  assert.ok(of(2, 'fighter').length < of(3, 'fighter').length);
  // Escorts come in formations of two or three with a bomber group.
  const formations = new Map<number, number>();
  for (const f of SORTIES.filter((s) => s.kind === 'fighter')) {
    formations.set(f.at, (formations.get(f.at) ?? 0) + 1);
    assert.ok(
      SORTIES.some(
        (b) => b.kind === 'bomber' && b.at === f.at && b.lane === f.lane,
      ),
    );
  }
  for (const size of formations.values()) assert.ok(size === 2 || size === 3);
  assert.equal(Math.max(...[...formations.values()].slice(-2)), 3);
  // Raid 1 opens with parachutes and a lone bomber before the first escort.
  assert.equal(SORTIES[0].kind, 'transport');
  assert.ok(SORTIES.find((s) => s.kind === 'fighter')!.at >= 20);
  // Groups overlap in the later raids: a new one arrives before the last has passed.
  const starts = (raid: number) => [...new Set(of(raid).map((s) => s.at))];
  assert.ok(starts(3).length >= 6);
  // Sorties are spawned in order.
  for (let i = 1; i < SORTIES.length; i++)
    assert.ok(SORTIES[i].at >= SORTIES[i - 1].at);
});
void test('escorts hold formation on their bomber, weaving beside it, until they are in range of the battery', () => {
  const s = empty();
  group(s, SORTIES[FIGHTER].at);
  const bomber = s.planes.find((p) => p.kind === 'bomber')!,
    escorts = s.planes.filter((p) => p.kind === 'fighter');
  assert.equal(escorts.length, 2);
  const side = (p: (typeof escorts)[number]) =>
    (p.x - p.tx) * -0.5665 + (p.z - p.tz) * 0.824;
  const swings = escorts.map(() => ({ min: Infinity, max: -Infinity }));
  let banked = 0;
  for (let i = 0; i < 5.5 * 60; i++) {
    stepFlak(s, 1 / 60);
    escorts.forEach((p, n) => {
      assert.equal(p.mode, 'escort');
      const gap = Math.hypot(p.x - bomber.x, p.y - bomber.y, p.z - bomber.z);
      assert.ok(gap > 25 && gap < 90, `gap ${gap}`);
      swings[n].min = Math.min(swings[n].min, side(p));
      swings[n].max = Math.max(swings[n].max, side(p));
      banked = Math.max(banked, Math.abs(p.roll));
    });
  }
  // Each crosses its station both ways and banks as it does.
  for (const swing of swings) assert.ok(swing.min < -10 && swing.max > 10);
  assert.ok(banked > 0.15 && banked < 1.2);
  // One flies on each wing of the bomber.
  const across = escorts.map(
    (p) => (p.tx - bomber.x) * -0.5665 + (p.tz - bomber.z) * 0.824,
  );
  assert.ok(across[0] > 30 && across[1] < -30);
});
void test('escorts peel off one after another, warn before they fire, strafe a bounded burst and climb away', () => {
  const s = empty();
  group(s, SORTIES[FIGHTER].at);
  assert.equal(s.planes.filter((p) => p.kind === 'fighter').length, 2);
  const dives: number[] = [];
  let firstShot = -1,
    shots = 0,
    strikes = 0,
    maxRounds = 0,
    lowest = Infinity,
    shotRange = 0,
    lost = 0;
  for (let i = 0; i < 26 * 60; i++) {
    stepFlak(s, 1 / 60);
    for (const e of s.events) {
      if (e.kind === 'dive') {
        dives.push(s.time);
        assert.equal(e.target, 'fighter');
      }
      if (e.kind === 'strafe') {
        if (firstShot < 0) firstShot = s.time;
        shots++;
        shotRange = Math.max(shotRange, rangeOf(e.at));
      }
      if (e.kind === 'strike') {
        strikes++;
        lost += e.value!;
      }
    }
    maxRounds = Math.max(maxRounds, s.enemyRounds.length);
    for (const p of s.planes)
      if (p.kind === 'fighter') lowest = Math.min(lowest, p.y);
  }
  assert.equal(dives.length, 2);
  // The wingman follows his leader in rather than diving with him.
  assert.ok(dives[1] - dives[0] > 0.8, `dives ${dives.join(', ')}`);
  // The warning comes first: time to turn the guns onto the diver.
  assert.ok(
    firstShot - dives[0] >= DIVE_WARNING,
    `warning ${firstShot - dives[0]}`,
  );
  assert.ok(shotRange <= STRAFE_RANGE + 1);
  assert.equal(shots, 2 * STRAFE_ROUNDS);
  assert.equal(strikes, shots);
  assert.ok(maxRounds <= 2 * STRAFE_ROUNDS);
  // Some of each burst falls wide: a pass hurts without gutting the battery.
  assert.ok(lost > 0 && lost < 2 * STRAFE_ROUNDS * STRAFE_DAMAGE);
  assert.equal(lost % STRAFE_DAMAGE, 0);
  // They pull out above the guns and are gone, leaving only the bomber's work.
  assert.ok(lowest > 25 && lowest < 110, `lowest ${lowest}`);
  assert.equal(s.planes.filter((p) => p.kind === 'fighter').length, 0);
  assert.equal(s.enemyRounds.length, 0);
});
void test('a gunner who turns on the diver during the warning takes no hits from it', () => {
  const s = empty();
  spawnAircraft(s, FIGHTER);
  const p = s.planes[0];
  let warned = false,
    shots = 0;
  for (let i = 0; i < 26 * 60 && s.planes.length; i++) {
    if (warned && p.health > 0) layOn(s, p);
    stepFlak(s, 1 / 60, warned && p.health > 0);
    warned ||= count(s, 'dive') > 0;
    shots += count(s, 'strafe');
  }
  assert.ok(warned);
  assert.equal(shots, 0);
  assert.equal(s.kills.fighter, 1);
  assert.equal(s.integrity, 100);
  assert.equal(s.status, 'won');
});
void test('bombers or escorts first is a real choice: one costs strafing passes, the other leaves more bombs to fall', () => {
  const tally = (prefer: AircraftKind) => {
    const total = { strafed: 0, drops: 0, fighters: 0, bombers: 0 };
    for (const seed of [1, 2, 3, 4]) {
      const s = active();
      const run = gunner(s, { ...COMPETENT, prefer }, seed);
      total.strafed += run.strafed;
      total.drops += run.drops;
      total.fighters += s.kills.fighter;
      total.bombers += s.kills.bomber;
    }
    return total;
  };
  const bombersFirst = tally('bomber'),
    escortsFirst = tally('fighter');
  assert.ok(bombersFirst.bombers > escortsFirst.bombers);
  assert.ok(escortsFirst.fighters > bombersFirst.fighters);
  // Leave the escorts and they strafe; leave the bombers and they bomb.
  assert.ok(
    bombersFirst.strafed > escortsFirst.strafed + 40,
    `strafed ${bombersFirst.strafed} v ${escortsFirst.strafed}`,
  );
  assert.ok(
    escortsFirst.drops > bombersFirst.drops + 8,
    `drops ${escortsFirst.drops} v ${bombersFirst.drops}`,
  );
});
void test('downing a strafing fighter stops future shots while released rounds still land', () => {
  const s = empty();
  spawnAircraft(s, FIGHTER);
  while (!s.enemyRounds.length) stepFlak(s, 1 / 60);
  const p = s.planes[0],
    payload = p.payload;
  assert.ok(payload > 0 && payload < STRAFE_ROUNDS);
  p.health = 0;
  let impacts = 0;
  for (let i = 0; i < 120; i++) {
    stepFlak(s, 1 / 60);
    assert.equal(count(s, 'strafe'), 0);
    impacts += count(s, 'strike');
  }
  assert.equal(p.payload, payload);
  assert.ok(impacts > 0);
});
void test('pending hostile fire prevents victory and pauses with the rest of the simulation', () => {
  const s = empty();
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
  assert.equal(s.integrity, 100 - STRAFE_DAMAGE);
});
void test('the complete unattended raid schedule fits the aircraft, paratrooper and tracer render pools', () => {
  const s = active();
  let most = 0;
  for (let i = 0; i < 240 * 60 && s.status === 'playing'; i++) {
    // Isolate pool capacity from battery defeat; do not skip any wave or attack.
    s.integrity = 100;
    stepFlak(s, 1 / 60);
    for (const kind of ['transport', 'bomber', 'fighter'] as const)
      assert.ok(
        s.planes.filter((p) => p.kind === kind).length <= POOL[kind],
        kind,
      );
    most = Math.max(most, s.troops.length);
    assert.ok(s.enemyRounds.length <= 24);
  }
  assert.ok(most <= TROOP_POOL, `troops ${most}`);
  // Paratroopers are a sustained part of the battle, not an occasional one.
  assert.ok(most >= 12, `troops ${most}`);
  assert.equal(s.next, SORTIES.length);
  assert.equal(s.status, 'won');
  assert.equal(
    s.landed,
    4 * SORTIES.filter((sortie) => sortie.kind === 'transport').length,
  );
  assert.equal(s.assaults, s.landed);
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
  const led = empty();
  spawnAircraft(led, BOMBER);
  for (let i = 0; i < 4 * 60 && led.planes[0].health > 0; i++) {
    layOn(led, led.planes[0]);
    stepFlak(led, 1 / 60, true);
  }
  assert.equal(led.planes[0].health, 0);
  assert.equal(led.kills.bomber, 1);
  const direct = empty();
  spawnAircraft(direct, TRANSPORT);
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
    bursts += count(direct, 'burst');
  }
  assert.equal(direct.hits, 0);
  // Near misses burst beside the aircraft so the gunner can correct.
  assert.ok(bursts > 10);
});
void test('kills in quick succession build a scoring streak that lapses after a lull', () => {
  const s = empty();
  // The first two sorties are a pair of transports in trail.
  spawnAircraft(s, 0);
  spawnAircraft(s, 1);
  assert.deepEqual(
    s.planes.map((p) => p.kind),
    ['transport', 'transport'],
  );
  // A distant third aircraft keeps the battle running after the two kills.
  spawnAircraft(s, BOMBER);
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
  const s = empty();
  spawnAircraft(s, BOMBER);
  let dropped = 0;
  while (!s.bombs.length) {
    stepFlak(s, 1 / 60);
    dropped += count(s, 'bombdrop');
  }
  assert.equal(dropped, 1);
  s.planes.length = 0;
  let saved = 0;
  for (let i = 0; i < 6 * 60 && s.bombs.length; i++) {
    layOn(s, s.bombs[0]);
    stepFlak(s, 1 / 60, true);
    saved += count(s, 'bombkill');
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
    dry += count(s, 'dry');
    ready += count(s, 'ready');
  }
  assert.equal(s.fired, fired);
  assert.ok(dry >= 3 && dry <= 12);
  assert.equal(ready, 1);
  assert.equal(s.magazine, MAGAZINE);
  // A full magazine is never thrown away.
  stepFlak(s, 1 / 60, false, true);
  assert.equal(s.reload, 0);
});
void test('each raid is announced once and the lull between raids patches the battery a little', () => {
  const s = active();
  const raids: number[] = [];
  for (let i = 0; i < 95 * 60; i++) {
    s.integrity = 40;
    stepFlak(s, 1 / 60);
    for (const e of s.events)
      if (e.kind === 'raid') {
        raids.push(e.value!);
        assert.equal(s.integrity, e.value! > 1 ? 40 + REPAIR : 40);
      }
  }
  assert.deepEqual(raids, [1, 2, 3]);
  assert.equal(s.raid, 3);
  // Less than the ten points of the first version: damage carries into the next raid.
  assert.ok(REPAIR > 0 && REPAIR < 10);
});
void test('paratroopers drift ashore, land without harm, run for the battery and put a charge into it', () => {
  const s = empty();
  spawnAircraft(s, TRANSPORT);
  let landings = 0,
    firstLanding = -1,
    firstAssault = -1,
    assaults = 0,
    atLanding = 0;
  for (let i = 0; i < 80 * 60 && s.status === 'playing'; i++) {
    stepFlak(s, 1 / 60);
    for (const e of s.events) {
      if (e.kind === 'landing') {
        landings++;
        if (firstLanding < 0) {
          firstLanding = s.time;
          atLanding = rangeOf(e.at);
        }
        // Touching down costs the battery nothing by itself.
        assert.equal(e.value, undefined);
        assert.equal(s.integrity, 100 - assaults * ASSAULT_DAMAGE);
        assert.ok(
          Math.abs(e.at.y - Math.max(0, groundHeight(e.at.x, e.at.z))) < 1e-9,
        );
      }
      if (e.kind === 'assault') {
        assaults++;
        if (firstAssault < 0) firstAssault = s.time;
        assert.equal(e.value, ASSAULT_DAMAGE);
        assert.ok(rangeOf(e.at) < ASSAULT_RANGE);
      }
    }
    for (const t of s.troops)
      if (t.state === 'ground') {
        // Feet on the dunes or wading, never under the sand.
        assert.ok(t.y >= Math.min(0, groundHeight(t.x, t.z)) - 1e-9);
        assert.ok(rangeOf(t) > ASSAULT_RANGE - 0.2);
      }
  }
  assert.equal(landings, 4);
  assert.equal(assaults, 4);
  assert.equal(s.landed, 4);
  assert.equal(s.assaults, 4);
  // They land well out and take time to arrive: the gunner sees them coming.
  assert.ok(atLanding > 60 && atLanding < 220, `landed ${atLanding} m out`);
  assert.ok(
    firstAssault - firstLanding > 8,
    `ran for ${firstAssault - firstLanding}s`,
  );
  assert.equal(s.integrity, 100 - 4 * ASSAULT_DAMAGE);
  // Once every charge is thrown the battle can end.
  assert.equal(s.status, 'won');
});
void test('landed troops run on the dunes, wade through the surf, and stop only when they have attacked', () => {
  const s = empty();
  const runner = land(s, -40, 40),
    wader = land(s, -120, -150);
  assert.ok(groundHeight(runner.x, runner.z) > 0);
  assert.ok(groundHeight(wader.x, wader.z) < -0.3);
  const from = { r: rangeOf(runner), w: rangeOf(wader) };
  advance(s, 2);
  assert.ok(Math.abs(from.r - rangeOf(runner) - 2 * 4.6) < 0.2);
  assert.ok(Math.abs(from.w - rangeOf(wader) - 2 * 2.4) < 0.2);
  // Heading straight for the guns.
  assert.ok(Math.abs(Math.hypot(runner.vx, runner.vz) - 4.6) < 1e-9);
  assert.ok(runner.vx > 0 && runner.vz < 0);
  // Troops still on their way hold the result open.
  advance(s, 8);
  assert.equal(runner.state, 'spent');
  assert.equal(wader.state, 'ground');
  assert.equal(s.status, 'playing');
  assert.equal(s.integrity, 100 - ASSAULT_DAMAGE);
});
void test('the guns depress onto landed troops, and a shell bursting beside them cuts them down', () => {
  const s = empty();
  const t = land(s, -70, -45);
  let stopped = 0;
  for (let i = 0; i < 5 * 60 && s.troops.length; i++) {
    layOn(s, { ...t, y: t.y + 1.2 });
    stepFlak(s, 1 / 60, true);
    for (const e of s.events) {
      if (e.kind === 'chute') {
        stopped++;
        assert.equal(e.target, 'trooper');
        assert.equal(e.points, 75);
      }
    }
  }
  assert.ok(s.pitch < 0 && s.pitch > MIN_PITCH);
  assert.equal(stopped, 1);
  assert.equal(s.stopped, 1);
  assert.equal(s.assaults, 0);
  assert.equal(s.troops.length, 0);
  assert.equal(s.integrity, 100);
  // A shell that lands three metres off still fells him; one ten metres off does not.
  const near = empty(),
    far = empty();
  for (const [battle, off] of [
    [near, 3],
    [far, 10],
  ] as const) {
    const victim = land(battle, -60, 30);
    battle.rounds.push({
      id: ++battle.serial,
      x: victim.x + off,
      y: victim.y + 6,
      z: victim.z,
      vx: 0,
      vy: -400,
      vz: 0,
      age: 1,
    });
    let burst = 0;
    for (let i = 0; i < 6; i++) {
      stepFlak(battle, 1 / 60);
      burst += count(battle, 'ground');
    }
    assert.equal(burst, 1);
  }
  assert.equal(near.stopped, 1);
  assert.equal(near.troops.length, 0);
  assert.equal(near.hits, 1);
  assert.equal(far.stopped, 0);
  assert.equal(far.troops.length, 1);
});
void test('shells that fall short strike the dunes or throw up water offshore', () => {
  const impact = (x: number, z: number) => {
    const s = empty();
    // One more aircraft is due, so the battle stays open while the shell falls.
    s.next = SORTIES.length - 1;
    s.time = -1e9;
    s.rounds.push({
      id: 1,
      x,
      y: 20,
      z,
      vx: 0,
      vy: -300,
      vz: 0,
      age: 1,
    });
    for (let i = 0; i < 12; i++) {
      stepFlak(s, 1 / 60);
      const hit = s.events.find((e) => e.kind === 'ground');
      if (hit) return hit;
    }
    return null;
  };
  const dune = impact(-40, 60),
    sea = impact(-200, -300);
  assert.ok(dune && sea);
  assert.equal(dune.value, 0);
  assert.ok(Math.abs(dune.at.y - groundHeight(-40, 60)) < 1e-9);
  assert.equal(sea.value, 1);
  assert.equal(sea.at.y, 0);
  // The battery stands on level ground above the beach, and the sea is offshore.
  assert.ok(groundHeight(BATTERY.x, BATTERY.z) > 1);
  assert.ok(groundHeight(-300, -400) < 0);
});
void test('a paratrooper can be shot under his canopy, and a dead one never lands', () => {
  const s = empty();
  spawnAircraft(s, TRANSPORT);
  while (!s.troops.length) stepFlak(s, 1 / 60);
  s.planes.length = 0;
  const t = s.troops[0];
  advance(s, 1);
  let stopped = 0;
  for (let i = 0; i < 6 * 60 && t.health > 0; i++) {
    layOn(s, { ...t, y: t.y + 5 });
    stepFlak(s, 1 / 60, true);
    stopped += count(s, 'chute');
  }
  assert.equal(stopped, 1);
  assert.equal(s.stopped, 1);
  let landings = 0;
  for (let i = 0; i < 40 * 60 && s.status === 'playing'; i++) {
    stepFlak(s, 1 / 60);
    landings += count(s, 'landing');
  }
  assert.equal(landings, 0);
  assert.equal(s.landed, 0);
  assert.equal(s.integrity, 100);
  assert.equal(s.status, 'won');
});
void test('unattended, bombs, strafing and landed troops each hurt, and are reported with the damage they cause', () => {
  const s = active();
  let landings = 0,
    assaults = 0,
    blasts = 0,
    strafing = 0,
    dives = 0;
  for (let i = 0; i < 60 * 60; i++) {
    s.integrity = 100;
    stepFlak(s, 1 / 60);
    for (const e of s.events) {
      if (e.kind === 'landing') landings++;
      if (e.kind === 'assault') assaults += e.value!;
      if (e.kind === 'blast') blasts += e.value!;
      if (e.kind === 'strike') strafing += e.value!;
      if (e.kind === 'dive') dives++;
    }
  }
  assert.equal(landings, s.landed);
  assert.ok(s.landed >= 12);
  assert.equal(assaults, s.assaults * ASSAULT_DAMAGE);
  assert.ok(s.assaults >= 3);
  assert.ok(blasts > 30);
  assert.ok(strafing >= 10);
  assert.ok(dives >= 4);
  // Raid 1 alone leaves an idle battery badly hurt but standing: it teaches.
  const idle = active();
  while (idle.raid < 2 && idle.status === 'playing') stepFlak(idle, 1 / 60);
  assert.equal(idle.status, 'playing');
  const left = idle.integrity - REPAIR;
  assert.ok(left > 15 && left < 60, `left ${left}`);
});
void test('a wider fuse allowance turns near misses into hits for touch players', () => {
  const tally = (fuse: number) => {
    const s = empty(fuse);
    spawnAircraft(s, TRANSPORT);
    for (let i = 0; i < 4 * 60; i++) {
      const p = s.planes[0];
      if (!p || p.health <= 0) break;
      layOn(s, p);
      // Hold the sight a little high: outside the mouse fuse, inside the touch one.
      s.pitch += HIGH / Math.hypot(p.x, p.y - PIVOT.y, p.z - PIVOT.z);
      stepFlak(s, 1 / 60, true);
    }
    return s.hits;
  };
  assert.equal(tally(FUSE), 0);
  assert.ok(tally(TOUCH_FUSE) >= 4);
  // The desktop fuse is tighter than it was; touch stays the more forgiving.
  assert.ok(FUSE < 1.3 && TOUCH_FUSE > 2 * FUSE);
});
void test('the summary rewards a clean defence and gives nothing for a lost battery', () => {
  const s = active();
  s.status = 'won';
  s.integrity = 90;
  s.downed = SORTIES.length;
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
  for (const seed of [1, 2, 3]) {
    const s = active();
    const { firstScore, afterRaid } = gunner(s, CASUAL, seed, 46.5);
    assert.ok(
      firstScore > 0 && firstScore < 15,
      `first score at ${firstScore}`,
    );
    assert.equal(s.raid, 2);
    assert.ok(afterRaid[0] >= 60, `integrity ${afterRaid[0]}`);
  }
});
void test('difficulty bracket: idle and sloppy gunners lose, a competent one wins with a damaged battery', () => {
  const idle = active();
  while (idle.status === 'playing') stepFlak(idle, 1 / 60);
  assert.equal(idle.status, 'lost');
  assert.equal(idle.raid, 2);
  let wins = 0,
    standing = 0;
  const seeds = [1, 2, 3, 4, 5, 6];
  for (const seed of seeds) {
    const sloppy = active();
    gunner(sloppy, SLOPPY, seed);
    assert.equal(sloppy.status, 'lost', `sloppy seed ${seed}`);
    assert.ok(sloppy.raid >= 2, `sloppy seed ${seed} lost in raid 1`);
    const able = active();
    const { afterRaid } = gunner(able, COMPETENT, seed);
    // Raid 1 teaches; nobody competent is in trouble before the third.
    assert.ok(afterRaid[0] >= 80, `after raid 1: ${afterRaid[0]}`);
    assert.equal(able.raid, RAID_COUNT);
    if (able.status !== 'won') continue;
    wins++;
    // Winning means dealing with the paratroopers and the escorts, not only the bombers.
    assert.ok(
      able.stopped >= 15 && able.kills.fighter >= 3,
      `seed ${seed}: stopped ${able.stopped}, fighters ${able.kills.fighter}`,
    );
    standing += able.integrity;
    assert.ok(
      able.integrity <= 80,
      `competent seed ${seed} finished on ${able.integrity}`,
    );
    // Raid 3 is where the battery takes its beating.
    assert.ok(afterRaid[1] - able.integrity > 100 - afterRaid[0]);
  }
  assert.ok(wins >= seeds.length - 1, `competent wins ${wins}`);
  const mean = standing / wins;
  assert.ok(mean > 30 && mean < 70, `competent finishes on ${mean}`);
});
void test('touch aiming is more forgiving: the same hand finishes with more of the battery standing', () => {
  let mouse = 0,
    touch = 0;
  for (const seed of [1, 2, 3]) {
    const a = active();
    gunner(a, COMPETENT, seed);
    mouse += a.integrity;
    const b = createFlak(TOUCH_FUSE);
    b.status = 'playing';
    gunner(b, COMPETENT, seed);
    assert.equal(b.status, 'won');
    touch += b.integrity;
  }
  assert.ok(touch > mouse + 15, `touch ${touch / 3} mouse ${mouse / 3}`);
});

void test('the second raid can change its flank while the teaching raid stays fixed', () => {
  const a = createFlak(FUSE, 1),
    b = createFlak(FUSE, -1);
  const raid2 = SORTIES.findIndex(
    (s) => s.raid === 2 && s.kind === 'transport',
  );
  for (const s of [a, b]) {
    spawnAircraft(s, 0);
    spawnAircraft(s, raid2);
  }
  assert.deepEqual(a.planes[0], b.planes[0]);
  assert.notEqual(a.planes[1].x, b.planes[1].x);
});
