import type { AirInput } from './types';
// A diagonal thumb movement shouldn't turn a small vertical correction
// into a large one. Measure each axis separately, with more slack in pitch.
export function flightPad(
  dx: number,
  dy: number,
  radius: number,
  gain: number,
) {
  function axis(pixels: number, slack: number, reach: number) {
    const distance = Math.abs(pixels) - slack;
    if (distance <= 0) return 0;
    return (
      Math.sign(pixels) *
      Math.min(1, distance / (reach - slack)) ** (1.65 / gain)
    );
  }
  return { x: axis(dx, 6, radius), y: axis(dy, 9, radius - 4) };
}

/** Ignore the first few pixels of a swipe without losing slow, small moves. */
export function flightSwipe(dx: number, dy: number, gain: number) {
  const beyond = (value: number, margin: number) =>
    Math.sign(value) * Math.max(0, Math.abs(value) - margin);
  return { x: beyond(dx, 5) * gain * 0.55, y: beyond(dy, 10) * gain * 0.75 };
}
export class AirControls {
  keys = new Set<string>();
  pad = { x: 0, y: 0 };
  private sources = new Set<string>();
  private bombPending = false;
  press(code: string, repeat = false) {
    if (code === 'Space' && !repeat && !this.keys.has(code))
      this.bombPending = true;
    this.keys.add(code);
  }
  release(code: string) {
    this.keys.delete(code);
  }
  fire(source: string, held: boolean) {
    if (held) this.sources.add(source);
    else this.sources.delete(source);
  }
  bomb() {
    this.bombPending = true;
  }
  sample(): AirInput {
    const held = (...codes: string[]) => codes.some((c) => this.keys.has(c));
    const precise = held('ShiftLeft', 'ShiftRight') ? 0.35 : 1;
    const value = {
      x:
        this.pad.x +
        ((held('KeyD', 'ArrowRight') ? 1 : 0) -
          (held('KeyA', 'ArrowLeft') ? 1 : 0)) *
          precise,
      y:
        this.pad.y +
        ((held('KeyW', 'ArrowUp') ? 1 : 0) -
          (held('KeyS', 'ArrowDown') ? 1 : 0)) *
          precise,
      fire: held('KeyF') || this.sources.size > 0,
      bomb: this.bombPending,
    };
    this.bombPending = false;
    return value;
  }
  reset() {
    this.keys.clear();
    this.pad = { x: 0, y: 0 };
    this.sources.clear();
    this.bombPending = false;
  }
}
