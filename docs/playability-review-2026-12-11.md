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

---

# Round two — feedback after the first release

Feedback, in the player's words: Stage 2 "might be too easy", "paratroopers are gone", "maybe fighter squadrons support bombers"; Stage 3 "the ocean flickers where waves crash" and "controls are sort of hard"; Stage 5 "seems to hang every so often".

## Stage 2 — Hold the skies

**"Paratroopers are gone."** They were being shot before they could jump. Round one moved the transports' entry further out and made aircraft easier to hit, so a decent gunner killed every transport first. With the same scripted gunner, parachutes opened per game (of 28 possible) fell from 11.5 to 0.8. Transports now start dropping 0.8 s after they appear, so every raid has parachutes in the sky whatever the gunner does.

**Landed troops are now a threat you can see.** Before, a paratrooper who reached the ground vanished and the battery lost integrity at once. Now they land 70–190 m out, run across the dunes or wade through the surf, and throw a charge for 6% when they reach the battery. They can be shot directly or caught by a shell bursting within 3.6 m; the guns now depress ten degrees to reach the beach. An alarm counts the troops ashore and edge arrows point to them.

**Fighter escorts.** Bombers arrive with two or three fighters weaving on station. Each peels off in turn and dives on the battery: a howl, a "Fighter diving" alarm and a red lead mark give 1.8 s of warning before eight strafing rounds at 1.25% each. Killing the diver in that window cancels the burst. It is a real choice (competent scripted gunner, eight games): bombers first ended on 23% battery, escorts first on 55%.

**Harder.** 35 aircraft instead of 17 (7, 12 and 16 per raid); bombers about 13% faster; a tighter fuse allowance (1.1 on desktop, 2.4 on touch); 6% repair between raids instead of 10%. Raid 1 still introduces one threat at a time.

| Scripted gunner (10 games each)   | Wins  | Battery at end of wins |
| --------------------------------- | ----- | ---------------------- |
| Does nothing                      | 0/10  | —                      |
| Sloppy (4° aim error)             | 0/10  | —                      |
| Casual (2.5°), ignores the beach  | 0/10  | —                      |
| Casual (2.5°), shoots the beach   | 5/10  | 9%                     |
| Competent (1.5°)                  | 9/10  | 48%                    |
| Near-perfect (0.6°)               | 10/10 | 93%                    |
| Touch, casual, shoots the beach   | 10/10 | 33%                    |

Replayed in the browser at 1280×720: parachutes in raid 1, a bomber with two escorts, strafing damage, the troops-ashore alarm, the guns depressed onto wading and running troops. The phone layouts (844×390 and 390×844) were checked by the agent that built the stage.

## Stage 3 — Air assault

**Surf flicker.** The foam strip sits 12 cm above the water and the camera's depth range ran from 12 cm to 14 km, so at distance the two surfaces could not be told apart and swapped from frame to frame. The chase view now starts its depth range at 3 m and the foam is drawn with a depth offset.

| Frame-to-frame change (lower is steadier) | Surf  | Open sea | Land |
| ----------------------------------------- | ----- | -------- | ---- |
| Before                                    | 13.47 | 3.04     | 3.12 |
| After                                     | 3.69  | 2.74     | 3.01 |

Measured at the same moment of pass 1 by differencing consecutive 320×180 captures. The cockpit view keeps its 12 cm near plane (the cockpit frame needs it) and gets the depth offset only; it was not measured.

**Controls.** The old scheme asked for two different skills at once: the aircraft chased the cursor, the camera followed the aircraft, so the ground slid under a cursor that was held still; and bombs fell from the aircraft, so a hit needed the whole aircraft lined up while a second ring showed where that was.

- **One sight for both weapons.** A bomb is now thrown to land on the ring under the sight, anywhere from 80 to 560 m ahead and 150 m to either side. If the sight has locked a target, the throw leads it for the bomb's whole fall.
- **The aircraft leans, it does not chase.** It moves up to 60 m toward the sight (30% of the sight's offset), enough to slide clear of a flak disc, and the camera holds near the route centreline so the view stays still.
- **Sticky lock.** Once the sight has a target it tolerates 2.4× the usual drift before letting go.
- Briefing, hint and README text now say this. The touch pad is labelled Aim.

Checked in the browser at 1280×720 chase view (four pointed drops with the ring red, four kills), cockpit view (two drops, two kills) and 390×844 (layout and framing). `lib/air/simulation.test.ts` covers the throw, its far limit, the lead on a moving craft and the sticky lock.

## Stage 5 — Beneath the guns

**The hang.** Two shadow-casting lights were being switched on and off as the player moved: the daylight through the embrasure (off beyond the first tunnel) and the two nearest lamp shadows (off beyond 20 m). three.js builds its shaders for a specific set of lights, so each new combination recompiled every material on screen in one frame.

| Room tour, every room, four headings each | Shader compiles during play | Worst frame |
| ----------------------------------------- | --------------------------- | ----------- |
| Before                                    | 40                          | 2,499 ms    |
| After                                     | 0                           | about 60 ms |

- The light set is now constant. The embrasure light is dimmed to zero instead of hidden, and an idle lamp shadow is faded out and stops redrawing its map instead of being switched off.
- One throwaway frame is drawn behind the briefing with every room, guard and effect visible, so first blood, first dust, first grenade and the first step into each room no longer compile anything mid-fight.
- The "after" tour also fired in every room, threw a grenade and killed a guard. The one remaining slow frame (55–60 ms, once per run) had no slow graphics call in it and moved between runs; it looks like a garbage-collection pause and was not chased further.

Timings are from a development build in a background browser pane, so the absolute numbers are indicative. The compile counts do not depend on the machine. Lighting was compared against the released build at the same spot in the munitions room and looked the same.

## Round two — checks and gaps

`npm test` 305 pass; `npx tsc --noEmit` clean; oxlint no findings; production build completes.

Not verified:

- No person has played these changes. Stage 2 balance comes from scripted gunners, and the near-perfect one is barely hurt.
- Sound: the dive howl, assault blast and ground impacts were not listened to.
- Real phones: touch was checked by viewport emulation only.
- Stage 2's escort weave and bank happen 600–960 m out and were confirmed by test, not seen close up.
- Stage 3's cockpit-view surf was not measured, and a full three-pass mission was not flown by hand with the new controls.
- Stage 5 frame times are from a development build in a background pane.
