import * as THREE from 'three';
import { AirArt, makeTargetModel } from '../air/art';
import { makeTarget } from '../air/targets';
import { BillboardPool } from '../vfx';
import { beachHeight } from './terrain';
import type { PillboxBattle } from './types';

type Column = {
  x: number;
  y: number;
  z: number;
  /** Height the column climbs before it disperses. */
  rise: number;
  /** Width of a puff when it leaves the fire and when it disperses. */
  from: number;
  to: number;
  puffs: number;
  /** Seconds for one puff to travel the column. */
  period: number;
  shade: number;
  opacity: number;
  flames: number;
  /** Battle time the fire was lit, so new wrecks build up instead of popping in. */
  lit: number;
  /** Seconds the fire burns before it dies down; Infinity for scenery. */
  burn: number;
};

const WIND_X = 0.34;
const WIND_Z = 0.1;
const MAX_WRECKS = 4;
const SMOKE_CAPACITY = 132;
const FLAME_CAPACITY = 28;

/** Fixed scenery: knocked-out craft at the waterline and ships burning offshore. */
const SCENERY: Array<Omit<Column, 'y' | 'lit' | 'burn'>> = [
  {
    x: -63,
    z: -121,
    rise: 46,
    from: 3.4,
    to: 19,
    puffs: 14,
    period: 15,
    shade: 0.1,
    opacity: 0.62,
    flames: 3,
  },
  {
    x: 60,
    z: -97,
    rise: 34,
    from: 2.8,
    to: 14,
    puffs: 12,
    period: 13,
    shade: 0.14,
    opacity: 0.5,
    flames: 2,
  },
  {
    x: -170,
    z: -330,
    rise: 95,
    from: 10,
    to: 52,
    puffs: 11,
    period: 34,
    shade: 0.12,
    opacity: 0.52,
    flames: 0,
  },
  {
    x: 215,
    z: -390,
    rise: 110,
    from: 11,
    to: 60,
    puffs: 11,
    period: 40,
    shade: 0.16,
    opacity: 0.44,
    flames: 0,
  },
];

function hash(n: number) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Persistent smoke columns and fires. Every puff's position is a pure function
 * of time, so the whole effect is two instanced draws with no per-frame allocation.
 */
export class BattleSmoke {
  private smoke: BillboardPool;
  private flames: BillboardPool;
  private columns: Column[] = [];
  private wrecks: Column[] = [];
  private wreckIds: number[] = [];
  private debris: THREE.InstancedMesh;
  private debrisGeometry = new THREE.BoxGeometry(1, 1, 1);
  private debrisMaterial = new THREE.MeshStandardMaterial({
    color: '#1d1c1a',
    roughness: 0.92,
    metalness: 0.25,
  });
  private light = new THREE.PointLight('#ff8a3c', 0, 46, 1.6);
  private lastTime = Number.POSITIVE_INFINITY;
  private smokeCount = 0;
  private flameCount = 0;

  private transport?: { art: AirArt; root: THREE.Group };

  constructor(
    private scene: THREE.Scene,
    campaign = false,
  ) {
    this.smoke = new BillboardPool(scene, SMOKE_CAPACITY, {
      blending: 'normal',
      kind: 'smoke',
      renderOrder: 3,
    });
    this.flames = new BillboardPool(scene, FLAME_CAPACITY, {
      blending: 'additive',
      kind: 'fire',
      renderOrder: 5,
    });
    for (const column of SCENERY)
      this.columns.push({
        ...column,
        y: column.z < -200 ? 2 : beachHeight(column.x, column.z) + 0.9,
        lit: -1000,
        burn: Infinity,
      });
    if (campaign) {
      // The transport from the previous attack is already listing offshore.
      const x = -86,
        z = -310;
      const art = new AirArt();
      const { root, hull } = makeTargetModel(
        art,
        makeTarget('command', 'wrecked-transport', x, z),
      );
      hull.color.multiplyScalar(0.42);
      root.position.set(x, -5.6, z);
      root.rotation.set(-0.08, 1.18, -0.27, 'YXZ');
      root.scale.setScalar(0.63);
      root.traverse((o) => (o.castShadow = false));
      scene.add(root);
      this.transport = { art, root };
      this.columns.push({
        x: x + 6,
        y: 6,
        z,
        rise: 58,
        from: 6,
        to: 29,
        puffs: 16,
        period: 20,
        shade: 0.055,
        opacity: 0.8,
        flames: 4,
        lit: -1000,
        burn: Infinity,
      });
    }
    for (let i = 0; i < MAX_WRECKS; i++)
      this.wrecks.push({
        x: 0,
        y: 0,
        z: 0,
        rise: 22,
        from: 1.8,
        to: 9,
        puffs: 9,
        period: 8,
        shade: 0.09,
        opacity: 0.6,
        flames: 2,
        lit: 0,
        burn: 55,
      });

    // Charred hull plates under the two beach fires give the smoke a source.
    const near = this.columns.filter((c) => c.z > -200);
    this.debris = new THREE.InstancedMesh(
      this.debrisGeometry,
      this.debrisMaterial,
      near.length * 5,
    );
    this.debris.name = 'burning-wreckage';
    const dummy = new THREE.Object3D();
    near.forEach((c, n) => {
      for (let i = 0; i < 5; i++) {
        const k = n * 5 + i;
        dummy.position.set(
          c.x + (hash(k) - 0.5) * 6,
          c.y - 0.5 + hash(k + 9) * 0.9,
          c.z + (hash(k + 4) - 0.5) * 4,
        );
        dummy.rotation.set(
          (hash(k + 1) - 0.5) * 0.9,
          hash(k + 2) * Math.PI,
          (hash(k + 3) - 0.5) * 1.3,
        );
        dummy.scale.set(
          2.2 + hash(k + 5) * 3.2,
          0.35 + hash(k + 6) * 1.5,
          1.2 + hash(k + 7) * 2.4,
        );
        dummy.updateMatrix();
        this.debris.setMatrixAt(k, dummy.matrix);
      }
    });
    this.debris.castShadow = this.debris.receiveShadow = true;
    const fire = near[0];
    this.light.position.set(fire.x, fire.y + 2.5, fire.z);
    scene.add(this.debris, this.light);
  }

