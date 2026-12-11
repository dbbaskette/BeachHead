import { NavalAudio } from '../naval/audio';
import { PillboxAudio } from '../pillbox/audio';
import type { TankEvent, TankState } from './simulation';

type Surface = NonNullable<TankEvent['surface']>;
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const NOTE = { D2: 73.4, G2: 98, A3: 220, Bb3: 233.1, C4: 261.6, D4: 293.7 };

/**
 * Stage 6 sound: sampled gun reports layered with a synthesised Sherman —
 * engine, tracks, turret traverse — and one-shot effects built from noise and
 * sine partials. Everything the battle makes runs through `live`, which the
 * pause gate closes; stingers bypass it so the debrief can still be scored.
 */
export class TankAudio {
  private cannon = new NavalAudio();
  private small = new PillboxAudio();
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private live: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private engine: OscillatorNode[] = [];
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private trackFilter: BiquadFilterNode | null = null;
  private trackGain: GainNode | null = null;
  private trackLfo: OscillatorNode | null = null;
  private whine: OscillatorNode[] = [];
  private whineGain: GainNode | null = null;
  private loops: AudioScheduledSourceNode[] = [];
  private enabled = true;
  private paused = true;
  private lastTurret = 0;
  private lastStamp = 0;
  private lastTick = 0;
  private lastSmall = 0;
  private nextRumble = 4;
  private seed = 7;
  preload() {
    void this.cannon.preload();
    void this.small.preload();
  }
  /** Must run inside a user gesture: this is where the AudioContext is created. */
  start() {
    void this.cannon.start();
    void this.small.start();
    if (!this.ctx) {
      try {
        this.build();
      } catch {
        this.ctx = null;
      }
    }
    void this.ctx?.resume().catch(() => undefined);
    this.gate();
  }
  private build() {
    const ctx = (this.ctx = new AudioContext());
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.22;
    limiter.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(limiter);
    this.live = ctx.createGain();
    this.live.gain.value = 0;
    this.live.connect(this.master);
    const length = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    let n = 22222;
    for (let i = 0; i < length; i++) {
      // Deterministic white noise: identical hiss on every run, no Math.random.
      n = (n * 16807) % 2147483647;
      data[i] = (n / 2147483647) * 2 - 1;
    }
    // Radial engine: stacked sawtooths an octave and a fifth apart, soft-clipped
    // and low-passed so it grumbles at idle and opens up under throttle.
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(257);
    for (let i = 0; i < 257; i++) curve[i] = Math.tanh((i / 128 - 1) * 2.6);
    shaper.curve = curve;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 120;
    this.engineFilter.Q.value = 2.5;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0.11;
    const mix = ctx.createGain();
    mix.gain.value = 0.5;
    for (const [type, ratio, level] of [
      ['sawtooth', 1, 0.6],
      ['square', 0.5, 0.45],
      ['sawtooth', 1.503, 0.3],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = 27 * ratio;
      const gain = ctx.createGain();
      gain.gain.value = level;
      osc.connect(gain).connect(mix);
      osc.start();
      this.engine.push(osc);
      this.loops.push(osc);
    }
    // Exhaust rasp: noise gated by the firing pulses.
    const rasp = this.loop();
    const raspBand = ctx.createBiquadFilter();
    raspBand.type = 'bandpass';
    raspBand.frequency.value = 210;
    raspBand.Q.value = 0.9;
    const raspGain = ctx.createGain();
    raspGain.gain.value = 0.25;
    const pulse = ctx.createGain();
    pulse.gain.value = 0.25;
    this.engine[0].connect(pulse).connect(raspGain.gain);
    rasp.connect(raspBand).connect(raspGain).connect(mix);
    mix
      .connect(shaper)
      .connect(this.engineFilter)
      .connect(this.engineGain)
      .connect(this.live);
    // Track clatter: band-passed noise chopped at the rate links meet the sprocket.
    const links = this.loop();
    this.trackFilter = ctx.createBiquadFilter();
    this.trackFilter.type = 'bandpass';
    this.trackFilter.frequency.value = 1100;
    this.trackFilter.Q.value = 1.1;
    this.trackGain = ctx.createGain();
    this.trackGain.gain.value = 0;
    const chop = ctx.createGain();
    chop.gain.value = 0.5;
    this.trackLfo = ctx.createOscillator();
    this.trackLfo.type = 'square';
    this.trackLfo.frequency.value = 8;
    const depth = ctx.createGain();
    depth.gain.value = 0.5;
    this.trackLfo.connect(depth).connect(chop.gain);
    this.trackLfo.start();
    this.loops.push(this.trackLfo);
    links
      .connect(this.trackFilter)
      .connect(chop)
      .connect(this.trackGain)
      .connect(this.live);
    // Turret traverse: an electric motor whine with a gear overtone.
    this.whineGain = ctx.createGain();
    this.whineGain.gain.value = 0;
    const whineBand = ctx.createBiquadFilter();
    whineBand.type = 'bandpass';
    whineBand.frequency.value = 620;
    whineBand.Q.value = 0.7;
    for (const [type, f] of [
      ['triangle', 230],
      ['sawtooth', 463],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = f;
      osc.connect(whineBand);
      osc.start();
      this.whine.push(osc);
      this.loops.push(osc);
    }
    whineBand.connect(this.whineGain).connect(this.live);
  }
  private loop() {
    const source = this.ctx!.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    source.start();
    this.loops.push(source);
    return source;
  }
  setPaused(value: boolean) {
    this.paused = value;
    this.cannon.setPaused(value);
    this.small.setPaused(value);
    this.gate();
  }
  setEnabled(value: boolean) {
    this.enabled = value;
    this.cannon.setEnabled(value);
    this.small.setEnabled(value);
    this.gate();
  }
  private gate() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.master?.gain.setTargetAtTime(this.enabled ? 0.85 : 0, now, 0.04);
    this.live?.gain.setTargetAtTime(this.paused ? 0 : 1, now, 0.05);
  }
  private rand() {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }
  private out(pan: number, dest: AudioNode | null) {
    const ctx = this.ctx!;
    const target = dest ?? this.live!;
    if (!pan || !ctx.createStereoPanner) return target;
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    panner.connect(target);
    return panner;
  }
  /** Pitched sweep with a fast attack and exponential tail. */
  private tone(
    type: OscillatorType,
    from: number,
    to: number,
    duration: number,
    gain: number,
    delay = 0,
    pan = 0,
    dest: AudioNode | null = null,
  ) {
    const ctx = this.ctx;
    if (!ctx || gain < 0.004) return;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, start);
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(1, to),
      start + duration,
    );
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.exponentialRampToValueAtTime(gain, start + 0.006);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(amp).connect(this.out(pan, dest));
    osc.start(start);
    osc.stop(start + duration + 0.03);
  }
  /** Filtered noise burst; `attack` longer than a click makes a swell or a whoosh. */
  private hiss(
    duration: number,
    gain: number,
    type: BiquadFilterType,
    from: number,
    to: number,
    q = 0.8,
    delay = 0,
    pan = 0,
    attack = 0.004,
    dest: AudioNode | null = null,
  ) {
    const ctx = this.ctx;
    if (!ctx || !this.noise || gain < 0.004) return;
    const start = ctx.currentTime + delay;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(from, start);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(20, to),
      start + duration,
    );
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.exponentialRampToValueAtTime(gain, start + attack);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(filter).connect(amp).connect(this.out(pan, dest));
    source.start(start, this.rand() * 1.5);
    source.stop(start + duration + 0.03);
  }
  private clang(
    partials: number[],
    duration: number,
    gain: number,
    pan: number,
  ) {
    for (let i = 0; i < partials.length; i++) {
      const f = partials[i] * (0.97 + this.rand() * 0.06);
      this.tone(
        i % 2 ? 'triangle' : 'sine',
        f,
        f * 0.985,
        duration * (1 - i * 0.12),
        gain / (1 + i * 0.5),
        0,
        pan,
      );
    }
  }
  private report(distance: number, pan: number, own: boolean) {
    const g = own ? 1 : (1 - distance) ** 1.6 * 0.8;
    const lag = own ? 0 : distance * 0.3;
    // Thump you feel, crack you hear, then the valley handing it back.
    this.tone('sine', 125, 28, 0.6, 0.95 * g, lag, pan);
    this.hiss(0.09, 0.7 * g, 'highpass', 2000, 900, 0.7, lag, pan);
    this.hiss(0.65, 0.6 * g, 'lowpass', own ? 2600 : 1400, 160, 0.7, lag, pan);
    this.hiss(2.6, 0.2 * g, 'lowpass', 650, 80, 0.6, lag + 0.06, pan, 0.05);
    this.hiss(0.5, 0.12 * g, 'bandpass', 520, 300, 0.8, lag + 0.31, -pan * 0.6);
    this.hiss(0.6, 0.07 * g, 'bandpass', 420, 240, 0.8, lag + 0.58, pan * 0.4);
  }
  private strike(surface: Surface, g: number, pan: number) {
    if (surface === 'earth') {
      this.tone('sine', 95, 36, 0.32, 0.6 * g, 0, pan);
      this.hiss(0.5, 0.42 * g, 'lowpass', 950, 180, 0.7, 0, pan);
    } else if (surface === 'masonry') {
      this.tone('sine', 115, 44, 0.26, 0.5 * g, 0, pan);
      this.hiss(0.42, 0.5 * g, 'bandpass', 1150, 480, 0.7, 0, pan);
      for (let i = 0; i < 5; i++)
        this.hiss(
          0.05,
          0.13 * g,
          'highpass',
          2400 + this.rand() * 1800,
          2000,
          0.9,
          0.16 + i * 0.1 + this.rand() * 0.08,
          pan,
        );
    } else if (surface === 'metal') {
      this.clang([410, 677, 1093, 1620, 2390], 0.7, 0.16 * g, pan);
      this.hiss(0.06, 0.4 * g, 'highpass', 3200, 2200, 0.8, 0, pan);
      this.tone('sine', 130, 55, 0.18, 0.35 * g, 0, pan);
    } else if (surface === 'wood') {
      this.hiss(0.13, 0.5 * g, 'bandpass', 1600, 650, 1.4, 0, pan);
      this.tone('triangle', 250, 105, 0.13, 0.3 * g, 0, pan);
      this.hiss(0.06, 0.2 * g, 'highpass', 2800, 2000, 1, 0.09, pan);
    } else if (surface === 'leaf') {
      this.hiss(0.28, 0.3 * g, 'highpass', 2400, 1100, 0.7, 0, pan);
      this.tone('sine', 120, 60, 0.14, 0.2 * g, 0, pan);
    } else {
      this.tone('sine', 150, 68, 0.13, 0.28 * g, 0, pan);
      this.hiss(0.11, 0.2 * g, 'lowpass', 850, 300, 0.7, 0, pan);
    }
  }
  private blast(g: number, pan: number, size: number) {
    this.tone('sine', 78, 22, 0.9 + size * 0.25, 0.95 * g, 0, pan);
    this.hiss(1.5 + size * 0.5, 0.7 * g, 'lowpass', 1500, 70, 0.7, 0, pan);
    this.hiss(0.13, 0.5 * g, 'highpass', 1600, 900, 0.7, 0, pan);
    this.hiss(2.4, 0.14 * g, 'lowpass', 420, 70, 0.6, 0.25, -pan * 0.5, 0.08);
  }
  private brass(freq: number, delay: number, duration: number, gain: number) {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const start = ctx.currentTime + delay;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 1.2;
    filter.frequency.setValueAtTime(500, start);
    filter.frequency.linearRampToValueAtTime(1900, start + 0.07);
    filter.frequency.linearRampToValueAtTime(900, start + duration);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.linearRampToValueAtTime(gain, start + 0.04);
    amp.gain.setValueAtTime(gain * 0.85, start + duration * 0.7);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration + 0.25);
    filter.connect(amp).connect(this.master);
    for (const detune of [-7, 6]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = freq;
      osc.detune.value = detune;
      osc.connect(filter);
      osc.start(start);
      osc.stop(start + duration + 0.3);
    }
  }
  /** End-of-mission music cue; audible even though the battle bus is closed. */
  stinger(kind: 'win' | 'lose' | 'secure' | 'alarm') {
    if (!this.ctx || !this.enabled) return;
    const { G2, A3, Bb3, C4, D4, D2 } = NOTE;
    if (kind === 'win') {
      const line = [G2 * 2, C4, C4 * 1.26, G2 * 4];
      line.forEach((f, i) => this.brass(f, i * 0.2, 0.18, 0.11));
      for (const f of [C4, C4 * 1.26, G2 * 4, C4 * 2])
        this.brass(f, 0.86, 1.5, 0.075);
      this.tone('sine', 98, 60, 0.6, 0.5, 0, 0, this.master);
      this.tone('sine', 131, 62, 0.9, 0.5, 0.86, 0, this.master);
    } else if (kind === 'lose') {
      [D4, C4, Bb3, A3].forEach((f, i) => this.brass(f, i * 0.46, 0.42, 0.1));
      this.brass(D2 * 2, 1.84, 1.6, 0.1);
      this.brass(A3 * 0.5, 1.84, 1.6, 0.07);
      this.tone('sine', 73, 40, 2.4, 0.4, 0, 0, this.master);
    } else if (kind === 'secure') {
      this.brass(G2 * 2, 0, 0.16, 0.08);
      this.brass(C4, 0.17, 0.16, 0.08);
      this.brass(C4 * 1.5, 0.34, 0.55, 0.08);
    } else {
      this.brass(D4, 0, 0.2, 0.08);
      this.brass(Bb3, 0.24, 0.2, 0.08);
      this.brass(D4, 0.48, 0.2, 0.08);
      this.brass(Bb3, 0.72, 0.5, 0.08);
    }
  }
  /** Fighter-bombers overhead: three engines sliding down in pitch as they pass. */
  flyover() {
    const ctx = this.ctx;
    if (!ctx || !this.live) return;
    const start = ctx.currentTime,
      duration = 9;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.exponentialRampToValueAtTime(0.11, start + 4);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(380, start);
    filter.frequency.linearRampToValueAtTime(1100, start + 4);
    filter.frequency.linearRampToValueAtTime(260, start + duration);
    filter.connect(amp).connect(this.live);
    for (const f of [94, 101, 109]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f * 1.14, start);
      osc.frequency.linearRampToValueAtTime(f * 1.1, start + 3.6);
      osc.frequency.linearRampToValueAtTime(f * 0.86, start + 5.2);
      osc.connect(filter);
      osc.start(start);
      osc.stop(start + duration + 0.1);
    }
  }
  /** Follow the vehicle every frame: revs, track speed, traverse and the countdown. */
  update(s: TankState, throttle = 0) {
    const ctx = this.ctx;
    if (!ctx || !this.engineGain) return;
    const now = ctx.currentTime;
    const dt = Math.max(0.001, Math.min(0.1, now - this.lastStamp));
    this.lastStamp = now;
    const speed = Math.abs(s.speed);
    const rev = clamp01(0.12 + speed / 8 + throttle * 0.38);
    for (let i = 0; i < this.engine.length; i++)
      this.engine[i].frequency.setTargetAtTime(
        (23 + rev * 44) * [1, 0.5, 1.503][i],
        now,
        0.16,
      );
    this.engineFilter!.frequency.setTargetAtTime(105 + rev * 420, now, 0.14);
    this.engineGain.gain.setTargetAtTime(0.085 + rev * 0.09, now, 0.12);
    this.trackGain!.gain.setTargetAtTime(clamp01(speed / 6) * 0.075, now, 0.1);
    this.trackLfo!.frequency.setTargetAtTime(3 + speed * 3.4, now, 0.1);
    this.trackFilter!.frequency.setTargetAtTime(850 + speed * 170, now, 0.1);
    const swing = Math.abs(
      Math.atan2(
        Math.sin(s.turret - this.lastTurret),
        Math.cos(s.turret - this.lastTurret),
      ),
    );
    this.lastTurret = s.turret;
    const rate = clamp01(swing / dt / 0.9);
    this.whineGain!.gain.setTargetAtTime(
      s.status === 'playing' ? rate * 0.032 : 0,
      now,
      0.06,
    );
    this.whine[0].frequency.setTargetAtTime(205 + rate * 150, now, 0.08);
    this.whine[1].frequency.setTargetAtTime(413 + rate * 300, now, 0.08);
    if (s.status !== 'playing' || this.paused) return;
    // The demolition clock becomes audible once it is short enough to matter.
    if (s.phase === 'advance' && s.demolition < 30 && s.z < -100) {
      const second = Math.ceil(s.demolition);
      if (second !== this.lastTick) {
        this.lastTick = second;
        this.tone('square', 1100, 1080, 0.05, 0.06);
        if (second <= 10) this.tone('square', 1480, 1450, 0.05, 0.06, 0.13);
      }
    }
    // Somebody else's war goes on over the hill.
    this.nextRumble -= dt;
    if (this.nextRumble <= 0) {
      this.nextRumble = 3.5 + this.rand() * 6;
      const pan = this.rand() * 1.6 - 0.8,
        level = 0.05 + this.rand() * 0.07;
      this.tone('sine', 62, 30, 0.9, level, 0, pan);
      this.hiss(1.4, level * 0.5, 'lowpass', 320, 70, 0.6, 0.02, pan, 0.04);
      if (this.rand() > 0.6)
        this.tone('sine', 55, 28, 0.8, level * 0.7, 0.34, pan);
    }
  }
  play(e: TankEvent, s: TankState) {
    const range = Math.hypot(e.at.x - s.x, e.at.z - s.z);
    const distance = Math.min(1, range / 170);
    // Pan against where the gunner is looking, not the map's east.
    const bearing = Math.atan2(e.at.x - s.x, -(e.at.z - s.z)) - s.turret;
    const pan = range < 3 ? 0 : Math.sin(bearing) * Math.min(1, range / 25);
    const g = (1 - distance) ** 1.5;
    if (e.kind === 'win') this.stinger('win');
    else if (e.kind === 'secure') this.stinger('secure');
    else if (e.kind === 'wave') this.stinger('alarm');
    if (!this.ctx) {
      // No synthesiser (context refused): the sampled layer still plays.
      if (e.kind === 'mg') this.small.play('fire', { distance, pan });
      else if (e.kind === 'cannon') this.cannon.play('fire', { distance, pan });
      return;
    }
    switch (e.kind) {
      case 'mg':
        this.small.play('fire', { distance, pan });
        this.hiss(0.05, 0.16, 'bandpass', 1900, 900, 1.2);
        break;
      case 'cannon':
        if (!e.source || e.source === 'player') {
          this.cannon.play('fire', { distance: 0, pan: 0 });
          this.report(0, 0, true);
        } else if (e.source === 'rocket') {
          // Launch hiss, then the round itself arriving.
          this.hiss(0.55, 0.5 * g, 'bandpass', 700, 2600, 1.2, 0, pan, 0.03);
          const flight = Math.min(3, e.flight ?? 1.2);
          this.hiss(
            flight,
            0.42,
            'bandpass',
            520,
            2100,
            2.2,
            0,
            pan,
            flight * 0.9,
          );
          this.tone('sawtooth', 190, 320, flight, 0.05, 0, pan);
        } else {
          this.cannon.play('fire', { distance, pan });
          this.report(distance, pan, false);
        }
        break;
      case 'impact':
        if (e.strength < 0.3) {
          // Machine-gun strikes arrive faster than they could all be voiced.
          const now = this.ctx.currentTime;
          if (now - this.lastSmall < 0.06) break;
          this.lastSmall = now;
          if (e.surface === 'metal')
            this.tone(
              'sine',
              2500 + this.rand() * 1100,
              1700,
              0.08,
              0.1 * g,
              0,
              pan,
            );
          else this.hiss(0.045, 0.13 * g, 'bandpass', 1900, 1300, 1.3, 0, pan);
          break;
        }
        this.strike(e.surface ?? 'metal', g, pan);
        if (e.strength >= 1) this.cannon.play('impact', { distance, pan });
        break;
      case 'destroy':
        if (e.coverId !== undefined && e.strength >= 2) {
          // A house coming down: one long rumble with masonry breaking inside it.
          this.strike('masonry', g, pan);
          this.hiss(2.8, 0.85 * g, 'lowpass', 320, 55, 0.6, 0.1, pan, 0.35);
          this.tone('sine', 52, 24, 2.2, 0.55 * g, 0.15, pan);
          for (let i = 0; i < 9; i++)
            this.hiss(
              0.2,
              0.3 * g,
              'bandpass',
              500 + this.rand() * 1000,
              380,
              0.8,
              0.2 + this.rand() * 2,
              pan,
            );
        } else if (e.coverId !== undefined) {
          this.strike(e.surface ?? 'masonry', g * 1.1, pan);
        } else if (e.target === 'rocket') {
          this.strike('soft', g, pan);
        } else {
          const size = e.strength >= 3 ? 2 : 1;
          this.blast(g, pan, size);
          this.cannon.play('impact', { distance, pan });
          if (e.target === 'tank') {
            // The cook-off follows a beat behind the kill.
            this.blast(g * 0.9, pan, 2);
            this.hiss(2.6, 0.3 * g, 'bandpass', 900, 1800, 1.5, 0.55, pan, 0.2);
          } else if (e.target === 'demolition') {
            for (let i = 0; i < 4; i++) {
              this.tone('sine', 85, 26, 0.7, 0.7 * g, 0.22 + i * 0.27, pan);
              this.hiss(
                0.9,
                0.5 * g,
                'lowpass',
                1300,
                90,
                0.7,
                0.22 + i * 0.27,
                pan,
              );
            }
          }
        }
        break;
      case 'damage':
        this.cannon.play('damage', { distance: 0, pan });
        this.clang([182, 297, 463, 742, 1187], 1.15, 0.24, pan);
        this.tone('sine', 84, 30, 0.5, 0.9, 0, pan);
        this.hiss(0.32, 0.6, 'lowpass', 2600, 280, 0.7, 0, pan);
        break;
      case 'ricochet':
        this.tone('sine', 2150, 720, 0.36, 0.26, 0, pan);
        this.tone('triangle', 3200, 1450, 0.3, 0.1, 0.01, pan);
        this.hiss(0.06, 0.4, 'highpass', 2600, 1800, 0.8, 0, pan);
        this.clang([320, 541, 880], 0.5, 0.12, pan);
        break;
      case 'warning': {
        // A two-note intercom alert, lower for guns than for rockets.
        const base = e.source === 'rocket' ? 880 : 620;
        this.tone('square', base, base, 0.07, 0.05 + 0.05 * g, 0, pan);
        this.tone(
          'square',
          base * 1.26,
          base * 1.26,
          0.09,
          0.05 + 0.05 * g,
          0.1,
          pan,
        );
        break;
      }
      case 'reloaded':
        this.tone('sine', 195, 105, 0.08, 0.32);
        this.hiss(0.05, 0.3, 'bandpass', 1300, 900, 2);
        this.tone('sine', 2300, 2250, 0.06, 0.045, 0.07);
        break;
      case 'crush':
        this.hiss(0.17, 0.36, 'bandpass', 950, 380, 1);
        this.hiss(0.1, 0.2, 'bandpass', 1500, 700, 1.3, 0.09);
        if (e.surface === 'metal') this.tone('triangle', 520, 190, 0.16, 0.14);
        break;
      case 'repair':
        this.tone('sine', 660, 660, 0.14, 0.13);
        this.tone('sine', 880, 880, 0.2, 0.13, 0.13);
        if (e.strength >= 2) this.tone('sine', 1320, 1320, 0.3, 0.1, 0.27);
        break;
      default:
        break;
    }
  }
  dispose() {
    this.cannon.dispose();
    this.small.dispose();
    for (const node of this.loops) {
      try {
        node.stop();
      } catch {
        /* Already stopped. */
      }
    }
    this.loops.length = 0;
    if (this.ctx) void this.ctx.close().catch(() => undefined);
    this.ctx = null;
    this.master = this.live = null;
  }
}
