export type PillboxStatus =
  | 'ready'
  | 'playing'
  | 'paused'
  | 'resupply'
  | 'won'
  | 'lost';
export type SupplyChoice = 'repair' | 'barrel' | 'grenades';
export interface Infantry {
  id: number;
  x: number;
  z: number;
  lane: number;
  health: number;
  phase: 'advance' | 'cover' | 'down' | 'breached';
  timer: number;
  coverIndex: number;
  waypoint: number;
  offset: number;
  speed: number;
  grenadeState: 'ready' | 'windup' | 'spent';
  grenadeTimer: number;
  landingCraftId?: number;
  smokeState?: 'windup' | 'spent';
  smokeTimer?: number;
  smokeMask?: number;
  crawling?: boolean;
  usesFoxhole?: boolean;
  foxholeId?: number;
  role?: 'rifle' | 'machine-gun' | 'mortar';
  squadId?: number;
  pinnedUntil?: number;
  lastWreck?: number;
  detour?: { x: number; z: number }[];
  behindWreck?: boolean;
  suppression?: number;
  coverElapsed?: number;
  exposed?: boolean;
  supporting?: boolean;
  rallyUntil?: number;
  rushUntil?: number;
  attackTimer?: number;
  emplacement?: 'setting-up' | 'firing';
  setupTimer?: number;
  peekShots?: number;
}
export interface LandingCraft {
  id: number;
  lane: number;
  x: number;
  z: number;
  berth: number;
  heading: number;
  unloadIn: number;
  wake: number;
  capacity: number;
  passengers: number;
  ramp: number;
  phase: 'approach' | 'lowering' | 'unloading' | 'withdrawing' | 'gone';
  rampHealth: number;
  jamTimer: number;
  gunnerHealth: number;
  attackTimer: number;
  bursts?: number;
}
export interface Jeep {
  id: number;
  x: number;
  z: number;
  side: number;
  waypoint: number;
  health: number;
  passengers: number;
  timer: number;
  phase: 'driving' | 'unloading' | 'leaving' | 'wreck' | 'gone';
}
export interface Grenade {
  id: number;
  x: number;
  z: number;
  age: number;
  kind?: 'mortar';
}
export interface PlayerGrenade {
  id: number;
  x: number;
  z: number;
  age: number;
}
export interface AirStrike {
  x: number;
  z: number;
  age: number;
  passes: number;
}
export const PLAYER_GRENADE_FLIGHT = 1.35;
export const PLAYER_GRENADE_RANGE = 115;
export const SUPPORT_REQUIRED = 12;
export function grenadeFlight(g: Grenade) {
  return g.kind === 'mortar' ? 3.4 : GRENADE_FLIGHT;
}
export const JEEP_HEALTH = 18;
/** Seconds before the first reinforcement jeep of each wave; wave one leaves time to learn the gun. */
export const JEEP_FIRST_DELAY = [15, 10, 6] as const;
export const JEEP_INTERVAL = 9;
export const GRENADE_DAMAGE = 10;
export const MORTAR_DAMAGE = 8;
export const GRENADE_WINDUP = 1.8;
/** Kills within this many seconds of each other extend a streak. */
export const STREAK_WINDOW = 3.5;
export const STREAK_BONUS = 20;
export const STREAK_BONUS_CAP = 5;
/** Only every other rifleman carries a grenade for the final approach. */
export function carriesGrenade(id: number) {
  return id % 2 === 0;
}
export const GRENADE_FLIGHT = 2.2;
export function grenadeImpactPoint(id: number) {
  return { x: ((id % 3) - 1) * 4, z: -14 + (id % 2) * 1.2 };
}
export const SMOKE_FLIGHT = 1.1;
export const SMOKE_LIFETIME = 12;
export interface SmokeGrenade extends Grenade {
  targetX: number;
  targetZ: number;
}
export type DamageSource =
  | 'rifle'
  | 'machine-gun'
  | 'craft-gunner'
  | 'grenade'
  | 'mortar'
  | 'breach';
/** Per-wave tallies shown on the resupply screen. */
export interface WaveStats {
  kills: number;
  shots: number;
  hits: number;
  damage: number;
  vehicles: number;
  bestStreak: number;
}
export function emptyWaveStats(): WaveStats {
  return { kills: 0, shots: 0, hits: 0, damage: 0, vehicles: 0, bestStreak: 0 };
}
export interface PillboxBattle {
  status: PillboxStatus;
  time: number;
  wave: number;
  spawned: number;
  spawnTimer: number;
  intermission: number;
  health: number;
  heat: number;
  overheated: boolean;
  cooldown: number;
  shots: number;
  hits: number;
  kills: number;
  score: number;
  aimX: number;
  aimZ: number;
  message: string;
  soldiers: Infantry[];
  landingCraft: LandingCraft[];
  jeeps: Jeep[];
  grenades: Grenade[];
  smoke: SmokeGrenade[];
  jeepSpawned: number;
  jeepTimer: number;
  vehiclesStopped: number;
  pendingInfantry: number[];
  playerGrenades: PlayerGrenade[];
  grenadeAmmo: number;
  grenadeCooldown: number;
  nextProjectileId: number;
  barrelLevel: number;
  supportProgress: number;
  supportCredit: number;
  airSupportCharges: number;
  airStrike: AirStrike | null;
  /** Consecutive kills, each within STREAK_WINDOW of the last. */
  streak: number;
  streakUntil: number;
  bestStreak: number;
  waveStats: WaveStats;
}
export type PillboxEvent =
  | { type: 'shot'; x: number; z: number; hit: boolean; vehicle?: boolean }
  | {
      type: 'down';
      id: number;
      x: number;
      z: number;
      role: NonNullable<Infantry['role']>;
      streak: number;
      points: number;
    }
  | { type: 'breach'; x: number; z: number }
  | {
      type: 'bunker-damage';
      amount: number;
      source: DamageSource;
      x: number;
      z: number;
    }
  | { type: 'grenade-thrown'; id: number; x: number; z: number }
  | { type: 'splash' | 'jam'; x: number; z: number }
  | { type: 'ramp-down'; x: number; z: number }
  | { type: 'jeep-inbound'; x: number; z: number; side: number }
  | { type: 'wave'; wave: number }
  | { type: 'jeep-destroyed'; x: number; z: number }
  | { type: 'grenade-impact'; x: number; z: number }
  | { type: 'player-blast'; x: number; z: number; strafe?: boolean }
  | { type: 'enemy-fire'; x: number; z: number; heavy?: boolean }
  | { type: 'mortar-launch'; x: number; z: number }
  | { type: 'support-ready' | 'wave-cleared' }
  | { type: 'won' | 'lost' | 'overheat' };
export const WAVE_COUNTS = [18, 24, 30] as const;
export const COVER_ROWS = [-86, -50] as const;
export const LANES = [-36, -18, 0, 18, 36] as const;
export const AIM_BOUNDS = {
  minX: -44,
  maxX: 44,
  minZ: -210,
  maxZ: -10,
} as const;
