import {
  createAircraft,
  fly,
  APPROACH_SECONDS,
  passSeconds,
  SPEED,
  CENTERS,
  CRUISE_ALTITUDE,
  BOMBS_PER_PASS,
  distance,
} from './flight';
import {
  createTargets,
  updateTargets,
  damageTarget,
  bombBlast,
} from './targets';
import {
  firstSurface,
  gunSolutions,
  projectilePoint,
  releaseBomb,
} from './weapons';
import { NEUTRAL, type AirBattle, type AirEvent, type AirInput } from './types';
/** Peak damage of a burst centered on the aircraft; it falls away to nothing at 25 m. */
export const FLAK_DAMAGE = 6;
export function createAirBattle(): AirBattle {
  return {
    status: 'ready',
    phase: 'approach',
    pass: 0,
    phaseTime: 0,
    time: 0,
    aircraft: createAircraft(),
    health: 100,
    bombs: BOMBS_PER_PASS,
    released: 0,
    bombCooldown: 0,
    bombHeld: false,
    heat: 0,
    overheated: false,
    gunCooldown: 0,
    shots: 0,
    hits: 0,
    score: 0,
    destroyed: 0,
    deniedCargo: 0,
    streak: 0,
    streakUntil: 0,
    bestStreak: 0,
    targets: createTargets(),
    projectiles: [],
    flak: [],
    serial: 0,
    outcome: '',
    turnFrom: { x: 0, y: 0, z: 0 },
    turnHeading: 0,
  };
}
export function startAirBattle() {
  const b = createAirBattle();
  b.status = 'playing';
  return b;
}
export function stepAir(
  b: AirBattle,
  input: AirInput = NEUTRAL,
  dt = 1 / 60,
): AirEvent[] {
  const events: AirEvent[] = [];
  if (b.status !== 'playing' || !Number.isFinite(dt) || dt <= 0) return events;
  dt = Math.min(dt, 0.05);
  b.time += dt;
  b.phaseTime += dt;
  fly(b, input, dt);
  updateTargets(b, dt);
  b.bombCooldown = Math.max(0, b.bombCooldown - dt);
  b.gunCooldown = Math.max(0, b.gunCooldown - dt);
  const pressed = input.bomb && !b.bombHeld;
  b.bombHeld = input.bomb;
  if (pressed) {
    const p = releaseBomb(b);
    if (p) events.push({ type: 'bomb-release', position: { ...p.origin } });
  }
  const firing = b.phase === 'attack' && input.fire && !b.overheated;
  if (firing && b.gunCooldown === 0) {
    const solutions = gunSolutions(b.aircraft);
    b.gunCooldown = 0.12;
    b.heat = Math.min(100, b.heat + 3.3);
    b.shots += 2;
    for (const s of solutions)
      b.projectiles.push({
        ...s,
        id: ++b.serial,
        position: { ...s.origin },
        age: 0,
        life: 2,
        rack: 0,
      });
    events.push({ type: 'guns', points: solutions.map((s) => s.origin) });
    if (b.heat >= 100) b.overheated = true;
  }
  if (!firing) b.heat = Math.max(0, b.heat - dt * 30);
  if (b.overheated && b.heat <= 32) b.overheated = false;
  // Targets have advanced this tick. Rewind their centers for relative sweep.
  const targets = b.targets.map((t) => ({
    ...t,
    position: {
      x: t.position.x - t.velocity.x * dt,
      y: t.position.y,
      z: t.position.z - t.velocity.z * dt,
    },
  }));
  for (let i = b.projectiles.length - 1; i >= 0; i--) {
    const p = b.projectiles[i],
      previous = p.position;
    p.age += dt;
    p.position = projectilePoint(p, p.age);
    const hit = firstSurface(previous, p.position, targets, dt, dt);
    if (hit) {
      let damaged = false;
      if (p.kind === 'bomb') damaged = bombBlast(b, hit.position, events);
      else if (hit.target) {
        const target = b.targets.find((t) => t.id === hit.target!.id)!;
        // The transport's plating shrugs off most gunfire: it is a bombing target.
        damageTarget(
          b,
          target,
          target.kind === 'command' ? 1.6 : 4.4,
          events,
          hit.position,
        );
        damaged = true;
        b.hits++;
        events.push({
          type: 'hit',
          position: hit.position,
          kind: target.kind,
        });
      }
      events.push({
        type: 'impact',
        position: hit.position,
        water: hit.water,
        bomb: p.kind === 'bomb',
        damaged,
      });
    }
    if (hit || p.age >= p.life) b.projectiles.splice(i, 1);
  }
  // Commit flak to a fixed predicted point; evasion after launch defeats its lead.
  if (b.phase === 'attack' || b.phase === 'exit')
    for (const t of b.targets) {
      if (
        t.kind !== 'flak' ||
        !t.active ||
        t.health <= 0 ||
        b.time < t.nextFire ||
        distance(t.position, b.aircraft.position) > 1000
      )
        continue;
      // The opening pass is the lesson: batteries reload slower until the player has seen a ring.
      t.nextFire = b.time + (b.pass === 0 ? 9.2 : 6.8);
      const fuse = 2.35,
        f = b.aircraft;
      const end = {
        x: f.position.x + f.velocity.x * fuse,
        y: f.position.y + f.velocity.y * fuse,
        z: f.position.z + f.velocity.z * fuse,
      };
      const origin = { ...t.position, y: t.position.y + 5 };
      b.flak.push({
        id: ++b.serial,
        origin,
        end,
        position: { ...origin },
        age: 0,
        fuse,
      });
      events.push({ type: 'flak', position: origin });
    }
  for (let i = b.flak.length - 1; i >= 0; i--) {
    const f = b.flak[i];
    f.age += dt;
    const t = Math.min(1, f.age / f.fuse);
    f.position = {
      x: f.origin.x + (f.end.x - f.origin.x) * t,
      y: f.origin.y + (f.end.y - f.origin.y) * t,
      z: f.origin.z + (f.end.z - f.origin.z) * t,
    };
    if (f.age >= f.fuse) {
      const d = distance(f.end, b.aircraft.position);
      events.push({
        type: 'flak-burst',
        position: { ...f.end },
        near: d < 70,
      });
      if (d < 25) {
        const amount = FLAK_DAMAGE * (1 - d / 55);
        b.health = Math.max(0, b.health - amount);
        events.push({ type: 'damage', amount });
      }
      b.flak.splice(i, 1);
    }
  }
  if (b.health <= 0) {
    b.status = 'lost';
    b.outcome =
      'Aircraft lost. Slide away from the red burst markers, or strafe the shore batteries before they find your range.';
    return events;
  }
  if (b.phase === 'approach' && b.phaseTime >= APPROACH_SECONDS) {
    b.phase = 'attack';
    b.phaseTime = 0;
    events.push({ type: 'phase' });
  } else if (b.phase === 'attack' && b.phaseTime >= passSeconds(b.pass)) {
    b.phase = b.pass < 2 ? 'turn' : 'exit';
    b.phaseTime = 0;
    b.turnFrom = { ...b.aircraft.position };
    b.turnHeading = b.pass === 1 ? Math.PI : 0;
    events.push({ type: 'phase' });
  } else if (b.phase === 'turn' && b.phaseTime >= 6) {
    b.pass++;
    b.phase = 'attack';
    b.phaseTime = 0;
    const f = b.aircraft;
    f.offset = f.desiredOffset = f.lateralSpeed = 0;
    f.desiredAltitude = CRUISE_ALTITUDE;
    f.position = {
      x: CENTERS[b.pass],
      y: CRUISE_ALTITUDE,
      z: b.pass === 1 ? -1300 : 1300,
    };
    f.heading = b.pass === 1 ? Math.PI : Math.PI * 2;
    f.velocity = { x: 0, y: 0, z: b.pass === 1 ? SPEED : -SPEED };
    f.pitch = f.bank = 0;
    if (b.pass === 2) {
      b.targets.find((t) => t.kind === 'command')!.active = true;
      // Cut supply traffic on the earlier runs to delay the southern batteries.
      if (b.deniedCargo)
        for (const t of b.targets)
          if (t.kind === 'flak' && t.position.z < 0)
            t.nextFire = Math.max(t.nextFire, b.time + 18 + 3 * b.deniedCargo);
    }
    // Ground crews are not modeled: each pass starts with full racks so every run has bombs to spend.
    if (b.bombs < BOMBS_PER_PASS) {
      b.bombs = BOMBS_PER_PASS;
      events.push({ type: 'rearm' });
    }
    events.push({ type: 'phase' });
  } else if (
    b.phase === 'exit' &&
    b.phaseTime >= 8 &&
    !b.projectiles.some((p) => p.kind === 'bomb')
  ) {
    const success = b.targets.find((t) => t.kind === 'command')!.health <= 0;
    b.status = success ? 'won' : 'lost';
    b.outcome = success
      ? 'Command transport destroyed. You brought the aircraft home. The landing force is disrupted.'
      : 'The command transport escaped. On the final pass, steer into line with the striped transport and tap Bomb when DROP flashes green.';
  }
  return events;
}
