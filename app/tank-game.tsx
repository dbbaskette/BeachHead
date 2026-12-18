'use client';
import { useCampaignWin } from './campaign-save';
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Crosshair,
  Home,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  Waves,
  ZoomIn,
  Move,
  Wrench,
  Medal,
  Map as MapIcon,
} from 'lucide-react';
import { useTouchLayout } from './touch-controls';
import { FlakControls } from '@/lib/flak/controls';
import { bindControlRelease, type ControlRole } from '@/lib/bunker/controls';
import {
  bindBunkerInterruptions,
  bunkerBlurIsInterruption,
} from '@/lib/bunker/lifecycle';
import { TOUCH_LAYOUT_QUERY } from '@/lib/touch-input';
import {
  createTank,
  stepTank,
  aimTank,
  objective,
  objectivePoint,
  relativeBearing,
  debrief,
  angle,
  CANNON_RELOAD,
  REPAIR_TIME,
  HOLD_TIME,
  DEMOLITION_TIME,
  KILL_SCORE,
  type TankState,
  type TankEvent,
} from '@/lib/tank/simulation';
import { SUPPLY, type EnemyKind } from '@/lib/tank/map';
import { TankAudio } from '@/lib/tank/audio';
import { TouchResponsePicker } from './touch-response';
import { settings, useSettings, touchGain } from '@/lib/settings';
import { shallowEqual } from '@/lib/hud-utils';
import type { TankScene } from '@/lib/tank/scene';
import './tank.css';

type HouseSummary = {
  id: number;
  x: number;
  z: number;
  w: number;
  d: number;
  health: number;
};
const EMPTY_HOUSES: HouseSummary[] = [];
const ENEMY_NAME: Record<EnemyKind, string> = {
  rocket: 'Rocket crew',
  gun: 'Anti-tank gun',
  tank: 'Panzer',
  demolition: 'Demolition post',
};
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** Pixels of compass strip per degree of traverse. */
const COMPASS_SCALE = 3;
const THREAT_SLOTS = 4;
const HIT_SLOTS = 3;
type Banner = { id: number; title: string; detail: string; alert: boolean };
type Kill = { id: number; text: string; score: number };
type Summary = ReturnType<typeof debrief> & {
  kills: number;
  health: number;
  buildings: number;
  crushed: number;
  hitsTaken: number;
};
const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

