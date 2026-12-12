import { useEffect, useState } from 'react';
import { Check, Play, RotateCcw } from 'lucide-react';
import { assetUrl } from '@/lib/asset-url';
import { missions, type Mission } from '@/lib/campaign';
import { campaignSave } from './campaign-save';
import './mission-menu.css';

export function MissionMenu({
  loaded,
  touch,
  select,
}: {
  loaded: boolean;
  touch: boolean;
  select: (id: Mission, campaign: boolean) => void;
}) {
  const [cleared, setCleared] = useState(0);
  useEffect(() => {
    const refresh = () => setCleared(campaignSave.read());
    refresh();
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, []);
  const next = missions[cleared];
  const resume = cleared > 0 && !!next;
  return (
    <section
      className="mission-menu"
      aria-label="Main menu"
      style={{
        backgroundImage: `url("${assetUrl('/cinematics/bunker-beach-before.jpg')}")`,
      }}
    >
      <div className="mission-layout">
        <div className="mission-intro">
          <h1>
            BEACH <span>HEAD</span>
          </h1>
          <p>
            {resume
              ? `Stage 0${cleared + 1} · ${next.title}`
              : !next
                ? 'Campaign complete'
                : 'One landing. Six missions.'}
          </p>
          <button
            className="campaign-tile"
            disabled={!loaded && !resume}
            onClick={() => select(next?.id ?? 'naval', true)}
          >
            <Play size={19} fill="currentColor" aria-hidden="true" />
            {!loaded && !resume
              ? 'Preparing…'
              : resume
                ? 'Resume campaign'
                : !next
                  ? 'Replay campaign'
                  : 'Play campaign'}
          </button>
          {resume ? (
            <button
              className="mission-restart"
              disabled={!loaded}
              onClick={() => select('naval', true)}
            >
              <RotateCcw size={15} /> Play from start
            </button>
          ) : (
            touch && (
              <span className="touch-menu-hint">Rotate for a wider view</span>
            )
          )}
        </div>
        <nav aria-label="Choose a single mission" className="mission-picker">
          <h2>Single missions</h2>
          <div className="mission-grid">
            {missions.map(({ id, title }, i) => (
              <button
                key={id}
                className="mission-tile"
                disabled={i === 0 && !loaded}
                aria-label={`Play Stage ${i + 1} — ${title}${i < cleared ? ', completed in campaign' : ''}`}
                onClick={() => select(id, false)}
              >
                <span
                  aria-hidden="true"
                  className="mission-art"
                  style={{
                    backgroundImage: `url("${assetUrl('/images/operation.webp')}")`,
                    backgroundPosition: `${(i % 2) * 100}% ${Math.floor(i / 2) * 50}%`,
                  }}
                />
                <span className="mission-number">
                  0{i + 1} {i < cleared && <Check size={15} strokeWidth={3} />}
                </span>
                <strong>{title}</strong>
              </button>
            ))}
          </div>
        </nav>
      </div>
    </section>
  );
}
