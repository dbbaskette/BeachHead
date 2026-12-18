import { assetUrl } from '../asset-url';
export type NavalSound = 'fire' | 'impact' | 'splash' | 'damage';

export interface NavalSoundOptions {
  /** Stereo position from full left (-1) to full right (1). */
  pan?: number;
  /** Normalized listener distance: 0 is close and 1 is far away. */
  distance?: number;
}

const ASSET_URLS: Record<NavalSound, string> = {
  fire: assetUrl('/audio/naval-cannon-fire.mp3'),
  impact: assetUrl('/audio/naval-ship-impact.mp3'),
  splash: assetUrl('/audio/naval-water-splash.mp3'),
  damage: assetUrl('/audio/naval-metal-damage.mp3'),
};

const DEFAULT_DISTANCE: Record<NavalSound, number> = {
  fire: 0,
  impact: 0.42,
  splash: 0.5,
  damage: 0.08,
};

const SOURCE_GAIN: Record<NavalSound, number> = {
  fire: 0.9,
  impact: 0.82,
  splash: 0.72,
  damage: 0.82,
};

const MAX_VOICES = 10;
const MASTER_GAIN = 0.58;
const SOUND_KINDS = Object.keys(ASSET_URLS) as NavalSound[];

interface ActiveVoice {
  stop: () => void;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/**
 * Asset-backed naval sound effects with a small synthesized fallback.
 *
 * `preload()` only fetches bytes, so it is safe to call during page setup.
 * `start()` is the sole method that creates or resumes an AudioContext and must
 * be called from a user gesture. Calls to `play()` made while assets are still
 * decoding use the preallocated fallback, keeping the first volley audible.
 */
export class NavalAudio {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private output: DynamicsCompressorNode | null = null;
  private fallbackBuffer: AudioBuffer | null = null;
  private readonly assetBytes = new Map<NavalSound, ArrayBuffer>();
  private readonly buffers = new Map<NavalSound, AudioBuffer>();
  private readonly voices = new Set<ActiveVoice>();
  private preloadPromise: Promise<void> | null = null;
  private decodePromise: Promise<void> | null = null;
  private abortController: AbortController | null = null;
  private variation = 0;
  private resuming = false;
  private firstShot: NavalSoundOptions | null = null;
  private paused = false;
  private disposed = false;
  enabled = true;

