'use client';
import { useCampaignWin } from './campaign-save';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Crosshair,
  Bomb,
  Map,
  Package,
  DoorOpen,
  Footprints,
  Home,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  Waves,
} from 'lucide-react';
import { useTouchLayout } from './touch-controls';
import { BunkerFinaleView } from './bunker-finale';
import { StageFourPreview } from './stage-four-preview';
import { TOUCH_LAYOUT_QUERY } from '@/lib/touch-input';
import {
  bindBunkerInterruptions,
  bunkerBlurIsInterruption,
} from '@/lib/bunker/lifecycle';
import {
  BunkerControls,
  BunkerKeyboard,
  BUNKER_KEYS,
  bindControlRelease,
  type ControlRole,
} from '@/lib/bunker/controls';
import {
  createBunker,
  equipCharges,
  plantCharge,
  nearbyChargeSite,
  finishBunker,
  roomAt,
  rooms,
  throwGrenade,
  openDoor,
  nearbyDoor,
  look,
  reloadBunker,
  shootBunker,
  stepBunker,
  type BunkerState,
} from '@/lib/bunker/simulation';
import { assetUrl } from '@/lib/asset-url';
import { PillboxAudio } from '@/lib/pillbox/audio';
import { GuardVoiceDirector } from '@/lib/bunker/guard-voices';
import { BunkerVoiceAudio } from '@/lib/bunker/voice-audio';
import { TouchResponsePicker } from './touch-response';
import { settings, useSettings, touchGain } from '@/lib/settings';
import { shallowEqual } from '@/lib/hud-utils';
import type { BunkerScene } from '@/lib/bunker/scene';

