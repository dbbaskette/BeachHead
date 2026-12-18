import { assetUrl } from '../asset-url';
export type PillboxSound = 'fire' | 'impact' | 'damage';

export interface PillboxSoundOptions {
  /** Stereo position from full left (-1) to full right (1). */
  pan?: number;
  /** Normalized listener distance: 0 is close and 1 is far away. */
  distance?: number;
}

const ASSET_URLS: Record<PillboxSound, string> = {
  fire: assetUrl('/audio/pillbox-machine-gun-fire.mp3'),
  impact: assetUrl('/audio/naval-ship-impact.mp3'),
  damage: assetUrl('/audio/naval-metal-damage.mp3'),
};

const SOURCE_GAIN: Record<PillboxSound, number> = {
  fire: 0.52,
  impact: 0.38,
  damage: 0.52,
};

const DEFAULT_DISTANCE: Record<PillboxSound, number> = {
  fire: 0.12,
  impact: 0.45,
  damage: 0.1,
};

/** Synthesised one-shot cues; none needs an asset. */
export type PillboxCue =
  | 'tail'
  | 'hit'
  | 'kill'
  | 'crack'
  | 'ricochet'
  | 'blast'
  | 'whistle'
  | 'step'
  | 'boots'
  | 'latch'
  | 'bounce'
  | 'stone'
  | 'enemy'
  | 'ramp'
  | 'thump'
  | 'wave-start'
  | 'wave-clear'
  | 'support-ready'
  | 'overheat'
  | 'heat-warning'
  | 'alarm'
  | 'flyby'
  | 'victory'
  | 'defeat';

export interface PillboxCueOptions extends PillboxSoundOptions {
  /** Seconds to wait before the cue sounds. */
  delay?: number;
  /** Relative size or pitch step, cue dependent (blast size, streak length). */
  level?: number;
}

// Four short voices allow a little natural tail at 8 shots/second without a
// sustained burst growing louder on every shot.
const MAX_VOICES = 4;
const MAX_SYNTH_VOICES = 26;
/** Mix trims measured against the machine-gun sample, so no cue is lost under it. */
const CUE_TRIM: Record<PillboxCue, number> = {
  tail: 3,
  hit: 1.6,
  kill: 1.6,
  crack: 1,
  ricochet: 1.3,
  blast: 1,
  whistle: 2.2,
  step: 1,
  boots: 1.6,
  latch: 1.4,
  bounce: 1.2,
  stone: 1,
  enemy: 1.5,
  ramp: 2,
  thump: 1,
  'wave-start': 1,
  'wave-clear': 2.5,
  'support-ready': 3.5,
  overheat: 1,
  'heat-warning': 3,
  alarm: 3.5,
  flyby: 1,
  victory: 2.5,
  defeat: 4,
};
const MASTER_GAIN = 0.48;
const AMBIENT_GAIN = 1.25;
const SOUND_KINDS = Object.keys(ASSET_URLS) as PillboxSound[];

interface ActiveVoice {
  stop: () => void;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** Short, voice-limited effects for the Stage 3 pillbox sequence. */
export class PillboxAudio {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private output: DynamicsCompressorNode | null = null;
  private fallbackBuffer: AudioBuffer | null = null;
  private readonly assetBytes = new Map<PillboxSound, ArrayBuffer>();
  private readonly buffers = new Map<PillboxSound, AudioBuffer>();
  private readonly voices = new Set<ActiveVoice>();
  private preloadPromise: Promise<void> | null = null;
  private decodePromise: Promise<void> | null = null;
  private abortController: AbortController | null = null;
  private variation = 0;
  private paused = false;
  private disposed = false;
  private noise: AudioBuffer | null = null;
  private readonly synthVoices = new Set<() => void>();
  private ambient: GainNode | null = null;
  private boats: { gain: GainNode; pan: StereoPannerNode }[] = [];
  private engine: { gain: GainNode; pan: StereoPannerNode } | null = null;
  private loops: AudioScheduledSourceNode[] = [];
  private distantTimer: ReturnType<typeof setInterval> | null = null;
  private random = 0x2f6e2b1;
  private ambientOn = false;
  private trim = 1;
  enabled = true;

