# Playability, graphics and sound review — 2026-12-11

A stage-by-stage review of the local development build at 1280×720, 844×390 and 390×844, followed by the changes made in response. Each stage was played before and after in the in-app browser. What was not checked is listed at the end.

## What the review found

| Stage              | Before                                                                                                                                                                      | Verdict              |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| 1 Naval battle     | Handsome scene, clear gunnery loop. Hull integrity fell with almost no on-screen cue.                                                                                       | Good; feedback gap   |
| 2 Hold the skies   | The gun was a near-black block over the lower-middle of the view. Aircraft were tiny, with no lead help or hit confirmation.                                                | Weak                 |
| 3 Air assault      | The cockpit frame hid half the view, targets were specks, and steering was relative mouse movement without pointer lock. A straight flyer died to flak in about 17 seconds. | Weakest, as reported |
| 4 Hold the beach   | Flat, plain beach; the HUD covered the bottom quarter; integrity dropped without explanation.                                                                               | Plain                |
| 5 Beneath the guns | Best-looking stage. A player who paused to read the HUD at the spawn point was dead in about 15 seconds.                                                                    | Good; unfair opening |
| 6 Breakout         | Solid but flat, with weak cannon effects.                                                                                                                                   | Decent               |

## Stage 3 — Air assault (the bombing run)

The stage was rebuilt around one idea: **point at what you want to hit**.

- **Camera.** A chase camera behind the aircraft is the default; **C** (or the header button) switches to the cockpit. The whole approach is visible, and the aircraft's bank shows which way it is sliding.
- **Flying.** The mouse position is the sight. The aircraft slides toward it and the guns converge on it; keys, the touch pad and a drag anywhere on a phone move the same sight and let it spring back to centre. Altitude is automatic, so the bomb ring always sits the same distance ahead.
- **Guns.** The sight snaps onto a target it nearly touches and leads it. On touch the guns fire by themselves while locked.
- **Bombs.** The ground ring turns red, reads DROP and sounds a tone when a target is inside the blast. The racks reload to four bombs for every pass instead of six for the mission, so no pass is flown empty.
- **Flak.** Each committed burst is marked with a red disc at flight level that tightens as the fuse runs down, with a banner while one is live. Damage per burst is lower and the first pass fires more slowly.
- **Reward.** Kill feed, streak multiplier (up to double), pass progress bar, a boss bar for the command transport, accuracy and best streak on the result screen.
- **Effects and sound.** Fireballs that turn to smoke columns, shock rings, water spray, debris embers, a smoke trail from a damaged aircraft, camera kick; synthesized hit ticks, bomb whistle, lock tone, flak warning and near-miss bursts, and an engine that changes pitch in a turn.
- **Models.** Landing craft are now lofted hulls with a raked bow, hinged ribbed ramp that drops when beached, boot-topping, hull numbers, tyre fenders, gun tubs, an engine deck and either four files of infantry or three canvas-topped trucks. Trucks, the flak emplacement, the supply dump and the command transport were rebuilt to match.

Files: `app/air-game.tsx`, `app/air.css`, `lib/air/{flight,weapons,simulation,targets,scene,effects,audio,art,chase-plane,landing-craft,transport-hull,types}.ts`.

Measured: an unattended weaving bot (no target knowledge) finished all three passes with 76% aircraft, 14 targets and 2,965 points, and lost only because it spent its bombs before the command transport. The existing input-only benchmark in `lib/air/mission.test.ts` still wins an unmodified mission. The numbers in `docs/stage-3-validation.md` describe the previous six-bomb rules.

## Stage 2 — Hold the skies

- A new four-barrel mount with lathe-turned barrels, an open cradle and low shields replaces the black block; the eye rides the cradle, so the sky is visible at every elevation.
- Aircraft and paratroopers are 1.6× larger. Each aircraft carries a gold lead mark that turns red when the sight is on it; edge arrows point to threats outside the view.
- A forgiving fuse (wider on touch), near-miss bursts, shootable bombs with an alarm, manual reload on **R**, score and streak, a raid banner with a 10% repair between raids, and a star-rated summary with a stored best score.
- Pooled smoke, fire, sparks and debris; per-barrel recoil and muzzle light; fleet silhouettes on the horizon.
- The stage has its own synthesized sound set instead of borrowing the pillbox samples.

Files: `app/flak-game.tsx`, `app/flak.css`, `lib/flak/{simulation,scene,art,audio}.ts`.

## Stage 1 — Naval battle

- An **Incoming fire · _ship_** banner with a bar that runs down over the shell's flight, so hull damage is no longer a surprise.
- A red edge flash and a camera jolt when the hull is struck.
- A hit marker on the reticle when a salvo lands, in red when the ship sinks.

Files: `app/naval-game.tsx`, `app/naval.css`, `lib/naval/scene.ts`.

## Stage 5 — Beneath the guns

- Guards who have not been shot at cannot fully spot the player for the first four seconds after entry. Firing first still alerts them at once.

Files: `lib/bunker/simulation.ts`.

## Stage 6 — Breakout

