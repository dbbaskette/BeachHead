import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ParticleBuffer, scatter, type BillboardSink } from './particles';

function recorder() {
  const rows: number[][] = [];
  const sink: BillboardSink = {
    set: (index, ...values) => {
      rows[index] = values;
    },
  };
  return { rows, sink };
}

void test('particles move, rise, fade out and free their slot when they expire', () => {
  const smoke = new ParticleBuffer(4, 'smoke');
  const { rows, sink } = recorder();
  smoke.emit(1, 2, 3, 4, 0, 0, 1, 0.5, 2, 0.2, 0.4, 0.6, 0.8, 0, 0);
  assert.equal(smoke.update(0.5, sink), 1);
  const [x, y, z, sx, sy, , , , alpha] = rows[0];
  assert.ok(Math.abs(x - 3) < 1e-6, 'undamped velocity carries it 2 m');
  assert.equal(y, 2);
  assert.equal(z, 3);
  assert.ok(Math.abs(sx - 1.5) < 1e-6 && sx === sy, 'grows linearly with age');
  assert.ok(alpha > 0 && alpha <= 0.8);
  assert.equal(smoke.alive, 1);
  assert.equal(smoke.update(0.6, sink), 0);
  assert.equal(smoke.alive, 0);
});

void test('a full buffer recycles its oldest slot instead of growing, and never sinks below ground', () => {
  const fire = new ParticleBuffer(3, 'fire');
  const { rows, sink } = recorder();
  for (let i = 0; i < 5; i++) fire.emit(i, 1, 0, 0, -50, 0, 10, 1, 0, 1, 1, 1);
  assert.equal(fire.capacity, 3);
  assert.equal(fire.update(0.1, sink), 3);
  // Live particles are written compactly from slot zero for the instanced pool.
  assert.deepEqual(
    rows.map((r) => r[0]).sort((a, b) => a - b),
    [2, 3, 4],
  );
  assert.ok(rows.every((r) => r[1] >= 0.05));
  fire.clear();
  assert.equal(fire.update(0.1, sink), 0);
});

void test('scatter is a repeatable 0..1 hash so effects replay identically', () => {
  const values = Array.from({ length: 200 }, (_, i) => scatter(i + 1));
  assert.ok(values.every((v) => v >= 0 && v < 1));
  assert.deepEqual(
    values,
    Array.from({ length: 200 }, (_, i) => scatter(i + 1)),
  );
  assert.ok(new Set(values.map((v) => v.toFixed(3))).size > 150);
});