  /** Fetch assets without creating an AudioContext. */
  async preload(): Promise<void> {
    if (this.disposed) return;
    if (!this.preloadPromise) {
      this.abortController = new AbortController();
      const { signal } = this.abortController;
      this.preloadPromise = Promise.all(
        SOUND_KINDS.map(async (kind) => {
          try {
            const response = await fetch(ASSET_URLS[kind], { signal });
            if (!response.ok) return;
            const bytes = await response.arrayBuffer();
            if (!this.disposed) this.assetBytes.set(kind, bytes);
          } catch {
            // Missing assets are non-fatal; play() uses a synthesized fallback.
          }
        }),
      ).then(() => undefined);
    }
    await this.preloadPromise;
    if (this.context) await this.decodeAssets(this.context);
  }

  /** Create/resume Web Audio from a user gesture, then finish preloading. */
  async start(): Promise<void> {
    if (this.disposed) return;
    try {
      if (!this.context) this.createAudioGraph();
      if (this.context?.state === 'suspended') await this.context.resume();
      this.updateMasterGain();
    } catch {
      this.enabled = false;
      return;
    }
    await this.preload();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.updateMasterGain();
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) this.stopAllVoices();
    this.updateMasterGain();
  }

  /** Surf, wind and a far-off battle; silent until the defence starts. */
  setAmbient(on: boolean): void {
    this.ambientOn = on;
    if (!this.context || !this.ambient) return;
    this.ambient.gain.setTargetAtTime(
      on ? AMBIENT_GAIN : 0,
      this.context.currentTime,
      0.6,
    );
  }

  setBoat(index: number, level: number, pan: number) {
    const boat = this.boats[index];
    if (!this.context || !boat) return;
    const now = this.context.currentTime;
    boat.gain.gain.setTargetAtTime(0.42 * clamp(level, 0, 1), now, 0.3);
    boat.pan.pan.setTargetAtTime(clamp(pan, -1, 1), now, 0.18);
  }

  /** Idle rumble of a jeep on the beach. */
  setEngine(level: number, pan = 0): void {
    if (!this.context || !this.engine) return;
    const now = this.context.currentTime;
    this.engine.gain.gain.setTargetAtTime(clamp(level, 0, 1) * 0.14, now, 0.25);
    this.engine.pan.pan.setTargetAtTime(clamp(pan, -1, 1), now, 0.2);
  }