- **Fairer opening.** Rocket range is shorter, a rocket breaks a track only from the flank or rear, and a broken track limps at 30% speed instead of 8%. Reload is 3 s and repair 3.5 s.
- **Readable threats.** A glint and a banner when a crew takes aim, arrows toward anything aiming at the tank, an arc showing where a hit came from, and a compass strip with the objective bearing and distance.
- **A fuller ending.** The hold now brings an armoured counterattack that must be destroyed; the debrief shows score, statistics and a medal.
- **Village.** Varied houses with shopfronts, a church by the bridge, hedgerows, wrecks, telegraph wires, craters and crushable props; road wear and a field patchwork on the ground.
- **Cannon.** Muzzle blast with a ground dust ring, a visible round, per-surface impacts, burning wrecks and a turret-pop when the enemy tank dies.
- **Sound.** Synthesized engine that follows the throttle, track clatter, turret whine, cannon report and tail, impact and warning cues layered on the existing samples.
- **Phone.** Both orientations re-laid so the tank is clear of the pads; the briefing fits a 390 px tall screen.

Files: `app/tank-game.tsx`, `app/tank.css`, `lib/tank/{simulation,map,art,terrain,scene,scenery,particles,audio}.ts`.

Measured: a scripted run with perfect aim won in 1:48 with 60% armour; a run that drove up the street without firing was knocked out at 0:47. Human difficulty sits somewhere between and was not hand-tested.

## Stage 4 — Hold the beach

- **Explained damage.** Each hit on the bunker shows what caused it and from which side, with a side-weighted flash and chips off the matching embrasure cheek. Red rings mark where grenades and mortar rounds will land; chips at the edge of the view call out jeeps, MG teams and mortar crews.
- **Fairer first wave.** Rifles hurt the bunker only at closer range, craft gunners do damage on every other burst, the first jeep arrives later, and grenades and mortars hit less hard with a longer wind-up. A breach still costs 60 integrity, as before.
- **Gun feel.** Tracers that travel, impacts timed to arrival on sand, water and metal, a larger muzzle flash, barrel-heat smoke, hit and kill marks on the reticle, kill streaks and a kill feed.
- **Beach.** Low-sun sky with clouds, warm key light with fitted shadows, wet sand at the surf, smoke columns and fires on wrecks, scorch marks, incoming tracers.
- **HUD.** Two corner gauges and the tactics buttons replace the full-width bar; a wave banner and a resupply panel with wave statistics; the briefing fits 1280×720.
- **Sound.** A synthesized cue layer (gun tail, hits, incoming cracks, blasts by distance, mortar whistle, wave and alarm cues) and an ambient surf-and-battle bed.
- **Fix.** A landing-craft wake shader produced NaN and blacked out the canvas with bloom on.

Files: `app/pillbox-game.tsx`, `app/pillbox.css`, `lib/pillbox/{simulation,squad-tactics,combat-actions,landings,scene,terrain,infantry,landing-craft,audio,battle-sky,battle-smoke,scorch,types}.ts`.

Measured with a headless bot: a passive player loses at about 44 seconds; a novice clears wave 1 and loses in wave 2; average and good bots win all three waves.

Note: the README used to say setup timers and hit reports were deliberately absent from this stage. Hit marks on the reticle and call-outs at the HUD edge now exist; nothing floats over enemies in the battlefield.

## Checks run

| Check                                                                                                                    | Result                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `npm test`                                                                                                               | 293 tests, 293 pass                                                                     |
| `npx tsc --noEmit`                                                                                                       | no errors                                                                               |
| `npm exec oxlint -- app lib/campaign.ts lib/campaign.test.ts lib/naval lib/pillbox lib/air lib/bunker lib/flak lib/tank` | no findings                                                                             |
| `NEXT_PUBLIC_BASE_PATH=/BeachHead npm run build`                                                                         | completes; Vite's over-500 kB chunk warning is present and was not compared with `main` |

Every stage was started and played in the in-app browser at 1280×720 after the changes. Stages 3 and 6 were also replayed at 844×390 and 390×844. Stage 4's phone play layouts were checked by the agent that built them; the main session rechecked only its result panel at those sizes and fixed an off-screen button there.

## Not verified

- **Sound.** No one listened to any of it. Cues were checked for signal level and errors only, so the mix is untested.
- **Real devices.** Phone layouts were checked by viewport emulation with synthetic pointer events. Real multi-touch, orientation changes and phone frame rate were not tested.
- **Frame rate.** Not measured. The browser pane was in the background for much of the session, so the later replays of Stages 2, 4 and 6 were stepped with an injected frame timer rather than watched in real time.
- **Hand-played difficulty.** Balance comes from scripted bots that either aim perfectly or not at all. A person has not played any stage start to finish.
- **Stage 3 pass 3.** The new command-transport hull was inspected in a model preview, not seen in a live third pass.
- **Stage 6.** The orchard route, repair flow, demolition-timer loss and precision sight were not exercised in the browser.
- **Stage 4.** The overheat lockout was not triggered in the browser.

## Left for later

- Stage 1 enemy shells still cannot be dodged; the fight is a damage race with better warning.
- Stage 2's gun still fills the lower-middle of the view, and bottom-edge threat arrows draw over it.
- Stage 3: a pilot who never moves is still shot down during pass 1 or 2.
- Stage 4's infantry are small at the far end of the beach, and one breach costs 60 integrity.
- `lib/pillbox/smolder.ts` is no longer used by the scene and is kept only because a test imports it.
- README screenshots for Stages 1 and 4 show the earlier look.
