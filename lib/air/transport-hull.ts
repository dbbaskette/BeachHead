import { Skin, type P, type Tone } from './landing-craft';

// Stern to bow: half-beam and waterline taper as fractions, then bulwark height.
const KEYS = [
  [0, 0.34, 0.8, 1.2],
  [0.07, 0.46, 0.9, 1.2],
  [0.2, 0.5, 0.94, 0],
  [0.6, 0.5, 0.94, 0],
  [0.78, 0.42, 0.85, 0.6],
  [0.92, 0.2, 0.6, 2.2],
  [1, 0.015, 0.5, 3],
];
const RINGS = 16;
export const TRANSPORT_DECK = 6.4;
const SIDE: Tone = [1, 1, 1];
const STRIPE: Tone = [1.75, 1.6, 1.42];
const BOOT: Tone = [0.3, 0.3, 0.32];
const BOTTOM: Tone = [0.9, 0.42, 0.34];
const PLANKS: Tone = [1.12, 0.84, 0.58];
const INNER: Tone = [0.85, 0.86, 0.86];

function sample(t: number) {
  let i = 0;
  while (i < KEYS.length - 2 && t > KEYS[i + 1][0]) i++;
  const a = KEYS[i],
    b = KEYS[i + 1],
    k = Math.max(0, Math.min(1, (t - a[0]) / (b[0] - a[0])));
  return {
    beam: a[1] + (b[1] - a[1]) * k,
    taper: a[2] + (b[2] - a[2]) * k,
    bulwark: a[3] + (b[3] - a[3]) * k,
  };
}
/** Half-beam at deck level, as a fraction of the width, at a stern-to-bow fraction. */
export function transportBeam(t: number) {
  return sample(Math.max(0, Math.min(1, t))).beam;
}

/** A transport's hull: flared bow, boot-topping, planked deck and recognition stripes. */
export function transportHullGeometry(length: number, width: number) {
  const skin = new Skin(),
    rings = Array.from({ length: RINGS + 1 }, (_, i) => {
      const t = i / RINGS,
        s = sample(t),
        z = length / 2 - t * length,
        b = s.beam * width,
        water = b * s.taper,
        half: P[] = [
          [-b, TRANSPORT_DECK, z],
          [-(water + (b - water) * 0.25), 1.3, z],
          [-water, -0.4, z],
          [-water * 0.35, -3, z],
        ];
      return {
        t,
        z,
        b,
        rise: s.bulwark,
        points: [
          ...half,
          ...half
            .slice()
            .reverse()
            .map(([x, y]): P => [-x, y, z]),
        ],
      };
    });
  const tones: Tone[] = [
      SIDE,
      BOOT,
      BOTTOM,
      BOTTOM,
      BOTTOM,
      BOOT,
      SIDE,
      PLANKS,
    ],
    hints: P[] = [
      [-1, 0, 0],
      [-1, 0, 0],
      [-0.4, -1, 0],
      [0, -1, 0],
      [0.4, -1, 0],
      [1, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
    ];
  for (let i = 0; i < RINGS; i++) {
    const near = rings[i],
      far = rings[i + 1],
      striped = i % 2 === 0 && near.t > 0.24 && far.t < 0.76;
    for (let j = 0; j < 8; j++) {
      const k = (j + 1) % 8;
      skin.face(
        [near.points[j], near.points[k], far.points[k], far.points[j]],
        hints[j],
        striped && (j === 0 || j === 6) ? STRIPE : tones[j],
      );
    }
    if (near.rise <= 0 && far.rise <= 0) continue;
    // Bulwarks carry the side plating above the deck at the bow and stern.
    for (const side of [-1, 1]) {
      const post = (
        ring: (typeof rings)[number],
        inset: number,
        lift: number,
      ): P => [
        side * Math.max(0.05, ring.b - inset),
        TRANSPORT_DECK + lift,
        ring.z,
      ];
      skin.face(
        [
          post(near, 0, 0),
          post(far, 0, 0),
          post(far, 0, far.rise),
          post(near, 0, near.rise),
        ],
        [side, 0, 0],
        SIDE,
      );
      skin.face(
        [
          post(near, 0.6, 0),
          post(far, 0.6, 0),
          post(far, 0.6, far.rise),
          post(near, 0.6, near.rise),
        ],
        [-side, 0, 0],
        INNER,
      );
      skin.face(
        [
          post(near, 0, near.rise),
          post(far, 0, far.rise),
          post(far, 0.6, far.rise),
          post(near, 0.6, near.rise),
        ],
        [0, 1, 0],
        SIDE,
      );
    }
  }
  skin.face(rings[0].points, [0, 0, 1], SIDE);
  skin.face(rings[RINGS].points, [0, 0, -1], SIDE);
  return skin.build();
}
