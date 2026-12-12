import { BlastClouds } from '../blast-clouds';
import type * as THREE from 'three';
import { BillboardPool } from '../vfx';
import type { AirEvent, Vec3 } from './types';

type Particle = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  grow: number;
  kind: number;
  spin: number;
  rot: number;
  seed: number;
};

const MAX_SMOKE = 384;
const MAX_FIRE = 224;
const MAX_PARTICLES = 512;

/**
 * Particle kinds: 1 muzzle flash, 2 fireball that cools into smoke, 3 smoke,
 * 4 water spray, 5 ballistic ember, 6 tall slow smoke column, 7 blast flash.
 */
export class AirEffects {
  private particles: Particle[] = [];
  readonly smokePool: BillboardPool;
  readonly firePool: BillboardPool;
  private serial = 0;
  private blasts: BlastClouds;
  private visualTime = 0;
  private disposed = false;
  /** Rises with each nearby blast and decays; the scene turns it into camera kick. */
  kick = 0;

  constructor(scene: THREE.Scene) {
    this.blasts = new BlastClouds(scene);
    this.smokePool = new BillboardPool(scene, MAX_SMOKE, {
      blending: 'normal',
      kind: 'smoke',
    });
    this.firePool = new BillboardPool(scene, MAX_FIRE, {
      blending: 'additive',
      kind: 'fire',
    });
  }