const read = (s: TankState, includeHouses: boolean) => ({
  status: s.status,
  health: Math.ceil(s.health),
  weapon: s.weapon,
  reload: s.reload,
  heat: s.heat,
  track: s.track,
  turretDamage: s.turretDamage,
  repair: s.repair,
  objective: objective(s),
  demolition: Math.ceil(s.demolition),
  wiring: s.wiring,
  hold: Math.floor(s.hold),
  score: s.score,
  phase: s.phase,
  reason: s.reason,
  kills: s.kills,
  // The map marker only needs coarse position; finer values would re-render for nothing.
  x: includeHouses ? Math.round(s.x) : 0,
  z: includeHouses ? Math.round(s.z) : 0,
  yaw: includeHouses ? Math.round(s.yaw * 20) / 20 : 0,
  supplied: s.supplied,
  houses: includeHouses
    ? s.cover
        .filter((c) => c.kind === 'house')
        .map((c) => ({
          id: c.id,
          x: c.x,
          z: c.z,
          w: c.w,
          d: c.d,
          health: c.health,
        }))
    : EMPTY_HOUSES,
});
/** Resolve the imperative HUD's elements once per mount of the playing overlay. */
function collectHud(root: HTMLElement) {
  const one = <E extends Element = HTMLElement>(name: string) =>
    root.querySelector(`[data-hud="${name}"]`) as unknown as E;
  const all = (name: string) =>
    Array.from(root.querySelectorAll<HTMLElement>(`[data-hud="${name}"]`));
  return {
    root,
    /** Half the compass width in pixels, less room for the marker itself. */
    half: (one('strip').parentElement?.clientWidth ?? 300) / 2 - 12,
    strip: one('strip'),
    goal: one('goal'),
    range: one('range'),
    supply: one('supply'),
    reticle: one('reticle'),
    ring: one<SVGCircleElement>('ring'),
    vignette: one('vignette'),
    threats: all('threat'),
    hits: all('hit'),
    cue: (root.parentElement?.querySelector('[data-hud-cue]') ??
      root) as HTMLElement,
  };
}
export default function TankGame({
  onReturn,
  campaign = false,
}: {
  onReturn: () => void;
  campaign?: boolean;
}) {
  const root = useRef<HTMLElement>(null),
    host = useRef<HTMLDivElement>(null),
    battle = useRef(createTank()),
    scene = useRef<TankScene | null>(null),
    audio = useRef<TankAudio | null>(null),
    controls = useRef(new FlakControls()),
    keys = useRef(new Set<string>()),
    zoomRef = useRef(false),
    reduced = useRef(false),
    repairRef = useRef(false),
    mousePoint = useRef<{ x: number; y: number } | null>(null);
  const [hud, setHud] = useState(() => read(createTank(), true)),
    [loaded, setLoaded] = useState(false),
    [error, setError] = useState(''),
    [zoom, setZoom] = useState(false),
    [map, setMap] = useState(false),
    [sticks, setSticks] = useState({
      move: { x: 0, y: 0 },
      aim: { x: 0, y: 0 },
    }),
    [repairing, setRepairing] = useState(false),
    [banner, setBanner] = useState<Banner | null>(null),
    [kills, setKills] = useState<Kill[]>([]),
    [summary, setSummary] = useState<Summary | null>(null);
  const hudRoot = useRef<HTMLDivElement>(null),
    serial = useRef(0),
    seen = useRef(new Set<string>()),
    marks = useRef({
      hit: 0,
      kill: 0,
      ready: 0,
      flash: 0,
      hits: Array.from({ length: HIT_SLOTS }, () => ({ bearing: 0, until: 0 })),
      next: 0,
    });
  const { muted, reducedMotion: steady } = useSettings();
  const touch = useTouchLayout();
  const touchHint = useRef(false);
  const hudParts = useRef<ReturnType<typeof collectHud> | null>(null);
  const mapRef = useRef(false);
  const wakeRef = useRef<() => void>(() => {});
  const redrawRef = useRef<() => void>(() => {});
  const lastHudRef = useRef<ReturnType<typeof read> | null>(null);
  const publish = () => {
    const s = battle.current;
    const includeHouses = mapRef.current || s.status === 'ready';
    const next = read(s, includeHouses);
    const prev = lastHudRef.current;
    if (prev) {
      const { houses: prevHouses, ...prevScalars } = prev;
      const { houses: nextHouses, ...nextScalars } = next;
      const sameScalars = shallowEqual(prevScalars, nextScalars);
      let sameHouses = prevHouses === nextHouses;
      if (!sameHouses && prevHouses.length === nextHouses.length) {
        sameHouses = nextHouses.every(
          (h, i) => h.health === prevHouses[i].health,
        );
      }
      if (sameScalars && sameHouses) return;
    }
    lastHudRef.current = next;
    setHud(next);
  };
  /** Short-lived headline: phase changes, warnings and the first sight of a threat. */
  const announce = (title: string, detail = '', alert = false) => {
    const id = ++serial.current;
    setBanner({ id, title, detail, alert });
    window.setTimeout(
      () => setBanner((cur) => (cur?.id === id ? null : cur)),
      alert ? 3200 : 4200,
    );
  };
  const once = (key: string, title: string, detail = '', alert = false) => {
    if (seen.current.has(key)) return;
    seen.current.add(key);
    announce(title, detail, alert);
  };
  /** React to what the simulation just did, before the renderer clears the queue. */
  const notice = (e: TankEvent, s: TankState) => {
    const now = performance.now(),
      m = marks.current;
    if (e.target && e.kill) {
      m.kill = now + 480;
      const id = ++serial.current;
      setKills((cur) => [
        ...cur.slice(-2),
        {
          id,
          text: `${ENEMY_NAME[e.target!]} destroyed`,
          score: KILL_SCORE[e.target!],
        },
      ]);
      window.setTimeout(
        () => setKills((cur) => cur.filter((k) => k.id !== id)),
        2800,
      );
    } else if (e.target) m.hit = now + 170;
    else if (e.kind === 'reloaded' && s.weapon === 'cannon')
      m.ready = now + 320;
    else if (e.kind === 'damage' || e.kind === 'ricochet') {
      const slot = m.hits[m.next++ % HIT_SLOTS];
      slot.bearing = e.bearing ?? s.yaw;
      slot.until = now + 1600;
      m.flash = now + 520;
      if (s.track)
        once(
          'track',
          'Track hit',
          touchHint.current
            ? 'Stop and tap Repair'
            : 'Stop and hold R to repair',
          true,
        );
      else if (s.turretDamage)
        once(
          'turret',
          'Turret ring damaged',
          touchHint.current
            ? 'Traverse is slow — stop and tap Repair'
            : 'Traverse is slow — stop and hold R',
          true,
        );
      else if (e.kind === 'ricochet')
        once('bounce', 'Ricochet', 'Frontal armour turned the shot');
    } else if (e.kind === 'warning')
      once(
        `spot-${e.source}`,
        e.source === 'rocket'
          ? 'Rocket crew taking aim'
          : e.source === 'tank'
            ? 'Enemy armour ahead'
            : 'Anti-tank gun ranging',
        e.source === 'rocket'
          ? 'Watch for the glint — keep moving or knock them out'
          : 'Keep your front armour toward it',
        true,
      );
    else if (e.kind === 'secure')
      announce('Demolition post destroyed', 'Move into the bridge square');
    else if (e.kind === 'wave')
      announce(
        e.strength >= 2 ? 'Counterattack' : 'Hold the bridge',
        e.strength >= 2
          ? 'Armour is coming down to the far bank'
          : 'Defenders on the far bank — the infantry are coming up',
        e.strength >= 2,
      );
    else if (e.kind === 'repair')
      announce(
        e.strength >= 2 ? 'Supplies taken aboard' : 'Repairs complete',
        e.strength >= 2 ? 'Armour patched' : '',
      );
  };
  /** Per-frame HUD: transforms and attributes only, so React stays out of the loop. */
  const paint = (s: TankState) => {
    const root = hudRoot.current;
    if (!root) return;
    const now = performance.now(),
      m = marks.current,
      ui =
        hudParts.current?.root === root
          ? hudParts.current
          : (hudParts.current = collectHud(root));
    const heading = ((s.turret * 180) / Math.PI + 360) % 360;
    ui.strip.style.transform = `translateX(${-(heading + 360) * COMPASS_SCALE}px)`;
    const goal = objectivePoint(s),
      rel = (relativeBearing(s, goal) * 180) / Math.PI,
      range = Math.hypot(goal.x - s.x, goal.z - s.z);
    const edge = ui.half / COMPASS_SCALE;
    const shown = Math.max(-edge, Math.min(edge, rel));
    ui.goal.style.transform = `translateX(${shown * COMPASS_SCALE}px)`;
    const off = rel < -edge ? 'left' : rel > edge ? 'right' : '';
    if (ui.goal.dataset.off !== off) ui.goal.dataset.off = off;
    const label = `${Math.round(range / 5) * 5} m`;
    if (ui.range.textContent !== label) ui.range.textContent = label;
    const side =
      Math.abs(rel) < 12
        ? 'ahead'
        : Math.abs(rel) > 140
          ? 'behind'
          : rel < 0
            ? 'left'
            : 'right';
    if (ui.cue.dataset.side !== side) ui.cue.dataset.side = side;
    const supplyRel = (relativeBearing(s, SUPPLY) * 180) / Math.PI;
    const wantSupply =
      !s.supplied && s.health < 75 && Math.abs(supplyRel) < edge;
    ui.supply.style.opacity = wantSupply ? '1' : '0';
    if (wantSupply)
      ui.supply.style.transform = `translateX(${supplyRel * COMPASS_SCALE}px)`;
    // Crews that have drawn a bead: an arrow on the ring toward each, hotter as they fire.
    let slot = 0;
    for (const e of s.enemies) {
      if (slot >= THREAT_SLOTS) break;
      if (e.warning <= 0 || e.health <= 0) continue;
      const el = ui.threats[slot++];
      el.style.opacity = '1';
      el.style.transform = `rotate(${relativeBearing(s, e)}rad)`;
      const hot = e.warning < 0.8 ? '1' : '';
      if (el.dataset.hot !== hot) el.dataset.hot = hot;
    }
    while (slot < THREAT_SLOTS) ui.threats[slot++].style.opacity = '0';
    for (let i = 0; i < HIT_SLOTS; i++) {
      const hit = m.hits[i],
        el = ui.hits[i];
      const left = hit.until - now;
      if (left <= 0) {
        if (el.style.opacity !== '0') el.style.opacity = '0';
        continue;
      }
      el.style.opacity = String(Math.min(1, left / 700));
      el.style.transform = `rotate(${angle(hit.bearing - s.turret)}rad)`;
    }
    const load =
      s.weapon === 'cannon' ? 1 - s.reload / CANNON_RELOAD : 1 - s.heat;
    ui.ring.style.strokeDashoffset = String(
      100 - Math.max(0, Math.min(1, load)) * 100,
    );
    const state =
      now < m.kill
        ? 'kill'
        : now < m.hit
          ? 'hit'
          : now < m.ready
            ? 'ready'
            : s.weapon === 'cannon' && s.reload > 0
              ? 'loading'
              : '';
    if (ui.reticle.dataset.state !== state) ui.reticle.dataset.state = state;
    const low = s.health < 30 ? 0.3 + 0.2 * Math.sin(now / 160) : 0;
    const flash = Math.max(0, (m.flash - now) / 520);
    ui.vignette.style.opacity = String(Math.max(low, flash * 0.9));
  };
  const setMapOpen = (next: boolean) => {
    mapRef.current = next;
    setMap(next);
    if (next) publish();
  };
  const stick = () => {
    const nextMove = controls.current.stick;
    const nextAim = controls.current.aimStick;
    setSticks((cur) =>
      cur.move.x === nextMove.x &&
      cur.move.y === nextMove.y &&
      cur.aim.x === nextAim.x &&
      cur.aim.y === nextAim.y
        ? cur
        : {
            move: { x: nextMove.x, y: nextMove.y },
            aim: { x: nextAim.x, y: nextAim.y },
          },
    );
  };
  const clear = () => {
    controls.current.clear();
    mousePoint.current = null;
    keys.current.clear();
    repairRef.current = false;
    setRepairing(false);
    stick();
  };
  const focus = () => {
    if (!matchMedia(TOUCH_LAYOUT_QUERY).matches)
      root.current?.focus({ preventScroll: true });
  };
  const pause = () => {
    if (battle.current.status === 'playing') {
      battle.current.status = 'paused';
      clear();
      audio.current?.setPaused(true);
      publish();
      redrawRef.current();
    }
  };
  const start = (retry = false) => {
    clear();
    if (retry || battle.current.status === 'ready') {
      battle.current = createTank();
      scene.current?.reset(battle.current);
      seen.current.clear();
      marks.current.hits.forEach((h) => (h.until = 0));
      setKills([]);
      setBanner(null);
      setSummary(null);
    }
    battle.current.status = 'playing';
    audio.current?.start();
    audio.current?.setPaused(false);
    publish();
    wakeRef.current();
    focus();
  };
  const swap = () => {
    battle.current.weapon =
      battle.current.weapon === 'cannon' ? 'mg' : 'cannon';
    publish();
    focus();
  };
  const toggleZoom = () => {
    zoomRef.current = !zoomRef.current;
    setZoom(zoomRef.current);
    redrawRef.current();
    focus();
  };
  const aim = (x: number, y: number) => {
    const speed = zoomRef.current ? 0.0011 : 0.0023;
    aimTank(battle.current, x * speed, -y * speed);
  };
  const begin = (role: ControlRole, e: ReactPointerEvent<HTMLElement>) => {
    if (battle.current.status !== 'playing' || e.button !== 0) return;
    e.preventDefault();
    if (
      controls.current.begin(
        role,
        e.pointerId,
        e.clientX,
        e.clientY,
        e.pointerType,
      )
    ) {
      e.currentTarget.setPointerCapture(e.pointerId);
      focus();
    }
  };
  useEffect(() => {
    let cancelled = false,
      frame = 0,
      last = 0,
      publishTime = 0;
    const controlSet = controls.current,
      keySet = keys.current;
    audio.current = new TankAudio();
    audio.current.setEnabled(!settings.get().muted);
    audio.current.preload();
    const release = bindControlRelease(window, controls.current, stick, () =>
      bunkerBlurIsInterruption(
        matchMedia(TOUCH_LAYOUT_QUERY).matches,
        document.hidden,
      ),
    );
    const interruptions = bindBunkerInterruptions(
      window,
      document,
      () => matchMedia(TOUCH_LAYOUT_QUERY).matches,
      pause,
    );
    const move = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && !e.buttons) {
        if (controls.current.end(e.pointerId)) stick();
        return;
      }
      const prevMove = controls.current.stick;
      const prevAim = controls.current.aimStick;
      const delta = controls.current.move(
        e.pointerId,
        e.clientX,
        e.clientY,
        touchGain(),
      );
      if (delta) aim(delta.x, delta.y);
      else if (
        controls.current.stick !== prevMove ||
        controls.current.aimStick !== prevAim
      ) {
        stick();
      }
    };
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('button')) return;
      if (e.code === 'Escape' || e.code === 'KeyP') {
        e.preventDefault();
        pause();
        return;
      }
      if (battle.current.status !== 'playing') return;
      if (!e.repeat) {
        if (e.code === 'KeyQ') swap();
        if (e.code === 'KeyZ') toggleZoom();
        if (e.code === 'KeyM') setMapOpen(!mapRef.current);
        if (e.code === 'KeyC') battle.current.turret = battle.current.yaw;
        if (e.code === 'Space') controls.current.queueShot();
      }
      if (
        [
          'KeyW',
          'KeyA',
          'KeyS',
          'KeyD',
          'ArrowLeft',
          'ArrowRight',
          'ArrowUp',
          'ArrowDown',
          'Space',
          'KeyR',
          'ShiftLeft',
          'ShiftRight',
        ].includes(e.code)
      ) {
        e.preventDefault();
        keys.current.add(e.code);
      }
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.code);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    const redraw = () => {
      if (cancelled || !scene.current || frame) return;
      scene.current.render(battle.current, zoomRef.current, reduced.current);
    };
    const tick = (stamp: number) => {
      if (cancelled) return;
      const dt = Math.min(0.1, (stamp - (last || stamp)) / 1000);
      last = stamp;
      const s = battle.current,
        held = (k: string) => Number(keys.current.has(k)),
        fine =
          keys.current.has('ShiftLeft') ||
          keys.current.has('ShiftRight') ||
          zoomRef.current;
      const input = {
        drive: Math.max(
          -1,
          Math.min(1, held('KeyW') - held('KeyS') - controls.current.axis.y),
        ),
        steer: Math.max(
          -1,
          Math.min(1, held('KeyD') - held('KeyA') + controls.current.axis.x),
        ),
        turn:
          (held('ArrowRight') - held('ArrowLeft') + controls.current.turn.x) *
          (fine ? 0.4 : 1),
        pitch:
          (held('ArrowUp') - held('ArrowDown') - controls.current.turn.y) *
          (fine ? 0.4 : 1),
        fire: dt > 0 && controls.current.takeFire(!!held('Space')),
        sight: scene.current?.sight,
        repair: !!held('KeyR') || repairRef.current,
      };
      if (
        input.drive ||
        input.steer ||
        input.fire ||
        (!s.track && !s.turretDamage)
      ) {
        if (repairRef.current) {
          repairRef.current = false;
          setRepairing(false);
        }
      }
      const before = s.status;
      const wasLate = s.demolition,
        wiring = s.wiring,
        delayed = s.delayed;
      stepTank(s, dt, input);
      for (const e of s.events) {
        audio.current?.play(e, s);
        notice(e, s);
      }
      audio.current?.update(
        s,
        Math.max(Math.abs(input.drive), Math.abs(input.steer) * 0.6),
      );
      if (s.phase === 'advance') {
        if (!delayed && s.delayed)
          announce(
            'Engineers scattered · +20 seconds',
            'Finish the demolition post',
            true,
          );
        else if (!wiring && s.wiring)
          once(
            'fuse',
            'The engineers are wiring the bridge',
            `${clock(DEMOLITION_TIME)} to reach the demolition post`,
            true,
          );
        for (const mark of [60, 30])
          if (wasLate > mark && s.demolition <= mark)
            announce(
              `${mark} seconds to demolition`,
              'Knock out the post by the bridge',
              true,
            );
      }
      if (before !== s.status) {
        clear();
        audio.current?.setPaused(true);
        if (s.status === 'lost') audio.current?.stinger('lose');
        if (s.status === 'won' || s.status === 'lost')
          setSummary({
            ...debrief(s),
            kills: s.kills,
            health: Math.ceil(s.health),
            buildings: s.stats.buildings,
            crushed: s.stats.crushed,
            hitsTaken: s.stats.hitsTaken,
          });
        publish();
      }
      scene.current?.render(s, zoomRef.current, reduced.current);
      paint(s);
      if (s.status === 'playing') {
        publishTime += dt;
        if (publishTime > 0.1) {
          publishTime = 0;
          publish();
        }
        frame = requestAnimationFrame(tick);
      } else {
        publishTime = 0;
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
    void import('@/lib/tank/scene')
      .then(({ TankScene }) => {
        if (cancelled || !host.current) return;
        scene.current = new TankScene(
          host.current,
          battle.current,
          (message) => {
            setError(message);
            pause();
          },
        );
        const fit = () =>
          root.current?.style.setProperty(
            '--aim-y',
            `${(scene.current?.aimY ?? 0.5) * 100}%`,
          );
        scene.current.onResize = () => {
          hudParts.current = null;
          fit();
          redraw();
        };
        fit();
        scene.current.onFlyover = () => audio.current?.flyover();
        setLoaded(true);
      })
      .catch(() =>
        setError(
          'The battlefield could not load. Return to missions and try again.',
        ),
      );
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      wakeRef.current = () => {};
      redrawRef.current = () => {};
      release();
      interruptions();
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      controlSet.clear();
      keySet.clear();
      scene.current?.dispose();
      scene.current = null;
      audio.current?.dispose();
      audio.current = null;
    };
    // The loop reads mutable input refs; each mission owns one renderer and listener set.
  }, []);
  useEffect(() => {
    audio.current?.setEnabled(!muted);
  }, [muted]);
  useEffect(() => {
    reduced.current = steady;
    redrawRef.current();
  }, [steady]);
  useEffect(() => {
    touchHint.current = touch;
  }, [touch]);
  useCampaignWin('tank', campaign, hud.status);
  const playing = hud.status === 'playing',
    finished = hud.status === 'won' || hud.status === 'lost';
  const routeMap =
    map || hud.status === 'ready' ? (
      <svg
        viewBox="-90 -380 165 425"
        aria-label="Village map: high street down the center, orchard lane west, repair supplies halfway down orchard lane, bridge north"
      >
        <rect x="-87" y="-376" width="161" height="410" fill="#303e36" />
        <path d="M-85 -322H70" stroke="#779b9e" strokeWidth="24" />
        <path
          d="M0 20V-365M0 -18H-44V-280H0"
          stroke="#c6b89b"
          strokeWidth="7"
          fill="none"
        />
        {hud.houses.map((c) => (
          <rect
            key={c.id}
            x={c.x - c.w / 2}
            y={c.z - c.d / 2}
            width={c.w}
            height={c.d}
            fill={c.health > 0 ? '#8e8b78' : '#53594e'}
          />
        ))}
        <path d="M0 -307V-338" stroke="#e9deba" strokeWidth="12" />
        <circle
          cx="17"
          cy="-297"
          r="5"
          fill={hud.phase === 'advance' ? '#d88b61' : '#9fc3a0'}
        />
        <text x="18" y="-283" fontSize="6" fill="#fff3d5">
          Post
        </text>
        <text x="8" y="-349" fontSize="7" fill="#fff3d5">
          Bridge
        </text>
        <text x="-68" y="-163" fontSize="6" fill="#bbdbbd">
          Repairs
        </text>
        {!hud.supplied && (
          <path d="M-47 -172h8m-4 -4v8" stroke="#bbdbbd" strokeWidth="2" />
        )}
        <g
          transform={`translate(${hud.x} ${hud.z}) rotate(${(hud.yaw * 180) / Math.PI})`}
        >
          <path d="M0 -6L4 4H-4Z" fill="#ffe2a1" />
        </g>
      </svg>
    ) : null;
  return (
    <main
      ref={root}
      tabIndex={-1}
      className={`tank-game ${touch ? 'tank-mobile' : ''}`}
      aria-label="Stage 6 — Breakout"
    >
      <div ref={host} className="tank-canvas" />
      {playing && (
        <div
          className="tank-look"
          aria-label="Drag battlefield to aim"
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            if (e.button === 2) toggleZoom();
            else begin('look', e);
          }}
          onPointerLeave={() => {
            mousePoint.current = null;
          }}
          onPointerMove={(e) => {
            if (e.pointerType === 'mouse' && !e.buttons) {
              const prior = mousePoint.current;
              if (prior) aim(e.clientX - prior.x, e.clientY - prior.y);
            }
            mousePoint.current = { x: e.clientX, y: e.clientY };
          }}
        />
      )}
      <header className="tank-header">
        <div>
          <b>Beach Head</b>
          <span>06 / Breakout</span>
        </div>
        <nav aria-label="Tank options">
          <button
            aria-label={muted ? 'Enable sound' : 'Mute sound'}
            onClick={() => {
              settings.set({ muted: !muted });
              focus();
            }}
          >
            {muted ? <VolumeX /> : <Volume2 />}
          </button>
          <button
            aria-label={
              steady ? 'Enable camera motion' : 'Reduce camera motion'
            }
            aria-pressed={steady}
            onClick={() => {
              settings.set({ reducedMotion: !steady });
              focus();
            }}
          >
            <Waves />
          </button>
          <button
            aria-label="Show route map"
            aria-pressed={map}
            onClick={() => {
              setMapOpen(!mapRef.current);
              focus();
            }}
          >
            <MapIcon />
          </button>
          <button
            aria-label="Precision sight"
            aria-pressed={zoom}
            onClick={toggleZoom}
          >
            <ZoomIn />
          </button>
          <button aria-label="Return to missions" onClick={onReturn}>
            <Home />
          </button>
          <button
            aria-label="Pause mission"
            disabled={!playing}
            onClick={pause}
          >
            <Pause />
          </button>
        </nav>
      </header>
      {playing && (
        <>
          <div ref={hudRoot} className="tank-hud" aria-hidden="true">
            <div className="tank-vignette" data-hud="vignette" />
            <div className="tank-compass">
              <div className="tank-compass-window">
                <div className="tank-compass-strip" data-hud="strip">
                  {Array.from({ length: 72 }, (_, i) => (
                    <span
                      key={i}
                      className={i % 3 ? '' : 'tank-compass-major'}
                      style={{ left: i * 15 * COMPASS_SCALE }}
                    >
                      {i % 3 ? '' : COMPASS[(i / 3) % 8]}
                    </span>
                  ))}
                </div>
              </div>
              <i className="tank-compass-supply" data-hud="supply" />
              <i className="tank-compass-goal" data-hud="goal">
                <b data-hud="range" />
              </i>
              <i className="tank-compass-lubber" />
            </div>
            <div className="tank-reticle" data-hud="reticle">
              <svg viewBox="-40 -40 80 80">
                <circle className="tank-ring-track" r="31" />
                <circle
                  className="tank-ring"
                  data-hud="ring"
                  r="31"
                  pathLength="100"
                />
              </svg>
              <i />
              <i />
              <i />
              <i />
              <b />
              {Array.from({ length: THREAT_SLOTS }, (_, i) => (
                <em key={`t${i}`} className="tank-threat" data-hud="threat" />
              ))}
              {Array.from({ length: HIT_SLOTS }, (_, i) => (
                <em key={`h${i}`} className="tank-hit" data-hud="hit" />
              ))}
            </div>
          </div>
          <div
            className={`tank-objective ${hud.phase === 'advance' && hud.demolition < 60 ? 'tank-urgent' : ''}`}
          >
            <span className="tank-cue" data-hud-cue="">
              <i />
            </span>
            <span>{hud.objective}</span>
            {hud.phase === 'advance' && hud.wiring && (
              <b>{clock(hud.demolition)} to demolition</b>
            )}
            {hud.phase === 'hold' && (
              <meter min="0" max={HOLD_TIME} value={hud.hold} />
            )}
            <em>{hud.score.toLocaleString('en-US')} pts</em>
          </div>
          {banner && (
            <output
              key={banner.id}
              className={`tank-banner ${banner.alert ? 'tank-banner-alert' : ''}`}
            >
              <b>{banner.title}</b>
              {banner.detail && <span>{banner.detail}</span>}
            </output>
          )}
          <div className="tank-feed" aria-live="polite">
            {kills.map((k) => (
              <p key={k.id}>
                {k.text} <b>+{k.score}</b>
              </p>
            ))}
          </div>
          <div className="tank-status">
            <div className={hud.health < 30 ? 'tank-low' : ''}>
              <small>Armor</small>
              <b>{hud.health}%</b>
              <meter min="0" max="100" value={hud.health} />
            </div>
            <div>
              <small>
                {hud.weapon === 'cannon' ? '75 mm cannon' : 'Coaxial MG'}
              </small>
              <b>
                {hud.weapon === 'mg'
                  ? hud.heat >= 0.98
                    ? 'Overheated'
                    : 'Ready'
                  : hud.reload > 0
                    ? `Loading ${(Math.ceil(hud.reload * 10) / 10).toFixed(1)}s`
                    : 'Ready'}
              </b>
              <meter
                min="0"
                max="1"
                value={
                  hud.weapon === 'mg'
                    ? hud.heat
                    : 1 - hud.reload / CANNON_RELOAD
                }
              />
            </div>
            <div
              className={`tank-components ${hud.track || hud.turretDamage ? 'tank-damaged' : ''}`}
            >
              <span>{hud.track ? 'Track damaged' : 'Tracks ready'}</span>
              <span>
                {hud.turretDamage ? 'Turret damaged' : 'Turret ready'}
              </span>
              {hud.repair > 0 && (
                <b>Repairing · {Math.ceil(REPAIR_TIME - hud.repair)}s</b>
              )}
            </div>
          </div>
          <div className="tank-actions">
            <button onClick={swap}>
              Switch to {hud.weapon === 'cannon' ? 'MG' : 'cannon'}{' '}
              {!touch && '· Q'}
            </button>
            <button
              disabled={!hud.track && !hud.turretDamage}
              aria-pressed={repairing}
              onClick={() => {
                repairRef.current = !repairRef.current;
                setRepairing(repairRef.current);
                focus();
              }}
            >
              <Wrench size={16} />
              {repairing ? 'Cancel repair' : 'Repair'} {!touch && '· hold R'}
            </button>
          </div>
          {!touch && (
            <div className="tank-key-help">
              WASD drive · Mouse / arrows aim · Click / Space fire · Q weapon ·
              Z / right-click sight · C center turret · M map
            </div>
          )}
          {touch && (
            <div className="tank-touch">
              <button
                className="tank-drive"
                aria-label="Drag pad to drive and steer"
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={(e) => begin('move', e)}
              >
                <Move />
                <i
                  style={{
                    transform: `translate(${sticks.move.x}px,${sticks.move.y}px)`,
                  }}
                />
                <span>Drive</span>
              </button>
              <button
                className="tank-aim"
                aria-label="Drag pad to rotate turret and aim"
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={(e) => begin('turn', e)}
              >
                <Crosshair />
                <i
                  style={{
                    transform: `translate(${sticks.aim.x}px,${sticks.aim.y}px)`,
                  }}
                />
                <span>Aim</span>
              </button>
              <button
                className="tank-fire"
                aria-label="Hold to fire tank weapon"
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={(e) => begin('fire', e)}
              >
                <Crosshair />
                <b>
                  {hud.weapon === 'cannon' && hud.reload > 0
                    ? 'Loading'
                    : hud.weapon === 'mg' && hud.heat >= 0.98
                      ? 'Cooling'
                      : 'Fire'}
                </b>
              </button>
            </div>
          )}
          {map && (
            <aside className="tank-map">
              {routeMap}
              <button onClick={() => setMapOpen(false)}>Close map</button>
            </aside>
          )}
        </>
      )}
      {(!playing || error) && (
        <div className="tank-overlay">
          <section
            className="tank-brief"
            aria-label="Breakout mission briefing"
          >
            <div className="tank-orders">
              <p className="tank-chapter">
                {campaign && hud.status === 'won'
                  ? 'Campaign complete'
                  : 'Normandy · Inland advance'}
              </p>
              <h1>
                {error
                  ? 'Battlefield unavailable'
                  : hud.status === 'won'
                    ? 'The road is open'
                    : hud.status === 'lost'
                      ? 'Breakout halted'
                      : hud.status === 'paused'
                        ? 'Holding position'
                        : 'Breakout'}
              </h1>
              <p>
                {error ||
                  (hud.status === 'won'
                    ? 'The bridge is secure. Allied infantry are crossing, and the landing force can move inland.'
                    : hud.status === 'lost'
                      ? hud.reason
                      : hud.status === 'paused'
                        ? 'Your crew is standing by.'
                        : 'The cliff guns are silent. Take your Sherman through the village, destroy the demolition post, then hold the bridge for the infantry.')}
              </p>
              {hud.status === 'ready' && (
                <>
                  <ul>
                    <li>
                      <b>Choose your route.</b> The high street is direct. The
                      orchard lane offers cover and repair supplies.
                    </li>
                    <li>
                      <b>Watch for ambushes.</b> Rocket crews raise their
                      weapons before firing. Keep your frontal armor toward
                      enemy guns.
                    </li>
                    <li>
                      <b>Make your own opening.</b> Crush fences and low walls.
                      Use the cannon against buildings and armor; the MG against
                      exposed troops.
                    </li>
                  </ul>
                  <p className="tank-instructions">
                    {touch
                      ? 'Left pad drives and steers. Right pad or a swipe aims. Hold Fire to shoot. Stop before repairing.'
                      : 'WASD drives and steers. Mouse or arrows aim the turret. Click / Space fires. Q switches weapons; hold R to repair while stopped.'}
                  </p>
                </>
              )}
              {finished && summary && (
                <div className="tank-debrief">
                  {summary.medal && (
                    <p className="tank-medal">
                      <Medal />
                      <span>
                        <small>Awarded</small>
                        {summary.medal}
                      </span>
                    </p>
                  )}
                  <dl>
                    <div>
                      <dt>Score</dt>
                      <dd>{summary.score.toLocaleString('en-US')}</dd>
                    </div>
                    <div>
                      <dt>Time</dt>
                      <dd>{clock(summary.time)}</dd>
                    </div>
                    <div>
                      <dt>Positions destroyed</dt>
                      <dd>{summary.kills}</dd>
                    </div>
                    <div>
                      <dt>Gunnery</dt>
                      <dd>{Math.round(summary.accuracy * 100)}%</dd>
                    </div>
                    <div>
                      <dt>Armor left</dt>
                      <dd>{summary.health}%</dd>
                    </div>
                    <div>
                      <dt>Hits taken</dt>
                      <dd>{summary.hitsTaken}</dd>
                    </div>
                    <div>
                      <dt>Houses levelled</dt>
                      <dd>{summary.buildings}</dd>
                    </div>
                    <div>
                      <dt>Flattened</dt>
                      <dd>{summary.crushed}</dd>
                    </div>
                  </dl>
                </div>
              )}
              {touch && hud.status === 'paused' && (
                <div>
                  <TouchResponsePicker />
                </div>
              )}
              <div className="tank-brief-actions">
                {!error && (
                  <button
                    className="tank-primary"
                    disabled={!loaded}
                    onClick={() => start(finished)}
                  >
                    {hud.status === 'paused' ? (
                      <Play />
                    ) : finished ? (
                      <RotateCcw />
                    ) : (
                      <Crosshair />
                    )}
                    {!loaded
                      ? 'Preparing the Sherman…'
                      : hud.status === 'paused'
                        ? 'Resume mission'
                        : finished
                          ? 'Try again'
                          : 'Begin breakout'}
                  </button>
                )}
                <button onClick={onReturn}>Back to missions</button>
              </div>
            </div>
            {hud.status === 'ready' && (
              <div className="tank-brief-map">
                {routeMap}
                <p>Two roads. One bridge.</p>
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