  cue(kind: PillboxCue, options: PillboxCueOptions = {}): void {
    const context = this.context;
    if (
      !this.enabled ||
      this.paused ||
      this.disposed ||
      !context ||
      !this.master ||
      !this.noise ||
      context.state !== 'running' ||
      this.synthVoices.size >= MAX_SYNTH_VOICES
    )
      return;
    const pan = clamp(options.pan ?? 0, -1, 1);
    const far = clamp(options.distance ?? 0, 0, 1);
    const at = context.currentTime + Math.max(0, options.delay ?? 0);
    const level = options.level ?? 1;
    const near = 1 - far * 0.75;
    this.trim = CUE_TRIM[kind];
    switch (kind) {
      case 'tail':
        // The report rolling back off the dunes after a burst.
        this.burst(at, 0.9, 0.2, 'lowpass', 1500, 260, pan);
        this.burst(at + 0.13, 0.8, 0.09, 'lowpass', 900, 200, -0.5);
        this.burst(at + 0.24, 0.9, 0.06, 'lowpass', 600, 160, 0.6);
        break;
      case 'hit':
        this.tone(at, 0.035, 'triangle', 2100, 1500, 0.11, pan);
        this.burst(at, 0.03, 0.1, 'highpass', 3200, 3200, pan);
        break;
      case 'kill':
        this.tone(at, 0.05, 'triangle', 1500, 900, 0.13, pan);
        this.tone(at + 0.035, 0.16, 'sine', 430 + level * 38, 250, 0.22, pan);
        break;
      case 'crack':
        // Supersonic crack overhead, then the rifle's own report arriving late.
        this.burst(at, 0.045, 0.3 * near, 'highpass', 2600, 2600, pan);
        this.burst(
          at + 0.09 + far * 0.3,
          0.2,
          0.16 * near,
          'lowpass',
          700,
          220,
          pan,
        );
        break;
      case 'ricochet':
        this.burst(at, 0.09, 0.42, 'lowpass', 1100, 300, pan);
        this.burst(at, 0.03, 0.3, 'highpass', 3000, 3000, pan);
        this.tone(
          at + 0.02,
          0.34,
          'sine',
          2300 + this.rand() * 900,
          650 + this.rand() * 300,
          0.1,
          pan + (pan < 0 ? 0.5 : -0.5),
        );
        break;
      case 'blast': {
        const size = clamp(level, 0.3, 2);
        const start = at + far * 0.28;
        this.tone(start, 0.55 * size, 'sine', 96, 34, 0.85 * near * size, pan);
        this.burst(
          start,
          0.8 * size,
          0.6 * near,
          'lowpass',
          1900 - far * 1300,
          160,
          pan,
        );
        this.burst(start + 0.2, 1.3, 0.16 * near, 'lowpass', 520, 120, -pan);
        break;
      }
      case 'whistle':
        this.tone(at, 1.45, 'sine', 2050, 760, 0.085, pan, true);
        this.tone(at, 1.45, 'sine', 2080, 790, 0.03, pan, true);
        break;
      case 'step':
        this.burst(at, 0.12, 0.27, 'lowpass', 550, 120, pan);
        this.burst(at + 0.03, 0.08, 0.08, 'bandpass', 1600, 800, pan);
        break;
      case 'boots':
        this.burst(at, 0.12, 0.24 * near, 'bandpass', 1200, 320, pan);
        this.burst(at + 0.17, 0.14, 0.19 * near, 'highpass', 2200, 800, pan);
        break;
      case 'enemy':
        this.burst(at, 0.075, 0.55 * near, 'bandpass', 2800, 620, pan);
        this.tone(at, 0.13, 'triangle', 240, 65, 0.38 * near, pan);
        this.burst(
          at + 0.065,
          0.25,
          0.18 * near,
          'lowpass',
          1250,
          360,
          -pan * 0.6,
        );
        break;
      case 'latch':
        this.tone(at, 0.18, 'triangle', 540, 230, 0.25 * near, pan);
        this.burst(at + 0.06, 0.35, 0.42 * near, 'lowpass', 1100, 150, pan);
        break;
      case 'bounce':
        this.tone(at, 0.1, 'sine', 1230, 880, 0.22 * near, pan);
        this.tone(at + 0.02, 0.14, 'triangle', 620, 510, 0.14 * near, pan);
        break;
      case 'stone':
        this.burst(at, 0.06, 0.36 * near, 'highpass', 3800, 1900, pan);
        this.burst(at + 0.045, 0.095, 0.22 * near, 'bandpass', 960, 450, pan);
        break;
      case 'ramp':
        this.tone(at, 0.22, 'square', 190, 70, 0.1 * near, pan);
        this.burst(at, 0.12, 0.26 * near, 'bandpass', 1900, 700, pan);
        this.burst(at + 0.08, 0.6, 0.14 * near, 'bandpass', 1300, 500, pan);
        break;
      case 'thump':
        this.tone(at, 0.16, 'sine', 210, 80, 0.4, pan);
        this.burst(at, 0.07, 0.22, 'lowpass', 900, 300, pan);
        break;
      case 'wave-start':
        // Kettle drum and a low horn: craft are inbound.
        for (let i = 0; i < 3; i++) {
          this.tone(at + i * 0.22, 0.3, 'sine', 118, 62, 0.5, 0);
          this.burst(at + i * 0.22, 0.08, 0.14, 'lowpass', 700, 300, 0);
        }
        this.tone(at + 0.66, 0.9, 'sawtooth', 110, 110, 0.085, -0.2, true, 620);
        this.tone(at + 0.66, 0.9, 'sawtooth', 165, 165, 0.06, 0.2, true, 620);
        break;
      case 'wave-clear':
        [196, 247, 294, 392].forEach((hz, i) =>
          this.tone(
            at + i * 0.13,
            i === 3 ? 0.8 : 0.24,
            'triangle',
            hz,
            hz,
            0.15,
            0,
          ),
        );
        this.tone(at + 0.39, 0.8, 'sawtooth', 196, 196, 0.045, 0, true, 900);
        break;
      case 'support-ready':
        this.tone(at, 0.09, 'square', 880, 880, 0.06, 0.3);
        this.tone(at + 0.12, 0.09, 'square', 880, 880, 0.06, 0.3);
        this.tone(at + 0.24, 0.22, 'square', 1320, 1320, 0.06, 0.3);
        break;
      case 'overheat':
        this.burst(at, 1.3, 0.22, 'highpass', 2600, 4200, 0);
        this.tone(at, 0.25, 'square', 240, 120, 0.08, 0);
        break;
      case 'heat-warning':
        this.tone(at, 0.04, 'square', 1250, 1250, 0.05, 0);
        break;
      case 'alarm':
        this.tone(at, 0.14, 'square', 660, 660, 0.07, pan);
        this.tone(at + 0.18, 0.14, 'square', 660, 660, 0.07, pan);
        break;
      case 'flyby': {
        // A fighter sweeping the line left to right, with its guns in the middle.
        this.sweep(at, 4.6, 132, 78, 0.3);
        this.sweep(at, 4.6, 199, 117, 0.16);
        for (let i = 0; i < 13; i++)
          this.burst(
            at + 2 + i * 0.13,
            0.09,
            0.34,
            'lowpass',
            1500,
            500,
            -0.7 + i * 0.11,
          );
        break;
      }
      case 'victory':
        [196, 247, 294, 392, 494].forEach((hz, i) =>
          this.tone(
            at + i * 0.16,
            i === 4 ? 1.4 : 0.3,
            'triangle',
            hz,
            hz,
            0.16,
            0,
          ),
        );
        this.tone(at + 0.64, 1.4, 'sawtooth', 98, 98, 0.06, 0, true, 700);
        break;
      case 'defeat':
        [220, 185, 147, 110].forEach((hz, i) =>
          this.tone(
            at + i * 0.3,
            i === 3 ? 1.5 : 0.4,
            'sawtooth',
            hz,
            hz * 0.97,
            0.07,
            0,
            true,
            520,
          ),
        );
        break;
    }
    this.trim = 1;
  }

