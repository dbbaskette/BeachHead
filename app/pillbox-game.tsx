'use client';
import { TouchHold } from '@/lib/touch-input';
import { useCampaignWin } from './campaign-save';
import { TouchControls, useTouchLayout } from './touch-controls';
import {
  BEACH_PHONE_QUERY,
  TouchDrag,
  type TouchAxis,
} from '@/lib/touch-input';
import { useEffect, useRef, useState } from 'react';
import './pillbox.css';
import {
  ArrowUpRight,
  ChevronLeft,
  Pause,
  Play,
  RotateCcw,
  Shield,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  createPillboxBattle,
  aimPillbox,
  stepPillbox,
} from '@/lib/pillbox/simulation';
import {
  AIM_BOUNDS,
  SUPPORT_REQUIRED,
  WAVE_COUNTS,
  type DamageSource,
  type PillboxEvent,
  type SupplyChoice,
  type PillboxBattle,
} from '@/lib/pillbox/types';
import type { PillboxScene } from '@/lib/pillbox/scene';
import { PillboxAudio } from '@/lib/pillbox/audio';
import { registerPillboxTools } from '@/lib/pillbox/webmcp';
import { TouchResponsePicker } from './touch-response';
import { settings, useSettings, touchGain } from '@/lib/settings';
import { shallowEqual } from '@/lib/hud-utils';
import { PointerAim } from '@/lib/pillbox/pointer-aim';
import {
  throwPlayerGrenade,
  callAirSupport,
  chooseSupplies,
} from '@/lib/pillbox/combat-actions';

const flank = (x: number) => (x < -9 ? -1 : x > 9 ? 1 : 0);

const snapshot = (b: PillboxBattle) => {
  let hostiles = Math.max(0, (WAVE_COUNTS[b.wave - 1] ?? 0) - b.spawned);
  let close = false,
    mgTeams = 0,
    mortarCrews = 0,
    windup = 0,
    windupSide = 0,
    grenadesIn = 0,
    mortarsIn = 0,
    jeep = 0,
    jeepSide = 0;
  for (const s of b.soldiers) {
    if (s.phase !== 'advance' && s.phase !== 'cover') continue;
    hostiles++;
    if (s.z > -34) close = true;
    if (s.emplacement === 'firing') {
      if (s.role === 'mortar') mortarCrews++;
      else mgTeams++;
    }
    if (s.grenadeState === 'windup') {
      windup++;
      windupSide = flank(s.x);
    }
  }
  for (const g of b.grenades) {
    if (g.kind === 'mortar') mortarsIn++;
    else grenadesIn++;
  }
  for (const j of b.jeeps)
    if (j.phase === 'driving' || j.phase === 'unloading') {
      jeep++;
      jeepSide = Math.sign(j.side);
      hostiles += j.passengers;
    }
  return {
    status: b.status,
    wave: b.wave,
    overheated: b.overheated,
    score: b.score,
    kills: b.kills,
    shots: b.shots,
    hits: b.hits,
    grenadeAmmo: b.grenadeAmmo,
    grenadeReady: b.grenadeCooldown <= 0,
    airSupportCharges: b.airSupportCharges,
    airStrike: Boolean(b.airStrike),
    supportProgress: b.supportProgress,
    health: b.health,
    heat: Math.round(b.heat),
    aimX: b.aimX,
    aimZ: b.aimZ,
    streak: b.time < b.streakUntil ? b.streak : 0,
    bestStreak: b.bestStreak,
    vehicles: b.vehiclesStopped,
    hostiles,
    close,
    mgTeams,
    mortarCrews,
    windup,
    windupSide,
    grenadesIn,
    mortarsIn,
    jeep,
    jeepSide,
    waveKills: b.waveStats.kills,
    waveShots: b.waveStats.shots,
    waveHits: b.waveStats.hits,
    waveDamage: b.waveStats.damage,
    waveVehicles: b.waveStats.vehicles,
    waveStreak: b.waveStats.bestStreak,
  };
};
type PillboxHud = ReturnType<typeof snapshot>;

type FeedItem = {
  id: number;
  label: string;
  points: number;
  streak: number;
  tone: 'kill' | 'special' | 'vehicle';
  until: number;
};
type DamageCue = {
  id: number;
  side: number;
  label: string;
  amount: number;
  until: number;
};
type Callout = { id: number; text: string; urgent: boolean; until: number };
type Banner = { id: number; title: string; detail: string; until: number };
type Cues = {
  feed: FeedItem[];
  damage: DamageCue | null;
  callout: Callout | null;
  banner: Banner | null;
};
const NO_CUES: Cues = { feed: [], damage: null, callout: null, banner: null };

const DAMAGE_LABEL: Record<DamageSource, string> = {
  rifle: 'Rifle fire',
  'machine-gun': 'MG team',
  'craft-gunner': 'Craft gunner',
  grenade: 'Grenade',
  mortar: 'Mortar',
  breach: 'Breach',
};
const SIDE_LABEL = ['left', 'centre', 'right'] as const;
const ROLE_LABEL = {
  rifle: 'Rifleman',
  'machine-gun': 'MG gunner',
  mortar: 'Mortar crew',
} as const;
// Per-shot chatter from the simulation; the reticle already says this.
const ROUTINE_MESSAGES = new Set([
  'Hit confirmed.',
  'Target down.',
  'Adjust fire.',
  '',
]);
const URGENT =
  /incoming|breach|grenade from|mortar|jeep inbound|overheated|smoke/i;
