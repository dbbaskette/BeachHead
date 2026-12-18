'use client';
import { TouchHold } from '@/lib/touch-input';
import { useCampaignWin } from './campaign-save';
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
  Timer,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import { TouchControls, useTouchLayout } from './touch-controls';
import { TouchDrag } from '@/lib/touch-input';
import { AirControls, flightPad, flightSwipe } from '@/lib/air/input';
import { createAirBattle, startAirBattle, stepAir } from '@/lib/air/simulation';
import {
  steerToLane,
  steerRelative,
  settleFlight,
  APPROACH_SECONDS,
  MIN_ALTITUDE,
  MAX_ALTITUDE,
  BOMBS_PER_PASS,
  passSeconds,
} from '@/lib/air/flight';
import type { AirBattle, FlightMode, TargetKind } from '@/lib/air/types';
import type { AirScene, AirView } from '@/lib/air/scene';
import type { AirAudio } from '@/lib/air/audio';
import { TouchResponsePicker } from './touch-response';
import { settings, useSettings, touchGain } from '@/lib/settings';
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
type Kill = { id: number; label: string; score: number; streak: number };

const FOCUS_SPEED = 0.65;
const passes = ['Across the bay', 'Along the beach', 'Break the landing'];
function snapshot(b: AirBattle, notice = { text: '', until: 0 }) {
  const falling = b.projectiles.filter((p) => p.kind === 'bomb').length;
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
    altitude: Math.round(b.aircraft.position.y),
    vertical:
      Math.abs(b.aircraft.velocity.y) < 0.35
        ? 0
        : Math.sign(b.aircraft.velocity.y),
    health: Math.ceil(b.health),
    bombs: b.bombs,
    cycling: b.bombCooldown > 0,
    approach:
      b.phase === 'approach'
        ? Math.max(1, Math.ceil(APPROACH_SECONDS - b.phaseTime))
        : 0,
    drop:
      b.time < notice.until
        ? notice.text
        : falling
          ? `${falling} ${falling === 1 ? 'bomb' : 'bombs'} falling`
          : '',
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
  onContinue: (deniedCargo: number) => void;
  campaign?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null),
    root = useRef<HTMLElement>(null),
    fallingBomb = useRef<HTMLDivElement>(null),
    gunSight = useRef<HTMLDivElement>(null),
    bombSight = useRef<HTMLDivElement>(null);
  const checkpoint = useRef<AirBattle | null>(null);
  const [retryHealth, setRetryHealth] = useState(0);
  const battle = useRef(createAirBattle()),
    scene = useRef<AirScene | null>(null),
    audio = useRef<AirAudio | null>(null),
    controls = useRef(new AirControls()),
    drag = useRef(new TouchDrag());
  const reduced = useRef(false),
    damageFlash = useRef<HTMLDivElement>(null);
  const mouse = useRef<{ x: number; y: number } | null>(null),
    dragOrigin = useRef<{ x: number; y: number; moved: boolean } | null>(null),
    notice = useRef({ text: '', until: 0 }),
    dragOffset = useRef({ x: 0, y: 0 }),
    killId = useRef(0);
  const [view, setView] = useState<AirView>('chase'),
    [kills, setKills] = useState<Kill[]>([]);
  const [hud, setHud] = useState(() => snapshot(createAirBattle())),
    [loaded, setLoaded] = useState(false),
    [error, setError] = useState(''),
    [diagnostics, setDiagnostics] = useState('');
  const { muted, reducedMotion: steady } = useSettings();
  const touch = useTouchLayout();
  const [mode, setMode] = useState<FlightMode>('smooth');
  const [focus, setFocus] = useState(false);
  const flightSettings = useRef({ mode, focus });
  useEffect(() => {
    flightSettings.current = {
      mode: touch ? mode : 'full',
      focus: touch && focus,
    };
  }, [touch, mode, focus]);
  const touchFiring = useRef(new TouchHold());
  const wakeRef = useRef<() => void>(() => {});
  const redrawRef = useRef<() => void>(() => {});
  const lastHudRef = useRef<ReturnType<typeof snapshot> | null>(null);
  const publish = () => {
    const next = snapshot(battle.current, notice.current);
    if (lastHudRef.current && shallowEqual(lastHudRef.current, next)) return;
    lastHudRef.current = next;
    setHud(next);
  };
  const resetInput = () => {
    controls.current.reset();
    touchFiring.current.clear();
    mouse.current = null;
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
  const start = (retryPass = false) => {
    resetInput();
    notice.current = { text: '', until: 0 };
    setFocus(false);
    setKills([]);
    if (!retryPass) {
      checkpoint.current = null;
      setRetryHealth(0);
    }
    battle.current = checkpoint.current
      ? structuredClone(checkpoint.current)
      : startAirBattle();
    battle.current.bombHeld = false;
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
      hitUntil = 0,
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
            if (fallingBomb.current)
              fallingBomb.current.style.visibility = 'hidden';
            if (gunSight.current) gunSight.current.style.visibility = 'hidden';
            if (bombSight.current)
              bombSight.current.style.visibility = 'hidden';
          };
          const tick = (now: number) => {
            if (cancelled) return;
            const b = battle.current;
            const { mode, focus } = flightSettings.current;
            const frameMs = last ? now - last : 0;
            const dt =
              Math.min(frameMs / 1000, 0.1) *
              (focus && b.phase === 'attack' ? FOCUS_SPEED : 1);
            last = now;
            const before = b.status;
            if (b.status === 'playing') {
              accumulator += dt;
              while (accumulator >= 1 / 60) {
                const sample = controls.current.sample();
                const events = stepAir(b, {
                  steering:
                    sample.y !== controls.current.pad.y ||
                    sample.x !== controls.current.pad.x
                      ? 'full'
                      : mode,
                  x: sample.x + dragOffset.current.x,
                  y: sample.y + dragOffset.current.y,
                  fire: touchFiring.current.sample() || sample.fire,
                  bomb: sample.bomb,
                });
                for (const event of events) {
                  scene.current?.event(event);
                  audio.current?.event(event, b);
                  if (event.type === 'hit') hitUntil = now + 145;
                  if (event.type === 'bomb-release') {
                    notice.current = {
                      text: 'Bomb away',
                      until: b.time + 0.85,
                    };
                    publish();
                  } else if (event.type === 'impact' && event.bomb) {
                    notice.current = {
                      text: event.damaged
                        ? 'Target hit'
                        : event.water
                          ? 'Splash'
                          : 'Ground impact',
                      until: b.time + 1,
                    };
                    publish();
                  }
                  if (event.type === 'phase') {
                    if (b.phase === 'attack' && b.pass === 2) {
                      checkpoint.current = structuredClone(b);
                      setRetryHealth(Math.ceil(b.health));
                      if (b.deniedCargo)
                        notice.current = {
                          text: 'Supply boats sunk · Southern flak delayed',
                          until: b.time + 5,
                        };
                    }
                    publish();
                    // Keep the steering finger captured as the approach countdown ends.
                    if (
                      (b.phase === 'attack' && b.pass === 0) ||
                      b.phase === 'exit'
                    )
                      continue;
                    setFocus(false);
                    controls.current.pad = { x: 0, y: 0 };
                    touchFiring.current.clear();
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
            gunSight.current?.classList.toggle(
              'air-hit-confirmed',
              now < hitUntil,
            );
            const lock = showSights
              ? (scene.current?.bombTarget ?? null)
              : null;
            root.current?.classList.toggle('air-drop-ready', !!lock);
            if (lock && lock !== lockedOn) audio.current?.lock();
            lockedOn = lock;
            for (const [element, point, on] of [
              [gunSight.current, scene.current?.gun, false],
              [
                fallingBomb.current,
                b.projectiles.findLast((p) => p.kind === 'bomb')?.position,
                false,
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
              if (on)
                element.classList.toggle(
                  'label-left',
                  p.x > window.innerWidth - 114,
                );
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
    scene.current?.setView(view);
    redrawRef.current();
  }, [view, loaded]);
  useCampaignWin('air', campaign, hud.status);
  const playing = hud.status === 'playing',
    ready = hud.status === 'ready',
    paused = hud.status === 'paused',
    finished = hud.status === 'won' || hud.status === 'lost',
    attack = playing && hud.phase === 'attack';
  const bombState = hud.approach
    ? `In ${hud.approach}s`
    : hud.phase === 'turn'
      ? 'Turning'
      : hud.phase === 'exit'
        ? 'Exit'
        : hud.cycling
          ? 'Away'
          : !hud.bombs
            ? 'Empty'
            : '';
  const bombButton = {
    disabled: !attack || !!bombState,
    'aria-label': bombState
      ? `Bombs · ${bombState}`
      : `Release bomb, ${hud.bombs} remaining`,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0 || !attack || bombState) return;
      e.preventDefault();
      controls.current.bomb();
    },
    // Keyboard and assistive activations have no preceding pointer down.
    onClick: (e: React.MouseEvent) => {
      if (e.detail === 0) controls.current.bomb();
    },
  };
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!playing) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (e.pointerType === 'touch') {
      const delta = drag.current.move(e.pointerId, e.clientX, e.clientY);
      if (delta && dragOrigin.current) {
        const dx = e.clientX - dragOrigin.current.x;
        const dy = e.clientY - dragOrigin.current.y;
        const first = !dragOrigin.current.moved;
        if (first) {
          if (Math.hypot(dx, dy) < 6) return;
          dragOrigin.current.moved = true;
          if (mode !== 'smooth') settleFlight(battle.current);
        }
        if (mode === 'smooth') {
          const gain = touchGain();
          const current = flightSwipe(dx, dy, gain);
          const previous = first
            ? { x: 0, y: 0 }
            : flightSwipe(dx - delta.x, dy - delta.y, gain);
          // A vertical swipe can change height without cancelling a tapped lane.
          if ((!previous.x && current.x) || (!previous.y && current.y))
            settleFlight(
              battle.current,
              mode,
              !previous.x && !!current.x,
              !previous.y && !!current.y,
            );
          steerRelative(
            battle.current,
            current.x - previous.x,
            current.y - previous.y,
          );
          return;
        }
        if (mode === 'level') {
          steerRelative(battle.current, delta.x * touchGain() * 0.55, 0);
          return;
        }
        const reach = (Math.min(rect.width, rect.height) * 0.2) / touchGain();
        dragOffset.current = { x: dx / reach, y: -dy / reach };
      }
      return;
    }
    const prior = mouse.current;
    if (prior)
      steerRelative(
        battle.current,
        e.clientX - prior.x,
        e.clientY - prior.y,
        e.shiftKey,
      );
    mouse.current = { x: e.clientX, y: e.clientY };
  };
  const endDrag = (id: number, tap?: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current.end(id)) return;
    if (dragOrigin.current?.moved) {
      if (mode === 'full' || !tap) settleFlight(battle.current);
    } else if (tap && scene.current) {
      const rect = tap.currentTarget.getBoundingClientRect();
      const point = scene.current.pick(
        ((tap.clientX - rect.left) * 2) / rect.width - 1,
        1 - ((tap.clientY - rect.top) * 2) / rect.height,
      );
      steerToLane(battle.current, point.x);
    }
    dragOrigin.current = null;
    dragOffset.current = { x: 0, y: 0 };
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
        onPointerLeave={() => {
          mouse.current = null;
        }}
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
              dragOrigin.current = { x: e.clientX, y: e.clientY, moved: false };
              e.currentTarget.setPointerCapture(e.pointerId);
            }
          } else {
            move(e);
            controls.current.fire(`pointer-${e.pointerId}`, true);
            e.currentTarget.setPointerCapture(e.pointerId);
          }
        }}
        onPointerUp={(e) => {
          endDrag(e.pointerId, e);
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
      <div ref={fallingBomb} className="air-falling" aria-hidden="true" />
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
              Sink loaded carriers to delay southern flak. Look for twin funnels
              and a striped bow on the final pass.
            </p>
            <dl>
              <div>
                <dt>Fly</dt>
                <dd>
                  {touch
                    ? mode === 'level'
                      ? 'Steer left or right. Tap the water to set a course.'
                      : 'Slide up to climb, down to dive. Tap the water to set a course.'
                    : 'Move the mouse or use WASD / arrows to steer the plane'}
                </dd>
              </div>
              <div>
                <dt>Strafe</dt>
                <dd>
                  {touch
                    ? 'Hold Strafe to fire straight ahead through the crosshair'
                    : 'Hold left mouse or F to fire straight ahead through the crosshair'}
                </dd>
              </div>
              <div>
                <dt>Bomb</dt>
                <dd>
                  {touch
                    ? 'Tap Bomb to release. The ring previews where it will land.'
                    : 'Space or right-click to release. The ring previews the landing.'}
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
              Bombs fall with the plane’s momentum. Green DROP marks a chance to
              hit. Red rings warn of flak. Four bombs per pass.
              {touch
                ? ' Tap Focus to slow time during a pass.'
                : ' Press C for the cockpit view.'}
            </p>
            <button
              className="air-primary"
              disabled={!loaded}
              onClick={() => start()}
            >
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
          <p className={`air-objective ${hud.drop ? 'air-drop-status' : ''}`}>
            {hud.drop ||
              (hud.commandDestroyed
                ? 'Command transport destroyed — survive the exit'
                : hud.phase === 'approach'
                  ? touch && mode !== 'level'
                    ? 'Slide up to climb · down to dive'
                    : 'Approach · steer the plane to line up your pass'
                  : hud.phase === 'turn'
                    ? 'Racks reloaded · lining up the next pass'
                    : hud.phase === 'exit'
                      ? 'Pulling clear · resolving your last bombs'
                      : hud.pass === 0
                        ? 'Strafe and bomb the landing craft'
                        : hud.pass === 1
                          ? 'Silence the flak and burn the supplies'
                          : 'Sink the striped command transport')}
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
          {hud.flak && (attack || hud.phase === 'exit') && (
            <p className="air-flak-warning">
              <TriangleAlert size={15} />{' '}
              {touch ? 'Flak · evade' : 'Flak — slide clear of the red ring'}
            </p>
          )}
          {touch ? (
            <>
              <TouchControls
                key={hud.phase === 'turn' ? 'turn' : 'flight'}
                horizontal={mode === 'level'}
                mapAxis={mode === 'smooth' ? flightPad : undefined}
                aimLabel={mode === 'level' ? 'Steer' : 'Fly'}
                aimAriaLabel="Flight control pad"
                onAim={(axis) => {
                  const pad = controls.current.pad;
                  const horizontal = !!axis.x !== !!pad.x;
                  const vertical = !!axis.y !== !!pad.y;
                  if (mode === 'smooth') {
                    if (horizontal || vertical)
                      settleFlight(battle.current, mode, horizontal, vertical);
                  } else if (!!(axis.x || axis.y) !== !!(pad.x || pad.y)) {
                    settleFlight(battle.current, mode);
                  }
                  controls.current.pad = { x: axis.x, y: -axis.y };
                }}
                onFire={(held) => touchFiring.current.set(held)}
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
              {hud.phase !== 'turn' && (
                <div className="air-flight-tools">
                  <div
                    className="air-altitude"
                    aria-label={`Altitude ${hud.altitude} metres`}
                  >
                    <span>ALT</span>
                    <b>{hud.altitude} m</b>
                    {hud.vertical > 0 ? (
                      <ArrowUp size={14} />
                    ) : hud.vertical < 0 ? (
                      <ArrowDown size={14} />
                    ) : (
                      <i />
                    )}
                    <div>
                      <span
                        style={{
                          width: `${(100 * (hud.altitude - MIN_ALTITUDE)) / (MAX_ALTITUDE - MIN_ALTITUDE)}%`,
                        }}
                      />
                    </div>
                  </div>
                  {attack && (
                    <button
                      type="button"
                      aria-label="Focus · slow time"
                      aria-pressed={focus}
                      onContextMenu={(e) => e.preventDefault()}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.preventDefault();
                        setFocus((v) => !v);
                      }}
                      onClick={(e) => {
                        if (e.detail === 0) setFocus((v) => !v);
                      }}
                    >
                      <Timer size={18} />
                      <span>
                        Focus<small>{focus ? '0.65×' : 'Slow time'}</small>
                      </span>
                    </button>
                  )}
                </div>
              )}
              <button className="air-bomb-button" {...bombButton}>
                <Bomb />
                <span>
                  {bombState || 'Bomb'} {!bombState && <b>{hud.bombs}</b>}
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
                <button className="air-bomb-button" {...bombButton}>
                  <span className="air-pips" aria-hidden="true">
                    {Array.from({ length: BOMBS_PER_PASS }, (_, i) => (
                      <i key={i} className={i < hud.bombs ? 'on' : ''} />
                    ))}
                  </span>
                  <span>
                    {bombState || 'Bombs'} {!bombState && <b>{hud.bombs}</b>}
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
            {touch && hud.status === 'paused' && (
              <div className="air-controls-pickers">
                <label className="touch-response">
                  <Plane size={15} aria-hidden="true" />
                  <span>Flight</span>
                  <select
                    aria-label="Flight controls"
                    value={mode}
                    onChange={(e) => setMode(e.target.value as FlightMode)}
                  >
                    <option value="smooth">Smooth</option>
                    <option value="level">Level only</option>
                    <option value="full">Full range</option>
                  </select>
                </label>
                <TouchResponsePicker />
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
                          onContinue(battle.current.deniedCargo);
                        }
                      : () => start()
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
            {hud.status === 'lost' && retryHealth > 0 && (
              <button className="air-back" onClick={() => start(true)}>
                Retry final pass · {retryHealth}% hull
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
