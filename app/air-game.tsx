'use client';
import { useEffect, useRef, useState } from 'react';
import {
  Plane,
  Home,
  Pause,
  Play,
  Volume2,
  VolumeX,
  Bomb,
  RotateCcw,
  Waves,
  Crosshair,
  ArrowUpRight,
  Video,
  TriangleAlert,
} from 'lucide-react';
import { TouchControls, useTouchLayout } from './touch-controls';
import { TouchDrag } from '@/lib/touch-input';
import { AirControls } from '@/lib/air/input';
import { createAirBattle, startAirBattle, stepAir } from '@/lib/air/simulation';
import {
  AIM_NEAR,
  settleFlight,
  BOMBS_PER_PASS,
  passSeconds,
} from '@/lib/air/flight';
import type { AirBattle, TargetKind } from '@/lib/air/types';
import type { AirScene, AirView } from '@/lib/air/scene';
import type { AirAudio } from '@/lib/air/audio';
import { settings, useSettings } from '@/lib/settings';
import { shallowEqual } from '@/lib/hud-utils';
import './air.css';

const names: Record<TargetKind, string> = {
  craft: 'Landing craft',
  carrier: 'Vehicle carrier',
  truck: 'Truck',
  supply: 'Supply dump',
  flak: 'Flak battery',
  command: 'Command transport',
};
/** Where the sight rests when no stick, key or finger is steering it (screen NDC). */
const REST = { x: 0, y: 0.1 };
type Kill = { id: number; label: string; score: number; streak: number };

