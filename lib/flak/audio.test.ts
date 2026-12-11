import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FLAK_VOICES, synthesize, type FlakVoice } from './audio';

const voices = Object.keys(FLAK_VOICES) as FlakVoice[];

void test('every synthesised effect is audible, bounded and ends in silence', () => {
  for (const rate of [44100, 48000])
    for (const voice of voices)
      for (let v = 0; v < FLAK_VOICES[voice]; v++) {
        const samples = synthesize(voice, rate, v);
        let peak = 0,
          energy = 0;
        for (const x of samples) {
          assert.ok(Number.isFinite(x), `${voice} has a non-finite sample`);
          peak = Math.max(peak, Math.abs(x));
          energy += x * x;
        }
        assert.ok(peak <= 1, `${voice} clips at ${peak}`);
        assert.ok(peak > 0.25, `${voice} is too quiet: ${peak}`);
        assert.ok(Math.sqrt(energy / samples.length) > 0.02, voice);
        assert.ok(Math.abs(samples[samples.length - 1]) < 1e-3, voice);
      }
});
void test('effects are deterministic and their variants differ', () => {
  for (const voice of voices) {
    assert.deepEqual(synthesize(voice, 8000, 0), synthesize(voice, 8000, 0));
    if (FLAK_VOICES[voice] > 1)
      assert.notDeepEqual(
        synthesize(voice, 8000, 0),
        synthesize(voice, 8000, 1),
      );
  }
});
void test('the gun is short enough to overlap cleanly at the quad mount fire rate', () => {
  const gun = synthesize('gun', 48000, 0);
  assert.ok(gun.length / 48000 < 0.4);
  // Most of the energy is in the first tenth of a second.
  let early = 0,
    late = 0;
  gun.forEach((x, i) => (i < 4800 ? (early += x * x) : (late += x * x)));
  assert.ok(early > late);
});