  play(kind: PillboxSound, options: PillboxSoundOptions = {}): void {
    const context = this.context;
    const master = this.master;
    if (
      !this.enabled ||
      this.paused ||
      this.disposed ||
      !context ||
      !master ||
      context.state !== 'running'
    )
      return;

    const pan = clamp(options.pan ?? 0, -1, 1);
    const distance = clamp(options.distance ?? DEFAULT_DISTANCE[kind], 0, 1);
    const buffer = this.buffers.get(kind);
    if (buffer) this.playBuffer(kind, buffer, pan, distance);
    else this.playFallback(kind, pan, distance);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abortController?.abort();
    this.stopAllVoices();
    if (this.distantTimer) clearInterval(this.distantTimer);
    this.distantTimer = null;
    for (const loop of this.loops) {
      try {
        loop.stop();
      } catch {
        // Already stopped.
      }
      loop.disconnect();
    }
    this.loops = [];
    this.ambient?.disconnect();
    this.engine?.gain.disconnect();
    this.engine?.pan.disconnect();
    this.ambient = null;
    this.engine = null;
    this.boats.length = 0;
    this.noise = null;
    this.master?.disconnect();
    this.output?.disconnect();
    if (this.context) void this.context.close().catch(() => undefined);
    this.context = null;
    this.master = null;
    this.output = null;
    this.fallbackBuffer = null;
    this.assetBytes.clear();
    this.buffers.clear();
  }

  private createAudioGraph(): void {
    const context = new AudioContext();
    const master = context.createGain();
    const output = context.createDynamicsCompressor();
    master.gain.value = this.enabled && !this.paused ? MASTER_GAIN : 0;
    output.threshold.value = -18;
    output.knee.value = 10;
    output.ratio.value = 6;
    output.attack.value = 0.002;
    output.release.value = 0.1;
    master.connect(output).connect(context.destination);
    this.context = context;
    this.master = master;
    this.output = output;
    this.fallbackBuffer = this.makeFallbackBuffer(context);
    this.noise = this.makeNoiseBuffer(context);
    this.startBeds(context, master);
  }

  private rand(): number {
    this.random = (Math.imul(this.random, 1664525) + 1013904223) >>> 0;
    return this.random / 0x100000000;
  }

