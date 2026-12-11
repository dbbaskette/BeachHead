/**
 * Synthesised sound for the antiaircraft battery. Every effect is rendered from
 * arithmetic into a buffer when the player starts the stage, so there is
 * nothing to download and the four-barrel fire rate costs one buffer source
 * per shell. Engines, falling aircraft, bomb whistles and the raid siren are
 * live oscillators because their pitch follows the battle.
 */
export type FlakVoice =
  | 'gun'
  | 'burst'
  | 'hit'
  | 'tick'
  | 'boom'
  | 'splash'
  | 'clunk'
  | 'rack'
  | 'dry'
  | 'thud';

export const FLAK_VOICES: Record<FlakVoice, number> = {
  gun: 4,
  burst: 3,
  hit: 3,
  tick: 1,
  boom: 2,
  splash: 1,
  clunk: 1,
  rack: 1,
  dry: 1,
  thud: 2,
};

const TAU = Math.PI * 2;

/** Render one effect as mono samples in [-1, 1]. Deterministic for a given variant. */
export function synthesize(
  voice: FlakVoice,
  sampleRate: number,
  variant = 0,
): Float32Array {
  const seconds = {
    gun: 0.36,
    burst: 0.85,
    hit: 0.42,
    tick: 0.07,
    boom: 2.4,
    splash: 1.5,
    clunk: 0.24,
    rack: 0.3,
    dry: 0.06,
    thud: 0.32,
  }[voice];
  const n = Math.max(1, Math.round(seconds * sampleRate));
  const out = new Float32Array(n);
  let seed = (0x9e3779b9 ^ (voice.length * 7919 + variant * 104729)) >>> 0;
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
  const pole = (hz: number) => 1 - Math.exp((-TAU * hz) / sampleRate);
  const tune = 1 + (variant - (FLAK_VOICES[voice] - 1) / 2) * 0.04;
  let low = 0,
    mid = 0,
    high = 0,
    previous = 0,
    phase = 0;
  const kLow = pole(voice === 'boom' ? 110 : voice === 'burst' ? 380 : 90),
    kMid = pole(voice === 'boom' ? 700 : voice === 'splash' ? 520 : 620),
    kHigh = pole(2600);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const w = noise();
    const edge = w - previous;
    previous = w;
    low += (w - low) * kLow;
    mid += (w - mid) * kMid;
    high += (w - high) * kHigh;
    let v = 0;
    if (voice === 'gun') {
      // Muzzle crack, a chesty thump that drops in pitch, then the action cycling.
      phase += (TAU * (56 + 130 * Math.exp(-t * 36)) * tune) / sampleRate;
      v =
        edge * 0.3 * Math.exp(-t * 75) +
        mid * 2.6 * Math.exp(-t * 24) +
        Math.sin(phase) * 0.95 * Math.exp(-t * 14) +
        low * 5 * Math.exp(-t * 8);
      if (t > 0.05)
        v +=
          Math.sin(TAU * 1450 * tune * (t - 0.05)) *
          0.1 *
          Math.exp(-(t - 0.05) * 85);
      v = Math.tanh(v * 1.5) * 0.85;
    } else if (voice === 'burst') {
      phase += (TAU * (44 + 55 * Math.exp(-t * 12)) * tune) / sampleRate;
      v =
        low * 4.2 * Math.exp(-t * 7) +
        Math.sin(phase) * 0.7 * Math.exp(-t * 9) +
        edge * 0.12 * Math.exp(-t * 60);
      v = Math.tanh(v * 1.3) * 0.8 * Math.min(1, t / 0.003);
    } else if (voice === 'hit') {
      // Shell striking airframe: a clang of unrelated partials over a short crunch.
      const partials = [920, 1480, 2330, 3410];
      for (let k = 0; k < partials.length; k++)
        v +=
          (Math.sin(TAU * partials[k] * tune * t) *
            0.3 *
            Math.exp(-t * (18 + k * 7))) /
          Math.sqrt(k + 1);
      v +=
        edge * 0.45 * Math.exp(-t * 140) +
        Math.sin(TAU * 185 * t) * 0.5 * Math.exp(-t * 38) +
        mid * 1.2 * Math.exp(-t * 30);
      v = Math.tanh(v * 1.2) * 0.8;
    } else if (voice === 'tick') {
      v =
        Math.sin(TAU * 2400 * t) * 0.6 * Math.exp(-t * 90) +
        Math.sin(TAU * 3600 * t) * 0.3 * Math.exp(-t * 120);
    } else if (voice === 'boom') {
      phase += (TAU * (26 + 46 * Math.exp(-t * 4)) * tune) / sampleRate;
      const crackle = Math.abs(w) > 0.996 ? w * 6 * Math.exp(-t * 2.5) : 0;
      v =
        low * 9 * Math.exp(-t * 2.2) +
        mid * 2.2 * Math.exp(-t * 6) +
        Math.sin(phase) * 0.9 * Math.exp(-t * 3) +
        crackle * 0.12;
      v = Math.tanh(v * 1.25) * 0.9 * Math.min(1, t / 0.004);
    } else if (voice === 'splash') {
      const rise = Math.min(1, t / 0.07);
      v = (high - mid) * 3.2 * rise * Math.exp(-Math.max(0, t - 0.07) * 3.4);
      v += low * 3 * Math.exp(-t * 6);
      v = Math.tanh(v) * 0.8;
    } else if (voice === 'clunk') {
      v =
        Math.sin(TAU * 160 * t) * 0.8 * Math.exp(-t * 35) +
        Math.sin(TAU * 540 * t) * 0.35 * Math.exp(-t * 50) +
        Math.sin(TAU * 1210 * t) * 0.2 * Math.exp(-t * 70) +
        edge * 0.35 * Math.exp(-t * 160);
      v = Math.tanh(v * 1.2) * 0.8;
    } else if (voice === 'rack') {
      // Two crisp stages: cocking slide back, then home.
      for (const at of [0, 0.12]) {
        const u = t - at;
        if (u < 0) continue;
        v +=
          Math.sin(TAU * (at ? 1100 : 860) * u) * 0.4 * Math.exp(-u * 60) +
          Math.sin(TAU * (at ? 2300 : 1900) * u) * 0.2 * Math.exp(-u * 85) +
          (u < 0.02 ? edge * 0.4 * Math.exp(-u * 150) : 0) +
          Math.sin(TAU * 210 * u) * 0.4 * Math.exp(-u * 45);
      }
      v = Math.tanh(v * 1.2) * 0.75;
    } else if (voice === 'dry') {
      v =
        edge * 0.4 * Math.exp(-t * 220) +
        Math.sin(TAU * 1100 * t) * 0.3 * Math.exp(-t * 150);
    } else {
      phase += (TAU * (48 + 40 * Math.exp(-t * 20)) * tune) / sampleRate;
      v =
        low * 4 * Math.exp(-t * 16) +
        Math.sin(phase) * 0.7 * Math.exp(-t * 18) +
        edge * 0.2 * Math.exp(-t * 90);
      v = Math.tanh(v * 1.2) * 0.8;
    }
    // A short release keeps the end of every buffer click-free.
    const tail = Math.min(1, (n - 1 - i) / (sampleRate * 0.008));
    out[i] = v * tail;
  }
  return out;
}

