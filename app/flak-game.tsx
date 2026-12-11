'use client';
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Crosshair,
  Home,
  Move,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Star,
  Volume2,
  VolumeX,
  Waves,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import './flak.css';
import { useTouchLayout } from './touch-controls';
import { bindControlRelease, type ControlRole } from '@/lib/bunker/controls';
import { FlakAudio } from '@/lib/flak/audio';
import { FlakControls } from '@/lib/flak/controls';
import {
  createFlak,
  stepFlak,
  aimFlak,
  accuracy,
  BARRELS,
  flakSummary,
  FUSE,
  GRAVITY,
  MAGAZINE,
  DIVE_WARNING,
  PIVOT,
  RELOAD,
  REPAIR,
  SORTIES,
  TOUCH_FUSE,
  type FlakEvent,
  type FlakState,
  type Vec,
} from '@/lib/flak/simulation';
import { settings, useSettings } from '@/lib/settings';
import { shallowEqual } from '@/lib/hud-utils';
import { TOUCH_LAYOUT_QUERY } from '@/lib/touch-input';
import {
  CUE_SLOTS,
  CUE_STRIDE,
  PIP_SLOTS,
  PIP_STRIDE,
  type FlakScene,
} from '@/lib/flak/scene';

const BEST_KEY = 'beach-head:flak-best';
const CUE_NAMES = [
  'bomber',
  'transport',
  'fighter',
  'bomb',
  'trooper',
  'raider',
  'diver',
];
const PIP_NAMES = ['plane', 'bomb', 'diver'];
const TARGET_NAMES = {
  bomber: 'Bomber down',
  transport: 'Transport down',
  fighter: 'Fighter down',
  trooper: 'Paratrooper stopped',
  bomb: 'Bomb destroyed',
} as const;
const snapshot = (s: FlakState) => ({
  status: s.status,
  integrity: Math.ceil(s.integrity),
  magazine: s.magazine,
  reloading: s.reload > 0,
  downed: s.downed,
  stopped: s.stopped,
  raid: s.raid || 1,
  score: s.score,
  streak: s.streak,
  bombs: s.bombs.length,
  divers: s.planes.reduce(
    (n, p) => n + (p.mode === 'dive' && p.health > 0 ? 1 : 0),
    0,
  ),
  ashore: s.troops.reduce(
    (n, t) => n + (t.state === 'ground' && t.health > 0 ? 1 : 0),
    0,
  ),
});
type Feed = { id: number; text: string; detail: string; tone: string };
type Banner = { id: number; title: string; detail: string };
/** Everything the debrief shows, captured once when the battle ends. */
const debrief = (s: FlakState, best: number) => ({
  ...flakSummary(s),
  downed: s.downed,
  kills: { ...s.kills },
  stopped: s.stopped,
  landed: s.landed,
  assaults: s.assaults,
  bombsStopped: s.bombsStopped,
  fired: s.fired,
  bestStreak: s.bestStreak,
  hitRate: Math.round(accuracy(s) * 100),
  best,
  record: false,
});
type Debrief = ReturnType<typeof debrief>;
const readBest = () => {
  try {
    return Number(window.localStorage.getItem(BEST_KEY)) || 0;
  } catch {
    return 0;
  }
};
export default function FlakGame({
  campaign,
  onReturn,
  onContinue,
}: {
  campaign: boolean;
  onReturn: () => void;
  onContinue: () => void;
}) {
  const host = useRef<HTMLDivElement>(null),
    root = useRef<HTMLElement>(null),
    look = useRef<HTMLDivElement>(null),
    reticle = useRef<HTMLDivElement>(null),
    marker = useRef<HTMLSpanElement>(null),
    vignette = useRef<HTMLDivElement>(null),
    pipEls = useRef<(HTMLElement | null)[]>([]),
    cueEls = useRef<(HTMLElement | null)[]>([]),
    battle = useRef(createFlak()),
    scene = useRef<FlakScene | null>(null),
    audio = useRef<FlakAudio | null>(null),
    controls = useRef(new FlakControls()),
    keys = useRef(new Set<string>()),
    zoomRef = useRef(false),
    reduced = useRef(false),
    wantReload = useRef(false),
    feedId = useRef(0);
  const [hud, setHud] = useState(() => snapshot(createFlak())),
    [loaded, setLoaded] = useState(false),
    [error, setError] = useState(''),
    [zoom, setZoom] = useState(false),
    [stick, setStick] = useState({ x: 0, y: 0 }),
    [feed, setFeed] = useState<Feed[]>([]),
    [banner, setBanner] = useState<Banner | null>(null),
    [result, setResult] = useState<Debrief | null>(null);
  const { muted, reducedMotion: steady } = useSettings();
  const touch = useTouchLayout();
  const wakeRef = useRef<() => void>(() => {});
  const redrawRef = useRef<() => void>(() => {});
  const lastHudRef = useRef<ReturnType<typeof snapshot> | null>(null);
  const publish = () => {
    const next = snapshot(battle.current);
    if (lastHudRef.current && shallowEqual(lastHudRef.current, next)) return;
    lastHudRef.current = next;
    setHud(next);
  };
  const syncStick = () => {
    const next = controls.current.aimStick;
    setStick((cur) =>
      cur.x === next.x && cur.y === next.y ? cur : { x: next.x, y: next.y },
    );
  };
  const setZoomed = (next: boolean) => {
    if (zoomRef.current === next) return;
    zoomRef.current = next;
    setZoom(next);
    redrawRef.current();
  };
  const clear = () => {
    controls.current.clear();
    keys.current.clear();
    wantReload.current = false;
    syncStick();
  };
  const unlock = () => {
    if (document.pointerLockElement === look.current)
      document.exitPointerLock?.();
  };
  const pause = () => {
    if (battle.current.status !== 'playing') return;
    battle.current.status = 'paused';
    clear();
    unlock();
    audio.current?.setPaused(true);
    publish();
    redrawRef.current();
  };
  const start = (retry = false) => {
    clear();
    if (retry || battle.current.status === 'ready') {
      battle.current = createFlak(
        window.matchMedia(TOUCH_LAYOUT_QUERY).matches ? TOUCH_FUSE : FUSE,
      );
      scene.current?.reset();
      audio.current?.reset();
      setFeed([]);
      setBanner(null);
      setResult(null);
      setZoomed(false);
    }
    battle.current.status = 'playing';
    audio.current?.setPaused(false);
    void audio.current?.start();
    publish();
    wakeRef.current();
    root.current?.focus();
  };
  const toggleZoom = () => {
    setZoomed(!zoomRef.current);
    root.current?.focus();
  };
  const aim = (x: number, y: number) => {
    if (battle.current.status === 'playing') {
      const sensitivity = zoomRef.current ? 0.00125 : 0.0023;
      aimFlak(battle.current, x * sensitivity, -y * sensitivity);
    }
  };
  const announce = (text: string, detail: string, tone: string) =>
    setFeed((items) => [
      ...items.slice(-3),
      { id: ++feedId.current, text, detail, tone },
    ]);
  useEffect(() => {
    let cancelled = false,
      frame = 0,
      last = 0,
      publishClock = 0,
      engineClock = 0,
      strafed = -10,
      landedAt = -10,
      groundAt = -10,
      keyAge = 0,
      ownedLock = false;
    const hover = { x: -1, y: -1, inside: false };
    audio.current = new FlakAudio();
    audio.current.setEnabled(!settings.get().muted);
    const keySet = keys.current;
    const release = bindControlRelease(window, controls.current, syncStick);
    const locked = () =>
      !!look.current && document.pointerLockElement === look.current;
    const move = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') {
        hover.x = e.clientX;
        hover.y = e.clientY;
        hover.inside = e.target === look.current;
        if (locked()) {
          aim(e.movementX, e.movementY);
          return;
        }
        if (e.buttons === 0) {
          controls.current.end(e.pointerId);
          if (e.target === look.current) aim(e.movementX, e.movementY);
          return;
        }
      }
      const prevStick = controls.current.aimStick;
      const delta = controls.current.move(e.pointerId, e.clientX, e.clientY);
      if (delta) aim(delta.x, delta.y);
      else if (controls.current.aimStick !== prevStick) syncStick();
    };
    const leave = () => {
      hover.inside = false;
    };
    const lockChange = () => {
      const now = locked();
      // The browser takes Escape to free the pointer, so treat that as pause.
      if (ownedLock && !now) pause();
      ownedLock = now;
    };
    const mouseUp = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button === 2) setZoomed(false);
    };
    const down = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('button')) return;
      if (e.code === 'Escape' || e.code === 'KeyP') {
        e.preventDefault();
        pause();
        return;
      }
      if (battle.current.status !== 'playing') return;
      if (e.code === 'KeyZ' && !e.repeat) toggleZoom();
      if (e.code === 'KeyR' && !e.repeat) wantReload.current = true;
      if (e.code === 'Space' && !e.repeat) controls.current.queueShot();
      if (
        [
          'KeyW',
          'KeyS',
          'KeyA',
          'KeyD',
          'ArrowUp',
          'ArrowDown',
          'ArrowLeft',
          'ArrowRight',
          'Space',
          'ShiftLeft',
          'ShiftRight',
        ].includes(e.code)
      ) {
        e.preventDefault();
        keys.current.add(e.code);
      }
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.code);
    const visibility = () => {
      if (document.hidden) pause();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', mouseUp, true);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', pause);
    window.addEventListener('pagehide', pause);
    window.addEventListener('orientationchange', pause);
    document.addEventListener('mouseleave', leave);
    document.addEventListener('visibilitychange', visibility);
    document.addEventListener('pointerlockchange', lockChange);
    /** Bearing of a world point relative to the sight, as a stereo position. */
    const panOf = (at: Vec) =>
      Math.sin(
        Math.atan2(at.x - PIVOT.x, -(at.z - PIVOT.z)) - battle.current.yaw,
      );
    const rangeOf = (at: Vec) =>
      Math.hypot(at.x - PIVOT.x, at.y - PIVOT.y, at.z - PIVOT.z);
    const pulse = (
      el: HTMLElement | null,
      frames: Keyframe[],
      duration: number,
    ) => el?.animate?.(frames, { duration, easing: 'ease-out' });
    const hitMark = (kill: boolean) =>
      pulse(
        marker.current,
        kill
          ? [
              { opacity: 1, transform: 'translate(-50%,-50%) scale(1.7)' },
              { opacity: 1, transform: 'translate(-50%,-50%) scale(1.15)' },
              { opacity: 0, transform: 'translate(-50%,-50%) scale(1)' },
            ]
          : [
              { opacity: 0.95, transform: 'translate(-50%,-50%) scale(1.15)' },
              { opacity: 0, transform: 'translate(-50%,-50%) scale(0.85)' },
            ],
        kill ? 420 : 150,
      );
    const hurt = (amount: number) =>
      pulse(
        vignette.current,
        [{ opacity: Math.min(1, 0.35 + amount / 20) }, { opacity: 0 }],
        reduced.current ? 300 : 650,
      );
    const react = (events: FlakEvent[]) => {
      const sound = audio.current;
      for (const e of events) {
        if (e.kind === 'shot') {
          sound?.play('gun', { pan: BARRELS[e.value ?? 0][0] * 0.3 });
        } else if (e.kind === 'hit') {
          const range = rangeOf(e.at);
          sound?.play('hit', { pan: panOf(e.at), distance: range / 1000 });
          sound?.play('tick');
          hitMark(false);
        } else if (e.kind === 'burst') {
          sound?.play('burst', {
            pan: panOf(e.at),
            distance: Math.min(0.9, 0.2 + rangeOf(e.at) / 1500),
          });
        } else if (
          e.kind === 'down' ||
          e.kind === 'chute' ||
          e.kind === 'bombkill'
        ) {
          const pan = panOf(e.at),
            distance = Math.min(0.75, rangeOf(e.at) / 1300);
          if (e.kind === 'chute') {
            sound?.play('hit', { pan, distance, rate: 1.5, gain: 0.6 });
          } else {
            sound?.play('boom', { pan, distance, rate: 1.15 });
            if (e.kind === 'down') {
              // Time for the wreck to fall from its height (see stepFlak).
              const fall =
                (-8 + Math.sqrt(64 + 2 * GRAVITY * Math.max(1, e.at.y))) /
                GRAVITY;
              sound?.fall(fall, pan, distance);
            } else sound?.endWhistle();
          }
          sound?.play('tick', { rate: 0.8, gain: 1.4 });
          hitMark(true);
          const streak = e.value ?? 1;
          announce(
            TARGET_NAMES[e.target ?? 'bomber'],
            `+${e.points ?? 0}${streak > 1 ? ` · streak ×${streak}` : ''}`,
            streak >= 3 ? 'hot' : 'good',
          );
        } else if (e.kind === 'crash') {
          const sea = e.at.z < -85;
          sound?.play(sea ? 'splash' : 'boom', {
            pan: panOf(e.at),
            distance: Math.min(0.8, rangeOf(e.at) / 1100),
          });
        } else if (e.kind === 'bombdrop') {
          sound?.whistle(
            Math.sqrt((2 * Math.max(1, e.at.y)) / GRAVITY),
            panOf(e.at),
          );
        } else if (e.kind === 'blast') {
          sound?.endWhistle();
          sound?.play('boom', {
            pan: panOf(e.at) * 0.5,
            distance: Math.min(0.5, rangeOf(e.at) / 260),
            gain: 1.2,
          });
          if (e.value) {
            hurt(e.value);
            announce('Bomb hit the battery', `−${Math.round(e.value)}%`, 'bad');
          }
        } else if (e.kind === 'landing') {
          sound?.play('thud', {
            pan: panOf(e.at),
            distance: Math.min(0.8, rangeOf(e.at) / 260),
          });
          if (battle.current.time - landedAt > 6) {
            landedAt = battle.current.time;
            announce('Paratroopers down', 'Making for the battery', 'warn');
          }
        } else if (e.kind === 'assault') {
          sound?.play('boom', { pan: panOf(e.at) * 0.6, distance: 0.08 });
          hurt(e.value ?? 0);
          announce('Battery assaulted', `−${e.value ?? 0}%`, 'bad');
        } else if (e.kind === 'dive') {
          // The alarm, the red edge cue and the howl carry this one.
          sound?.dive(DIVE_WARNING + 1.2, panOf(e.at));
        } else if (e.kind === 'ground') {
          if (battle.current.time - groundAt > 0.16) {
            groundAt = battle.current.time;
            sound?.play(e.value ? 'splash' : 'thud', {
              pan: panOf(e.at),
              distance: Math.min(0.9, 0.35 + rangeOf(e.at) / 700),
              gain: 0.45,
              rate: 1.5,
            });
          }
        } else if (e.kind === 'strafe') {
          sound?.play('gun', {
            pan: panOf(e.at),
            distance: Math.min(0.8, 0.3 + rangeOf(e.at) / 900),
            rate: 1.3,
            gain: 0.7,
          });
        } else if (e.kind === 'strike') {
          sound?.play('thud', {
            pan: panOf(e.at),
            distance: e.value ? 0.05 : 0.45,
          });
          if (e.value) {
            hurt(e.value);
            if (Math.abs(battle.current.time - strafed) > 3) {
              strafed = battle.current.time;
              announce('Strafed', 'Battery taking hits', 'bad');
            }
          }
        } else if (e.kind === 'reload') {
          sound?.play('clunk');
        } else if (e.kind === 'ready') {
          sound?.play('rack');
        } else if (e.kind === 'dry') {
          sound?.play('dry');
        } else if (e.kind === 'raid') {
          sound?.siren();
          const raid = e.value ?? 1;
          setBanner({
            id: raid,
            title: `Raid ${raid} of 3`,
            detail:
              raid === 1
                ? 'Transports and bombers inbound from the sea'
                : raid === 2
                  ? `Battery patched +${REPAIR}% · Bombers with fighter escort`
                  : `Battery patched +${REPAIR}% · Everything they have`,
          });
        }
      }
    };
    /** Engine note follows the nearest heavy aircraft and the nearest fighter. */
    const drone = (s: FlakState) => {
      let heavy = 0,
        heavyPan = 0,
        heavyNear = Infinity,
        fighter = 0,
        fighterPan = 0,
        rate = 1;
      for (const p of s.planes) {
        const dx = p.x - PIVOT.x,
          dy = p.y - PIVOT.y,
          dz = p.z - PIVOT.z;
        const range = Math.hypot(dx, dy, dz);
        if (p.kind === 'fighter') {
          const loud = 1 / (1 + (range / 190) ** 2);
          if (loud > fighter) {
            fighter = loud;
            fighterPan = panOf(p);
            // Closing aircraft sound higher; a wreck winds down.
            const closing = -(dx * p.vx + dy * p.vy + dz * p.vz) / range;
            rate = (1 + closing / 420) * (p.health > 0 ? 1 : 0.8);
          }
        } else {
          heavy += 0.75 / (1 + (range / 300) ** 2);
          if (range < heavyNear) {
            heavyNear = range;
            heavyPan = panOf(p);
          }
        }
      }
      audio.current?.engines(heavy, heavyPan, fighter, fighterPan, rate);
    };
    const paintSight = (s: FlakState) => {
      const sight = scene.current?.sight;
      if (!sight) return;
      for (let i = 0; i < PIP_SLOTS; i++) {
        const el = pipEls.current[i];
        if (!el) continue;
        const o = i * PIP_STRIDE,
          state = String(sight.pips[o + 2]);
        if (el.dataset.s !== state) el.dataset.s = state;
        if (state === '0') continue;
        el.style.transform = `translate3d(${sight.pips[o].toFixed(1)}px,${sight.pips[o + 1].toFixed(1)}px,0)`;
        const kind = PIP_NAMES[sight.pips[o + 3]];
        if (el.dataset.k !== kind) el.dataset.k = kind;
      }
      for (let i = 0; i < CUE_SLOTS; i++) {
        const el = cueEls.current[i];
        if (!el) continue;
        const o = i * CUE_STRIDE,
          shown = sight.cues[o + 4] ? '1' : '0';
        if (el.dataset.s !== shown) el.dataset.s = shown;
        if (shown === '0') continue;
        el.style.transform = `translate3d(${sight.cues[o].toFixed(1)}px,${sight.cues[o + 1].toFixed(1)}px,0) rotate(${sight.cues[o + 2].toFixed(3)}rad)`;
        const kind = CUE_NAMES[sight.cues[o + 3]];
        if (el.dataset.k !== kind) el.dataset.k = kind;
      }
      const r = reticle.current;
      if (r) {
        const on = sight.onTarget && s.status === 'playing' ? '1' : '0';
        if (r.dataset.on !== on) r.dataset.on = on;
        const loading = s.reload > 0 ? '1' : '0';
        if (r.dataset.loading !== loading) r.dataset.loading = loading;
        if (s.reload > 0)
          r.style.setProperty('--reload', (1 - s.reload / RELOAD).toFixed(3));
      }
    };
    const redraw = () => {
      if (cancelled || !scene.current || frame) return;
      scene.current.render(battle.current, zoomRef.current, reduced.current);
      paintSight(battle.current);
    };
    const tick = (stamp: number) => {
      if (cancelled) return;
      const dt = Math.min(0.1, (stamp - (last || stamp)) / 1000);
      last = stamp;
      const s = battle.current,
        held = (k: string) => keys.current.has(k);
      if (s.status === 'playing') {
        const x =
            (held('KeyD') || held('ArrowRight') ? 1 : 0) -
            (held('KeyA') || held('ArrowLeft') ? 1 : 0),
          y =
            (held('KeyW') || held('ArrowUp') ? 1 : 0) -
            (held('KeyS') || held('ArrowDown') ? 1 : 0);
        // Keys start gently for fine corrections and build to a fast slew.
        keyAge = x || y ? keyAge + dt : 0;
        const fine = zoomRef.current || held('ShiftLeft') || held('ShiftRight');
        const speed =
          (fine ? 0.42 : 1) * (0.3 + Math.min(1, keyAge / 0.45) * 0.9);
        const stickSpeed = zoomRef.current ? 0.5 : 1.15;
        let edgeX = 0,
          edgeY = 0;
        if (hover.inside && !locked() && !controls.current.firing) {
          // Without pointer capture the cursor runs out of window: keep
          // slewing while it rests against an edge.
          const w = window.innerWidth,
            h = window.innerHeight;
          const band = (v: number, size: number) =>
            v < size * 0.04 ? -1 : v > size * 0.96 ? 1 : 0;
          edgeX = band(hover.x, w);
          edgeY = band(hover.y, h);
        }
        aimFlak(
          s,
          (x * speed + controls.current.turn.x * stickSpeed + edgeX * 0.7) * dt,
          (y * speed - controls.current.turn.y * stickSpeed - edgeY * 0.5) * dt,
        );
      }
      const before = s.status;
      stepFlak(
        s,
        dt,
        controls.current.takeFire(held('Space')),
        wantReload.current,
      );
      wantReload.current = false;
      react(s.events);
      if (before !== s.status) {
        clear();
        unlock();
        audio.current?.finish();
        if (s.status === 'won' || s.status === 'lost') {
          const previous = readBest(),
            tally = debrief(s, previous);
          if (tally.total > previous) {
            try {
              window.localStorage.setItem(BEST_KEY, String(tally.total));
            } catch {
              /* The score still shows for this visit. */
            }
            tally.record = previous > 0;
            tally.best = tally.total;
          }
          setResult(tally);
        }
        publish();
      }
      scene.current?.render(s, zoomRef.current, reduced.current);
      paintSight(s);
      if (s.status === 'playing') {
        publishClock += dt;
        engineClock += dt;
        if (engineClock > 0.06) {
          engineClock = 0;
          drone(s);
        }
        if (publishClock > 0.1) {
          publishClock = 0;
          publish();
        }
        frame = requestAnimationFrame(tick);
      } else {
        publishClock = 0;
        frame = 0;
        last = 0;
      }
    };
    const wake = () => {
      if (cancelled || frame) return;
      last = 0;
      frame = requestAnimationFrame(tick);
    };
    wakeRef.current = wake;
    redrawRef.current = redraw;
    void import('@/lib/flak/scene')
      .then(({ FlakScene }) => {
        if (cancelled || !host.current) return;
        scene.current = new FlakScene(host.current, (message) => {
          pause();
          setError(message);
        });
        scene.current.onResize = redraw;
        redraw();
        setLoaded(true);
      })
      .catch(() =>
        setError(
          'Unable to start the 3D scene. Please return to the menu and try again.',
        ),
      );
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      wakeRef.current = () => {};
      redrawRef.current = () => {};
      release();
      keySet.clear();
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', mouseUp, true);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', pause);
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('orientationchange', pause);
      document.removeEventListener('mouseleave', leave);
      document.removeEventListener('visibilitychange', visibility);
      document.removeEventListener('pointerlockchange', lockChange);
      if (document.pointerLockElement) document.exitPointerLock?.();
      scene.current?.dispose();
      scene.current = null;
      audio.current?.dispose();
      audio.current = null;
    };
  }, []);
  useEffect(() => {
    audio.current?.setEnabled(!muted);
  }, [muted]);
  useEffect(() => {
    reduced.current = steady;
    redrawRef.current();
  }, [steady]);
  useEffect(() => {
    if (!banner) return;
    const timer = window.setTimeout(() => setBanner(null), 3600);
    return () => window.clearTimeout(timer);
  }, [banner]);
  useEffect(() => {
    if (!feed.length) return;
    const timer = window.setTimeout(
      () => setFeed((items) => items.slice(1)),
      2600,
    );
    return () => window.clearTimeout(timer);
  }, [feed]);
  const begin = (role: ControlRole, e: ReactPointerEvent<HTMLElement>) => {
    if (battle.current.status !== 'playing') return;
    if (role === 'look' && e.pointerType === 'mouse' && e.button === 2) {
      // Hold the right button for the precision sight.
      e.preventDefault();
      setZoomed(true);
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    if (
      !controls.current.begin(
        role,
        e.pointerId,
        e.clientX,
        e.clientY,
        e.pointerType,
      )
    )
      return;
    if (role === 'look' && e.pointerType === 'mouse') {
      // Capture the cursor so aiming never runs out of screen.
      try {
        void e.currentTarget.requestPointerLock?.()?.catch?.(() => {
          /* Relative aiming still works without capture. */
        });
      } catch {
        /* Unsupported here. */
      }
      return;
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* Global release handling remains available. */
    }
  };
  const playing = hud.status === 'playing';
  const over = hud.status === 'won' || hud.status === 'lost';
  const summary = over ? result : null;
  const low = !hud.reloading && hud.magazine <= 20;
  return (
    <main
      ref={root}
      tabIndex={-1}
      className={`flak-game ${touch ? 'flak-touch' : ''}`}
      aria-label="Stage 2 — Hold the skies"
    >
      <div className="flak-canvas" ref={host} />
      <div
        ref={look}
        className="flak-look"
        aria-label="Drag the sky to aim"
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => begin('look', e)}
      />
      <div className="flak-vignette" ref={vignette} aria-hidden="true" />
      <header className="flak-header">
        <div>
          <span>BEACH HEAD</span>
          <small>02 / HOLD THE SKIES</small>
        </div>
        <nav aria-label="Antiaircraft options">
          <button
            aria-label={muted ? 'Enable sound' : 'Mute sound'}
            onClick={() => settings.set({ muted: !muted })}
          >
            {muted ? <VolumeX /> : <Volume2 />}
          </button>
          <button
            aria-label={
              steady ? 'Enable camera motion' : 'Reduce camera motion'
            }
            aria-pressed={steady}
            onClick={() => settings.set({ reducedMotion: !steady })}
          >
            <Waves />
          </button>
          <button
            aria-label={zoom ? 'Wide sight' : 'Precision sight'}
            aria-pressed={zoom}
            onClick={toggleZoom}
          >
            {zoom ? <ZoomOut /> : <ZoomIn />}
          </button>
          <button aria-label="Return to main menu" onClick={onReturn}>
            <Home />
          </button>
          <button
            aria-label={playing ? 'Pause mission' : 'Resume mission'}
            disabled={!loaded || !['playing', 'paused'].includes(hud.status)}
            onClick={() => (playing ? pause() : start())}
          >
            {playing ? <Pause /> : <Play />}
          </button>
        </nav>
      </header>
      <div className="flak-sight" aria-hidden="true" hidden={!playing}>
        {Array.from({ length: CUE_SLOTS }, (_, i) => (
          <i
            key={`cue-${i}`}
            className="flak-cue"
            data-s="0"
            ref={(el) => {
              cueEls.current[i] = el;
            }}
          />
        ))}
        {Array.from({ length: PIP_SLOTS }, (_, i) => (
          <i
            key={`pip-${i}`}
            className="flak-pip"
            data-s="0"
            ref={(el) => {
              pipEls.current[i] = el;
            }}
          />
        ))}
        <div
          ref={reticle}
          className={`flak-reticle ${zoom ? 'zoom' : ''}`}
          data-on="0"
          data-loading="0"
        >
          <b />
          <span className="flak-hitmark" ref={marker} />
          <em>Reloading</em>
        </div>
      </div>
      {playing && (
        <>
          <div className="flak-score" aria-live="off">
            <small>SCORE</small>
            <strong>{hud.score.toLocaleString('en-US')}</strong>
            {hud.streak > 1 && <span>Streak ×{hud.streak}</span>}
          </div>
          <div className="flak-alarms">
            {hud.bombs > 0 && (
              <output className="flak-alarm">
                Bomb falling{touch ? '' : ' — shoot it down'}
              </output>
            )}
            {hud.divers > 0 && (
              <output className="flak-alarm" data-k="diver">
                Fighter diving
              </output>
            )}
            {hud.ashore > 0 && (
              <output className="flak-alarm" data-k="ashore">
                Troops ashore ×{hud.ashore}
                {touch ? '' : ' — rake the beach'}
              </output>
            )}
          </div>
          {banner && (
            <output className="flak-banner" key={banner.id}>
              <strong>{banner.title}</strong>
              <span>{banner.detail}</span>
            </output>
          )}
          <ul className="flak-feed" aria-live="polite">
            {feed.map((item) => (
              <li key={item.id} data-tone={item.tone}>
                <b>{item.text}</b>
                <span>{item.detail}</span>
              </li>
            ))}
          </ul>
          <div className="flak-status">
            <div data-low={hud.integrity <= 35}>
              <small>BATTERY</small>
              <strong>{hud.integrity}%</strong>
              <meter
                min="0"
                max="100"
                low={35}
                high={65}
                optimum={100}
                value={hud.integrity}
              />
            </div>
            <div data-low={low} data-loading={hud.reloading}>
              <small>RAID {hud.raid} / 3</small>
              <strong>
                {hud.reloading ? 'Reloading' : `${hud.magazine} / ${MAGAZINE}`}
              </strong>
              <meter
                className="flak-ammo"
                min="0"
                max={MAGAZINE}
                value={hud.reloading ? 0 : hud.magazine}
              />
            </div>
            <div className="flak-tally">
              <small>DOWNED</small>
              <strong>
                {hud.downed} / {SORTIES.length}
              </strong>
            </div>
          </div>
          {touch ? (
            <div className="flak-touch-controls">
              <button
                className="flak-aim"
                aria-label="Hold and move thumb to aim"
                onPointerDown={(e) => begin('turn', e)}
                onContextMenu={(e) => e.preventDefault()}
              >
                <Move />
                <i
                  style={{ transform: `translate(${stick.x}px,${stick.y}px)` }}
                />
                <span>Aim</span>
              </button>
              <button
                className="flak-reload"
                aria-label="Change magazines"
                disabled={hud.reloading || hud.magazine === MAGAZINE}
                onPointerDown={(e) => {
                  e.preventDefault();
                  wantReload.current = true;
                }}
                onContextMenu={(e) => e.preventDefault()}
              >
                <RefreshCw />
              </button>
              <button
                className="flak-fire"
                aria-label="Hold to fire antiaircraft guns"
                onPointerDown={(e) => begin('fire', e)}
                onContextMenu={(e) => e.preventDefault()}
              >
                <Crosshair />
                <span>Fire</span>
              </button>
            </div>
          ) : (
            <p className="flak-help">
              Mouse / arrows aim · Click / Space fire · R reload · Right-click /
              Z precision sight · Esc pause
            </p>
          )}
        </>
      )}
      {(!playing || error) && (
        <div className="flak-overlay">
          <section className="flak-panel">
            <p className="flak-eyebrow">STAGE 02 / COASTAL ANTIAIRCRAFT</p>
            <h1>
              {error
                ? 'Battery unavailable'
                : hud.status === 'ready'
                  ? 'Hold the skies'
                  : hud.status === 'paused'
                    ? 'Guns standing by'
                    : hud.status === 'won'
                      ? 'The sky is clear'
                      : 'The battery has fallen'}
            </h1>
            <p>
              {error ||
                (hud.status === 'ready'
                  ? 'Three raids come in from the sea, each heavier than the last. Transports drop paratroopers who land and run for your battery; bombers come with fighter escorts that peel off and dive on you.'
                  : hud.status === 'paused'
                    ? 'Take a breath. The raid will wait.'
                    : hud.status === 'won'
                      ? 'Three raids turned back and the guns are still standing.'
                      : `The battery was overrun in raid ${hud.raid}. Stop the parachutes before they land, and turn on a diving fighter the moment the warning sounds.`)}
            </p>
            {summary && !error && (
              <div className="flak-summary">
                {summary.won && (
                  <p
                    className="flak-stars"
                    aria-label={`${summary.stars} of 3 stars`}
                  >
                    {[1, 2, 3].map((n) => (
                      <Star key={n} data-earned={n <= summary.stars} />
                    ))}
                  </p>
                )}
                <dl>
                  <div>
                    <dt>Aircraft downed</dt>
                    <dd>
                      {summary.downed} / {SORTIES.length}
                    </dd>
                  </div>
                  <div>
                    <dt>Fighters · Bombers · Transports</dt>
                    <dd>
                      {summary.kills.fighter} · {summary.kills.bomber} ·{' '}
                      {summary.kills.transport}
                    </dd>
                  </div>
                  <div>
                    <dt>Paratroopers stopped</dt>
                    <dd>
                      {summary.stopped}
                      {summary.assaults
                        ? ` (${summary.assaults} reached the battery)`
                        : ''}
                    </dd>
                  </div>
                  <div>
                    <dt>Bombs shot down</dt>
                    <dd>{summary.bombsStopped}</dd>
                  </div>
                  <div>
                    <dt>Accuracy</dt>
                    <dd>
                      {summary.hitRate}% · {summary.fired} shells
                    </dd>
                  </div>
                  <div>
                    <dt>Best streak</dt>
                    <dd>×{summary.bestStreak}</dd>
                  </div>
                  <div>
                    <dt>Battery standing</dt>
                    <dd>{hud.integrity}%</dd>
                  </div>
                </dl>
                <p className="flak-total">
                  <span>
                    Kills {summary.score.toLocaleString('en-US')} · Battery +
                    {summary.integrityBonus.toLocaleString('en-US')} · Accuracy
                    +{summary.accuracyBonus.toLocaleString('en-US')}
                  </span>
                  <strong>{summary.total.toLocaleString('en-US')}</strong>
                  <small>
                    {summary.record
                      ? 'New best score'
                      : summary.best > 0
                        ? `Best ${summary.best.toLocaleString('en-US')}`
                        : ''}
                  </small>
                </p>
              </div>
            )}
            {hud.status === 'ready' && !error && (
              <>
                <div className="flak-briefing">
                  <span>
                    <b>Aim at the gold mark</b>Shells take time to arrive. Lay
                    the sight on the mark ahead of each aircraft; it turns red
                    when you are on.
                  </span>
                  <span>
                    <b>Watch the edges</b>Arrows point to threats outside your
                    view. Flashing red is a bomb or a diving fighter — shoot it
                    or take the hit.
                  </span>
                  <span>
                    <b>Hold the beach</b>Troops that land run for the battery
                    with charges. Lower the guns and rake them before they
                    arrive.
                  </span>
                </div>
                <p className="flak-instructions">
                  {touch
                    ? 'Left thumb: aim (or swipe the sky) · Right thumb: hold Fire · Small button: reload.'
                    : 'Mouse or WASD / arrows to aim · Hold click or Space to fire · R reloads · Right-click or Z zooms · Shift slows the keys.'}
                </p>
              </>
            )}
            <div className="flak-actions">
              {!error && (
                <button
                  disabled={!loaded}
                  className="flak-primary"
                  onClick={() =>
                    hud.status === 'won' && campaign
                      ? onContinue()
                      : start(over)
                  }
                >
                  <Play size={18} />
                  {!loaded
                    ? 'Preparing the battery…'
                    : hud.status === 'ready'
                      ? 'Man the guns'
                      : hud.status === 'paused'
                        ? 'Resume defense'
                        : hud.status === 'won' && campaign
                          ? 'Stage 3 — Air assault'
                          : 'Defend again'}
                </button>
              )}
              {(hud.status === 'paused' ||
                (hud.status === 'won' && campaign)) &&
                !error && (
                  <button onClick={() => start(true)}>
                    <RotateCcw size={18} />
                    {hud.status === 'paused' ? 'Restart raid' : 'Defend again'}
                  </button>
                )}
              <button onClick={onReturn}>
                <Home size={18} />
                Main menu
              </button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
