/** The slice of a billboard pool a particle buffer writes into. */
export interface BillboardSink {
  set(
    index: number,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    r: number,
    g: number,
    b: number,
    alpha: number,
    spin: number,
    seed: number,
  ): void;
}

/** Per-particle floats: position, velocity, age/life, size, colour and motion constants. */
const STRIDE = 18;
const X = 0,
  Y = 1,
  Z = 2,
  VX = 3,
  VY = 4,
  VZ = 5,
  AGE = 6,
  LIFE = 7,
  SIZE = 8,
  GROW = 9,
  R = 10,
  G = 11,
  B = 12,
  ALPHA = 13,
  DRAG = 14,
  LIFT = 15,
  SPIN = 16,
  SEED = 17;

/**
 * Fixed-capacity particle store. Emission never allocates: a full buffer
 * recycles its oldest slot, so a long firefight costs the same as a short one.
 */
export class ParticleBuffer {
  private data: Float32Array;
  private head = 0;
  private serial = 0;
  /** Slots that were alive after the last update. */
  alive = 0;
  constructor(
    readonly capacity: number,
    /** Fire fades and dims as it cools; smoke fades in, lingers, then thins. */
    private readonly kind: 'smoke' | 'fire',
  ) {
    this.data = new Float32Array(capacity * STRIDE);
  }
  emit(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    grow: number,
    r: number,
    g: number,
    b: number,
    alpha = 1,
    drag = 1.1,
    lift = 0,
  ) {
    const d = this.data,
      o = this.head * STRIDE;
    this.head = (this.head + 1) % this.capacity;
    const serial = ++this.serial;
    d[o + X] = x;
    d[o + Y] = y;
    d[o + Z] = z;
    d[o + VX] = vx;
    d[o + VY] = vy;
    d[o + VZ] = vz;
    d[o + AGE] = 0;
    d[o + LIFE] = life;
    d[o + SIZE] = size;
    d[o + GROW] = grow;
    d[o + R] = r;
    d[o + G] = g;
    d[o + B] = b;
    d[o + ALPHA] = alpha;
    d[o + DRAG] = drag;
    d[o + LIFT] = lift;
    d[o + SPIN] = (serial * 1.7) % (Math.PI * 2);
    d[o + SEED] = (serial * 0.6180339887) % 1;
  }
  /** Integrate every live particle and write it to the sink; returns the live count. */
  update(dt: number, sink: BillboardSink) {
    const d = this.data,
      fire = this.kind === 'fire';
    let write = 0;
    for (let i = 0, o = 0; i < this.capacity; i++, o += STRIDE) {
      const life = d[o + LIFE];
      if (life <= 0) continue;
      const age = d[o + AGE] + dt;
      if (age >= life) {
        d[o + LIFE] = 0;
        continue;
      }
      d[o + AGE] = age;
      const damp = Math.exp(-dt * d[o + DRAG]);
      d[o + VX] *= damp;
      d[o + VZ] *= damp;
      d[o + VY] = d[o + VY] * (fire ? 1 : damp) + d[o + LIFT] * dt;
      d[o + X] += d[o + VX] * dt;
      d[o + Z] += d[o + VZ] * dt;
      let y = d[o + Y] + d[o + VY] * dt;
      if (y < 0.05) {
        y = 0.05;
        d[o + VY] = 0;
      }
      d[o + Y] = y;
      const u = age / life;
      const size = d[o + SIZE] + d[o + GROW] * age;
      let alpha: number, shade: number;
      if (fire) {
        alpha = d[o + ALPHA] * (1 - u) * (1 - u * 0.4);
        shade = 1 - u * 0.55;
      } else {
        const fadeIn = Math.min(1, age / 0.08);
        const fadeOut = Math.min(1, (life - age) / (life * 0.55));
        alpha = d[o + ALPHA] * fadeIn * fadeOut;
        shade = 1 - u * 0.18;
      }
      sink.set(
        write++,
        d[o + X],
        y,
        d[o + Z],
        size,
        size,
        d[o + R] * shade,
        d[o + G] * shade,
        d[o + B] * shade,
        alpha,
        d[o + SPIN] + age * (fire ? 2.2 : 0.35),
        d[o + SEED],
      );
    }
    this.alive = write;
    return write;
  }
  clear() {
    for (let o = LIFE; o < this.data.length; o += STRIDE) this.data[o] = 0;
    this.alive = 0;
    this.head = 0;
  }
}

/** Deterministic 0..1 scatter so effects never call Math.random in the frame loop. */
export function scatter(seed: number) {
  const n = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return n - Math.floor(n);
}