  private isWreck(battle: PillboxBattle, id: number) {
    for (const jeep of battle.jeeps)
      if (jeep.id === id) return jeep.phase === 'wreck';
    return false;
  }

  private emit(c: Column, time: number, age: number, seed: number) {
    const dying =
      c.burn === Infinity ? 1 : Math.max(0, Math.min(1, (c.burn - age) / 14));
    if (dying <= 0) return;
    for (let i = 0; i < c.puffs && this.smokeCount < SMOKE_CAPACITY; i++) {
      const cycle = time / c.period + i / c.puffs + hash(seed + i) * 0.04;
      const u = cycle - Math.floor(cycle);
      // A puff emitted before the fire was lit has not happened yet.
      if (u * c.period > age) continue;
      const lift = 1 - (1 - u) * (1 - u);
      const height = c.rise * lift;
      const wobble = Math.sin(time * 0.35 + i * 1.7 + seed) * (0.5 + u * 2.4);
      const size = c.from + (c.to - c.from) * Math.pow(u, 0.75);
      const fade =
        Math.min(1, u * 9) * Math.pow(1 - u, 1.25) * c.opacity * dying;
      const tone = c.shade * 0.3 + u * 0.085;
      this.smoke.set(
        this.smokeCount++,
        c.x + height * WIND_X + wobble,
        c.y + height,
        c.z + height * WIND_Z,
        size,
        size,
        tone * 1.08,
        tone,
        tone * 0.94,
        fade,
        i * 2.4 + u * 0.9,
        hash(seed * 3 + i),
      );
    }
    for (let i = 0; i < c.flames && this.flameCount < FLAME_CAPACITY; i++) {
      const flicker =
        0.75 +
        0.25 * Math.sin(time * (11 + i * 3.7) + seed + i) +
        0.12 * Math.sin(time * 23.3 + i);
      const size = (c.from * 0.95 + i * 0.35) * flicker * (0.5 + dying * 0.5);
      this.flames.set(
        this.flameCount++,
        c.x + (hash(seed + i * 7) - 0.5) * c.from * 0.9,
        c.y + size * 0.32,
        c.z + (hash(seed + i * 5) - 0.5) * c.from * 0.5,
        size,
        size * 1.25,
        2.6,
        1.15 + 0.3 * flicker,
        0.32,
        0.85 * dying * Math.min(1, age * 2),
        Math.sin(time * 3 + i) * 0.25,
        hash(seed + i * 13) + time * 0.21,
      );
    }
  }

  /** `time` drives the drift; `battle` supplies the jeep wrecks that burn. */
  update(time: number, battle: PillboxBattle) {
    if (battle.time < this.lastTime) this.wreckIds.length = 0;
    this.lastTime = battle.time;
    for (let i = this.wreckIds.length - 1; i >= 0; i--)
      if (!this.isWreck(battle, this.wreckIds[i])) {
        this.wreckIds.splice(i, 1);
        this.wrecks.push(this.wrecks.splice(i, 1)[0]);
      }
    for (const jeep of battle.jeeps) {
      if (jeep.phase !== 'wreck' || this.wreckIds.includes(jeep.id)) continue;
      if (this.wreckIds.length >= MAX_WRECKS) break;
      const column = this.wrecks[this.wreckIds.length];
      column.x = jeep.x;
      column.z = jeep.z + 0.4;
      column.y = beachHeight(jeep.x, jeep.z) + 1;
      column.lit = battle.time;
      this.wreckIds.push(jeep.id);
    }
    this.smokeCount = 0;
    this.flameCount = 0;
    for (let i = 0; i < this.columns.length; i++)
      this.emit(this.columns[i], time, 1000, i * 17 + 1);
    for (let i = 0; i < this.wreckIds.length; i++)
      this.emit(
        this.wrecks[i],
        time,
        battle.time - this.wrecks[i].lit,
        101 + this.wreckIds[i] * 13,
      );
    this.smoke.commit(this.smokeCount, time);
    this.flames.commit(this.flameCount, time);
    this.light.intensity =
      120 * (0.82 + 0.18 * Math.sin(time * 9.3) * Math.sin(time * 4.1));
  }

  dispose() {
    this.transport?.root.removeFromParent();
    this.transport?.art.dispose();
    this.smoke.dispose();
    this.flames.dispose();
    this.debris.removeFromParent();
    this.debris.dispose();
    this.debrisGeometry.dispose();
    this.debrisMaterial.dispose();
    this.light.removeFromParent();
  }
}