  private makeNoiseBuffer(context: AudioContext): AudioBuffer {
    const buffer = context.createBuffer(
      1,
      Math.ceil(context.sampleRate * 2),
      context.sampleRate,
    );
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = this.rand() * 2 - 1;
    return buffer;
  }

  /** Continuous beds: surf wash, wind, and the idling jeep engine (silent until needed). */
  private startBeds(context: AudioContext, master: GainNode): void {
    const noise = this.noise;
    if (!noise) return;
    const ambient = context.createGain();
    ambient.gain.value = this.ambientOn ? AMBIENT_GAIN : 0;
    ambient.connect(master);
    this.ambient = ambient;
    const bed = (
      type: BiquadFilterType,
      frequency: number,
      q: number,
      gain: number,
      swell: number,
      rate: number,
      pan: number,
    ) => {
      const source = context.createBufferSource();
      source.buffer = noise;
      source.loop = true;
      source.playbackRate.value = 0.7 + this.rand() * 0.5;
      const filter = context.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      filter.Q.value = q;
      const level = context.createGain();
      level.gain.value = gain;
      // A slow oscillator swells the bed like waves running up the sand.
      const lfo = context.createOscillator();
      lfo.frequency.value = rate;
      const depth = context.createGain();
      depth.gain.value = swell;
      lfo.connect(depth).connect(level.gain);
      const panner = context.createStereoPanner();
      panner.pan.value = pan;
      source.connect(filter).connect(level).connect(panner).connect(ambient);
      source.start();
      lfo.start();
      this.loops.push(source, lfo);
    };
    bed('lowpass', 480, 0.4, 0.2, 0.13, 0.11, -0.25);
    bed('bandpass', 1500, 0.5, 0.05, 0.04, 0.17, 0.3);
    bed('highpass', 2400, 0.3, 0.014, 0.008, 0.07, 0);

    const gain = context.createGain();
    gain.gain.value = 0;
    const pan = context.createStereoPanner();
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 380;
    const tremolo = context.createGain();
    tremolo.gain.value = 0.7;
    const chug = context.createOscillator();
    chug.frequency.value = 13;
    const chugDepth = context.createGain();
    chugDepth.gain.value = 0.3;
    chug.connect(chugDepth).connect(tremolo.gain);
    for (const [type, hz, level] of [
      ['sawtooth', 58, 0.6],
      ['square', 29.5, 0.5],
      ['sawtooth', 87.5, 0.25],
    ] as const) {
      const osc = context.createOscillator();
      osc.type = type;
      osc.frequency.value = hz;
      const part = context.createGain();
      part.gain.value = level;
      osc.connect(part).connect(filter);
      osc.start();
      this.loops.push(osc);
    }
    filter.connect(tremolo).connect(gain).connect(pan).connect(master);
    chug.start();
    this.loops.push(chug);
    this.engine = { gain, pan };
    for (const hz of [38, 43]) {
      const gain = context.createGain(),
        pan = context.createStereoPanner();
      gain.gain.value = 0;
      const motor = context.createOscillator();
      motor.type = 'sawtooth';
      motor.frequency.value = hz;
      const exhaust = context.createBiquadFilter();
      exhaust.frequency.value = 165;
      motor.connect(exhaust).connect(gain).connect(pan).connect(ambient);
      motor.start();
      this.loops.push(motor);
      this.boats.push({ gain, pan });
    }

    // The wider battle: scattered far-off shellfire and machine guns.
    this.distantTimer = setInterval(() => {
      if (!this.ambientOn || this.paused || !this.enabled) return;
      const roll = this.rand();
      const pan = this.rand() * 1.6 - 0.8;
      if (roll < 0.16) {
        const at = context.currentTime + this.rand() * 0.4;
        this.tone(at, 0.7, 'sine', 64, 33, 0.16 + this.rand() * 0.1, pan);
        this.burst(at, 0.9, 0.05, 'lowpass', 300, 110, pan);
      } else if (roll < 0.27) {
        const rounds = 4 + Math.floor(this.rand() * 6);
        for (let i = 0; i < rounds; i++)
          this.burst(
            context.currentTime + i * 0.105,
            0.07,
            0.035,
            'bandpass',
            620,
            520,
            pan,
          );
      }
    }, 700);
  }

  private track(stop: () => void, source: AudioScheduledSourceNode): void {
    this.synthVoices.add(stop);
    source.onended = () => {
      this.synthVoices.delete(stop);
      stop();
    };
  }

