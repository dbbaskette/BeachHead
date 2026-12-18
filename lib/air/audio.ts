import { assetUrl } from '../asset-url';
import type { AirBattle, AirEvent } from './types';
type Sampled = 'gun' | 'blast' | 'water' | 'damage';
type Sound =
  | Sampled
  | 'release'
  | 'whistle'
  | 'tick'
  | 'lock'
  | 'warn'
  | 'boom'
  | 'rearm';
const files: Record<Sampled, string> = {
  gun: 'pillbox-machine-gun-fire.mp3',
  blast: 'naval-ship-impact.mp3',
  water: 'naval-water-splash.mp3',
  damage: 'naval-metal-damage.mp3',
};
/** One gesture-started context; a quiet engine bed leaves room for the warning transients. */
export class AirAudio {
  static live = 0;
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private engine: AudioBufferSourceNode | null = null;
  private engineGain: GainNode | null = null;
  private voices = new Set<AudioBufferSourceNode>();
  private buffers = new Map<Sound, AudioBuffer>();
  private bytes = new Map<Sound, ArrayBuffer>();
  private fallback: AudioBuffer | null = null;
  private abort = new AbortController();
  private loading: Promise<void> | null = null;
  private disposed = false;
  private paused = true;
  private muted = false;
  private gunAt = -1;
  private hitAt = -1;
  preload() {
    if (this.loading) return this.loading;
    this.loading = Promise.all(
      Object.entries(files).map(async ([kind, file]) => {
        try {
          const r = await fetch(assetUrl('/audio/' + file), {
            signal: this.abort.signal,
          });
          if (r.ok) {
            const bytes = await r.arrayBuffer();
            if (!this.disposed) this.bytes.set(kind as Sound, bytes);
          }
        } catch {
          /* A generated transient remains available offline. */
        }
      }),
    ).then(() => {});
    return this.loading;
  }
  async start() {
    if (this.disposed) return;
    try {
      if (!this.context) {
        const c = new AudioContext();
        this.context = c;
        AirAudio.live++;
        this.master = c.createGain();
        const compressor = c.createDynamicsCompressor();
        compressor.threshold.value = -16;
        compressor.ratio.value = 5;
        this.master.connect(compressor).connect(c.destination);
        const engine = c.createBuffer(1, c.sampleRate * 2, c.sampleRate),
          data = engine.getChannelData(0);
        let noise = 0,
          seed = 7421;
        for (let i = 0; i < data.length; i++) {
          const t = i / c.sampleRate;
          seed = (seed * 1664525 + 1013904223) >>> 0;
          noise = noise * 0.95 + ((seed / 4294967296) * 2 - 1) * 0.05;
          const pulse = Math.sin(t * Math.PI * 2 * 46);
          data[i] =
            (0.2 * pulse +
              0.09 * Math.sin(t * Math.PI * 2 * 92) +
              0.05 * Math.sin(t * Math.PI * 2 * 138) +
              noise * 0.16) *
            (0.78 + 0.22 * Math.sin(t * Math.PI * 2 * 23));
        }
        const source = c.createBufferSource();
        source.buffer = engine;
        source.loop = true;
        const low = c.createBiquadFilter();
        low.frequency.value = 950;
        this.engineGain = c.createGain();
        this.engineGain.gain.value = 0.32;
        source.connect(low).connect(this.engineGain).connect(this.master);
        source.start();
        this.engine = source;
        const release = c.createBuffer(1, c.sampleRate * 0.14, c.sampleRate),
          releaseData = release.getChannelData(0);
        for (let i = 0; i < releaseData.length; i++) {
          const t = i / c.sampleRate;
          seed = (seed * 1664525 + 1013904223) >>> 0;
          releaseData[i] =
            Math.sin(t * 2 * Math.PI * 380) * Math.exp(-t * 65) * 0.45 +
            ((seed / 4294967296) * 2 - 1) * Math.exp(-t * 40) * 0.2;
        }
        this.buffers.set('release', release);
        // Short synthesized cues: no asset to fetch, and they stay crisp on phone speakers.
        const synth = (
          kind: Sound,
          seconds: number,
          sample: (t: number, noise: number, u: number) => number,
        ) => {
          const buffer = c.createBuffer(
              1,
              Math.ceil(c.sampleRate * seconds),
              c.sampleRate,
            ),
            out = buffer.getChannelData(0);
          for (let i = 0; i < out.length; i++) {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            const t = i / c.sampleRate;
            out[i] = sample(t, (seed / 4294967296) * 2 - 1, t / seconds);
          }
          this.buffers.set(kind, buffer);
        };
        const tau = Math.PI * 2;
        // Falling bomb: a whistle that drops in pitch and swells until impact.
        synth('whistle', 3.6, (t, n, u) => {
          const phase = tau * (1500 * t - (950 * t * t) / 7.2);
          return (
            (Math.sin(phase) * 0.16 +
              Math.sin(phase * 2.01) * 0.04 +
              n * 0.02) *
            Math.min(1, u * 4) *
            (0.25 + 0.75 * u) *
            Math.min(1, (1 - u) * 30)
          );
        });
        synth(
          'tick',
          0.05,
          (t, n) =>
            (Math.sin(tau * 2100 * t) * 0.3 + n * 0.25) * Math.exp(-t * 90),
        );
        synth('lock', 0.16, (t) => {
          const second = t > 0.075;
          const local = second ? t - 0.075 : t;
          return (
            Math.sin(tau * (second ? 1320 : 990) * t) *
            0.2 *
            Math.min(1, local * 400) *
            Math.exp(-local * 22)
          );
        });
        synth('warn', 0.34, (t, _n, u) => {
          const pulse = u < 0.5 ? u * 2 : (u - 0.5) * 2;
          return (
            Math.sign(Math.sin(tau * 620 * t)) *
              0.07 *
              Math.sin(Math.PI * pulse) +
            Math.sin(tau * 620 * t) * 0.12 * Math.sin(Math.PI * pulse)
          );
        });
        let rumble = 0;
        synth('boom', 1.7, (t, n) => {
          rumble = rumble * 0.93 + n * 0.07;
          return (
            Math.sin(tau * (62 - 24 * Math.min(1, t)) * t) *
              0.75 *
              Math.exp(-t * 3.2) +
            rumble * 2.6 * Math.exp(-t * 2.4) +
            n * 0.3 * Math.exp(-t * 26)
          );
        });
        synth(
          'rearm',
          0.2,
          (t, n) =>
            (Math.sin(tau * 190 * t) * 0.4 + n * 0.35) *
            (Math.exp(-t * 45) + 0.7 * Math.exp(-Math.abs(t - 0.09) * 60)),
        );
        this.fallback = c.createBuffer(1, c.sampleRate * 0.65, c.sampleRate);
        const d = this.fallback.getChannelData(0);
        for (let i = 0; i < d.length; i++) {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          d[i] =
            ((seed / 4294967296) * 2 - 1) *
            Math.exp((-i / c.sampleRate) * 10) *
            0.3;
        }
      }
      this.paused = false;
      const c = this.context;
      if (c.state === 'suspended') await c.resume();
      if (this.disposed) return;
      this.gain();
      await this.preload();
      if (this.disposed) return;
      await Promise.all(
        [...this.bytes].map(async ([kind, bytes]) => {
          if (this.buffers.has(kind)) return;
          try {
            const b = await c.decodeAudioData(bytes.slice(0));
            if (!this.disposed) this.buffers.set(kind, b);
          } catch {
            /* Unsupported codecs use the transient fallback. */
          }
        }),
      );
    } catch {
      /* Silent play remains usable if audio is unavailable. */
    }
  }
  private gain() {
    if (this.context && this.master)
      this.master.gain.setTargetAtTime(
        this.paused || this.muted ? 0 : 0.48,
        this.context.currentTime,
        0.025,
      );
  }
  setMuted(muted: boolean) {
    this.muted = muted;
    this.gain();
    if (muted) this.stopVoices();
  }
  setPaused(paused: boolean) {
    this.paused = paused;
    this.gain();
    if (paused) this.stopVoices();
  }
  private stopVoices() {
    for (const v of this.voices) {
      try {
        v.stop();
      } catch {
        /* Already ended. */
      }
    }
    this.voices.clear();
  }
  private play(kind: Sound, pan = 0, gain = 1, rate = 1) {
    const c = this.context;
    if (
      !c ||
      !this.master ||
      this.paused ||
      this.muted ||
      this.disposed ||
      c.state !== 'running'
    )
      return;
    if (this.voices.size >= 16) {
      const oldest = this.voices.values().next().value!;
      oldest.stop();
      this.voices.delete(oldest);
    }
    const source = c.createBufferSource(),
      volume = c.createGain(),
      panner = c.createStereoPanner();
    source.buffer = this.buffers.get(kind) ?? this.fallback;
    source.playbackRate.value = rate;
    volume.gain.value = gain;
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    source.connect(volume).connect(panner).connect(this.master);
    this.voices.add(source);
    source.onended = () => {
      this.voices.delete(source);
      source.disconnect();
      volume.disconnect();
      panner.disconnect();
    };
    source.start();
  }
  /** The bomb ring has just closed on a target. */
  lock() {
    this.play('lock', 0, 0.8);
  }
  event(e: AirEvent, b: AirBattle) {
    const { heading, position } = b.aircraft;
    const pan = ({ x, z }: { x: number; z: number }) =>
      ((x - position.x) * Math.cos(heading) +
        (z - position.z) * Math.sin(heading)) /
      400;
    if (e.type === 'guns' && b.time - this.gunAt > 0.1) {
      this.gunAt = b.time;
      this.play('gun', -0.3, 0.4);
      this.play('gun', 0.3, 0.4);
    } else if (e.type === 'impact' && e.bomb) {
      this.play(e.water ? 'water' : 'blast', pan(e.position), 0.8);
      this.play('boom', pan(e.position), e.water ? 0.45 : 0.9);
    } else if (e.type === 'hit' && b.time - this.hitAt > 0.07) {
      this.hitAt = b.time;
      this.play('tick', pan(e.position), 0.55, 0.9 + (b.hits % 5) * 0.05);
    } else if (e.type === 'destroyed') {
      this.play('blast', pan(e.position), 0.7, 0.82);
      this.play('boom', pan(e.position), e.kind === 'command' ? 1.1 : 0.75);
    } else if (e.type === 'flak') this.play('warn', pan(e.position) * 0.6, 0.5);
    else if (e.type === 'flak-burst')
      this.play(
        'blast',
        pan(e.position),
        e.near ? 0.5 : 0.2,
        e.near ? 1.25 : 1.4,
      );
    else if (e.type === 'damage') this.play('damage', 0, 0.75);
    else if (e.type === 'rearm') this.play('rearm', 0, 0.7);
    else if (e.type === 'bomb-release') {
      this.play('release', 0, 0.7);
      this.play('whistle', 0, 0.55, 3.6 / Math.max(2, this.fall));
    }
  }
  /** Seconds a bomb released now would take to land; tunes the whistle to end on impact. */
  fall = 3.8;
  update(b: AirBattle) {
    this.fall = Math.sqrt((2 * Math.max(1, b.aircraft.position.y)) / 9.81);
    if (this.context && this.engine) {
      // The engine note rises as the aircraft is thrown into a bank.
      const effort = Math.min(1, Math.abs(b.aircraft.lateralSpeed) / 60);
      this.engine.playbackRate.setTargetAtTime(
        1 + effort * 0.09 + b.aircraft.velocity.y * 0.003,
        this.context.currentTime,
        0.15,
      );
      this.engineGain?.gain.setTargetAtTime(
        (b.health < 30 ? 0.24 : 0.3) + effort * 0.05,
        this.context.currentTime,
        0.2,
      );
    }
  }
  reset() {
    this.stopVoices();
    this.gunAt = -1;
    this.hitAt = -1;
  }
  get count() {
    return this.voices.size;
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.abort.abort();
    this.stopVoices();
    this.engine?.stop();
    this.engine?.disconnect();
    this.master?.disconnect();
    if (this.context) {
      void this.context.close().catch(() => {});
      AirAudio.live--;
    }
    this.context = null;
    this.buffers.clear();
    this.bytes.clear();
  }
}