  /** Fetches the audio assets without creating an AudioContext. */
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
            // A missing asset is non-fatal: play() retains an audible fallback.
          }
        }),
      ).then(() => undefined);
    }

    await this.preloadPromise;
    if (this.context) await this.decodeAssets(this.context);
  }

  async start(): Promise<void> {
    if (this.disposed) return;

    try {
      if (!this.context) this.createAudioGraph();
      if (this.context?.state === 'suspended') {
        this.resuming = true;
        await this.context.resume();
        this.resuming = false;
        if (this.firstShot) this.play('fire', this.firstShot);
        this.firstShot = null;
      }
      this.updateMasterGain();
    } catch {
      this.resuming = false;
      this.firstShot = null;
      this.enabled = false;
      return;
    }

    // The context is running before network/decode work begins. Callers do not
    // need to await this method for play() to produce the fallback sound.
    await this.preload();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.updateMasterGain();
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      this.firstShot = null;
      this.stopAllVoices();
    }
    this.updateMasterGain();
  }

  play(kind: NavalSound, options: NavalSoundOptions = {}): void {
    const context = this.context;
    const master = this.master;
    if (
      kind === 'fire' &&
      this.resuming &&
      context?.state === 'suspended' &&
      this.enabled &&
      !this.paused &&
      !this.disposed
    )
      this.firstShot ??= options;
    if (
      !this.enabled ||
      this.paused ||
      this.disposed ||
      !context ||
      !master ||
      context.state !== 'running'
    )
      return;

    const distance = clamp(options.distance ?? DEFAULT_DISTANCE[kind], 0, 1);
    const pan = clamp(options.pan ?? 0, -1, 1);
    const buffer = this.buffers.get(kind);
    if (buffer) this.playBuffer(kind, buffer, pan, distance);
    else this.playFallback(kind, pan, distance);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abortController?.abort();
    this.stopAllVoices();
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
    output.threshold.value = -14;
    output.knee.value = 12;
    output.ratio.value = 4;
    output.attack.value = 0.003;
    output.release.value = 0.22;
    master.connect(output).connect(context.destination);
    this.context = context;
    this.master = master;
    this.output = output;
    this.fallbackBuffer = this.makeFallbackBuffer(context);
  }

  private async decodeAssets(context: AudioContext): Promise<void> {
    if (this.decodePromise) return this.decodePromise;
    this.decodePromise = Promise.all(
      SOUND_KINDS.map(async (kind) => {
        if (this.buffers.has(kind)) return;
        const bytes = this.assetBytes.get(kind);
        if (!bytes) return;
        try {
          // Safari historically detaches the supplied ArrayBuffer while
          // decoding; retain the fetched bytes so a new context can decode too.
          const buffer = await context.decodeAudioData(bytes.slice(0));
          if (!this.disposed && context === this.context)
            this.buffers.set(kind, buffer);
        } catch {
          // Keep the per-kind fallback if decoding is unsupported or fails.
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
    kind: NavalSound,
    buffer: AudioBuffer,
    pan: number,
    distance: number,
  ): void {
    const context = this.context;
    const master = this.master;
    if (!context || !master) return;

    const now = context.currentTime;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const panner = context.createStereoPanner();
    const gain = context.createGain();
    source.buffer = buffer;
    source.playbackRate.value = 1 + ((this.variation++ % 5) - 2) * 0.007;
    filter.type = 'lowpass';
    filter.frequency.value = 18000 - distance * 14500;
    filter.Q.value = 0.35;
    panner.pan.value = pan;
    gain.gain.value = SOURCE_GAIN[kind] * (1 - distance * 0.58);
    source.connect(filter).connect(panner).connect(gain).connect(master);
    this.registerVoice(source, [filter, panner, gain]);
    this.addRumble(kind, pan, distance, gain);
    source.start(now);
  }

  private playFallback(kind: NavalSound, pan: number, distance: number): void {
    const context = this.context;
    const master = this.master;
    const buffer = this.fallbackBuffer;
    if (!context || !master || !buffer) return;

    const now = context.currentTime;
    const duration = kind === 'splash' ? 0.42 : kind === 'fire' ? 0.72 : 0.6;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const panner = context.createStereoPanner();
    const gain = context.createGain();
    source.buffer = buffer;
    filter.type = kind === 'splash' ? 'bandpass' : 'lowpass';
    filter.frequency.value =
      (kind === 'splash' ? 2100 : kind === 'fire' ? 850 : 620) *
      (1 - distance * 0.35);
    filter.Q.value = kind === 'splash' ? 0.7 : 0.4;
    panner.pan.value = pan;
    gain.gain.setValueAtTime(SOURCE_GAIN[kind] * 0.48, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    source.connect(filter).connect(panner).connect(gain).connect(master);
    this.registerVoice(source, [filter, panner, gain]);
    this.addRumble(kind, pan, distance, gain);
    source.start(now);
    source.stop(now + duration);
  }

  private addRumble(
    kind: NavalSound,
    pan: number,
    distance: number,
    destination: AudioNode,
  ): void {
    if (kind === 'splash') return;
    const context = this.context;
    if (!context) return;
    const now = context.currentTime;
    const oscillator = context.createOscillator();
    const panner = context.createStereoPanner();
    const gain = context.createGain();
    const duration = kind === 'fire' ? 0.72 : 0.58;
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(kind === 'fire' ? 76 : 66, now);
    oscillator.frequency.exponentialRampToValueAtTime(31, now + duration);
    panner.pan.value = pan * 0.55;
    gain.gain.setValueAtTime(0.16 * (1 - distance * 0.5), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    oscillator.connect(panner).connect(gain).connect(destination);
    oscillator.start(now);
    oscillator.stop(now + duration);
    oscillator.onended = () => {
      oscillator.disconnect();
      panner.disconnect();
      gain.disconnect();
    };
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
          // The source may already have ended between checks.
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
  }

  private updateMasterGain(): void {
    if (!this.context || !this.master) return;
    const target = this.enabled && !this.paused ? MASTER_GAIN : 0;
    const gain = this.master.gain;
    gain.cancelScheduledValues(this.context.currentTime);
    gain.setTargetAtTime(target, this.context.currentTime, 0.012);
  }

  private makeFallbackBuffer(context: AudioContext): AudioBuffer {
    const buffer = context.createBuffer(
      1,
      Math.ceil(context.sampleRate * 0.75),
      context.sampleRate,
    );
    const data = buffer.getChannelData(0);
    let seed = 0x2f6e2b1;
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = (seed / 0xffffffff) * 2 - 1;
      data[i] = noise * Math.exp((-i / data.length) * 5.5);
    }
    return buffer;
  }
}
