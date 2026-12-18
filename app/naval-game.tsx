'use client';
import { TouchHold } from '@/lib/touch-input';
import { useCampaignWin } from './campaign-save';
import { MissionMenu } from './mission-menu';
import type { Mission } from '@/lib/campaign';
import { TouchControls, useTouchLayout } from './touch-controls';
import './naval.css';
import { TouchDrag, type TouchAxis } from '@/lib/touch-input';
import { mouseAimDelta, mouseWheelRange } from '../lib/naval/mouse-aim';
import { useEffect, useRef, useState } from 'react';
import {
  Anchor,
  Home,
  Crosshair,
  ScanEye,
  Volume2,
  VolumeX,
  Pause,
  Play,
  RotateCcw,
  MoveHorizontal,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  Waves,
  Maximize,
  Shield,
  ArrowUpRight,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import {
  createBattle,
  setAim,
  fire,
  step,
  rangeToElevation,
  type Battle,
} from '@/lib/naval/simulation';
import { NavalAudio } from '@/lib/naval/audio';
import { registerNavalTools } from '@/lib/naval/webmcp';
import { TouchResponsePicker } from './touch-response';
import { settings, useSettings, touchGain } from '@/lib/settings';
import { shallowEqual } from '@/lib/hud-utils';
import { flushSync } from 'react-dom';
import type { NavalScene } from '@/lib/naval/scene';

const bearing = (x: number, z: number) => (Math.atan2(x, -z) * 180) / Math.PI;
const number = (n: number) => Math.round(n).toLocaleString('en-US');
const time = (n: number) =>
  `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(Math.floor(n % 60)).padStart(2, '0')}`;
/** Restarts a one-shot CSS animation class on an element. */
function pulse(element: HTMLElement | null, name: string) {
  if (!element) return;
  element.classList.remove(name);
  void element.offsetWidth;
  element.classList.add(name);
}

export default function NavalGame({
  onContinue,
  onSelect,
  campaign,
}: {
  onContinue: () => void;
  onSelect: (mission: Mission, campaign: boolean) => void;
  campaign: boolean;
}) {
  const host = useRef<HTMLDivElement>(null),
    root = useRef<HTMLElement>(null);
  const battle = useRef<Battle>(createBattle()),
    scene = useRef<NavalScene | null>(null),
    audio = useRef<NavalAudio | null>(null);
  const keys = useRef(new Set<string>()),
    reduced = useRef(false),
    optic = useRef(false),
    targetIndex = useRef(1);
  const [scoped, setScoped] = useState(false);
  const [hud, setHud] = useState<Battle>(createBattle);
  const [loaded, setLoaded] = useState(false),
    [error, setError] = useState('');
  const { muted, reducedMotion: steady } = useSettings(),
    sound = !muted;
  const singleStage = !campaign;
  const [selected, setSelected] = useState(1);
  const [resultsReady, setResultsReady] = useState(false);
  const resultsReadyRef = useRef(false);
  const prepareScene = useRef<(() => NavalScene) | null>(null);
  const wakeRef = useRef<() => void>(() => {});
  const redrawRef = useRef<() => void>(() => {});
  const lastHudDigest = useRef<Record<string, unknown> | null>(null);
  const reticleElement = useRef<HTMLDivElement>(null);
  const damageFlash = useRef<HTMLDivElement>(null);
  const incoming = useRef<HTMLOutputElement>(null);
  const spotter = useRef({ until: 0, text: '' });
  const mousePoint = useRef<{ x: number; y: number } | null>(null);
  const mouseFiring = useRef(false);
  const touch = useTouchLayout();
  const touchAxis = useRef<TouchAxis>({ x: 0, y: 0 });
  const touchFiring = useRef(new TouchHold());
  const drag = useRef(new TouchDrag());
  const clearTouch = () => {
    touchAxis.current = { x: 0, y: 0 };
    touchFiring.current.clear();
    drag.current.clear();
  };
  const publish = () => {
    const b = battle.current;
    const targetShip = b.ships[targetIndex.current];
    const digest: Record<string, unknown> = {
      status: b.status,
      time: Math.floor(b.time),
      health: Math.round(b.health),
      heading: b.heading,
      range: b.range,
      reload: Math.round(b.reload * 10),
      score: Math.round(b.score),
      shots: b.shots,
      hits: b.hits,
      targetHealth: targetShip ? targetShip.health : -1,
      targetX: targetShip ? Math.round(targetShip.x) : 0,
      targetZ: targetShip ? Math.round(targetShip.z) : 0,
    };
    if (lastHudDigest.current && shallowEqual(lastHudDigest.current, digest)) {
      return;
    }
    lastHudDigest.current = digest;
    setHud({
      ...b,
      ships: b.ships.map((s) => ({ ...s })),
    });
  };
  const cycle = () => {
    const b = battle.current;
    for (let i = 1; i <= b.ships.length; i++) {
      const index = (targetIndex.current + i) % b.ships.length;
      if (b.ships[index].health > 0) {
        targetIndex.current = index;
        setSelected(index);
        publish();
        break;
      }
    }
  };
  const shoot = () => {
    if (fire(battle.current)) publish();
  };
  const aim = (heading: number, range: number, immediate = false) => {
    setAim(battle.current, heading, range);
    if (immediate) publish();
  };
  const start = () => {
    // The menu is a still. Avoid allocating an entire naval battlefield
    // (including its reflection targets) when opening another mission.
    if (!scene.current) {
      if (!prepareScene.current) return;
      try {
        scene.current = prepareScene.current();
        scene.current.onResize = redrawRef.current;
      } catch {
        setError(
          'This game needs WebGL 2. Enable hardware acceleration in your browser, then reload.',
        );
        return;
      }
    }
    resultsReadyRef.current = false;
    setResultsReady(false);
    battle.current = createBattle();
    spotter.current.until = 0;
    battle.current.status = 'playing';
    optic.current = false;
    setScoped(false);
    targetIndex.current = 1;
    setSelected(1);
    scene.current?.reset();
    mousePoint.current = null;
    mouseFiring.current = false;
    clearTouch();
    keys.current.clear();
    audio.current?.setPaused(false);
    void audio.current?.start();
    publish();
    wakeRef.current();
    root.current?.focus();
  };
  const returnToMenu = () => {
    resultsReadyRef.current = false;
    setResultsReady(false);
    battle.current = createBattle();
    spotter.current.until = 0;
    if (document.pointerLockElement === host.current)
      document.exitPointerLock();
    keys.current.clear();
    mouseFiring.current = false;
    mousePoint.current = null;
    clearTouch();
    optic.current = false;
    setScoped(false);
    targetIndex.current = 1;
    setSelected(1);
    scene.current?.reset();
    audio.current?.setPaused(true);
    publish();
    redrawRef.current();
    root.current?.focus();
  };
  const pause = () => {
    const b = battle.current;
    if (b.status === 'playing') b.status = 'paused';
    else if (b.status === 'paused') b.status = 'playing';
    if (b.status === 'paused' && document.pointerLockElement === host.current)
      document.exitPointerLock();
    audio.current?.setPaused(b.status === 'paused');
    mousePoint.current = null;
    mouseFiring.current = false;
    clearTouch();
    keys.current.clear();
    publish();
    if (b.status === 'playing') wakeRef.current();
    else redrawRef.current();
    root.current?.focus();
  };
  useEffect(() => {
    let cancelled = false,
      frame = 0,
      last = 0,
      accumulator = 0,
      lastHud = 0,
      victoryTime = 0;
    audio.current = new NavalAudio();
    audio.current.setEnabled(!settings.get().muted);

    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const b = battle.current;
      if (e.code === 'Escape') {
        e.preventDefault();
        pause();
        return;
      }
      if (
        el.closest(
          'input,[role="slider"],textarea,select,[contenteditable="true"]',
        )
      )
        return;
      if (el.closest('button') && ['Space', 'Enter', 'Tab'].includes(e.code))
        return;
      if (e.shiftKey && e.code === 'Tab') return;
      if (b.status !== 'playing') return;
      if (e.code === 'KeyZ' && !e.repeat) {
        optic.current = !optic.current;
        setScoped(optic.current);
        e.preventDefault();
        return;
      }
      if (
        [
          'KeyA',
          'KeyD',
          'KeyW',
          'KeyS',
          'ArrowLeft',
          'ArrowRight',
          'ArrowUp',
          'ArrowDown',
          'Space',
          'Tab',
        ].includes(e.code)
      ) {
        e.preventDefault();
        keys.current.add(e.code);
        if (e.code === 'Tab' && !e.repeat) cycle();
      }
    };
    const keyUp = (e: KeyboardEvent) => keys.current.delete(e.code);
    const blur = () => {
      keys.current.clear();
      mousePoint.current = null;
      mouseFiring.current = false;
      clearTouch();
      if (battle.current.status === 'playing') {
        battle.current.status = 'paused';
        audio.current?.setPaused(true);
        publish();
      }
    };
    const visibility = () => {
      if (document.hidden) blur();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', keyUp);
    window.addEventListener('blur', blur);
    window.addEventListener('orientationchange', blur);
    const releaseMouse = () => {
      mouseFiring.current = false;
    };
    const lockedMove = (event: MouseEvent) => {
      if (
        document.pointerLockElement !== host.current ||
        battle.current.status !== 'playing'
      )
        return;
      const delta = mouseAimDelta(
        event.movementX,
        event.movementY,
        optic.current,
        event.shiftKey || (event.buttons & 2) !== 0,
        battle.current.range,
      );
      aim(
        battle.current.heading + delta.heading,
        battle.current.range + delta.range,
      );
    };
    let ownedPointer = false;
    const lockChanged = () => {
      const locked = document.pointerLockElement === host.current;
      if (ownedPointer && !locked) blur();
      ownedPointer = locked;
      mousePoint.current = null;
    };
    document.addEventListener('mousemove', lockedMove);
    document.addEventListener('pointerlockchange', lockChanged);
    window.addEventListener('pointerup', releaseMouse);
    window.addEventListener('pointercancel', releaseMouse);
    const wheelHost = host.current;
    const wheel = (event: WheelEvent) => {
      if (battle.current.status !== 'playing') return;
      event.preventDefault();
      aim(
        battle.current.heading,
        battle.current.range +
          mouseWheelRange(
            event.deltaY,
            event.deltaMode,
            event.shiftKey || optic.current,
          ),
      );
    };
    wheelHost?.addEventListener('wheel', wheel, { passive: false });
    document.addEventListener('visibilitychange', visibility);
    import('@/lib/naval/scene')
      .then(({ NavalScene }) => {
        if (cancelled || !host.current) return;
        const container = host.current;
        prepareScene.current = () =>
          new NavalScene(container, (message) => {
            blur();
            setError(message);
          });
        const redraw = () => {
          if (
            cancelled ||
            !scene.current ||
            frame ||
            battle.current.status === 'ready'
          )
            return;
          scene.current.render(
            battle.current,
            0,
            reduced.current,
            optic.current,
          );
        };
        const animate = (now: number) => {
          if (cancelled) return;
          const dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
          last = now;
          const b = battle.current;
          if (b.status === 'playing') {
            const held = (...names: string[]) =>
              names.some((n) => keys.current.has(n));
            const turn =
              (held('KeyD', 'ArrowRight') ? 1 : 0) -
              (held('KeyA', 'ArrowLeft') ? 1 : 0);
            const range =
              (held('KeyW', 'ArrowUp') ? 1 : 0) -
              (held('KeyS', 'ArrowDown') ? 1 : 0);
            setAim(b, b.heading + turn * 18 * dt, b.range + range * 230 * dt);
            const thumb = mouseAimDelta(
              touchAxis.current.x * 600 * dt,
              touchAxis.current.y * 220 * dt,
              optic.current,
              false,
              b.range,
            );
            setAim(b, b.heading + thumb.heading, b.range + thumb.range);
            if (
              touchFiring.current.sample() ||
              held('Space') ||
              mouseFiring.current
            )
              fire(b);
            const before = b.status;
            accumulator += dt;
            while (accumulator >= 1 / 60) {
              const events = step(b, 1 / 60);
              accumulator -= 1 / 60;
              for (const event of events) {
                scene.current?.event(event, b);
                if (event.type === 'fired') audio.current?.play('fire');
                if (event.type === 'hit' || event.type === 'enemy-fired') {
                  const ship = b.ships.find((s) => s.id === event.shipId);
                  if (ship)
                    audio.current?.play(
                      event.type === 'hit' ? 'impact' : 'fire',
                      {
                        pan: Math.sin(
                          Math.atan2(ship.x, -ship.z) -
                            (b.heading * Math.PI) / 180,
                        ),
                        distance: Math.min(
                          1,
                          Math.hypot(ship.x, ship.z) / 1600,
                        ),
                      },
                    );
                }
                if (event.type === 'miss')
                  audio.current?.play('splash', {
                    pan: Math.sin(
                      Math.atan2(event.x, -event.z) -
                        (b.heading * Math.PI) / 180,
                    ),
                    distance: Math.min(1, Math.hypot(event.x, event.z) / 1600),
                  });
                if (event.type === 'damaged') {
                  audio.current?.play('damage');
                  pulse(damageFlash.current, 'hit');
                }
                // Reticle confirms a strike; the edge banner names who is shooting back.
                if (event.type === 'hit')
                  pulse(reticleElement.current, 'struck');
                if (event.type === 'sunk')
                  pulse(reticleElement.current, 'sunk');
                if (event.type === 'message')
                  spotter.current = { text: event.message, until: b.time + 2 };
                if (
                  event.type === 'sunk' &&
                  b.ships[targetIndex.current]?.id === event.shipId
                )
                  cycle();
              }
            }
            // Use the same clock as the shells. Pauses and dropped frames freeze both.
            if (incoming.current) {
              const shell = b.shells.find((s) => s.enemy);
              const threat = b.ships.find(
                (s) => s.health > 0 && s.nextFire <= 4,
              );
              const sprint = b.ships.find(
                (s) => s.health > 0 && (s.evasiveUntil ?? 0) > b.time,
              );
              const text = shell
                ? `Incoming · ${b.ships.find((s) => s.id === shell.targetShipId)?.name}`
                : threat
                  ? `${threat.name} ranging · Hit to interrupt`
                  : spotter.current.until > b.time
                    ? spotter.current.text
                    : sprint
                      ? 'Corsair accelerating · Lead right'
                      : '';
              if (incoming.current.textContent !== text)
                incoming.current.textContent = text;
              incoming.current.classList.toggle('show', !!text);
              incoming.current.style.setProperty(
                '--remaining',
                String(
                  shell
                    ? 1 - shell.age / shell.duration
                    : threat
                      ? threat.nextFire / 4
                      : 0,
                ),
              );
            }
            if (b.status !== before) publish();
          } else accumulator = 0;
          if (
            b.status !== 'playing' &&
            document.pointerLockElement === host.current
          )
            document.exitPointerLock();
          scene.current?.render(
            b,
            dt,
            reduced.current,
            optic.current && b.status !== 'ready',
          );
          if (b.status === 'playing' && now - lastHud > 60) {
            lastHud = now;
            publish();
          }
          if (b.status === 'won') {
            if (!resultsReadyRef.current && victoryTime < 9) {
              victoryTime += dt;
              if (victoryTime >= 9) {
                resultsReadyRef.current = true;
                setResultsReady(true);
              }
            }
          } else victoryTime = 0;
          if (reticleElement.current) {
            const a = (b.heading * Math.PI) / 180;
            const point = scene.current!.project(
              Math.sin(a) * b.range,
              4,
              -Math.cos(a) * b.range,
            );
            if (point.visible) {
              reticleElement.current.style.transform = `translate3d(${point.x}px, ${point.y}px, 0) translate(-50%, -50%)`;
            }
            reticleElement.current.style.visibility = point.visible
              ? 'visible'
              : 'hidden';
          }
          const shouldAnimate =
            b.status === 'playing' ||
            (b.status === 'won' && !resultsReadyRef.current);
          if (shouldAnimate) frame = requestAnimationFrame(animate);
          else {
            frame = 0;
            last = 0;
          }
        };
        const wake = () => {
          if (cancelled || frame) return;
          last = 0;
          frame = requestAnimationFrame(animate);
        };
        wakeRef.current = wake;
        redrawRef.current = redraw;
        setLoaded(true);
      })
      .catch(() =>
        setError('The 3D engine could not load. Reload the game to try again.'),
      );
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      wakeRef.current = () => {};
      redrawRef.current = () => {};
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', keyUp);
      window.removeEventListener('blur', blur);
      window.removeEventListener('orientationchange', blur);
      document.removeEventListener('mousemove', lockedMove);
      document.removeEventListener('pointerlockchange', lockChanged);
      if (document.pointerLockElement === wheelHost) document.exitPointerLock();
      window.removeEventListener('pointerup', releaseMouse);
      window.removeEventListener('pointercancel', releaseMouse);
      wheelHost?.removeEventListener('wheel', wheel);
      document.removeEventListener('visibilitychange', visibility);
      prepareScene.current = null;
      scene.current?.dispose();
      scene.current = null;
      audio.current?.dispose();
    };
    // The simulation is deliberately held in refs; the loop must survive HUD updates.
  }, []);
  useEffect(() => {
    audio.current?.setEnabled(sound);
  }, [sound]);
  useEffect(() => {
    reduced.current = steady;
    redrawRef.current();
  }, [steady]);
  useEffect(() => {
    if (!loaded || error) return;
    return registerNavalTools({
      read: () => battle.current,
      start: () => flushSync(start),
      aim: (heading, range) => flushSync(() => aim(heading, range, true)),
      fire: () => flushSync(shoot),
    });
    // Actions read stable simulation refs; registration follows engine readiness.
  }, [loaded, error]);
  useCampaignWin('naval', campaign, hud.status);
  const playing = hud.status === 'playing',
    ready = hud.status === 'ready',
    paused = hud.status === 'paused',
    finished = hud.status === 'won' || hud.status === 'lost';
  const target = hud.ships[selected];
  return (
    <main
      ref={root}
      tabIndex={-1}
      className={`naval-game ${ready ? 'briefing-state' : ''} ${touch ? 'touch-layout' : ''}`}
    >
      <div
        ref={host}
        className={`scene ${playing ? 'single-aim-cursor' : ''}`}
        aria-label="3D naval battlefield"
        onContextMenu={(e) => e.preventDefault()}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse')
            mousePoint.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerLeave={() => {
          mousePoint.current = null;
        }}
        onPointerDown={(e) => {
          if (!playing || e.button !== 0) return;
          root.current?.focus();
          if (e.pointerType === 'mouse') {
            if (document.pointerLockElement !== e.currentTarget) {
              void e.currentTarget.requestPointerLock?.()?.catch(() => {
                /* Keep relative aiming when capture is unavailable. */
              });
            }
            mousePoint.current = { x: e.clientX, y: e.clientY };
            mouseFiring.current = true;
            shoot();
            return;
          }
          if (drag.current.begin(e.pointerId, e.clientX, e.clientY))
            e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (document.pointerLockElement === e.currentTarget) return;
          if (e.pointerType === 'mouse') {
            const previous = mousePoint.current;
            mousePoint.current = { x: e.clientX, y: e.clientY };
            if (playing && previous) {
              const delta = mouseAimDelta(
                e.clientX - previous.x,
                e.clientY - previous.y,
                optic.current,
                e.shiftKey || (e.buttons & 2) !== 0,
                battle.current.range,
              );
              aim(
                battle.current.heading + delta.heading,
                battle.current.range + delta.range,
              );
            }
            return;
          }
          if (!playing) return;
          const delta = drag.current.move(e.pointerId, e.clientX, e.clientY);
          if (!delta) return;
          const change = mouseAimDelta(
            delta.x * 2 * touchGain(),
            delta.y * touchGain(),
            optic.current,
            false,
            battle.current.range,
          );
          aim(
            battle.current.heading + change.heading,
            battle.current.range + change.range,
          );
        }}
        onPointerUp={(e) => {
          if (e.pointerType === 'mouse') mouseFiring.current = false;
          drag.current.end(e.pointerId);
        }}
        onPointerCancel={(e) => {
          if (e.pointerType === 'mouse') mouseFiring.current = false;
          drag.current.end(e.pointerId);
        }}
        onLostPointerCapture={(e) => {
          drag.current.end(e.pointerId);
        }}
      />
      <div className="vignette" />
      {scoped && !ready && <div className="optic-overlay" aria-hidden="true" />}
      <header className="topbar">
        <div className="brand">
          <Anchor size={22} />
          <span>{ready ? 'Battle Stations' : 'BEACH HEAD'}</span>
          {!ready && <span className="edition">Battle Stations</span>}
        </div>
        <div className="top-actions">
          {ready && touch && <TouchResponsePicker />}
          {!ready && <span className="mission-time">{time(hud.time)}</span>}
          {hud.status === 'won' && !resultsReady && (
            <Button
              variant="ghost"
              className="optic-button view-results-control"
              onClick={() => {
                resultsReadyRef.current = true;
                setResultsReady(true);
              }}
            >
              View results
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="icon-control"
            aria-label={sound ? 'Mute sound' : 'Enable sound'}
            onClick={() => {
              settings.set({ muted: sound });
              if (!sound) void audio.current?.start();
            }}
          >
            {sound ? <Volume2 /> : <VolumeX />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="icon-control motion-control"
            aria-label={
              steady ? 'Enable camera motion' : 'Reduce camera motion'
            }
            aria-pressed={steady}
            onClick={() => settings.set({ reducedMotion: !steady })}
          >
            <Waves />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="icon-control fullscreen-control"
            aria-label="Toggle fullscreen"
            onClick={() => {
              if (document.fullscreenElement)
                void document.exitFullscreen().catch(() => {});
              else void root.current?.requestFullscreen?.().catch(() => {});
            }}
          >
            <Maximize />
          </Button>
          {!ready && (
            <Button
              variant="ghost"
              className="optic-button"
              aria-label="Return to main menu"
              title="Return to main menu"
              onClick={returnToMenu}
            >
              <Home />
              <span>Main menu</span>
            </Button>
          )}
          {!ready && (
            <Button
              variant="ghost"
              className="optic-button"
              aria-label={scoped ? 'Return to deck view' : 'Use gunnery optic'}
              aria-pressed={scoped}
              disabled={!playing && hud.status !== 'won'}
              onClick={() => {
                optic.current = !optic.current;
                setScoped(optic.current);
                root.current?.focus();
              }}
            >
              <ScanEye />
              <span>{scoped ? 'Deck view' : '2× optic'}</span>
            </Button>
          )}
          {!ready && !finished && (
            <Button
              variant="ghost"
              size="icon"
              className="icon-control"
              aria-label={paused ? 'Resume battle' : 'Pause battle'}
              disabled={finished}
              onClick={pause}
            >
              {paused ? <Play /> : <Pause />}
            </Button>
          )}
        </div>
      </header>
      {playing && (
        <div ref={reticleElement} className="aim-reticle" aria-hidden="true">
          <span />
          <i />
          <em />
        </div>
      )}
      <div ref={damageFlash} className="naval-damage" aria-hidden="true" />
      {playing && <output ref={incoming} className="naval-incoming" />}
      {ready && !error && (
        <MissionMenu
          loaded={loaded}
          touch={touch}
          select={(mission, campaign) => {
            onSelect(mission, campaign);
            if (mission === 'naval') start();
          }}
        />
      )}
      {(paused || (finished && (hud.status === 'lost' || resultsReady))) &&
        !error && (
          <div className="overlay">
            <section className="result-panel">
              <Anchor size={30} />
              <p className="operation">
                {paused
                  ? 'All stations holding'
                  : hud.status === 'won'
                    ? 'Blockade broken'
                    : 'Ship lost'}
              </p>
              <h2>
                {paused
                  ? 'Stand by.'
                  : hud.status === 'won'
                    ? 'The way is clear.'
                    : 'We fought to the last.'}
              </h2>
              <p>
                {paused
                  ? touch
                    ? 'Drag the aim pad gently for fine adjustments. Hold Fire guns to shoot as each salvo reloads. Use the optic for a closer view.'
                    : 'Lead Corsair when she accelerates. A hit while a ship is ranging you cancels its salvo.'
                  : hud.status === 'won'
                    ? singleStage
                      ? 'Enemy ships neutralized. Naval mission complete. Choose another battle from the main menu.'
                      : 'The fleet has opened the approach to shore. Take the flak gun and defend the battery against three air raids.'
                    : 'The blockade held. Adjust your range, lead your targets, and try again.'}
              </p>
              {!paused && (
                <div className="result-stats">
                  <div>
                    <b>{number(hud.score)}</b>
                    <span>Score</span>
                  </div>
                  <div>
                    <b>
                      {hud.shots ? Math.round((hud.hits / hud.shots) * 100) : 0}
                      %
                    </b>
                    <span>Accuracy</span>
                  </div>
                  <div>
                    <b>{time(hud.time)}</b>
                    <span>Time</span>
                  </div>
                </div>
              )}
              {touch && hud.status === 'paused' && (
                <div>
                  <TouchResponsePicker />
                </div>
              )}
              <Button
                className="start-button"
                onClick={
                  paused
                    ? pause
                    : hud.status === 'won'
                      ? singleStage
                        ? returnToMenu
                        : onContinue
                      : start
                }
              >
                {paused ? (
                  <Play />
                ) : hud.status === 'won' ? (
                  <ArrowUpRight />
                ) : (
                  <RotateCcw />
                )}
                {paused
                  ? 'Resume battle'
                  : hud.status === 'won'
                    ? singleStage
                      ? 'Choose another mission'
                      : 'Stage 2 — Hold the skies'
                    : 'Sail again'}
              </Button>
              <Button variant="ghost" onClick={returnToMenu}>
                <Home />
                Return to main menu
              </Button>
            </section>
          </div>
        )}
      {error && (
        <div className="overlay">
          <section className="result-panel">
            <h2>Unable to launch</h2>
            <p>{error}</p>
            <Button
              className="start-button"
              onClick={() => window.location.reload()}
            >
              Reload game
            </Button>
          </section>
        </div>
      )}
      {touch && playing && (
        <TouchControls
          onAim={(axis) => {
            touchAxis.current = axis;
          }}
          onFire={(value) => {
            touchFiring.current.set(value);
          }}
          fireLabel={hud.reload > 0 ? 'Reloading' : 'Fire guns'}
          fireDetail={
            hud.reload > 0 ? `${hud.reload.toFixed(1)} s` : 'Hold to fire'
          }
        >
          <div className="touch-nav-status">
            <span>
              Hull <b>{Math.round(hud.health)}%</b>
            </span>
            <span>
              Guns{' '}
              <b>
                {number(hud.range)} m · {((hud.heading + 360) % 360).toFixed(1)}
                °
              </b>
            </span>
          </div>
          <button
            className="touch-target"
            onClick={cycle}
            aria-label="Cycle tracked target"
          >
            <span>
              <b>{target?.health > 0 ? target.name : 'Next target'}</b>
              <small>
                {target?.health > 0
                  ? `${number(Math.hypot(target.x, target.z))} m · ${Math.round((bearing(target.x, target.z) + 360) % 360)}°`
                  : 'Tap to switch'}
              </small>
            </span>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </TouchControls>
      )}
      <footer className={`instruments ${ready ? 'preview-instruments' : ''}`}>
        <section className="hull-instrument">
          <div className="instrument-label">
            <Shield size={14} />
            Hull integrity
          </div>
          <div className="hull-value">
            {Math.round(hud.health)}
            <small>%</small>
          </div>
          <div className={`hull-bar ${hud.health < 30 ? 'critical' : ''}`}>
            <i style={{ width: `${hud.health}%` }} />
          </div>
          <p>
            {hud.health > 65
              ? 'Ship operational'
              : hud.health > 30
                ? 'Damage sustained'
                : 'Critical damage'}
          </p>
        </section>
        <section className="target-instrument">
          <div className="instrument-label">Tracked target</div>
          <Button
            variant="ghost"
            className="target-cycle"
            onClick={cycle}
            disabled={!playing}
          >
            <span>
              {target?.health > 0 ? target.name : 'Target neutralized'}
            </span>
            <ChevronRight size={16} />
          </Button>
          <p>
            {target?.health > 0
              ? `${number(Math.hypot(target.x, target.z))} m / ${String(Math.round((bearing(target.x, target.z) + 360) % 360)).padStart(3, '0')}°`
              : 'Select another target'}
          </p>
          <span className="tiny-hint">Tab to cycle</span>
        </section>
        <section className="range-instrument">
          <div className="range-heading">
            <span className="instrument-label">Gun range</span>
            <b>
              <span className="naval-compact-bearing">
                {((hud.heading + 360) % 360).toFixed(1)}° ·{' '}
              </span>
              {number(hud.range)} <small>m</small>
            </b>
          </div>
          <div className="range-controls">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Decrease range"
              disabled={!playing}
              onClick={() => aim(hud.heading, hud.range - 10, true)}
            >
              <Minus />
            </Button>
            <Slider
              aria-label="Gun range in meters"
              min={250}
              max={1600}
              step={5}
              value={[hud.range]}
              disabled={!playing}
              onValueChange={(value) =>
                aim(
                  battle.current.heading,
                  Array.isArray(value) ? value[0] : value,
                  true,
                )
              }
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label="Increase range"
              disabled={!playing}
              onClick={() => aim(hud.heading, hud.range + 10, true)}
            >
              <Plus />
            </Button>
          </div>
          <div className="range-ends">
            <span>250 m</span>
            <span>Elevation {rangeToElevation(hud.range).toFixed(1)}°</span>
            <span>1,600 m</span>
          </div>
        </section>
        <section className="bearing-instrument">
          <div className="instrument-label">Bearing</div>
          <div className="bearing-controls">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Turn guns left"
              disabled={!playing}
              onClick={() => aim(hud.heading - 0.2, hud.range, true)}
            >
              <ChevronLeft />
            </Button>
            <b>
              {((hud.heading + 360) % 360).toFixed(1).padStart(5, '0')}
              <small>°</small>
            </b>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Turn guns right"
              disabled={!playing}
              onClick={() => aim(hud.heading + 0.2, hud.range, true)}
            >
              <ChevronRight />
            </Button>
          </div>
          <p>A / D to traverse</p>
        </section>
        <section className="fire-instrument">
          <Button
            className="fire-button"
            disabled={!playing || hud.reload > 0}
            onClick={shoot}
          >
            <Crosshair size={22} />
            <span>
              {hud.status === 'won'
                ? 'Cease fire'
                : hud.reload > 0
                  ? 'Reloading'
                  : 'Fire guns'}
              <small>
                {hud.status === 'won'
                  ? 'Mission complete'
                  : hud.reload > 0
                    ? `${hud.reload.toFixed(1)} s`
                    : 'Space / click'}
              </small>
            </span>
          </Button>
          <div className="reload-track">
            <i
              style={{ width: `${Math.max(0, 1 - hud.reload / 2.2) * 100}%` }}
            />
          </div>
        </section>
      </footer>
      <div className="controls-strip">
        <span>
          <MoveHorizontal size={14} />
          Mouse: wheel for range · Shift / right: fine aim
        </span>
        <span>
          <kbd>A</kbd>
          <kbd>D</kbd> Bearing
        </span>
        <span>
          <kbd>W</kbd>
          <kbd>S</kbd> Range
        </span>
        <span>
          <kbd>Space</kbd> Fire
        </span>
        <span>
          <kbd>Esc</kbd> Pause
        </span>
        <span className="prototype">
          {campaign ? 'Campaign · 01 / 06' : 'Naval battle'}
        </span>
      </div>
    </main>
  );
}