export type Placement = {
  /** Stereo position from full left (-1) to full right (1). */
  pan?: number;
  /** 0 beside the gun, 1 at the edge of earshot. */
  distance?: number;
  gain?: number;
  rate?: number;
};

const clamp = (value: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, value));

const BASE_GAIN: Record<FlakVoice, number> = {
  gun: 0.5,
  burst: 0.5,
  hit: 0.5,
  tick: 0.3,
  boom: 0.95,
  splash: 0.6,
  clunk: 0.6,
  rack: 0.55,
  dry: 0.4,
  thud: 0.55,
};
const MASTER = 0.62;

type Drone = {
  gain: GainNode;
  pan: StereoPannerNode;
  oscillators: OscillatorNode[];
  base: number[];
};
type Sweep = { stop: () => void; ends: number };

export class FlakAudio {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private buffers = new Map<FlakVoice, AudioBuffer[]>();
  private heavy: Drone | null = null;
  private fighter: Drone | null = null;
  private surf: AudioBufferSourceNode | null = null;
  private whistles: Sweep[] = [];
  private sweeps = new Set<Sweep>();
  private variation = 0;
  private lastBurst = 0;
  private paused = false;
  private disposed = false;
  enabled = true;

  /** Call from a user gesture: builds the graph and renders every effect. */
  async start(): Promise<void> {
    if (this.disposed) return;
    try {
      if (!this.context) this.build();
      if (this.context?.state === 'suspended' && !this.paused)
        await this.context.resume();
      this.applyGain();
    } catch {
      this.enabled = false;
    }
  }
  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    this.applyGain();
  }
  /** Pausing freezes the audio clock, so whistles and engines resume mid-note. */
  setPaused(paused: boolean) {
    if (this.paused === paused) return;
    this.paused = paused;
    const context = this.context;
    if (!context) return;
    if (paused) void context.suspend().catch(() => undefined);
    else void context.resume().catch(() => undefined);
  }
  /** Battle over: engines and whistles fade, explosions already playing ring out. */
  finish() {
    this.engines(0, 0, 0, 0, 1);
    for (const sweep of this.sweeps) sweep.stop();
    this.whistles.length = 0;
  }
  /** New battle: silence anything left over from the last one. */
  reset() {
    this.finish();
  }
  private get live() {
    return (
      !this.disposed &&
      !this.paused &&
      this.enabled &&
      this.context?.state === 'running'
    );
  }
  play(voice: FlakVoice, placement: Placement = {}) {
    const context = this.context,
      master = this.master,
      choices = this.buffers.get(voice);
    if (!this.live || !context || !master || !choices?.length) return;
    const distance = clamp(placement.distance ?? 0, 0, 1);
    if (voice === 'burst') {
      // A full magazine of near misses must not become a wall of noise.
      if (context.currentTime - this.lastBurst < 0.06) return;
      this.lastBurst = context.currentTime;
    }
    const source = context.createBufferSource();
    source.buffer = choices[this.variation++ % choices.length];
    source.playbackRate.value =
      (placement.rate ?? 1) * (1 + ((this.variation % 5) - 2) * 0.012);
    const gain = context.createGain();
    gain.gain.value =
      BASE_GAIN[voice] * (placement.gain ?? 1) * (1 - distance * 0.82);
    const pan = context.createStereoPanner();
    pan.pan.value = clamp(placement.pan ?? 0, -1, 1);
    let tail: AudioNode = source;
    if (distance > 0.05) {
      // Air soaks up the highs of anything far away.
      const air = context.createBiquadFilter();
      air.type = 'lowpass';
      air.frequency.value = 16000 - distance * 13500;
      tail.connect(air);
      tail = air;
    }
    tail.connect(gain).connect(pan).connect(master);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      pan.disconnect();
    };
    source.start();
  }
  /**
   * Continuous engine note. `heavy` and `fighter` are loudness 0–1; the pans
   * place the nearest of each; `rate` is the fighter's Doppler factor.
   */
  engines(
    heavy: number,
    heavyPan: number,
    fighter: number,
    fighterPan: number,
    rate: number,
  ) {
    const context = this.context;
    if (!context || this.disposed) return;
    const now = context.currentTime;
    if (this.heavy) {
      this.heavy.gain.gain.setTargetAtTime(clamp(heavy, 0, 1) * 0.3, now, 0.25);
      this.heavy.pan.pan.setTargetAtTime(clamp(heavyPan, -1, 1), now, 0.2);
    }
    if (this.fighter) {
      this.fighter.gain.gain.setTargetAtTime(
        clamp(fighter, 0, 1) * 0.3,
        now,
        0.12,
      );
      this.fighter.pan.pan.setTargetAtTime(clamp(fighterPan, -1, 1), now, 0.1);
      const factor = clamp(rate, 0.7, 1.4);
      this.fighter.oscillators.forEach((o, i) =>
        o.frequency.setTargetAtTime(this.fighter!.base[i] * factor, now, 0.1),
      );
    }
  }
  /** A bomb on its way down: the pitch falls and the sound swells until impact. */
  whistle(seconds: number, pan = 0) {
    const sweep = this.sweep('sine', 2300, 720, seconds, 0.02, 0.2, pan, 2600);
    if (sweep) this.whistles.push(sweep);
  }
  /** The oldest whistle ends when its bomb lands or is shot down. */
  endWhistle() {
    this.whistles.shift()?.stop();
  }
  /** A stricken aircraft winding down toward the ground. */
  fall(seconds: number, pan = 0, distance = 0.5) {
    this.sweep(
      'sawtooth',
      430,
      150,
      seconds,
      0.1 * (1 - distance * 0.7),
      0.14 * (1 - distance * 0.7),
      pan,
      1100,
    );
  }
  /** A fighter rolling in on the battery: a rising howl for the length of the dive. */
  dive(seconds: number, pan = 0) {
    this.sweep('sawtooth', 190, 520, seconds, 0.03, 0.2, pan, 1700);
  }
  /** A distant hand-cranked siren as each raid is sighted. */
  siren() {
    const context = this.context,
      master = this.master;
    if (!this.live || !context || !master) return;
    const now = context.currentTime;
    const gain = context.createGain();
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1300;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.07, now + 0.9);
    gain.gain.setValueAtTime(0.07, now + 2.6);
    gain.gain.linearRampToValueAtTime(0, now + 4.2);
    const voices = [1, 1.26].map((ratio) => {
      const o = context.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(240 * ratio, now);
      o.frequency.linearRampToValueAtTime(520 * ratio, now + 1.5);
      o.frequency.linearRampToValueAtTime(500 * ratio, now + 2.6);
      o.frequency.linearRampToValueAtTime(230 * ratio, now + 4.2);
      o.connect(filter);
      o.start(now);
      o.stop(now + 4.25);
      return o;
    });
    filter.connect(gain).connect(master);
    voices[0].onended = () => {
      filter.disconnect();
      gain.disconnect();
    };
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const sweep of this.sweeps) sweep.stop();
    this.sweeps.clear();
    this.whistles.length = 0;
    try {
      this.surf?.stop();
      for (const drone of [this.heavy, this.fighter])
        drone?.oscillators.forEach((o) => o.stop());
    } catch {
      /* Already stopped. */
    }
    this.master?.disconnect();
    this.limiter?.disconnect();
    if (this.context) void this.context.close().catch(() => undefined);
    this.context = null;
    this.master = null;
    this.limiter = null;
    this.heavy = this.fighter = null;
    this.surf = null;
    this.buffers.clear();
  }
  private applyGain() {
    const context = this.context;
    if (!context || !this.master) return;
    this.master.gain.setTargetAtTime(
      this.enabled ? MASTER : 0,
      context.currentTime,
      0.03,
    );
  }
  private sweep(
    type: OscillatorType,
    from: number,
    to: number,
    seconds: number,
    startGain: number,
    endGain: number,
    pan: number,
    cutoff: number,
  ): Sweep | null {
    const context = this.context,
      master = this.master;
    if (!this.live || !context || !master || seconds <= 0.05) return null;
    const now = context.currentTime,
      end = now + seconds;
    const o = context.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(from, now);
    o.frequency.exponentialRampToValueAtTime(to, end);
    // A slow flutter stops the note sounding like a test tone.
    const flutter = context.createOscillator();
    const depth = context.createGain();
    flutter.frequency.value = type === 'sine' ? 6 : 17;
    depth.gain.value = from * 0.012;
    flutter.connect(depth).connect(o.frequency);
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(startGain, now + 0.08);
    gain.gain.linearRampToValueAtTime(endGain, end);
    const panner = context.createStereoPanner();
    panner.pan.value = clamp(pan, -1, 1);
    o.connect(filter).connect(gain).connect(panner).connect(master);
    let stopped = false;
    const sweep: Sweep = {
      ends: end,
      stop: () => {
        if (stopped) return;
        stopped = true;
        this.sweeps.delete(sweep);
        try {
          const at = context.currentTime;
          gain.gain.cancelScheduledValues(at);
          gain.gain.setTargetAtTime(0, at, 0.03);
          o.stop(at + 0.15);
          flutter.stop(at + 0.15);
        } catch {
          /* The context has already closed. */
        }
      },
    };
    o.onended = () => {
      stopped = true;
      this.sweeps.delete(sweep);
      const index = this.whistles.indexOf(sweep);
      if (index >= 0) this.whistles.splice(index, 1);
      panner.disconnect();
      gain.disconnect();
      filter.disconnect();
      depth.disconnect();
    };
    o.start(now);
    flutter.start(now);
    o.stop(end + 0.02);
    flutter.stop(end + 0.02);
    this.sweeps.add(sweep);
    return sweep;
  }
  private build() {
    const context = new AudioContext();
    const master = context.createGain();
    const limiter = context.createDynamicsCompressor();
    master.gain.value = this.enabled ? MASTER : 0;
    limiter.threshold.value = -14;
    limiter.knee.value = 8;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.12;
    master.connect(limiter).connect(context.destination);
    this.context = context;
    this.master = master;
    this.limiter = limiter;
    for (const voice of Object.keys(FLAK_VOICES) as FlakVoice[]) {
      const variants: AudioBuffer[] = [];
      for (let v = 0; v < FLAK_VOICES[voice]; v++) {
        const samples = synthesize(voice, context.sampleRate, v);
        const buffer = context.createBuffer(
          1,
          samples.length,
          context.sampleRate,
        );
        buffer.getChannelData(0).set(samples);
        variants.push(buffer);
      }
      this.buffers.set(voice, variants);
    }
    this.heavy = this.drone([66, 66.9, 99.4, 33.2], 360, 9.5);
    this.fighter = this.drone([112, 113.6, 168.5], 950, 23);
    // Surf and wind: quiet, slowly breathing noise under everything.
    const seconds = 4;
    const noise = context.createBuffer(
      1,
      context.sampleRate * seconds,
      context.sampleRate,
    );
    const data = noise.getChannelData(0);
    let seed = 22222;
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = seed / 2147483648 - 1;
    }
    const surf = context.createBufferSource();
    surf.buffer = noise;
    surf.loop = true;
    const wash = context.createBiquadFilter();
    wash.type = 'lowpass';
    wash.frequency.value = 480;
    const level = context.createGain();
    level.gain.value = 0.045;
    const breath = context.createOscillator();
    const swell = context.createGain();
    breath.frequency.value = 0.13;
    swell.gain.value = 0.02;
    breath.connect(swell).connect(level.gain);
    surf.connect(wash).connect(level).connect(master);
    surf.start();
    breath.start();
    this.surf = surf;
  }
  private drone(frequencies: number[], cutoff: number, beat: number): Drone {
    const context = this.context!,
      master = this.master!;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    filter.Q.value = 0.8;
    // Propeller beat: amplitude wobble at the blade-pass rate.
    const body = context.createGain();
    body.gain.value = 0.7;
    const lfo = context.createOscillator();
    const depth = context.createGain();
    lfo.frequency.value = beat;
    depth.gain.value = 0.3;
    lfo.connect(depth).connect(body.gain);
    const gain = context.createGain();
    gain.gain.value = 0;
    const pan = context.createStereoPanner();
    const oscillators = frequencies.map((hz, i) => {
      const o = context.createOscillator();
      o.type = i === frequencies.length - 1 ? 'square' : 'sawtooth';
      o.frequency.value = hz;
      const trim = context.createGain();
      trim.gain.value = 1 / frequencies.length;
      o.connect(trim).connect(filter);
      o.start();
      return o;
    });
    lfo.start();
    filter.connect(body).connect(gain).connect(pan).connect(master);
    return { gain, pan, oscillators, base: frequencies };
  }
}