const WAVE_DETAIL = [
  'Short bursts. Silence the gunners or jam a ramp before it opens.',
  'Heavier assault. Watch for MG teams and jeeps on the flanks.',
  'Final assault. Everything they have left is coming ashore.',
];
const pan = (x: number) => Math.max(-1, Math.min(1, x / 50));
const far = (x: number, z: number) => Math.min(1, Math.hypot(x, z) / 150);

export default function PillboxGame({
  onReturn,
  onContinue,
  campaign = false,
  deniedCargo = 0,
}: {
  onReturn: () => void;
  onContinue?: () => void;
  campaign?: boolean;
  deniedCargo?: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const aimSurface = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);
  const battle = useRef(createPillboxBattle());
  const supplyDelay = useRef(deniedCargo ? 7 : 0);
  const scene = useRef<PillboxScene | null>(null);
  const audio = useRef<PillboxAudio | null>(null);
  const held = useRef(false);
  const touch = useTouchLayout();
  const phone = useTouchLayout(BEACH_PHONE_QUERY);
  const [zoom, setZoom] = useState(false);
  const touchFiring = useRef(new TouchHold());
  const touchDrag = useRef(new TouchDrag());
  const keys = useRef(new Set<string>());
  const reduced = useRef(false);
  const [hud, setHud] = useState<PillboxHud>(() =>
    snapshot(createPillboxBattle()),
  );
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const { muted, reducedMotion: steady } = useSettings();
  const sound = !muted;
  const reticleElement = useRef<HTMLDivElement>(null);
  const hitMarker = useRef<SVGSVGElement>(null);
  const [cues, setCues] = useState<Cues>(NO_CUES);
  const cuesRef = useRef<Cues>(NO_CUES);
  const cuesDirty = useRef(false);
  const cueId = useRef(0);
  const patchCues = (patch: Partial<Cues>) => {
    cuesRef.current = { ...cuesRef.current, ...patch };
    cuesDirty.current = true;
  };
  const announceWave = (wave: number) =>
    patchCues({
      banner: {
        id: ++cueId.current,
        title: `Wave ${wave} / ${WAVE_COUNTS.length}`,
        detail:
          wave === 1 && supplyDelay.current
            ? 'Air strike disrupted supplies · First jeep delayed 7 seconds'
            : (WAVE_DETAIL[wave - 1] ?? ''),
        until: performance.now() + 3600,
      },
    });
  const pointerAim = useRef(new PointerAim());
  const wakeRef = useRef<() => void>(() => {});
  const redrawRef = useRef<() => void>(() => {});
  const lastHudRef = useRef<PillboxHud | null>(null);
  const publish = () => {
    const next = snapshot(battle.current);
    if (lastHudRef.current && shallowEqual(lastHudRef.current, next)) return;
    lastHudRef.current = next;
    setHud(next);
  };
  const release = () => {
    held.current = false;
    touchFiring.current.clear();
    touchDrag.current.clear();
    keys.current.clear();
    pointerAim.current.clear();
  };
  const applyPointerAim = () => {
    if (!scene.current) return;
    const point = pointerAim.current.resolve(
      (x, y) => scene.current!.aim(x, y),
      (x, y) => scene.current!.aimTouch(x, y),
    );
    if (point) aimPillbox(battle.current, point.x, point.z);
  };
  const start = () => {
    setZoom(false);
    scene.current?.setPhoneZoom(false);
    battle.current = createPillboxBattle();
    battle.current.jeepTimer += supplyDelay.current;
    battle.current.status = 'playing';
    release();
    cuesRef.current = NO_CUES;
    announceWave(1);
    const engine = audio.current;
    engine?.setPaused(false);
    void engine?.start().then(() => {
      engine.setAmbient(true);
      engine.cue('wave-start');
    });
    publish();
    wakeRef.current();
    root.current?.focus();
  };
  const grenade = () => {
    applyPointerAim();
    if (throwPlayerGrenade(battle.current))
      audio.current?.cue('thump', { pan: pan(battle.current.aimX) });
    publish();
    root.current?.focus();
  };
  const support = () => {
    applyPointerAim();
    if (callAirSupport(battle.current)) audio.current?.cue('flyby');
    publish();
    root.current?.focus();
  };
  const resupply = (choice: SupplyChoice) => {
    if (chooseSupplies(battle.current, choice)) {
      release();
      audio.current?.setPaused(false);
      audio.current?.cue('wave-start');
      announceWave(battle.current.wave);
      publish();
      wakeRef.current();
      root.current?.focus();
    }
  };
  const pause = () => {
    const b = battle.current;
    if (b.status !== 'playing' && b.status !== 'paused') return;
    b.status = b.status === 'playing' ? 'paused' : 'playing';
    release();
    audio.current?.setPaused(b.status === 'paused');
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
      lastHud = 0;
    const soundEngine = new PillboxAudio();
    soundEngine.setEnabled(!settings.get().muted);
    audio.current = soundEngine;
    void soundEngine.preload();
    const unregister = registerPillboxTools({
      read: () => battle.current,
      start: () => {
        if (scene.current) start();
      },
      aim: (x, z) => {
        pointerAim.current.clear();
        aimPillbox(battle.current, x, z);
      },
      grenade,
      support,
      supplies: resupply,
      trigger: (value) => {
        held.current = value;
      },
    });
    let lastShot = -1,
      burstOpen = false,
      lastHitCue = -1,
      lastHeatTick = -1,
      strafeBlasts = 0,
      lastMessage = '';
    const callout = (text: string, now: number, urgent = URGENT.test(text)) => {
      const shown = cuesRef.current.callout;
      const live = shown && shown.until > now ? shown : null;
      // A warning holds the line until it expires; routine reports that follow
      // one another (armour remaining, rounds striking cover) update in place.
      if (live?.urgent && !urgent) return;
      patchCues({
        callout: {
          id: live && !urgent && !live.urgent ? live.id : ++cueId.current,
          text,
          urgent,
          until: now + (urgent ? 3200 : 2600),
        },
      });
    };
    const mark = (kill: boolean) => {
      const element = hitMarker.current;
      if (!element) return;
      element.classList.remove('hit', 'kill');
      // Reading layout restarts the CSS animation for back-to-back hits.
      void element.getBoundingClientRect();
      element.classList.add(kill ? 'kill' : 'hit');
    };
    /** Routes one simulation event to the scene, the speakers and the HUD cues. */
    const handle = (event: PillboxEvent, b: PillboxBattle, now: number) => {
      scene.current?.event(event);
      switch (event.type) {
        case 'shot':
          soundEngine.play('fire');
          lastShot = b.time;
          burstOpen = true;
          if (event.hit) {
            mark(false);
            if (b.time - lastHitCue > 0.09) {
              lastHitCue = b.time;
              soundEngine.cue('hit', { pan: pan(event.x) });
            }
          }
          if (b.heat > 72 && !b.overheated && b.time - lastHeatTick > 0.3) {
            lastHeatTick = b.time;
            soundEngine.cue('heat-warning');
          }
          break;
        case 'down': {
          mark(true);
          soundEngine.cue('kill', {
            pan: pan(event.x),
            level: Math.min(8, event.streak),
          });
          const item: FeedItem = {
            id: ++cueId.current,
            label: ROLE_LABEL[event.role],
            points: event.points,
            streak: event.streak,
            tone: event.role === 'rifle' ? 'kill' : 'special',
            until: now + 2600,
          };
          patchCues({ feed: [...cuesRef.current.feed.slice(-3), item] });
          break;
        }
        case 'jeep-destroyed':
          soundEngine.play('impact', {
            distance: far(event.x, event.z),
            pan: pan(event.x),
          });
          soundEngine.cue('blast', {
            distance: far(event.x, event.z),
            pan: pan(event.x),
            level: 1.3,
          });
          patchCues({
            feed: [
              ...cuesRef.current.feed.slice(-3),
              {
                id: ++cueId.current,
                label: 'Jeep destroyed',
                points: 400,
                streak: 0,
                tone: 'vehicle',
                until: now + 3200,
              },
            ],
          });
          break;
        case 'enemy-fire':
          soundEngine.cue('crack', {
            pan: pan(event.x),
            distance: far(event.x, event.z),
          });
          if (event.heavy)
            soundEngine.play('fire', { distance: 0.85, pan: pan(event.x) });
          break;
        case 'bunker-damage': {
          const side = event.source === 'breach' ? 0 : flank(event.x);
          const previous = cuesRef.current.damage;
          // Hits from the same quarter in quick succession add up in one cue.
          const stacked =
            previous &&
            previous.until > now &&
            previous.side === side &&
            previous.label === DAMAGE_LABEL[event.source];
          patchCues({
            damage: {
              id: ++cueId.current,
              side,
              label: DAMAGE_LABEL[event.source],
              amount: event.amount + (stacked ? previous.amount : 0),
              until: now + 1900,
            },
          });
          if (event.source === 'grenade' || event.source === 'mortar')
            soundEngine.play('damage', { pan: pan(event.x * 4) });
          else if (event.source === 'breach') {
            soundEngine.play('damage');
            soundEngine.cue('thump');
          } else soundEngine.cue('ricochet', { pan: side * 0.7 });
          break;
        }
        case 'breach':
          callout(b.message, now, true);
          break;
        case 'grenade-impact':
          soundEngine.play('impact', { distance: 0, pan: event.x / 12 });
          soundEngine.cue('blast', { pan: event.x / 12, level: 1.25 });
          break;
        case 'player-blast':
          if (event.strafe && strafeBlasts++ % 2) break;
          soundEngine.play('impact', {
            distance: far(event.x, event.z),
            pan: pan(event.x),
          });
          soundEngine.cue('blast', {
            distance: far(event.x, event.z),
            pan: pan(event.x),
            level: event.strafe ? 0.7 : 1,
          });
          break;
        case 'mortar-launch':
          soundEngine.cue('thump', { pan: pan(event.x), distance: 0.8 });
          soundEngine.cue('whistle', { pan: pan(event.x) * 0.5, delay: 1.9 });
          callout(b.message, now, true);
          break;
        case 'grenade-thrown':
          soundEngine.cue('alarm', { pan: pan(event.x) });
          callout(
            `Grenade incoming from the ${SIDE_LABEL[flank(event.x) + 1]}!`,
            now,
            true,
          );
          break;
        case 'splash':
          soundEngine.cue('boots', { pan: pan(event.x), distance: 0.62 });
          break;
        case 'jam':
          soundEngine.cue('latch', { pan: pan(event.x) });
          callout('Ramp jammed · Seven seconds gained', now, true);
          break;
        case 'ramp-down':
          soundEngine.cue('ramp', { pan: pan(event.x), distance: 0.7 });
          break;
        case 'jeep-inbound':
          soundEngine.cue('alarm', { pan: event.side < 0 ? -0.8 : 0.8 });
          callout(b.message, now, true);
          break;
        case 'support-ready':
          soundEngine.cue('support-ready');
          break;
        case 'overheat':
          soundEngine.cue('overheat');
          break;
        case 'wave-cleared':
          release();
          soundEngine.setEngine(0);
          soundEngine.cue('wave-clear', { delay: 0.25 });
          break;
        case 'won':
          soundEngine.setEngine(0);
          soundEngine.cue('victory', { delay: 0.3 });
          break;
        case 'lost':
          soundEngine.setEngine(0);
          soundEngine.cue('defeat', { delay: 0.3 });
          break;
      }
    };
    /** Per-frame upkeep for cues that depend on time rather than on one event. */
    const upkeep = (b: PillboxBattle, now: number) => {
      if (burstOpen && b.time - lastShot > 0.2) {
        burstOpen = false;
        soundEngine.cue('tail');
      }
      if (b.message !== lastMessage) {
        lastMessage = b.message;
        if (!ROUTINE_MESSAGES.has(b.message)) {
          const shown = cuesRef.current.callout;
          if (!shown || shown.text !== b.message || shown.until < now)
            callout(b.message, now);
        }
      }
      const current = cuesRef.current;
      if (current.feed.length && current.feed[0].until < now)
        patchCues({ feed: current.feed.filter((item) => item.until >= now) });
      if (current.damage && current.damage.until < now)
        patchCues({ damage: null });
      if (current.callout && current.callout.until < now)
        patchCues({ callout: null });
      if (current.banner && current.banner.until < now)
        patchCues({ banner: null });
      if (cuesDirty.current) {
        cuesDirty.current = false;
        setCues(cuesRef.current);
      }
    };
    const idleEngine = (b: PillboxBattle) => {
      let level = 0,
        side = 0;
      for (const j of b.jeeps)
        if (j.phase === 'driving' || j.phase === 'unloading') {
          const near = 1 - Math.min(1, Math.hypot(j.x, j.z) / 170);
          if (near > level) {
            level = near;
            side = pan(j.x);
          }
        }
      const inbound = b.landingCraft
        .filter((c) => c.phase === 'approach')
        .sort((a, b) => b.z - a.z);
      for (let i = 0; i < 2; i++) {
        const c = inbound[i];
        soundEngine.setBoat(
          i,
          c && b.status === 'playing' ? (220 + c.z) / 90 : 0,
          c ? pan(c.x) : 0,
        );
      }
      soundEngine.setEngine(
        b.status === 'playing' && level ? 0.25 + level * 0.75 : 0,
        side,
      );
    };
    const blur = () => {
      release();
      if (battle.current.status === 'playing') {
        battle.current.status = 'paused';
        soundEngine.setPaused(true);
        publish();
      }
    };
    const visibility = () => {
      if (document.hidden) blur();
    };
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        if (!e.repeat) pause();
        return;
      }
      if (
        (e.target as HTMLElement).closest(
          'input,select,textarea,button,a,[contenteditable="true"]',
        )
      )
        return;
      if (battle.current.status !== 'playing') return;
      if ((e.code === 'KeyG' || e.code === 'KeyV') && !e.repeat) {
        e.preventDefault();
        if (e.code === 'KeyG') grenade();
        else support();
        return;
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
        ].includes(e.code)
      ) {
        e.preventDefault();
        if (e.code !== 'Space') pointerAim.current.clear();
        keys.current.add(e.code);
      }
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.code);
    const pointerUp = () => {
      held.current = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    window.addEventListener('orientationchange', blur);
    window.addEventListener('pointerup', pointerUp);
    window.addEventListener('pointercancel', pointerUp);
    const surface = aimSurface.current;
    const wheel = (event: WheelEvent) => {
      if (battle.current.status !== 'playing') return;
      event.preventDefault();
      pointerAim.current.clear();
      const units =
        event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
      aimPillbox(
        battle.current,
        battle.current.aimX,
        battle.current.aimZ + event.deltaY * units * 0.06,
      );
    };
    surface?.addEventListener('wheel', wheel, { passive: false });
    document.addEventListener('visibilitychange', visibility);
    const contextLost = (e: Event) => {
      e.preventDefault();
      blur();
      setError(
        'The graphics context was interrupted. Reload to return to battle.',
      );
    };
    const element = host.current!;
    element.addEventListener('webglcontextlost', contextLost, true);
    import('@/lib/pillbox/scene')
      .then(async ({ PillboxScene }) => {
        if (cancelled) return;
        scene.current = new PillboxScene(element, campaign);
        await scene.current.ready;
        if (cancelled) return;
        const redraw = () => {
          if (cancelled || !scene.current || frame) return;
          scene.current.render(battle.current, 0, reduced.current);
        };
        const animate = (now: number) => {
          if (cancelled) return;
          const dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
          last = now;
          const b = battle.current;
          const before = b.status;
          if (b.status === 'playing') {
            applyPointerAim();
            const pressed = (...codes: string[]) =>
              codes.some((c) => keys.current.has(c));
            aimPillbox(
              b,
              b.aimX +
                ((pressed('KeyD', 'ArrowRight') ? 1 : 0) -
                  (pressed('KeyA', 'ArrowLeft') ? 1 : 0)) *
                  dt *
                  24,
              b.aimZ +
                ((pressed('KeyS', 'ArrowDown') ? 1 : 0) -
                  (pressed('KeyW', 'ArrowUp') ? 1 : 0)) *
                  dt *
                  35,
            );
            accumulator += dt;
            while (accumulator >= 1 / 60) {
              for (const event of stepPillbox(
                b,
                1 / 60,
                touchFiring.current.sample() ||
                  held.current ||
                  keys.current.has('Space'),
              ))
                handle(event, b, now);
              accumulator -= 1 / 60;
            }
          } else {
            accumulator = 0;
            held.current = false;
          }
          const rect = scene.current!.getRect();
          const pointer = pointerAim.current.screen(rect);
          const relative = pointerAim.current.isRelative;
          scene.current!.render(b, dt, reduced.current, pointer, relative);
          if (reticleElement.current) {
            const reticle = pointer
              ? relative && scene.current!.usesPhoneSight
                ? { x: rect.width / 2, y: rect.height / 2, visible: true }
                : { ...pointer, visible: true }
              : scene.current!.project(b.aimX, b.aimZ);
            if (reticle.visible) {
              reticleElement.current.style.transform = `translate3d(${reticle.x}px, ${reticle.y}px, 0) translate(-50%, -50%)`;
            }
            reticleElement.current.style.visibility = reticle.visible
              ? 'visible'
              : 'hidden';
          }
          upkeep(b, now);
          if (
            b.status !== before ||
            (b.status === 'playing' && now - lastHud > 65)
          ) {
            publish();
            idleEngine(b);
            lastHud = now;
          }
          if (b.status === 'playing') frame = requestAnimationFrame(animate);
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
        scene.current.onResize = () => {
          pointerAim.current.clear();
          redraw();
        };
        redraw();
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled)
          setError('The 3D battlefield could not load. Reload to try again.');
      });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      wakeRef.current = () => {};
      redrawRef.current = () => {};
      release();
      unregister();
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
      window.removeEventListener('orientationchange', blur);
      window.removeEventListener('pointerup', pointerUp);
      window.removeEventListener('pointercancel', pointerUp);
      surface?.removeEventListener('wheel', wheel);
      document.removeEventListener('visibilitychange', visibility);
      element.removeEventListener('webglcontextlost', contextLost, true);
      scene.current?.dispose();
      scene.current = null;
      soundEngine.dispose();
      audio.current = null;
    };
    // The animation and event listeners intentionally read the current battle through refs.
  }, [campaign]);
  useEffect(() => {
    audio.current?.setEnabled(sound);
  }, [sound]);
  useEffect(() => {
    reduced.current = steady;
    redrawRef.current();
  }, [steady]);
  const swipeAim = (delta: TouchAxis) => {
    if (battle.current.status !== 'playing' || !scene.current || !host.current)
      return;
    const rect = scene.current.getRect();
    const origin = scene.current.project(
      battle.current.aimX,
      battle.current.aimZ,
      true,
    );
    const sensitivity = (phone && zoom ? 0.4 : 0.8) * touchGain();
    pointerAim.current.moveRelative(
      delta.x * sensitivity,
      delta.y * sensitivity,
      {
        x: rect.left + origin.x,
        y: rect.top + origin.y,
      },
    );
  };
  const aimPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (battle.current.status !== 'playing') return;
    if (e.pointerType === 'touch') {
      const delta = touchDrag.current.move(e.pointerId, e.clientX, e.clientY);
      if (!delta) return;
      swipeAim(delta);
    } else pointerAim.current.move(e.clientX, e.clientY);
  };
  useCampaignWin('beach', campaign, hud.status);
  const playing = hud.status === 'playing',
    ready = hud.status === 'ready',
    paused = hud.status === 'paused';
  const next =
    !error && campaign && hud.status === 'won' ? onContinue : undefined;
  const finished = hud.status === 'won' || hud.status === 'lost';
  return (
    <main
      className={`pillbox-game ${touch ? 'touch-layout' : ''} ${ready ? 'briefing-state' : ''} ${steady ? 'pbx-steady' : ''}`}
      ref={root}
      tabIndex={-1}
      aria-label="Stage 4 beach defense"
    >
      <div
        ref={host}
        className="pillbox-canvas"
        aria-label="3D pillbox overlooking the beach"
      />
      <div
        ref={aimSurface}
        className={`pillbox-aim-surface ${playing ? 'active-aim' : ''}`}
        aria-hidden="true"
        onPointerMove={aimPointer}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse' && !held.current)
            pointerAim.current.clear();
        }}
        onPointerDown={(e) => {
          if (!playing || e.button !== 0) return;
          if (e.pointerType === 'touch') {
            if (!touchDrag.current.begin(e.pointerId, e.clientX, e.clientY))
              return;
          } else {
            aimPointer(e);
            held.current = true;
          }
          e.currentTarget.setPointerCapture(e.pointerId);
          root.current?.focus();
        }}
        onPointerUp={(e) => {
          if (e.pointerType === 'touch') touchDrag.current.end(e.pointerId);
          else held.current = false;
        }}
        onPointerCancel={(e) => {
          touchDrag.current.end(e.pointerId);
          if (e.pointerType !== 'touch') held.current = false;
        }}
        onLostPointerCapture={(e) => {
          touchDrag.current.end(e.pointerId);
          if (e.pointerType !== 'touch') held.current = false;
        }}
      />
      <div className="pbx-vignette" aria-hidden="true" />
      {playing && cues.damage && (
        <div
          key={`flash-${cues.damage.id}`}
          className={`pbx-hit-flash side-${SIDE_LABEL[cues.damage.side + 1]}`}
          style={{ opacity: Math.min(1, 0.3 + cues.damage.amount / 12) }}
          aria-hidden="true"
        />
      )}
      <header className="pillbox-header">
        <div className="pillbox-brand">
          <Shield size={20} />
          <strong>BEACH HEAD</strong>
          <span>04 / HOLD THE BEACH</span>
        </div>
        <div className="pillbox-options">
          {!ready && (
            <span className="pillbox-wave-status">
              <span>
                Wave <b>{hud.wave}</b> / 3
              </span>
              <span>
                Hostiles <b>{hud.hostiles}</b>
              </span>
              <span>
                Score <b>{hud.score.toLocaleString('en-US')}</b>
              </span>
            </span>
          )}
          {playing && (
            <button
              aria-label="2× beach sight"
              aria-pressed={zoom}
              onClick={() => {
                scene.current?.setPhoneZoom(!zoom);
                setZoom(!zoom);
              }}
            >
              2×
            </button>
          )}
          <button
            aria-label={sound ? 'Mute sound' : 'Enable sound'}
            onClick={() => {
              if (!sound) void audio.current?.start();
              settings.set({ muted: sound });
            }}
          >
            {sound ? <Volume2 size={18} /> : <VolumeX size={18} />}
          </button>
          <button
            aria-label="Reduce camera motion"
            aria-pressed={steady}
            onClick={() => settings.set({ reducedMotion: !steady })}
          >
            Steady
          </button>
          {!ready && (
            <button
              aria-label={paused ? 'Resume defense' : 'Pause defense'}
              disabled={finished || hud.status === 'resupply'}
              onClick={pause}
            >
              {paused ? <Play size={18} /> : <Pause size={18} />}
            </button>
          )}
        </div>
      </header>
      {playing && (
        <div
          ref={reticleElement}
          className={`pillbox-crosshair pbx-reticle ${hud.overheated ? 'hot' : hud.heat > 70 ? 'warm' : ''}`}
          aria-hidden="true"
        >
          <svg
            className="pbx-reticle-svg"
            viewBox="-32 -32 64 64"
            width={64}
            height={64}
          >
            <circle className="pbx-reticle-ring" r={21} />
            <circle
              className="pbx-reticle-heat"
              r={21}
              pathLength={100}
              strokeDasharray={`${Math.min(100, hud.heat)} 100`}
              transform="rotate(-90)"
            />
            <path
              className="pbx-reticle-ticks"
              d="M0-30V-12M0 12V30M-30 0H-12M12 0H30"
            />
            <circle className="pbx-reticle-dot" r={1.7} />
          </svg>
          <svg
            ref={hitMarker}
            className="pbx-hitmarker"
            viewBox="-32 -32 64 64"
            width={64}
            height={64}
          >
            <path d="M-19-19L-9-9M19-19L9-9M-19 19L-9 9M19 19L9 9" />
          </svg>
          {(hud.overheated || hud.heat > 70) && (
            <span className="pbx-reticle-note">
              {hud.overheated ? 'Cooling' : 'Barrel hot'}
            </span>
          )}
        </div>
      )}
      {playing && cues.banner && (
        <output key={`banner-${cues.banner.id}`} className="pbx-banner">
          <strong>{cues.banner.title}</strong>
          <span>{cues.banner.detail}</span>
        </output>
      )}
      {playing && cues.callout && !cues.banner && (
        <output
          key={`callout-${cues.callout.id}`}
          className={`pbx-callout ${cues.callout.urgent ? 'urgent' : ''}`}
        >
          {cues.callout.text}
        </output>
      )}
      {playing && (
        <ul className="pbx-threats" aria-label="Threats">
          {hud.close && <li className="critical">Enemy at the wire</li>}
          {hud.grenadesIn > 0 && (
            <li className="critical">Grenade in the air</li>
          )}
          {hud.mortarsIn > 0 && (
            <li className="critical">Mortar round incoming</li>
          )}
          {hud.windup > 0 && (
            <li>Grenadier — {SIDE_LABEL[hud.windupSide + 1]}</li>
          )}
          {hud.jeep > 0 && (
            <li>Jeep — {hud.jeepSide < 0 ? 'left' : 'right'} flank</li>
          )}
          {hud.mgTeams > 0 && <li>MG team firing</li>}
          {hud.mortarCrews > 0 && <li>Mortar crew firing</li>}
        </ul>
      )}
      {playing && (
        <div className="pbx-feed" aria-hidden="true">
          {hud.streak >= 2 && (
            <b key={`streak-${hud.streak}`} className="pbx-streak">
              ×{hud.streak} streak
            </b>
          )}
          {cues.feed.map((item) => (
            <span key={item.id} className={`pbx-feed-item ${item.tone}`}>
              {item.label}
              <b>+{item.points}</b>
            </span>
          ))}
        </div>
      )}
      {playing && cues.damage && (
        <output
          key={`damage-${cues.damage.id}`}
          className={`pbx-damage side-${SIDE_LABEL[cues.damage.side + 1]}`}
        >
          <b>−{cues.damage.amount}</b>
          {cues.damage.label}
          {cues.damage.label !== 'Breach' && (
            <small>{SIDE_LABEL[cues.damage.side + 1]}</small>
          )}
        </output>
      )}
      {ready && !error && (
        <section className="pillbox-briefing">
          <p className="pillbox-eyebrow">STAGE 04 / GERMAN COASTAL DEFENSE</p>
          <h1>
            HOLD THE
            <br />
            <em>BEACH.</em>
          </h1>
          <p>
            The landing force has reached shore. Man the pillbox gun and stop
            three waves of infantry before they reach the wire.
          </p>
          <div className="pillbox-orders">
            <span>
              <b>03</b> assault waves
            </span>
            <span>
              <b>01</b> belt-fed machine gun
            </span>
          </div>
          {touch ? (
            <p className="touch-briefing-hint">
              Swipe the beach or the left pad to aim. Lift and swipe again to
              keep moving. Hold Fire with your other thumb for short bursts. Use
              2× for a closer look at the landing craft.
            </p>
          ) : (
            <ul className="pbx-orders-list">
              <li>
                <kbd>Mouse</kbd>
                <span>
                  Aim, hold the left button to fire. Short bursts keep the
                  barrel cool; the ring on the sight shows its heat.
                </span>
              </li>
              <li>
                <kbd>G</kbd>
                <span>
                  Rifle grenade at the aim point, out to 115 m. Clears foxholes
                  and jeeps.
                </span>
              </li>
              <li>
                <kbd>V</kbd>
                <span>Strafing run along the aim line, earned by kills.</span>
              </li>
              <li>
                <kbd>!</kbd>
                <span>
                  Red rings mark where grenades and mortar rounds will land.
                  Silence MG teams and mortar crews first.
                </span>
              </li>
            </ul>
          )}
          <button
            className="pillbox-primary"
            onClick={start}
            disabled={!loaded}
          >
            {loaded ? 'Man the machine gun' : 'Preparing the position…'}
            <ArrowUpRight size={20} />
          </button>
          <button className="pillbox-back" onClick={onReturn}>
            <ChevronLeft size={16} />
            Back to main menu
          </button>
          <p className="pillbox-credit">
            Gunshot:{' '}
            <a
              href="https://opengameart.org/content/light-machine-gun"
              target="_blank"
              rel="noreferrer"
            >
              KuraiWolf
            </a>{' '}
            ·{' '}
            <a
              href="https://creativecommons.org/licenses/by/4.0/"
              target="_blank"
              rel="noreferrer"
            >
              CC BY 4.0
            </a>{' '}
            · edited for automatic fire
          </p>
        </section>
      )}
      {hud.status === 'resupply' && !error && (
        <div className="pillbox-overlay">
          <section className="pillbox-result pillbox-supplies">
            <Shield size={30} />
            <p className="pillbox-eyebrow">WAVE {hud.wave} REPELLED</p>
            <h2>Prepare the position.</h2>
            <div className="pillbox-result-stats pbx-wave-stats">
              <span>
                <b>{hud.waveKills}</b>Stopped
              </span>
              <span>
                <b>
                  {hud.waveShots
                    ? Math.round((hud.waveHits / hud.waveShots) * 100)
                    : 0}
                  %
                </b>
                Accuracy
              </span>
              <span>
                <b>×{hud.waveStreak}</b>Best streak
              </span>
              <span>
                <b>{hud.waveVehicles}</b>Jeeps
              </span>
              <span>
                <b className={hud.waveDamage > 30 ? 'danger' : ''}>
                  −{hud.waveDamage}
                </b>
                Bunker damage
              </span>
            </div>
            <p>
              Bunker integrity {hud.health}%. Choose one benefit for the next
              assault; the gun cools and you draw three rifle grenades either
              way.
            </p>
            <div className="supply-choices">
              <button onClick={() => resupply('repair')}>
                <b>Repair bunker</b>
                <span>Restore up to 35 integrity</span>
              </button>
              <button onClick={() => resupply('barrel')}>
                <b>Improve barrel</b>
                <span>Less heat per shot and faster cooling</span>
              </button>
              <button onClick={() => resupply('grenades')}>
                <b>Extra grenades</b>
                <span>Start the next wave with five</span>
              </button>
            </div>
            <button className="pillbox-back" onClick={onReturn}>
              Return to main menu
            </button>
          </section>
        </div>
      )}
      {(paused || finished || error) && (
        <div className="pillbox-overlay">
          <section className="pillbox-result">
            <Shield size={30} />
            <p className="pillbox-eyebrow">
              {error
                ? 'GRAPHICS INTERRUPTED'
                : paused
                  ? 'ALL STATIONS HOLDING'
                  : hud.status === 'won'
                    ? campaign
                      ? 'STAGE 4 COMPLETE'
                      : 'MISSION COMPLETE'
                    : 'POSITION OVERRUN'}
            </p>
            <h2>
              {error
                ? 'Stand by.'
                : paused
                  ? 'Take a breath.'
                  : hud.status === 'won'
                    ? 'The line holds.'
                    : 'The line was breached.'}
            </h2>
            <p>
              {error ||
                (paused
                  ? 'The assault is paused. Resume when you are ready.'
                  : hud.status === 'won'
                    ? campaign
                      ? 'The pillbox held. Switch sides and enter the bunker with the Allied forces.'
                      : 'The landing assault is defeated. Your pillbox holds the defense line.'
                    : 'Watch the closest soldiers, catch them between cover, and manage your barrel heat.')}
            </p>
            {!paused && !error && (
              <div className="pillbox-result-stats">
                <span>
                  <b>{hud.score}</b>Score
                </span>
                <span>
                  <b>{hud.kills}</b>Stopped
                </span>
                <span>
                  <b>
                    {hud.shots ? Math.round((hud.hits / hud.shots) * 100) : 0}%
                  </b>
                  Accuracy
                </span>
                <span>
                  <b>×{hud.bestStreak}</b>Best streak
                </span>
              </div>
            )}
            {touch && hud.status === 'paused' && (
              <div>
                <TouchResponsePicker />
              </div>
            )}
            <button
              className="pillbox-primary"
              onClick={
                error
                  ? () => window.location.reload()
                  : paused
                    ? pause
                    : (next ?? start)
              }
            >
              {paused || next ? <Play size={18} /> : <RotateCcw size={18} />}
              {error
                ? 'Reload game'
                : paused
                  ? 'Resume defense'
                  : next
                    ? 'Stage 5 — Beneath the guns'
                    : 'Retry Stage 4'}
            </button>
            <button className="pillbox-back" onClick={onReturn}>
              Return to main menu
            </button>
          </section>
        </div>
      )}
      {!ready && !finished && hud.status !== 'resupply' && (
        <div className="pillbox-tactics">
          <button
            className={hud.grenadeReady ? '' : 'reloading'}
            onClick={grenade}
            disabled={!playing || !hud.grenadeAmmo || !hud.grenadeReady}
            aria-label={`Throw rifle grenade, ${hud.grenadeAmmo} remaining`}
          >
            <kbd>G</kbd> Grenade <b>{hud.grenadeAmmo}</b>
          </button>
          <button
            className={hud.airSupportCharges && !hud.airStrike ? 'charged' : ''}
            onClick={support}
            disabled={
              !playing || !hud.airSupportCharges || Boolean(hud.airStrike)
            }
            aria-label={
              hud.airSupportCharges
                ? 'Call strafing run'
                : `Strafing run, ${Math.min(SUPPORT_REQUIRED, hud.supportProgress)} of ${SUPPORT_REQUIRED} kills`
            }
          >
            <kbd>V</kbd>{' '}
            {hud.airStrike
              ? 'Inbound'
              : hud.airSupportCharges
                ? 'Strafing run'
                : 'Air support'}
            {!hud.airStrike && !hud.airSupportCharges && (
              <i
                className="pbx-charge"
                style={{
                  ['--charge' as string]: `${Math.min(100, (hud.supportProgress / SUPPORT_REQUIRED) * 100)}%`,
                }}
              />
            )}
          </button>
        </div>
      )}
      {touch && playing && (
        <TouchControls
          onAim={() => {}}
          onAimDrag={swipeAim}
          onFire={(value) => {
            touchFiring.current.set(value);
          }}
          fireLabel={hud.overheated ? 'Cooling' : 'Fire'}
          fireDetail={hud.overheated ? 'Let barrel cool' : 'Hold for bursts'}
          hot={hud.overheated}
        >
          <span>
            Bunker <b>{hud.health}%</b>
          </span>
          <meter
            aria-label="Bunker integrity"
            min={0}
            max={100}
            value={hud.health}
          />
          <span>
            Heat <b>{Math.round(hud.heat)}%</b>
          </span>
          <meter
            className="touch-heat"
            aria-label="Barrel temperature"
            min={0}
            max={100}
            value={hud.heat}
          />
        </TouchControls>
      )}
      {!ready && !touch && (
        <footer className="pbx-gauges">
          <section className={hud.health <= 40 ? 'danger' : ''}>
            <span>Bunker</span>
            <strong>
              {hud.health}
              <small>%</small>
            </strong>
            <meter
              aria-label="Bunker integrity"
              min={0}
              max={100}
              value={hud.health}
            />
          </section>
          <section
            className={`pbx-heat ${hud.overheated ? 'danger' : hud.heat > 70 ? 'warn' : ''}`}
          >
            <span>Barrel</span>
            <strong>
              {hud.overheated ? 'Cooling' : hud.heat > 70 ? 'Hot' : 'Ready'}
            </strong>
            <meter
              aria-label="Barrel temperature"
              min={0}
              max={100}
              value={Math.min(100, hud.heat)}
            />
          </section>
        </footer>
      )}
      {!ready && !touch && (
        <div className="pbx-keyboard-aim">
          <label htmlFor="beach-bearing">Traverse</label>
          <input
            id="beach-bearing"
            type="range"
            min={AIM_BOUNDS.minX}
            max={AIM_BOUNDS.maxX}
            step={0.5}
            value={hud.aimX}
            disabled={!playing}
            onChange={(e) => {
              pointerAim.current.clear();
              aimPillbox(
                battle.current,
                Number(e.target.value),
                battle.current.aimZ,
              );
              publish();
            }}
          />
          <label htmlFor="beach-range">Range</label>
          <input
            id="beach-range"
            type="range"
            min={-AIM_BOUNDS.maxZ}
            max={-AIM_BOUNDS.minZ}
            step={0.5}
            value={-hud.aimZ}
            disabled={!playing}
            onChange={(e) => {
              pointerAim.current.clear();
              aimPillbox(
                battle.current,
                battle.current.aimX,
                -Number(e.target.value),
              );
              publish();
            }}
          />
        </div>
      )}
      {playing && !touch && (
        <div className="pillbox-controls pbx-legend">
          Mouse aim · Hold to fire · Wheel range <span>G</span> Grenade{' '}
          <span>V</span> Air support <span>ESC</span> Pause
        </div>
      )}
    </main>
  );
}
