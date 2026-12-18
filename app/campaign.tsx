'use client';
import { lazy, Suspense, useReducer, useState } from 'react';
import { campaignReducer, INITIAL_CAMPAIGN } from '@/lib/campaign';
import NavalGame from './naval-game';
const PillboxGame = lazy(() => import('./pillbox-game'));
const FlakGame = lazy(() => import('./flak-game'));
const AirGame = lazy(() => import('./air-game'));
const TankGame = lazy(() => import('./tank-game'));
const BunkerGame = lazy(() => import('./bunker-game'));

export default function Campaign() {
  const [{ mission, campaign }, dispatch] = useReducer(
    campaignReducer,
    INITIAL_CAMPAIGN,
  );
  const [cargo, setCargo] = useState(0);
  const menu = () => {
    setCargo(0);
    dispatch({ type: 'menu' });
  };
  const advance = () => dispatch({ type: 'advance' });
  return mission === 'naval' ? (
    <NavalGame
      campaign={campaign}
      onSelect={(mission, campaign) =>
        dispatch({ type: 'begin', mission, campaign })
      }
      onContinue={advance}
    />
  ) : mission === 'flak' ? (
    <Suspense
      fallback={<div className="air-loading">Preparing the battery…</div>}
    >
      <FlakGame campaign={campaign} onContinue={advance} onReturn={menu} />
    </Suspense>
  ) : mission === 'air' ? (
    <Suspense
      fallback={<div className="air-loading">Preparing air assault…</div>}
    >
      <AirGame
        campaign={campaign}
        onContinue={(count) => {
          setCargo(count);
          advance();
        }}
        onReturn={menu}
      />
    </Suspense>
  ) : mission === 'tank' ? (
    <Suspense
      fallback={<div className="air-loading">Preparing the Sherman…</div>}
    >
      <TankGame campaign={campaign} onReturn={menu} />
    </Suspense>
  ) : mission === 'bunker' ? (
    <Suspense
      fallback={<div className="air-loading">Preparing the bunker…</div>}
    >
      <BunkerGame
        onReturn={menu}
        campaign={campaign}
        onBreakout={
          campaign
            ? advance
            : () =>
                dispatch({ type: 'begin', mission: 'tank', campaign: false })
        }
      />
    </Suspense>
  ) : (
    <Suspense
      fallback={<div className="air-loading">Preparing the position…</div>}
    >
      <PillboxGame
        deniedCargo={campaign ? cargo : 0}
        onContinue={advance}
        campaign={campaign}
        onReturn={menu}
      />
    </Suspense>
  );
}
