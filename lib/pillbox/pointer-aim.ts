type Point = { x: number; y: number };
type AimPoint = { x: number; z: number };

type TouchPick = (
  x: number,
  y: number,
) => (AimPoint & { cursor?: Point }) | null;

/** Keep cursor motion independent of target assistance, and pick only the latest input. */
export class PointerAim {
  private pointer: Point | null = null;
  private pending = false;
  private relative = false;

  move(x: number, y: number) {
    this.relative = false;
    this.pointer = { x, y };
    this.pending = true;
  }

  /** A swipe moves the sight in pixels, independently of target depth or assistance. */
  moveRelative(dx: number, dy: number, origin: Point) {
    if (!this.relative || !this.pointer) {
      this.pointer = { ...origin };
      this.relative = true;
    }
    this.pointer = { x: this.pointer.x + dx, y: this.pointer.y + dy };
    this.pending = true;
  }

  resolve(
    pick: (x: number, y: number) => AimPoint | null,
    touchPick: TouchPick = pick,
  ): AimPoint | null {
    if (!this.pending || !this.pointer) return null;
    this.pending = false;
    if (!this.relative) return pick(this.pointer.x, this.pointer.y);
    const target = touchPick(this.pointer.x, this.pointer.y);
    if (target?.cursor) this.pointer = target.cursor;
    return target ? { x: target.x, z: target.z } : null;
  }

  get isRelative() {
    return this.relative;
  }

  screen(rect: { left: number; top: number }): Point | null {
    return this.pointer
      ? { x: this.pointer.x - rect.left, y: this.pointer.y - rect.top }
      : null;
  }

  clear() {
    this.pointer = null;
    this.pending = false;
    this.relative = false;
  }
}