  emit(p: Vec3, kind: number, count: number, scale = 1) {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
      const serial = ++this.serial;
      const angle = serial * 2.399;
      const seed = (serial * 0.6180339887) % 1;
      const ring = 0.35 + seed * 0.65;
      let vx = Math.sin(angle) * 3,
        vy = 4 + (serial % 11),
        vz = Math.cos(angle) * 3,
        life = 3,
        size = 11,
        grow = 3;
      if (kind === 1) {
        vy = 1;
        life = 0.09;
        size = 2.4;
      } else if (kind === 2) {
        vx = Math.sin(angle) * 9 * ring * scale;
        vz = Math.cos(angle) * 9 * ring * scale;
        vy = (5 + (serial % 9) * 1.6) * scale;
        life = 3.2 + (serial % 4) * 0.6;
        size = 7 * scale;
        grow = 9 * scale;
      } else if (kind === 4) {
        vx *= 1.6;
        vz *= 1.6;
        vy = 9 + (serial % 7) * 2;
        life = 0.9;
        size = 2.6 * scale;
        grow = 4;
      } else if (kind === 5) {
        const speed = (16 + (serial % 9) * 4) * scale;
        vx = Math.sin(angle) * speed * ring;
        vz = Math.cos(angle) * speed * ring;
        vy = 14 + (serial % 7) * 5 * scale;
        life = 1.1 + seed * 0.9;
        size = 1.5 + seed * 1.2;
        grow = -0.6;
      } else if (kind === 6) {
        vx = Math.sin(angle) * 2.2;
        vz = Math.cos(angle) * 2.2;
        vy = 7 + (serial % 5) * 1.4;
        life = 6 + (serial % 4);
        size = 9 * scale;
        grow = 6.5 * scale;
      } else if (kind === 7) {
        vx = vy = vz = 0;
        life = 0.105;
        size = 30 * scale;
        grow = 150 * scale;
      }
      this.particles.push({
        x: p.x,
        y: p.y,
        z: p.z,
        vx,
        vy,
        vz,
        age: 0,
        life,
        size,
        grow,
        kind,
        spin: ((serial % 9) - 4) * 0.09,
        rot: seed * Math.PI * 2,
        seed,
      });
    }
  }

  /** Water impacts share the scene’s foam and spray. Solid hits throw embers and smoke. */
  blast(p: Vec3, scale: number, water = false) {
    const at = { x: p.x, y: p.y + 2, z: p.z };
    this.emit(at, 7, 1, scale);
    if (water) {
      this.emit(at, 4, Math.round(14 * scale), 2.4 * scale);
      this.emit(at, 6, 2, scale * 0.6);
    } else {
      this.blasts.emit(at.x, at.y, at.z, 35 * scale);
      this.emit(at, 5, Math.round(10 * scale), scale);
      this.emit(at, 6, Math.round(4 * scale), scale);
    }
    this.kick = Math.min(1.6, this.kick + 0.55 * scale);
  }

  event(e: AirEvent) {
    if (e.type === 'guns') e.points.forEach((p) => this.emit(p, 1, 1));
    else if (e.type === 'impact') {
      if (e.bomb) this.blast(e.position, 1, e.water);
      else if (e.water) this.emit(e.position, 4, 3);
      else {
        this.emit(e.position, 3, 1, 0.5);
        this.emit(e.position, 5, 2, 0.5);
      }
    } else if (e.type === 'destroyed')
      this.blast(
        e.position,
        e.kind === 'command' ? 1.8 : e.kind === 'carrier' ? 1.2 : 0.85,
      );
    else if (e.type === 'flak') this.emit(e.position, 1, 3);
    else if (e.type === 'flak-burst') {
      this.blasts.emit(e.position.x, e.position.y, e.position.z, 11, 'spark');
      this.emit(e.position, 7, 1, 0.35);
      this.emit(e.position, 3, 9);
      this.emit(e.position, 5, 5, 0.7);
      if (e.near) this.kick = Math.min(1.6, this.kick + 0.35);
    }
  }

  update(dt: number, _height: number, _fov: number, _ratio: number) {
    const activeDt = Math.max(0, dt);
    this.visualTime += activeDt;
    this.kick = Math.max(0, this.kick - activeDt * 2.2);

    let write = 0;
    let smokeCount = 0;
    let fireCount = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.age += activeDt;
      if (p.age >= p.life) continue;
      p.x += p.vx * activeDt;
      p.y += p.vy * activeDt;
      p.z += p.vz * activeDt;
      const heavy = p.kind === 4 || p.kind === 5;
      // Fire and smoke shed their launch speed quickly, then drift on the onshore wind.
      if (!heavy && p.kind !== 1) {
        const drag = Math.exp(-activeDt * (p.kind === 2 ? 1.6 : 0.5));
        p.vx = p.vx * drag + activeDt * 1.4;
        p.vz *= drag;
        p.vy = p.vy * drag + activeDt * (p.kind === 2 ? 2.4 : 0.4);
      } else if (heavy) p.vy -= activeDt * (p.kind === 4 ? 9.81 : 16);
      p.rot += p.spin * activeDt;

      const f = p.age / p.life;
      const size = Math.max(0.2, p.size + p.age * p.grow);
      const fire =
        p.kind === 1 ||
        p.kind === 5 ||
        p.kind === 7 ||
        (p.kind === 2 && p.age < 0.75);

      if (fire) {
        if (fireCount < MAX_FIRE) {
          const hot = p.kind === 7 ? 5 : p.kind === 5 ? 3.2 : 2.8;
          const alpha =
            (1 - f) * (p.kind === 7 ? 0.9 : p.kind === 1 ? 0.95 : 0.9);
          this.firePool.set(
            fireCount++,
            p.x,
            p.y,
            p.z,
            size,
            size,
            hot,
            hot * (p.kind === 7 ? 0.82 : 0.48),
            hot * (p.kind === 7 ? 0.55 : 0.13),
            alpha,
            p.rot,
            p.seed,
          );
        }
      } else if (smokeCount < MAX_SMOKE) {
        const fadeIn = Math.min(1, p.age * 3);
        const spray = p.kind === 4;
        const alpha =
          (1 - f) * fadeIn * (spray ? 0.72 : p.kind === 6 ? 0.62 : 0.5);
        const shade = spray
          ? 0.9
          : p.kind === 3
            ? 0.2
            : p.kind === 6
              ? 0.13
              : 0.24;
        this.smokePool.set(
          smokeCount++,
          p.x,
          p.y,
          p.z,
          size,
          size,
          shade,
          spray ? 0.95 : shade * 0.98,
          spray ? 0.96 : shade * 0.92,
          alpha,
          p.rot,
          p.seed,
        );
      }
      this.particles[write++] = p;
    }
    this.particles.length = write;
    this.smokePool.commit(smokeCount, this.visualTime);
    this.blasts.update(activeDt);
    this.firePool.commit(fireCount, this.visualTime);
  }

  get count() {
    return this.particles.length;
  }

  reset() {
    this.particles.length = 0;
    this.kick = 0;
    this.smokePool.clear();
    this.blasts.clear();
    this.firePool.clear();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.reset();
    this.smokePool.dispose();
    this.blasts.dispose();
    this.firePool.dispose();
  }
}