const snapshot = (b: BunkerState) => ({
  status: b.status,
  health: b.health,
  ammo: b.ammo,
  reserve: b.reserve,
  grenades: b.grenades,
  grenadeReady: b.grenadeCooldown <= 0,
  door: !!nearbyDoor(b),
  reloading: b.reload > 0,
  mission: b.mission,
  fuse: Math.ceil(b.fuse),
  charges: b.charges.filter(Boolean).length,
  weapon: b.weapon,
  chargeSite: nearbyChargeSite(b),
  planting: b.planting !== null,
  plantProgress: b.plantTime / 1.8,
  hurt: b.hurt > 0,
  x: b.x,
  z: b.z,
  room: roomAt(b.x, b.z)?.name ?? 'Bunker',
});
export default function BunkerGame({
  onReturn,
  campaign = false,
  onBreakout,
}: {
  onReturn: () => void;
  campaign?: boolean;
  onBreakout?: () => void;
}) {
  const host = useRef<HTMLDivElement>(null),
    surface = useRef<HTMLDivElement>(null),
    root = useRef<HTMLElement>(null);
  const battle = useRef(createBunker()),
    scene = useRef<BunkerScene | null>(null),
    audio = useRef<PillboxAudio | null>(null);
  const voices = useRef<BunkerVoiceAudio | null>(null);
  const voiceDirector = useRef(new GuardVoiceDirector());
  const keys = useRef(new Set<string>()),
    controls = useRef(new BunkerControls()),
    keyboard = useRef(new BunkerKeyboard()),
    locked = useRef(false),
    reduced = useRef(false);
  const [hud, setHud] = useState(() => snapshot(createBunker())),
    [loaded, setLoaded] = useState(false),
    [error, setError] = useState(''),
    [preview, setPreview] = useState(false),
    [mapOpen, setMapOpen] = useState(false);
  const { muted, reducedMotion: steady } = useSettings();
  const [stick, setStick] = useState({ x: 0, y: 0 });
  const [aimStick, setAimStick] = useState({ x: 0, y: 0 });
  const updateSticks = () => {
    setStick({ ...controls.current.stick });
    setAimStick({ ...controls.current.aimStick });
  };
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
  const focusKeyboard = () => {
    if (!window.matchMedia(TOUCH_LAYOUT_QUERY).matches)
      root.current?.focus({ preventScroll: true });
  };
  const clear = () => {
    keys.current.clear();
    keyboard.current.clear();
    controls.current.clear();
    updateSticks();
  };
  const unlock = () => {
    if (document.pointerLockElement === surface.current)
      document.exitPointerLock();
  };
  const pause = () => {
    if (battle.current.status !== 'playing') return;
    battle.current.status = 'paused';
    clear();
    audio.current?.setPaused(true);
    voices.current?.setPaused(true);
    unlock();
    publish();
    redrawRef.current();
  };
  const lock = () => {
    if (touch || !surface.current?.requestPointerLock) return;
    try {
      const request = surface.current.requestPointerLock();
      void request?.catch(() => {
        locked.current = false;
      });
    } catch {
      locked.current = false;
    }
  };
  const start = (retry = false) => {
    setMapOpen(false);
    clear();
    if (retry || battle.current.status === 'ready') {
      battle.current = createBunker();
      scene.current?.reset();
      voices.current?.stop();
      voiceDirector.current.reset();
    }
    battle.current.status = 'playing';
    audio.current?.setPaused(false);
    voices.current?.setPaused(false);
    void voices.current?.start();
    void audio.current?.start();
    publish();
    wakeRef.current();
    focusKeyboard();
    lock();
  };
  const leave = () => {
    clear();
    unlock();
    onReturn();
  };
  useEffect(() => {
    let cancelled = false,
      frame = 0,
      last = 0,
      hudClock = 0;
    for (const file of ['before', 'blast', 'after']) {
      const image = new Image();
      image.src = assetUrl(`/cinematics/bunker-beach-${file}.jpg`);
    }
    audio.current = new PillboxAudio();
    audio.current.setEnabled(!settings.get().muted);
    void audio.current.preload();
    const director = voiceDirector.current;
    voices.current = new BunkerVoiceAudio();
    voices.current.setEnabled(!settings.get().muted);
    void voices.current.preload();
    const keydown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const element = e.target as HTMLElement;
      if (element.closest('dialog,input,textarea,select')) return;
      if (element.closest('button') && ['Space', 'Enter'].includes(e.code))
        return;
      if (e.code === 'Escape') {
        e.preventDefault();
        pause();
        return;
      }
      if (battle.current.status !== 'playing') return;
      if (e.code === 'Space' && !e.repeat) shootBunker(battle.current);
      if (['KeyG', 'KeyE', 'KeyC', 'KeyM'].includes(e.code)) {
        e.preventDefault();
        if (!e.repeat) {
          if (e.code === 'KeyG') throwGrenade(battle.current);
          else if (e.code === 'KeyC') equipCharges(battle.current);
          else if (e.code === 'KeyM') {
            setMapOpen(true);
            pause();
          } else if (nearbyChargeSite(battle.current) >= 0)
            plantCharge(battle.current);
          else openDoor(battle.current);
          publish();
        }
      }
      if (BUNKER_KEYS.has(e.code)) {
        e.preventDefault();
        keys.current.add(e.code);
      }
    };
    const keyup = (e: KeyboardEvent) => keys.current.delete(e.code);
    const mouse = (e: MouseEvent) => {
      if (document.pointerLockElement === surface.current)
        look(battle.current, e.movementX, e.movementY);
    };
    const releaseControls = bindControlRelease(
      window,
      controls.current,
      updateSticks,
      () =>
        bunkerBlurIsInterruption(
          window.matchMedia(TOUCH_LAYOUT_QUERY).matches,
          document.hidden,
        ),
    );
    const pointermove = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.buttons === 0) {
        if (controls.current.end(e.pointerId)) updateSticks();
        return;
      }
      const previousStick = controls.current.stick,
        previousAimStick = controls.current.aimStick;
      const delta = controls.current.move(
        e.pointerId,
        e.clientX,
        e.clientY,
        touchGain(),
      );
      if (
        previousStick !== controls.current.stick ||
        previousAimStick !== controls.current.aimStick
      )
        updateSticks();
      if (delta && !(locked.current && e.pointerType === 'mouse'))
        look(battle.current, delta.x, delta.y);
    };
    const lockChange = () => {
      const now = document.pointerLockElement === surface.current;
      const lost = locked.current && !now;
      locked.current = now;
      if (lost) pause();
    };
    const releaseInterruptions = bindBunkerInterruptions(
      window,
      document,
      () => window.matchMedia(TOUCH_LAYOUT_QUERY).matches,
      pause,
    );
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    window.addEventListener('mousemove', mouse);
    window.addEventListener('pointermove', pointermove, true);
    document.addEventListener('pointerlockchange', lockChange);
    const redraw = () => {
      if (
        cancelled ||
        !scene.current ||
        frame ||
        battle.current.status === 'cinematic'
      )
        return;
      scene.current.render(battle.current, 0, [], reduced.current);
    };
    const tick = (stamp: number) => {
      if (cancelled) return;
      const dt = Math.min(0.1, (stamp - (last || stamp)) / 1000);
      last = stamp;
      const input = keyboard.current.read(keys.current, dt);
      input.forward -= controls.current.axis.y;
      input.strafe += controls.current.axis.x;
      input.fire ||= controls.current.firing;
      const before = battle.current.status;
      look(
        battle.current,
        controls.current.turn.x * dt * 650,
        controls.current.turn.y * dt * 520,
      );
      const oldSteps = battle.current.steps;
      const oldFuse = Math.ceil(battle.current.fuse);
      stepBunker(battle.current, input, dt);
      const player = battle.current;
      if (Math.floor(player.steps / 1.45) !== Math.floor(oldSteps / 1.45))
        audio.current?.cue('step');
      if (
        Math.ceil(player.fuse) !== oldFuse &&
        (oldFuse < 15 || oldFuse % 5 === 0)
      )
        audio.current?.cue('alarm');

      voices.current?.stopDeadSpeakers(battle.current.guards);
      const callout = voiceDirector.current.update(battle.current);
      if (callout) voices.current?.play(callout);
      const events = battle.current.effects.splice(0);
      for (const e of events) {
        const dx = e.x - player.x,
          dz = e.z - player.z;
        const range = Math.hypot(dx, dz);
        const spatial = {
          pan:
            (dx * Math.cos(player.yaw) - dz * Math.sin(player.yaw)) /
            Math.max(1, range),
          distance: Math.min(1, range / 24),
        };
        if (e.kind === 'shot') audio.current?.play('fire', { distance: 0.04 });
        else if (e.kind === 'hurt') audio.current?.play('damage');
        else if (
          e.kind === 'door' ||
          e.kind === 'reload' ||
          e.kind === 'charge'
        )
          audio.current?.cue('latch', spatial);
        else if (
          e.kind === 'enemy' ||
          e.kind === 'stone' ||
          e.kind === 'bounce' ||
          e.kind === 'blast'
        )
          audio.current?.cue(e.kind, spatial);
      }
      if (battle.current.status !== before) {
        clear();
        unlock();
        audio.current?.setPaused(battle.current.status !== 'cinematic');
        voices.current?.setPaused(true);
        publish();
      }
      if (battle.current.status !== 'cinematic')
        scene.current?.render(battle.current, dt, events, reduced.current);
      if (battle.current.status === 'playing') {
        hudClock += dt;
        if (hudClock > 0.1) {
          publish();
          hudClock = 0;
        }
        frame = requestAnimationFrame(tick);
      } else {
        hudClock = 0;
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
    void import('@/lib/bunker/scene')
      .then(async ({ BunkerScene }) => {
        if (cancelled || !host.current) return;
        const view = new BunkerScene(
          host.current,
          window.matchMedia(TOUCH_LAYOUT_QUERY).matches,
        );
        view.onResize = redraw;
        scene.current = view;
        await view.ready;
        if (cancelled) return;
        view.prewarm(battle.current);
        redraw();
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled) {
          scene.current?.dispose();
          scene.current = null;
          setError(
            'The bunker could not load. Please return to the menu and try again.',
          );
        }
      });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      wakeRef.current = () => {};
      redrawRef.current = () => {};
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('mousemove', mouse);
      window.removeEventListener('pointermove', pointermove, true);
      releaseControls();
      releaseInterruptions();
      document.removeEventListener('pointerlockchange', lockChange);
      unlock();
      scene.current?.dispose();
      scene.current = null;
      audio.current?.dispose();
      audio.current = null;
      voices.current?.dispose();
      voices.current = null;
      director.reset();
    };
  }, []);
  useEffect(() => {
    audio.current?.setEnabled(!muted);
    voices.current?.setEnabled(!muted);
  }, [muted]);
  useEffect(() => {
    reduced.current = steady;
    redrawRef.current();
  }, [steady]);
  const beginPointer = (
    role: ControlRole,
    e: React.PointerEvent<HTMLElement>,
  ) => {
    if (battle.current.status !== 'playing' || e.button !== 0) return;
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
    // Global move/release handling remains active if capture is unavailable/interrupted.
    try {
      if (!(role === 'look' && e.pointerType === 'mouse' && locked.current))
        e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* pointer may already have ended */
    }
    if (role === 'fire' || (role === 'look' && e.pointerType === 'mouse'))
      shootBunker(battle.current);
  };
  useCampaignWin('bunker', campaign, hud.status);
  const playing = hud.status === 'playing';
  return (
    <main
      ref={root}
      tabIndex={-1}
      className={`bunker-game ${touch ? 'bunker-touch' : ''}`}
      aria-label="Stage 5 — Beneath the guns"
    >
      <div
        ref={host}
        className="bunker-canvas"
        aria-label="First-person bunker battlefield"
      />
      <div
        ref={surface}
        className={`bunker-look ${playing ? 'active' : ''}`}
        aria-label="Drag to look around"
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => beginPointer('look', e)}
      />
      <header className="bunker-header">
        <div>
          <span>BEACH HEAD</span>
          <small>05 / BENEATH THE GUNS</small>
        </div>
        <nav aria-label="Bunker options">
          {playing && (
            <button
              aria-label="View bunker map"
              onClick={() => {
                setMapOpen(true);
                pause();
              }}
            >
              <Map />
            </button>
          )}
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
          <button aria-label="Return to main menu" onClick={leave}>
            <Home />
          </button>
          {playing && (
            <button aria-label="Pause bunker mission" onClick={pause}>
              <Pause />
            </button>
          )}
        </nav>
      </header>
      {playing && (
        <>
          <div className="bunker-crosshair" aria-hidden="true">
            <i />
            <i />
          </div>
          <div
            className={`bunker-damage ${hud.hurt ? 'hit' : ''}`}
            aria-hidden="true"
          />
          <div className="bunker-objective">
            {hud.mission === 'escape'
              ? `Fuse ${hud.fuse}s · Return through the gun room to the beach`
              : hud.mission === 'plant'
                ? `Radio room · Plant charges on both racks (${hud.charges}/2)`
                : 'Find the radio command room · Follow RADIO signs'}
            {hud.planting && (
              <progress
                className="bunker-plant-progress"
                aria-label="Planting charge"
                value={hud.plantProgress}
                max={1}
              />
            )}
            {hud.weapon === 'charge' && !hud.planting && (
              <small>
                {hud.chargeSite >= 0
                  ? 'Place charge, then stay still'
                  : 'Approach an uncharged radio rack'}
              </small>
            )}
          </div>
          <div className="bunker-hud">
            <div>
              <small>HEALTH</small>
              <strong>{hud.health}</strong>
            </div>
            <div className="bunker-location">
              {hud.room}
              <small>
                {touch
                  ? 'Left stick: walk · Right stick: look'
                  : 'WASD move · Arrows aim · Space fire · Shift fine aim · R reload'}
              </small>
            </div>
            <button
              className="bunker-reload"
              onClick={() => {
                reloadBunker(battle.current);
                publish();
              }}
              aria-label="Reload weapon"
            >
              <small>
                {hud.weapon === 'charge'
                  ? 'CHARGES EQUIPPED'
                  : hud.reloading
                    ? 'RELOADING'
                    : 'MP40 · RELOAD'}
              </small>
              <strong>
                {hud.ammo} <span>/ {hud.reserve}</span>
              </strong>
            </button>
          </div>
          <div className="bunker-actions">
            <button
              className={hud.weapon === 'charge' ? 'selected' : ''}
              aria-label={
                hud.weapon === 'charge'
                  ? 'Equip MP40'
                  : `Equip demolition charges (${2 - hud.charges} remaining)`
              }
              onClick={() => {
                equipCharges(battle.current);
                publish();
                focusKeyboard();
              }}
            >
              <Package />
              <span>
                {hud.weapon === 'charge'
                  ? 'MP40'
                  : touch
                    ? 'Charges'
                    : 'C · Charges'}{' '}
                <b>{2 - hud.charges}</b>
              </span>
            </button>
            {hud.chargeSite >= 0 && (
              <button
                disabled={hud.planting}
                aria-label="Place charge on radio equipment"
                onClick={() => {
                  plantCharge(battle.current);
                  publish();
                  focusKeyboard();
                }}
              >
                <Package />
                <span>
                  {hud.planting
                    ? 'Planting…'
                    : touch
                      ? 'Place charge'
                      : 'E · Place charge'}
                </span>
              </button>
            )}
            <button
              className="bunker-grenade"
              disabled={!hud.grenades || !hud.grenadeReady}
              aria-label={`Throw grenade (${hud.grenades} remaining)`}
              onClick={() => {
                throwGrenade(battle.current);
                publish();
                focusKeyboard();
              }}
            >
              <Bomb />
              <span>
                {touch ? 'Grenade' : 'G · Grenade'} <b>{hud.grenades}</b>
              </span>
            </button>
            {hud.door && (
              <button
                className="bunker-door"
                aria-label="Open nearby door"
                onClick={() => {
                  openDoor(battle.current);
                  publish();
                  focusKeyboard();
                }}
              >
                <DoorOpen />
                <span>{touch ? 'Open door' : 'E · Open door'}</span>
              </button>
            )}
          </div>
          {touch && (
            <div
              className="bunker-touch-controls"
              aria-label="Bunker touch controls"
            >
              <button
                className="bunker-move"
                aria-label="Drag left pad to move"
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={(e) => beginPointer('move', e)}
              >
                <Footprints />
                <i
                  style={{ transform: `translate(${stick.x}px,${stick.y}px)` }}
                />
                <span>Move</span>
              </button>
              <button
                className="bunker-aim"
                aria-label="Drag right stick to turn and aim"
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={(e) => beginPointer('turn', e)}
              >
                <Crosshair />
                <i
                  style={{
                    transform: `translate(${aimStick.x}px,${aimStick.y}px)`,
                  }}
                />
                <span>Look</span>
              </button>
              <button
                className="bunker-fire bunker-fire-separate"
                aria-label={
                  hud.weapon === 'charge'
                    ? 'Place charge on nearby radio equipment'
                    : 'Hold to fire and drag to aim'
                }
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={(e) => beginPointer('fire', e)}
              >
                <Crosshair />
                <b>{hud.weapon === 'charge' ? 'Place' : 'Fire'}</b>
                <span>{hud.weapon === 'charge' ? 'Charge' : 'Hold'}</span>
              </button>
            </div>
          )}
        </>
      )}
      {hud.status === 'cinematic' && (
        <BunkerFinaleView
          onComplete={() => {
            finishBunker(battle.current);
            audio.current?.setPaused(true);
            voices.current?.setPaused(true);
            publish();
          }}
          onBlast={() => {
            audio.current?.play('impact', { distance: 0.1 });
          }}
          onPause={(value) => audio.current?.setPaused(value)}
        />
      )}
      {((hud.status !== 'playing' && hud.status !== 'cinematic') || error) && (
        <div className="bunker-overlay">
          <section
            className="bunker-panel"
            aria-label={
              hud.status === 'ready'
                ? 'Bunker mission briefing'
                : 'Bunker mission status'
            }
          >
            <p className="bunker-eyebrow">STAGE 5 · RADIO SILENCE</p>
            <h1>
              {error
                ? 'Unable to enter'
                : hud.status === 'ready'
                  ? 'Beneath the guns'
                  : hud.status === 'paused'
                    ? 'Hold your position'
                    : hud.status === 'won'
                      ? 'Radio silence'
                      : 'Position lost'}
            </h1>
            <p>
              {error ||
                (hud.status === 'ready'
                  ? 'Infiltrate the coastal battery. Search twelve underground spaces, find the radio command room, plant two demolition charges and get back to the beach. Once armed, you have 90 seconds to escape.'
                  : hud.status === 'paused'
                    ? 'Take a breath. The bunker will wait.'
                    : hud.status === 'won'
                      ? 'Both radio racks are destroyed. The coastal gun emplacement has collapsed, and you made it back to the landing beach. Mission complete.'
                      : hud.fuse === 0
                        ? 'The charges went off before you reached the beach. Clear the return route before planting.'
                        : 'The guards held the bunker. Use the doorways for cover and keep moving when they fire.')}
            </p>
            {hud.status === 'ready' && (
              <>
                <div className="bunker-mission-facts">
                  <span>12 spaces</span>
                  <span>12 guards</span>
                  <span>2 charges</span>
                </div>
                <p className="bunker-control-help">
                  {touch
                    ? 'Use the left stick to walk and the right stick to turn and aim at the same time. Hold Fire to shoot. You can also drag the view or Fire button to aim. Tap the ammo counter to reload. Tap Grenade to throw, and Open door near steel doors. In the radio room, tap Place charge and stay still until planted. The map button pauses the game.'
                    : 'Keyboard: WASD moves and strafes. Arrow keys aim in all directions. Hold Space to fire, Shift for fine aim, R to reload, Esc to pause. G throws a grenade. C equips charges; E opens doors or plants a nearby charge. Stay still while planting. M opens the map. Mouse aiming and click-to-fire also work. Keep clear of your own blast.'}
                </p>
                <p className="bunker-tip">
                  You can bypass guards. RADIO signs lead through the generator
                  room. The barracks and infirmary form a second route; medical
                  supplies and ammunition reward exploration.
                </p>
              </>
            )}
            {mapOpen && (
              <div className="bunker-map" aria-label="Bunker floor plan">
                <svg
                  viewBox="-9 -58 36 77"
                  aria-label="Radio room at the north end; exit at the south gun room. East wing loops through stores, barracks, infirmary and generator."
                >
                  {rooms.map((r, i) => (
                    <g key={r.name}>
                      <rect
                        x={r.x - r.w / 2}
                        y={r.z - r.d / 2}
                        width={r.w}
                        height={r.d}
                        fill={i === 6 ? '#856840' : '#2b4246'}
                        stroke="#b4aa91"
                        strokeWidth=".25"
                      />
                      <text
                        x={r.x}
                        y={r.z}
                        textAnchor="middle"
                        fill="#f1e7ce"
                        fontSize={r.w < 6 ? 1 : 1.3}
                      >
                        {i + 1}
                      </text>
                    </g>
                  ))}
                  <circle
                    cx={hud.x}
                    cy={hud.z}
                    r=".9"
                    fill="#ffdc8b"
                    stroke="#fff"
                    strokeWidth=".25"
                  />
                  <text
                    x="0"
                    y="-57"
                    textAnchor="middle"
                    fill="#eac77e"
                    fontSize="1.5"
                  >
                    RADIO
                  </text>
                  <text
                    x="0"
                    y="18"
                    textAnchor="middle"
                    fill="#a4d8bd"
                    fontSize="1.5"
                  >
                    EXIT TO BEACH
                  </text>
                </svg>
                <ol>
                  {rooms.map((r) => (
                    <li key={r.name}>{r.name}</li>
                  ))}
                </ol>
              </div>
            )}
            {touch && hud.status === 'paused' && (
              <div>
                <TouchResponsePicker />
              </div>
            )}
            {!error && !(campaign && hud.status === 'won') && (
              <button
                className="bunker-primary"
                disabled={!loaded}
                onClick={() =>
                  start(hud.status === 'won' || hud.status === 'lost')
                }
              >
                {hud.status === 'paused' ? (
                  <Play />
                ) : hud.status === 'ready' ? (
                  <ArrowLeft />
                ) : (
                  <RotateCcw />
                )}
                {!loaded
                  ? 'Preparing the bunker…'
                  : hud.status === 'paused'
                    ? 'Resume mission'
                    : hud.status === 'ready'
                      ? 'Enter the bunker'
                      : 'Play again'}
              </button>
            )}
            {hud.status === 'won' && onBreakout && (
              <button className="bunker-primary" onClick={onBreakout}>
                Continue to Stage 6 — Breakout
              </button>
            )}
            <div className="bunker-panel-links">
              <button onClick={leave}>Back to missions</button>
              {hud.status === 'ready' && (
                <button onClick={() => setPreview(true)}>
                  View concept art
                </button>
              )}
            </div>
          </section>
        </div>
      )}
      <StageFourPreview open={preview} onClose={() => setPreview(false)} />
    </main>
  );
}