  /** A filtered noise burst with an exponential decay and a falling cutoff. */
  private burst(
    at: number,
    duration: number,
    gain: number,
    type: BiquadFilterType,
    from: number,
    to: number,
    pan: number,
  ): void {
    const context = this.context,
      master = this.master,
      noise = this.noise;
    if (!context || !master || !noise || gain <= 0) return;
    gain *= this.trim;
    const source = context.createBufferSource();
    source.buffer = noise;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.Q.value = type === 'bandpass' ? 0.9 : 0.5;
    filter.frequency.setValueAtTime(Math.max(40, from), at);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(40, to),
      at + duration,
    );
    const level = context.createGain();
    level.gain.setValueAtTime(0.0001, at);
    level.gain.exponentialRampToValueAtTime(gain, at + 0.004);
    level.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    const panner = context.createStereoPanner();
    panner.pan.value = clamp(pan, -1, 1);
    source.connect(filter).connect(level).connect(panner).connect(master);
    let done = false;
    const stop = () => {
      if (done) return;
      done = true;
      try {
        source.stop();
      } catch {
        // Not started or already ended.
      }
      source.disconnect();
      filter.disconnect();
      level.disconnect();
      panner.disconnect();
    };
    this.track(stop, source);
    source.start(at, this.rand() * 1.2);
    source.stop(at + duration + 0.02);
  }

  /** A pitched voice gliding between two frequencies; `swell` fades it in slowly. */
  private tone(
    at: number,
    duration: number,
    type: OscillatorType,
    from: number,
    to: number,
    gain: number,
    pan: number,
    swell = false,
    cutoff = 0,
  ): void {
    const context = this.context,
      master = this.master;
    if (!context || !master || gain <= 0) return;
    gain *= this.trim;
    const osc = context.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, from), at);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), at + duration);
    const level = context.createGain();
    level.gain.setValueAtTime(0.0001, at);
    level.gain.exponentialRampToValueAtTime(
      gain,
      at + (swell ? duration * 0.45 : 0.006),
    );
    level.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    const panner = context.createStereoPanner();
    panner.pan.value = clamp(pan, -1, 1);
    let filter: BiquadFilterNode | null = null;
    if (cutoff > 0) {
      filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = cutoff;
      osc.connect(filter).connect(level);
    } else osc.connect(level);
    level.connect(panner).connect(master);
    let done = false;
    const stop = () => {
      if (done) return;
      done = true;
      try {
        osc.stop();
      } catch {
        // Not started or already ended.
      }
      osc.disconnect();
      filter?.disconnect();
      level.disconnect();
      panner.disconnect();
    };
    this.track(stop, osc);
    osc.start(at);
    osc.stop(at + duration + 0.02);
  }

  /** A propeller note that swells, pans across and drops in pitch as it passes. */
  private sweep(
    at: number,
    duration: number,
    from: number,
    to: number,
    gain: number,
  ): void {
    const context = this.context,
      master = this.master;
    if (!context || !master) return;
    const osc = context.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.setValueAtTime(from, at + duration * 0.45);
    osc.frequency.exponentialRampToValueAtTime(to, at + duration * 0.7);
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(300, at);
    filter.frequency.linearRampToValueAtTime(1500, at + duration * 0.52);
    filter.frequency.linearRampToValueAtTime(260, at + duration);
    const level = context.createGain();
    level.gain.setValueAtTime(0.0001, at);
    level.gain.exponentialRampToValueAtTime(gain, at + duration * 0.52);
    level.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    const panner = context.createStereoPanner();
    panner.pan.setValueAtTime(-0.9, at);
    panner.pan.linearRampToValueAtTime(0.9, at + duration);
    osc.connect(filter).connect(level).connect(panner).connect(master);
    let done = false;
    const stop = () => {
      if (done) return;
      done = true;
      try {
        osc.stop();
      } catch {
        // Not started or already ended.
      }
      osc.disconnect();
      filter.disconnect();
      level.disconnect();
      panner.disconnect();
    };
    this.track(stop, osc);
    osc.start(at);
    osc.stop(at + duration + 0.02);
  }

  private async decodeAssets(context: AudioContext): Promise<void> {
    if (this.decodePromise) return this.decodePromise;
    this.decodePromise = Promise.all(
      SOUND_KINDS.map(async (kind) => {
        if (this.buffers.has(kind)) return;
        const bytes = this.assetBytes.get(kind);
        if (!bytes) return;
        try {
          const buffer = await context.decodeAudioData(bytes.slice(0));
          if (!this.disposed && context === this.context)
            this.buffers.set(kind, buffer);
        } catch {
          // Retain the per-kind fallback when decoding fails.
        }
      }),
    )
      .then(() => undefined)
      .finally(() => {
        this.decodePromise = null;
      });
    return this.decodePromise;
  }

  private playBuffer(
    kind: PillboxSound,
    buffer: AudioBuffer,
    pan: number,
    distance: number,
  ): void {
    const context = this.context;
    const master = this.master;
    if (!context || !master) return;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const panner = context.createStereoPanner();
    const gain = context.createGain();
    source.buffer = buffer;
    source.playbackRate.value = 1 + ((this.variation++ % 7) - 3) * 0.006;
    filter.type = 'lowpass';
    filter.frequency.value = 17500 - distance * 13750;
    filter.Q.value = 0.3;
    panner.pan.value = pan;
    gain.gain.value = SOURCE_GAIN[kind] * (1 - distance * 0.62);
    source.connect(filter).connect(panner).connect(gain).connect(master);
    this.registerVoice(source, [filter, panner, gain]);
    source.start(context.currentTime);
  }

  private playFallback(
    kind: PillboxSound,
    pan: number,
    distance: number,
  ): void {
    const context = this.context;
    const master = this.master;
    const buffer = this.fallbackBuffer;
    if (!context || !master || !buffer) return;
    const now = context.currentTime;
    const duration = kind === 'fire' ? 0.11 : 0.22;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const panner = context.createStereoPanner();
    const gain = context.createGain();
    source.buffer = buffer;
    filter.type = 'bandpass';
    filter.frequency.value =
      (kind === 'fire' ? 1900 : 850) * (1 - distance * 0.35);
    filter.Q.value = kind === 'fire' ? 0.55 : 0.35;
    panner.pan.value = pan;
    gain.gain.setValueAtTime(SOURCE_GAIN[kind] * 0.55, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    source.connect(filter).connect(panner).connect(gain).connect(master);
    this.registerVoice(source, [filter, panner, gain]);
    source.start(now);
    source.stop(now + duration);
  }

  private registerVoice(
    source: AudioBufferSourceNode,
    nodes: AudioNode[],
  ): ActiveVoice {
    while (this.voices.size >= MAX_VOICES) {
      const oldest = this.voices.values().next().value as
        | ActiveVoice
        | undefined;
      if (!oldest) break;
      oldest.stop();
    }
    let active = true;
    const cleanup = () => {
      if (!active) return;
      active = false;
      this.voices.delete(voice);
      source.disconnect();
      for (const node of nodes) node.disconnect();
    };
    const voice: ActiveVoice = {
      stop: () => {
        if (!active) return;
        try {
          source.stop();
        } catch {
          // The source may have ended between checks.
        }
        cleanup();
      },
    };
    source.onended = cleanup;
    this.voices.add(voice);
    return voice;
  }

  private stopAllVoices(): void {
    for (const voice of this.voices) voice.stop();
    // Stopping a voice does not edit the set; it is emptied afterwards.
    for (const stop of this.synthVoices) stop();
    this.synthVoices.clear();
    this.setEngine(0);
  }

  private updateMasterGain(): void {
    if (!this.context || !this.master) return;
    const target = this.enabled && !this.paused ? MASTER_GAIN : 0;
    const gain = this.master.gain;
    gain.cancelScheduledValues(this.context.currentTime);
    gain.setTargetAtTime(target, this.context.currentTime, 0.01);
  }

  private makeFallbackBuffer(context: AudioContext): AudioBuffer {
    const buffer = context.createBuffer(
      1,
      Math.ceil(context.sampleRate * 0.24),
      context.sampleRate,
    );
    const data = buffer.getChannelData(0);
    let seed = 0x71af821;
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = (seed / 0xffffffff) * 2 - 1;
      data[i] = noise * Math.exp((-i / data.length) * 7.5);
    }
    return buffer;
  }
}