const passes = ['Across the bay', 'Along the beach', 'Break the landing'];
function snapshot(b: AirBattle) {
  return {
    status: b.status,
    phase: b.phase,
    pass: b.pass,
    // Whole percent of the pass flown; finer steps would re-render the HUD every frame.
    progress:
      b.phase === 'attack'
        ? Math.min(100, Math.round((b.phaseTime / passSeconds(b.pass)) * 100))
        : b.phase === 'approach'
          ? 0
          : 100,
    health: Math.ceil(b.health),
    bombs: b.bombs,
    cycling: b.bombCooldown > 0,
    heat: Math.round(b.heat),
    hot: b.overheated,
    flak: b.flak.length > 0,
    score: b.score,
    streak: b.time <= b.streakUntil ? b.streak : 0,
    bestStreak: b.bestStreak,
    accuracy: b.shots ? Math.round((b.hits / b.shots) * 100) : 0,
    command: (() => {
      const c = b.targets.find((t) => t.kind === 'command')!;
      return c.active ? Math.ceil((c.health / c.maxHealth) * 100) : -1;
    })(),
    destroyed: b.destroyed,
    deniedCargo: b.deniedCargo,
    outcome: b.outcome,
    commandDestroyed: b.targets.some(
      (t) => t.kind === 'command' && t.health <= 0,
    ),
  };
}
export default function AirGame({
  onReturn,
  onContinue,
  campaign = false,
}: {
  onReturn: () => void;
  onContinue: () => void;
  campaign?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null),
    root = useRef<HTMLElement>(null),
    gunSight = useRef<HTMLDivElement>(null),
    bombSight = useRef<HTMLDivElement>(null);
  const battle = useRef(createAirBattle()),
    scene = useRef<AirScene | null>(null),
    audio = useRef<AirAudio | null>(null),
    controls = useRef(new AirControls()),
    drag = useRef(new TouchDrag());
  const reduced = useRef(false),
    selected = useRef<string | null>(null),
    damageFlash = useRef<HTMLDivElement>(null);
  // One virtual sight for every input: the mouse places it, sticks and keys deflect it from rest.
  const cursor = useRef({ ...REST }),
    mouseAim = useRef(false),
    dragOrigin = useRef<{ x: number; y: number } | null>(null),
    dragOffset = useRef({ x: 0, y: 0 }),
    touchRef = useRef(false),
    killId = useRef(0);
  const [view, setView] = useState<AirView>('chase'),
    [kills, setKills] = useState<Kill[]>([]);
  const [hud, setHud] = useState(() => snapshot(createAirBattle())),
    [loaded, setLoaded] = useState(false),
    [error, setError] = useState(''),
    [diagnostics, setDiagnostics] = useState('');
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
  const resetInput = () => {
    controls.current.reset();
    selected.current = null;
    drag.current.clear();
    dragOrigin.current = null;
    dragOffset.current = { x: 0, y: 0 };
    battle.current.bombHeld = false;
    settleFlight(battle.current);
  };
  const pause = () => {
    const b = battle.current;
    if (!['playing', 'paused'].includes(b.status)) return;
    b.status = b.status === 'paused' ? 'playing' : 'paused';
    resetInput();
    audio.current?.setPaused(b.status === 'paused');
    publish();
    if (b.status === 'playing') wakeRef.current();
    else redrawRef.current();
    root.current?.focus();
  };
  const start = () => {
    resetInput();
    cursor.current = { ...REST };
    mouseAim.current = false;
    setKills([]);
    battle.current = startAirBattle();
    scene.current?.reset();
    audio.current?.reset();
    void audio.current?.start();
    publish();
    wakeRef.current();
    root.current?.focus();
  };
  const leave = () => {
    resetInput();
    audio.current?.setPaused(true);
    onReturn();
  };
  useEffect(() => {
    let cancelled = false,
      frame = 0,
      last = 0,
      hudTime = 0,
      accumulator = 0,
      bombQueued = false,
      lockedOn: string | null = null;
    const input = controls.current;
    const debug = new URLSearchParams(window.location.search).has(
      'diagnostics',
    );
    const blur = () => {
      resetInput();
      if (battle.current.status === 'playing') {
        battle.current.status = 'paused';
        audio.current?.setPaused(true);
        publish();
      }
    };
    const visibility = () => {
      if (document.hidden) blur();
    };
    const keydown = (e: KeyboardEvent) => {
      if (e.code === 'Escape' && !e.repeat) {
        e.preventDefault();
        pause();
        return;
      }
      if (battle.current.status !== 'playing') return;
      const target = e.target as HTMLElement;
      if (
        target.closest('button,input,textarea,select') &&
        (e.code === 'Space' || e.code === 'Enter')
      )
        return;
      if (
        [
          'KeyW',
          'KeyA',
          'KeyS',
          'KeyD',
          'ArrowUp',
          'ArrowDown',
          'ArrowLeft',
          'ArrowRight',
          'KeyF',
          'Space',
          'ShiftLeft',
          'ShiftRight',
        ].includes(e.code)
      ) {
        e.preventDefault();
        if (
          e.code !== 'KeyF' &&
          e.code !== 'Space' &&
          !e.code.startsWith('Shift')
        )
          mouseAim.current = false;
        controls.current.press(e.code, e.repeat);
      } else if (e.code === 'KeyC' && !e.repeat) {
        e.preventDefault();
        setView((v) => (v === 'chase' ? 'cockpit' : 'chase'));
      }
    };
    const keyup = (e: KeyboardEvent) => controls.current.release(e.code);
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    window.addEventListener('blur', blur);
    window.addEventListener('orientationchange', blur);
    document.addEventListener('visibilitychange', visibility);
    void Promise.all([import('@/lib/air/scene'), import('@/lib/air/audio')])
      .then(([graphics, sound]) => {
        if (cancelled || !host.current) return;
        try {
          scene.current = new graphics.AirScene(host.current, (message) => {
            blur();
            setError(message);
          });
          audio.current = new sound.AirAudio();
          audio.current.setMuted(settings.get().muted);
          void audio.current.preload();
          setLoaded(true);
          const redraw = () => {
            if (cancelled || !scene.current || frame) return;
            scene.current.render(battle.current, 0, reduced.current, 0);
            if (gunSight.current) gunSight.current.style.visibility = 'hidden';
            if (bombSight.current)
              bombSight.current.style.visibility = 'hidden';
          };
          const tick = (now: number) => {
            if (cancelled) return;
            const frameMs = last ? now - last : 0,
              dt = Math.min(frameMs / 1000, 0.1);
            last = now;
            const b = battle.current;
            const before = b.status;
            if (b.status === 'playing') {
              const sample = controls.current.sample();
              if (sample.bomb) bombQueued = true;
              const steering =
                Math.abs(sample.x) + Math.abs(sample.y) > 0.01 ||
                dragOrigin.current !== null;
              if (steering) mouseAim.current = false;
              if (sample.x || sample.y) selected.current = null;
              if (!mouseAim.current) {
                // Deflection, not drift: letting go brings the sight back to rest and the aircraft level.
                const ease = 1 - Math.exp(-dt * 9),
                  c = cursor.current;
                const tx = Math.max(
                    -0.92,
                    Math.min(
                      0.92,
                      REST.x + sample.x * 0.62 + dragOffset.current.x,
                    ),
                  ),
                  ty = Math.max(
                    -0.5,
                    Math.min(
                      0.62,
                      REST.y + sample.y * 0.42 + dragOffset.current.y,
                    ),
                  );
                c.x += (tx - c.x) * ease;
                c.y += (ty - c.y) * ease;
              }
              const flying = b.phase === 'approach' || b.phase === 'attack';
              // Keep the chosen boat under the sight when the player lifts a thumb
              // to press Bomb. Never carry a selection into the next pass.
              const tracked =
                selected.current && flying
                  ? b.targets.find(
                      (t) =>
                        t.id === selected.current &&
                        t.active &&
                        t.health > 0 &&
                        (b.aircraft.position.z - t.position.z) *
                          (b.pass === 1 ? -1 : 1) >=
                          AIM_NEAR,
                    )
                  : null;
              if (!tracked) selected.current = null;
              const point = tracked
                ? tracked.position
                : flying && scene.current
                  ? scene.current.pick(cursor.current.x, cursor.current.y)
                  : null;
              const aim = point
                ? { x: point.x, z: point.z, assist: touchRef.current ? 30 : 16 }
                : null;
              accumulator += dt;
              while (accumulator >= 1 / 60) {
                const events = stepAir(b, {
                  x: 0,
                  y: 0,
                  fire: sample.fire,
                  bomb: bombQueued,
                  aim,
                });
                bombQueued = false;
                for (const event of events) {
                  scene.current?.event(event);
                  audio.current?.event(event, b);
                  // Held fire and keys carry across phases; only a touch stick is re-centered.
                  if (event.type === 'phase') {
                    drag.current.clear();
                    dragOrigin.current = null;
                    dragOffset.current = { x: 0, y: 0 };
                  }
                  if (event.type === 'damage' && damageFlash.current) {
                    const flash = damageFlash.current;
                    flash.classList.remove('hit');
                    void flash.offsetWidth;
                    flash.classList.add('hit');
                  }
                  if (event.type === 'destroyed') {
                    const kill = {
                      id: ++killId.current,
                      label: names[event.kind],
                      score: event.score,
                      streak: event.streak,
                    };
                    setKills((list) => [...list.slice(-3), kill]);
                    window.setTimeout(
                      () =>
                        setKills((list) =>
                          list.filter((k) => k.id !== kill.id),
                        ),
                      2600,
                    );
                  }
                }
                accumulator -= 1 / 60;
              }
              audio.current?.update(b);
              if (b.status !== 'playing') {
                resetInput();
                audio.current?.setPaused(true);
              }
            } else accumulator = 0;
            scene.current?.render(
              b,
              b.status === 'playing' ? dt : 0,
              reduced.current,
              frameMs,
            );
            const flying = b.phase === 'approach' || b.phase === 'attack';
            const showSights = b.status === 'playing' && flying;
            const lock = showSights
              ? (scene.current?.bombTarget ?? null)
              : null;
            root.current?.classList.toggle('air-drop-ready', !!lock);
            if (lock && lock !== lockedOn) audio.current?.lock();
            lockedOn = lock;
            for (const [element, point, on] of [
              [
                gunSight.current,
                scene.current?.gun,
                b.aircraft.locked !== null,
              ],
              [bombSight.current, scene.current?.bomb, lock !== null],
            ] as const) {
              if (!element) continue;
              if (!showSights || !point) {
                element.style.visibility = 'hidden';
                continue;
              }
              const p = scene.current!.project(point);
              if (p.visible) {
                element.style.transform = `translate3d(${p.x}px, ${p.y}px, 0) translate(-50%, -50%)`;
              }
              element.classList.toggle('locked', on);
              element.style.visibility = p.visible ? 'visible' : 'hidden';
            }
            const statusChanged = b.status !== before;
            if (
              statusChanged ||
              (b.status === 'playing' && now - hudTime > 100)
            ) {
              hudTime = now;
              publish();
              if (debug)
                setDiagnostics(
                  JSON.stringify({
                    ...scene.current?.diagnostics(),
                    audioContexts: sound.AirAudio.live,
                    voices: audio.current?.count,
                    phase: b.phase,
                    pass: b.pass + 1,
                    bombsInFlight: b.projectiles.filter(
                      (p) => p.kind === 'bomb',
                    ).length,
                  }),
                );
            }
            if (b.status === 'playing') frame = requestAnimationFrame(tick);
            else {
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
          scene.current.onResize = redraw;
          redraw();
        } catch {
          setError(
            'The flight scene could not start. Check that hardware acceleration is enabled, then return to the menu.',
          );
        }
      })
      .catch(() =>
        setError(
          'The flight assets could not load. Return to the menu and try again.',
        ),
      );
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      lockedOn = null;
      wakeRef.current = () => {};
      redrawRef.current = () => {};
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', blur);
      window.removeEventListener('orientationchange', blur);
      document.removeEventListener('visibilitychange', visibility);
      input.reset();
      scene.current?.dispose();
      scene.current = null;
      audio.current?.dispose();
      audio.current = null;
    };
    // Event listeners and the frame loop use stable refs; one owner disposes each mission.
  }, []);
  useEffect(() => {
    audio.current?.setMuted(muted);
  }, [muted]);
  useEffect(() => {
    reduced.current = steady;
    redrawRef.current();
  }, [steady]);
  useEffect(() => {
    touchRef.current = touch;
  }, [touch]);
  useEffect(() => {
    scene.current?.setView(view);
    redrawRef.current();
  }, [view, loaded]);
  const playing = hud.status === 'playing',
    ready = hud.status === 'ready',
    paused = hud.status === 'paused',
    finished = hud.status === 'won' || hud.status === 'lost',
    attack = playing && hud.phase === 'attack';
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!playing) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (e.pointerType === 'touch') {
      // Any finger on the sky is a stick centered where it landed.
      if (
        drag.current.move(e.pointerId, e.clientX, e.clientY) &&
        dragOrigin.current
      ) {
        if (
          Math.hypot(
            e.clientX - dragOrigin.current.x,
            e.clientY - dragOrigin.current.y,
          ) > 6
        )
          selected.current = null;
        const reach = Math.min(rect.width, rect.height) * 0.2;
        dragOffset.current = {
          x:
            Math.max(
              -1,
              Math.min(1, (e.clientX - dragOrigin.current.x) / reach),
            ) * 0.62,
          y:
            Math.max(
              -1,
              Math.min(1, (dragOrigin.current.y - e.clientY) / reach),
            ) * 0.42,
        };
      }
      return;
    }
    selected.current = null;
    mouseAim.current = true;
    cursor.current = {
      x: Math.max(
        -1,
        Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1),
      ),
      y: Math.max(
        -1,
        Math.min(1, 1 - ((e.clientY - rect.top) / rect.height) * 2),
      ),
    };
  };
  const endDrag = (id: number) => {
    if (drag.current.end(id)) {
      if (dragOffset.current.x || dragOffset.current.y)
        selected.current ??= battle.current.aircraft.locked;
      dragOrigin.current = null;
      dragOffset.current = { x: 0, y: 0 };
    }
  };
  return (
    <main
      ref={root}
      tabIndex={-1}
      className={`air-game ${touch ? 'air-touch' : ''}`}
      aria-label="Stage 3 air assault"
    >
      <div
        ref={host}
        className="air-canvas"
        aria-label="3D aircraft attack over the landing"
      />
      <div
        className={`air-flight-surface ${playing ? 'flying' : ''}`}
        aria-hidden="true"
        onPointerMove={move}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (!playing) return;
          e.preventDefault();
          root.current?.focus();
          if (e.button === 2) {
            controls.current.bomb();
            return;
          }
          if (e.button !== 0) return;
          if (e.pointerType === 'touch') {
            if (drag.current.begin(e.pointerId, e.clientX, e.clientY)) {
              const rect = e.currentTarget.getBoundingClientRect();
              selected.current =
                scene.current?.pickTarget(
                  battle.current,
                  e.clientX - rect.left,
                  e.clientY - rect.top,
                ) ?? null;
              dragOrigin.current = { x: e.clientX, y: e.clientY };
              e.currentTarget.setPointerCapture(e.pointerId);
            }
          } else {
            move(e);
            controls.current.fire(`pointer-${e.pointerId}`, true);
            e.currentTarget.setPointerCapture(e.pointerId);
          }
        }}
        onPointerUp={(e) => {
          endDrag(e.pointerId);
          controls.current.fire(`pointer-${e.pointerId}`, false);
        }}
        onPointerCancel={(e) => {
          endDrag(e.pointerId);
          controls.current.fire(`pointer-${e.pointerId}`, false);
        }}
        onLostPointerCapture={(e) => {
          endDrag(e.pointerId);
          controls.current.fire(`pointer-${e.pointerId}`, false);
        }}
      />
      <div
        ref={damageFlash}
        className={`air-damage ${hud.health < 30 ? 'critical' : ''}`}
      />
      <header className="air-header">
        <div className="air-brand">
          <Plane size={25} />
          <span>
            BEACH HEAD <small>03 / AIR ASSAULT</small>
          </span>
        </div>
        {!ready && (
          <div className="air-pass">
            {hud.phase === 'turn'
              ? 'Turning for next pass'
              : hud.phase === 'exit'
                ? 'Exit the combat area'
                : `Pass ${hud.pass + 1} / 3`}
            <small>{passes[hud.pass]}</small>
            <i className="air-pass-track" aria-hidden="true">
              <i style={{ width: `${hud.progress}%` }} />
            </i>
          </div>
        )}
        <nav aria-label="Flight options">
          <button
            aria-label={muted ? 'Enable sound' : 'Mute sound'}
            onClick={() => settings.set({ muted: !muted })}
          >
            {muted ? <VolumeX /> : <Volume2 />}
          </button>
          <button
            aria-label="Reduce camera motion"
            aria-pressed={steady}
            onClick={() => settings.set({ reducedMotion: !steady })}
          >
            <Waves />
          </button>
          <button
            aria-label={
              view === 'chase'
                ? 'Switch to cockpit view'
                : 'Switch to chase view'
            }
            aria-pressed={view === 'cockpit'}
            title="Change view (C)"
            onClick={() => setView(view === 'chase' ? 'cockpit' : 'chase')}
          >
            <Video />
          </button>
          <button aria-label="Return to main menu" onClick={leave}>
            <Home />
          </button>
          {!ready && !finished && (
            <button
              aria-label={paused ? 'Resume flight' : 'Pause flight'}
              onClick={pause}
            >
              {paused ? <Play /> : <Pause />}
            </button>
          )}
        </nav>
      </header>
      <div ref={gunSight} className="air-gun-sight" aria-hidden="true">
        <i />
        <i />
      </div>
      <div ref={bombSight} className="air-bomb-sight" aria-hidden="true">
        <i />
        <span>DROP</span>
      </div>
      {ready && !error && (
        <section className="air-briefing" aria-label="Air assault briefing">
          <div>
            <p className="air-eyebrow">STAGE 03 / GERMAN AIR ASSAULT</p>
            <h1>
              BREAK THE
              <br />
              <em>LANDING.</em>
            </h1>
            <p>
              Switch to the German side. Fly an Fw 190–inspired fighter-bomber
              against the approaching Allied landing. Three passes, four bombs
              on each. Strafe the landing craft, silence the shore guns, sink
              the striped command transport, and bring your aircraft home.
            </p>
            <div className="air-route">
              <span>
                01 <b>Bay</b>
              </span>
              <ArrowUpRight />
              <span>
                02 <b>Beach</b>
              </span>
              <ArrowUpRight />
              <span>
                03 <b>Command</b>
              </span>
            </div>
          </div>
          <div className="air-orders">
            <svg
              viewBox="0 0 300 100"
              aria-label="Command transport: two tall funnels, a red pennant and three white deck stripes"
            >
              <path fill="#778b8c" d="M18 71 282 71 265 91 42 91Z" />
              <path fill="#bfcbc3" d="M132 35H203V70H132Z" />
              <path fill="#253e47" d="M139 44H195V52H139Z" />
              <path fill="#d9d7c2" d="M89 20H103V70H89Z M113 20H127V70H113Z" />
              <path fill="#33494d" d="M89 26H103V35H89Z M113 26H127V35H113Z" />
              <path
                stroke="#f1e6ce"
                strokeWidth="8"
                d="M48 68H78 M48 57H78 M48 46H78"
              />
              <path stroke="#b5c3bb" strokeWidth="2" d="M230 14V72" />
              <path fill="#b0573c" d="M231 14 261 21 231 28Z" />
            </svg>
            <p className="air-identify">
              Find the twin funnels and striped bow on the final pass.
            </p>
            <dl>
              <div>
                <dt>Aim</dt>
                <dd>
                  {touch
                    ? 'Tap a boat to track it, or steer with the pad or a swipe'
                    : 'Point with the mouse — guns and bombs both go where you point · arrows / WASD also aim'}
                </dd>
              </div>
              <div>
                <dt>Strafe</dt>
                <dd>
                  {touch
                    ? 'Hold Strafe to fire · release to stop'
                    : 'Hold left mouse or F'}
                </dd>
              </div>
              <div>
                <dt>Bomb</dt>
                <dd>
                  {touch
                    ? 'Tap Bomb when the ring turns green and DROP appears'
                    : 'Press Space or right-click when the green DROP cue appears'}
                </dd>
              </div>
            </dl>
            <p className="air-aid-key">
              <Crosshair size={16} /> Gun sight{' '}
              <span className="air-ring-key" /> Bomb ring{' '}
              <span className="air-ring-key air-flak-key" /> Flak burst — stay
              out
            </p>
            <p className="air-tip">
              The aircraft flies the route and leans toward your sight. Point
              away from a red flak disc to slide clear. Racks are reloaded for
              every pass, so spend all four bombs.
              {touch ? '' : ' Press C for the cockpit view.'}
            </p>
            <button className="air-primary" disabled={!loaded} onClick={start}>
              <Plane size={20} />
              {loaded ? 'Begin attack run' : 'Preparing the aircraft…'}
            </button>
            <small className="air-credit">
              Gun audio:{' '}
              <a
                href="https://opengameart.org/content/light-machine-gun"
                target="_blank"
                rel="noreferrer"
              >
                KuraiWolf
              </a>{' '}
              · CC BY 4.0 · modified
            </small>
          </div>
        </section>
      )}
      {playing && (
        <>
          <p className="air-objective">
            {hud.commandDestroyed
              ? 'Command transport destroyed — survive the exit'
              : hud.phase === 'approach'
                ? 'Approach · point at what you want to hit'
                : hud.phase === 'turn'
                  ? 'Racks reloaded · lining up the next pass'
                  : hud.phase === 'exit'
                    ? 'Pulling clear · resolving your last bombs'
                    : hud.pass === 0
                      ? 'Strafe and bomb the landing craft'
                      : hud.pass === 1
                        ? 'Silence the flak and burn the supplies'
                        : 'Sink the striped command transport'}
          </p>
          {hud.command >= 0 && !hud.commandDestroyed && (
            <div className="air-boss" aria-label="Command transport hull">
              <span>Command transport</span>
              <meter min="0" max="100" value={hud.command} />
            </div>
          )}
          <div className="air-score" aria-live="off">
            <small>SCORE</small>
            <strong>{hud.score.toLocaleString()}</strong>
            {hud.streak > 1 && <em>Streak ×{hud.streak}</em>}
          </div>
          <ul className="air-feed" aria-live="polite">
            {kills.map((k) => (
              <li key={k.id}>
                <b>+{k.score.toLocaleString()}</b> {k.label}
                {k.streak > 1 && <i>×{k.streak}</i>}
              </li>
            ))}
          </ul>
          {hud.flak && attack && (
            <p className="air-flak-warning">
              <TriangleAlert size={15} /> Flak — slide clear of the red ring
            </p>
          )}
          {touch ? (
            <>
              <TouchControls
                key={hud.phase}
                aimLabel="Aim"
                aimAriaLabel="Flight and aiming pad"
                onAim={(axis) => {
                  const { x, y } = controls.current.pad;
                  if ((x || y) && !axis.x && !axis.y)
                    selected.current = battle.current.aircraft.locked;
                  controls.current.pad = { x: axis.x, y: -axis.y };
                }}
                onFire={(held) => controls.current.fire('touch', held)}
                fireDisabled={!attack}
                fireLabel={
                  !attack ? 'Guns safe' : hud.hot ? 'Cooling' : 'Strafe'
                }
                fireDetail={attack ? 'Hold to fire' : 'Flight only'}
                hot={hud.hot}
              >
                <span>
                  Aircraft <b>{hud.health}%</b>
                </span>
                <meter
                  aria-label="Aircraft integrity"
                  min="0"
                  max="100"
                  value={hud.health}
                />
                <span>
                  Gun heat <b>{hud.heat}%</b>
                </span>
                <meter
                  className="touch-heat"
                  aria-label="Gun temperature"
                  min="0"
                  max="100"
                  value={hud.heat}
                />
              </TouchControls>
              <button
                className="air-bomb-button"
                aria-label={`Release bomb, ${hud.bombs} remaining`}
                disabled={!attack || hud.bombs === 0 || hud.cycling}
                onClick={() => controls.current.bomb()}
              >
                <Bomb />
                <span>
                  {hud.cycling ? 'Away' : 'Bomb'} <b>{hud.bombs}</b>
                </span>
              </button>
            </>
          ) : (
            <>
              <footer className="air-gauge air-gauge-left">
                <small>AIRCRAFT</small>
                <strong>
                  {hud.health}
                  <span>%</span>
                </strong>
                <meter
                  className={hud.health < 30 ? 'low' : ''}
                  aria-label="Aircraft integrity"
                  min="0"
                  max="100"
                  value={hud.health}
                />
              </footer>
              <footer className="air-gauge air-gauge-right">
                <div>
                  <small>
                    {hud.hot ? 'GUNS COOLING' : 'GUNS · HOLD LEFT MOUSE'}
                  </small>
                  <meter
                    className={hud.hot ? 'low' : ''}
                    aria-label="Gun temperature"
                    min="0"
                    max="100"
                    value={hud.heat}
                  />
                </div>
                <button
                  className="air-bomb-button"
                  aria-label={`Release bomb, ${hud.bombs} remaining`}
                  disabled={!attack || hud.bombs === 0 || hud.cycling}
                  onClick={() => controls.current.bomb()}
                >
                  <span className="air-pips" aria-hidden="true">
                    {Array.from({ length: BOMBS_PER_PASS }, (_, i) => (
                      <i key={i} className={i < hud.bombs ? 'on' : ''} />
                    ))}
                  </span>
                  <span>
                    Bombs <b>{hud.bombs}</b>
                    <small>Space / right click</small>
                  </span>
                </button>
              </footer>
            </>
          )}
        </>
      )}
      {(paused || finished || error) && (
        <div className="air-overlay">
          <section className="air-result">
            <Plane size={28} />
            <p className="air-eyebrow">
              {error
                ? 'FLIGHT INTERRUPTED'
                : paused
                  ? 'HOLDING POSITION'
                  : hud.status === 'won'
                    ? 'MISSION COMPLETE'
                    : 'MISSION ENDED'}
            </p>
            <h2>
              {paused
                ? 'Take a breath.'
                : error
                  ? 'Stand by.'
                  : hud.status === 'won'
                    ? 'The assault is disrupted.'
                    : 'Another pass awaits.'}
            </h2>
            <p>
              {error ||
                (paused
                  ? 'Flight is paused. Resume when you are ready.'
                  : hud.outcome)}
            </p>
            {hud.status === 'won' && campaign && (
              <p>
                Surviving landing craft are reaching shore. Take command of the
                German pillbox for the final stand.
              </p>
            )}
            {finished && (
              <div className="air-result-stats">
                <span>
                  <b>{hud.score.toLocaleString()}</b>Score
                </span>
                <span>
                  <b>{hud.destroyed}</b>Targets stopped
                </span>
                <span>
                  <b>{hud.accuracy}%</b>Gun accuracy
                </span>
                <span>
                  <b>×{Math.max(1, hud.bestStreak)}</b>Best streak
                </span>
              </div>
            )}
            {!error && (
              <button
                className="air-primary"
                onClick={
                  paused
                    ? pause
                    : hud.status === 'won' && campaign
                      ? () => {
                          resetInput();
                          audio.current?.setPaused(true);
                          onContinue();
                        }
                      : start
                }
              >
                {paused ? (
                  <Play />
                ) : hud.status === 'won' && campaign ? (
                  <ArrowUpRight />
                ) : (
                  <RotateCcw />
                )}
                {paused
                  ? 'Resume flight'
                  : hud.status === 'won' && campaign
                    ? 'Stage 4 — Hold the beach'
                    : 'Retry Stage 3'}
              </button>
            )}
            <button className="air-back" onClick={leave}>
              <Home size={17} />
              Return to main menu
            </button>
          </section>
        </div>
      )}
      {diagnostics && (
        <output className="air-diagnostics" aria-label="Flight diagnostics">
          {diagnostics}
        </output>
      )}
    </main>
  );
}
