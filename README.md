<div align="center">
  <a href="https://dbbaskette.github.io/BeachHead/">
    <img src="docs/images/beach-head-banner.svg" width="100%" alt="Beach Head — Battle Stations. Four playable stages, from sea to flak to sky to beach. Play in your browser." />
  </a>

  <p><strong>A coastal battle, from the gun deck to the flak battery, cockpit and pillbox.</strong></p>

  <a href="https://github.com/dbbaskette/BeachHead/actions/workflows/pages.yml"><img src="https://github.com/dbbaskette/BeachHead/actions/workflows/pages.yml/badge.svg?branch=main" alt="Live build and GitHub Pages deployment status" /></a>
  <a href="https://github.com/dbbaskette/BeachHead/issues?q=is%3Aissue+is%3Aopen+label%3Astage-3-task"><img src="https://img.shields.io/github/issues/dbbaskette/BeachHead/stage-3-task?label=Air%20assault%20tasks%20open&amp;color=d0ad73&amp;style=flat-square" alt="Live count of open air-assault tasks" /></a>
  <a href="https://github.com/dbbaskette/BeachHead/issues?q=is%3Aissue+is%3Aclosed+label%3Astage-3-task"><img src="https://img.shields.io/github/issues-closed/dbbaskette/BeachHead/stage-3-task?label=Air%20assault%20tasks%20done&amp;color=619d8c&amp;style=flat-square" alt="Live count of completed air-assault tasks" /></a>

  <p><a href="https://dbbaskette.github.io/BeachHead/"><strong>▶ PLAY NOW</strong></a> &nbsp; · &nbsp; <a href="https://github.com/dbbaskette/BeachHead/issues/3">Air-assault roadmap</a> &nbsp; · &nbsp; <a href="#controls">Controls</a> &nbsp; · &nbsp; <a href="#run-locally">Run locally</a></p>
</div>

A 3D browser game inspired by **Beach-Head** and **Beach-Head II**. Lead the Allied fleet through a naval blockade, switch to a German fighter-bomber attacking the landing, then hold the German pillbox as troops reach shore. Textured battlefields, physically consistent weapon origins, smoke, persistent wrecks and spatial weapon effects bring the classic idea into a modern browser.

**Six stages are playable, including the Stage 5 radio-demolition mission and Stage 6 tank breakout.** Choose **Play campaign** for the full six-stage operation, or jump straight into any stage from the main menu. No installation or account is required to play. WebGL 2 and hardware acceleration are required.

## The campaign

<table>
  <tr>
    <td width="33%" valign="top">
      <a href="https://dbbaskette.github.io/BeachHead/"><img src="docs/images/stage-1-naval.png" width="100%" alt="Stage 1: naval gunnery from the Allied fleet." /></a>
      <h3>01 / Break the blockade</h3>
      <p><strong>ALLIED FLEET</strong></p>
      <p>Lead the invasion fleet toward shore. Set bearing and range, lead warships and correct your salvos from the splashes.</p>
    </td>
    <td width="33%" valign="top">
      <a href="https://dbbaskette.github.io/BeachHead/"><img src="docs/images/stage-3-air.jpg" width="100%" alt="Stage 3: the German fighter-bomber attacks the approaching Allied landing." /></a>
      <h3>03 / Break the landing</h3>
      <p><strong>GERMAN AIRCRAFT</strong></p>
      <p>Switch sides. Fly three guided passes from a chase camera, strafe landing craft and drop four bombs a pass to break up the approaching assault.</p>
    </td>
    <td width="33%" valign="top">
      <a href="https://dbbaskette.github.io/BeachHead/"><img src="docs/images/stage-2-beach.png" width="100%" alt="Stage 4: the German pillbox holds against troops reaching the beach." /></a>
      <h3>04 / Hold the beach</h3>
      <p><strong>GERMAN PILLBOX · FINAL STAND</strong></p>
      <p>Hold through three waves as the landing reaches shore. Infantry use cover and smoke; stop jeeps, manage gun heat and defend the line.</p>
    </td>
  </tr>
</table>

The campaign tells one fictional landing from opposing viewpoints: Allied naval approach, German antiaircraft defense, German air attack, then German beach defense. After beach defense, switch back to the Allies for the bunker and tank missions. Completing Breakout finishes the campaign. Each stage keeps its own starting forces and ammunition.

Actual gameplay captures. All stages keep floating enemy labels, health bars and hit reports out of the battlefield. Read damage from impacts, smoke and wreckage; weapon instruments stay at the edges.

## Hold the Skies — Stage 2

[![Hold the Skies gameplay: coastal antiaircraft guns, WWII transports and descending parachutes.](docs/images/stage-2-flak.jpg)](https://dbbaskette.github.io/BeachHead/)

Man a German four-barrel coastal antiaircraft battery through three raids. Each raid is heavier than the last: 35 aircraft in all. Bombers come with fighter escorts flying in twos and threes that peel off one after another and dive on the battery, with a warning before they open fire; shooting the escort first saves the battery from strafing, shooting the bomber first stops the bomb. Transports drop paratroopers who land on the beach and dunes, run or wade toward the battery and throw charges when they arrive, so lower the guns and rake the beach. Track aircraft by eye. The sight flashes on a hit, arrows at the screen edge point to threats outside the view, and a falling bomb can be shot down. Kills build a score streak, the battery is patched up between raids, and the mission ends with a star rating. The gun reloads its 80-round magazines automatically, or early with **R**.

- **Desktop:** mouse or WASD / arrows to aim, hold click / Space to fire, R to reload, right-click or Z for the precision sight, Shift for slower keyboard aim, Esc to pause.
- **Mobile:** hold and move the left aim pad, hold Fire with the other thumb, or swipe the sky. The optic button narrows the view for precision. Quick taps also fire.
- Detailed period aircraft, framed glazing, radial engines, propellers, tapered wings, Allied markings, swaying parachutes, impact smoke, falling wrecks, flak clouds, textured gun metal, concrete and sandbags.

The campaign runs **Naval battle → Hold the skies → Air assault → Hold the beach → Beneath the guns → Breakout**. A win saves the furthest completed campaign stage on this device. Resume starts the next mission from its briefing. Replaying earlier stages or selecting a single mission keeps the checkpoint. When browser storage is blocked, progress lasts for the current visit.

Choose **Fine**, **Normal** or **Quick** on the touch menu or pause screen to adjust swipes and stick response across the six stages. Full stick travel and walking or driving speed stay the same.
 [Design, visual references and verification](docs/hold-the-skies.md).

## Stage 5: Beneath the guns — Radio silence

![Stage 5 concept artwork: a first-person view inside a coastal gun emplacement with tunnels below.](public/images/stage-4-bunker-concept.jpg)

Infiltrate a twelve-area underground bunker with a barracks, infirmary, stores, records vault, generator room and radio command room. The east wing forms a second route through the complex. Find the radio racks, plant **two demolition charges**, and return to the gun-room exit within 90 seconds. Surviving guards search the junction once both charges are armed.

Press **C** to equip charges, **E** to plant a nearby charge or open a door, **G** to throw a grenade, and **M** for the floor plan. Stay still for the short planting animation. Touch controls have separate charge and contextual placement buttons. Medical supplies and ammunition are available in the infirmary and records vault.

Escaping triggers a fourteen-second exterior cinematic across the Normandy landing beach: wrecked tanks, damaged landing craft and fallen troops below the collapsing cliff gun emplacement. The finale combines generated photographic plates with animated smoke and debris, supports pause/skip and reduced motion, and ends on mission completion. Play Stage 5 directly or continue from the beach.

![Normandy landing beach beneath the coastal battery during the demolition finale.](public/cinematics/bunker-beach-blast.jpg)

[Mission layout, controls and asset provenance](docs/bunker-radio-mission.md).

**Desktop:** WASD moves, mouse looks, click fires, R reloads, and Esc pauses. Arrow keys aim in all directions; Space fires and Shift slows aiming. If the browser cannot capture the pointer, drag the view to look. **Mobile:** the left pad walks, the right pad turns and aims, and the separate Fire button shoots. Walk and turn together, or drag the view to look. Tap the ammo counter to reload.

Guards now recognize threats, turn and raise their weapons, react to nearby gunfire, and search the last place they saw you. Hits interrupt their aim; three grounded fall models combine a backward stumble, knee-first buckle and sideways collapse with a firm torso, limited joints and physical settling. Rapid hits accumulate recoil, and later rounds continue to affect the falling body. Rifles fall separately; directional blood spray marks nearby surfaces and impacts raise dust. Grenade blasts can lift bodies into nearby walls. Keyboard-only play uses WASD to move, arrow keys to aim, Space to fire, Shift for fine aim and R to reload. [Behavior and animation details](docs/tunnel-guard-reactions.md). [Fall research and models](docs/grounded-fall-research.md).

**The image above is concept artwork, not a screenshot of the prototype. The full Stage 5 mission is still in development.** [Artwork provenance and prompt](docs/stage-4-concept.md).

## Stage 6: Breakout

Command a Sherman through a compact Normandy village after the cliff guns fall. Follow the exposed high street or the western orchard lane, crush fences and low walls, and engage rocket crews, antitank guns and an enemy tank. Destroy the demolition post beside the stone bridge before its timer expires, enter the bridge square, then hold for 40 seconds against a counterattack and clear its remaining defenders. The orchard lane has one repair supply point. A compass strip shows the bearing and distance to the objective, arrows mark crews that are aiming at you, and an arc shows where a hit came from.

**Desktop:** WASD drives/steers independently of the turret. Mouse or arrows aim; click / Space fires; Q switches cannon/MG; R repairs damaged components while stationary; Z or right-click zooms, C centers the turret, M shows the route map, and Esc pauses. The repair button also starts a cancellable repair. **Mobile:** left pad drives, right pad or a battlefield swipe aims, and the separate Fire button shoots. Dragging on Fire also aims, so one thumb can aim/fire while the other drives. Switch and Repair buttons stay beside the pads.

Frontal armor reduces damage; a rocket into the flank or rear can break a track, which leaves the tank limping at reduced speed, and enemy tank hits can slow the turret. Repairs take 3.5 seconds and movement or firing interrupts them. The mission ends with a scored debrief and a medal. Hits tear openings in house walls, exposing brickwork and leaving rubble below. Two cannon hits in the same spot can open a firing lane through a house. Once the bridge alarm sounds, reversing leaves the clock running. A nonlethal cannon hit on the demolition post buys 20 seconds once. Tracks and road wheels animate, and recoil, dust, muzzle flashes and wreck smoke respond to combat. No enemy health labels appear in the field of view. Choose Stage 6 directly or continue from a Stage 5 victory.

[Implementation and verification notes](docs/stage-6-breakout.md).

## Air assault — Stage 3

[![Stage 3 gameplay: a fighter-bomber banks above landing craft, with separate gun and bomb aiming marks.](docs/images/stage-3-air.jpg)](https://dbbaskette.github.io/BeachHead/)

**PLAYABLE · GUIDED FIGHTER-BOMBER MISSION**

Fly three guided passes across the bay, along the beach and against the striped command transport. Steer the plane with the mouse, WASD or the arrow keys. The plane banks and pitches as you move and settles into a shallow dive when you let go. The white crosshair follows the nose. Holding Strafe fires both streams forward toward a fixed point. Keep steering through extraction. If you lose on the last pass, retry it with the same remaining health and enemy defenses. Destroy loaded carriers to delay southern flak and, on continuing directly into campaign Stage 4, delay the first jeep by seven seconds.

The amber ring previews where a bomb released now would land. Each bomb carries the plane’s motion at release and falls independently as you fly on. A green **DROP** cue and a tone signal a possible hit. Red circles warn of incoming flak. Each pass starts with **four bombs**. Destroy the command transport and survive the exit to win. Press **C** to switch between chase and cockpit views. The mission lasts about **2½ minutes** at normal speed.

On phones, **Smooth** steering is the default. Move the pad up to climb or down to dive. Small movements make fine adjustments. Release the pad to settle at the new height. Swipe the sky to set a course and altitude, or tap to pick a lane. **Focus** slows the action to 65% speed until you tap it again or finish the pass. Pause to choose **Level only** for horizontal steering or **Full range** for steeper climbs and dives.

[Validation and measured limits](docs/stage-3-validation.md) · [Flight and asset notes](docs/air-assets.md) · [Remaining playtest work](https://github.com/dbbaskette/BeachHead/issues/12)

[Read the mission design](docs/stage-3-air-assault-plan.md) · [Implementation plan](docs/superpowers/plans/2026-09-30-stage-3-air-assault.md) · [Issue dependency index](docs/stage-3-issues.md)

## Controls

| Action | Stage 1 — Naval battle | Stage 3 — Air assault | Stage 4 — Beach defense |
| --- | --- | --- | --- |
| Aim / fly | Mouse; WASD / arrows | Move the mouse or use WASD / arrows to steer | Mouse; WASD / arrows |
| Fire guns | Hold left mouse or Space | Hold left mouse or **F** | Hold left mouse or Space |
| Range / altitude | Mouse wheel; W/S | W/S or up/down arrows | Mouse wheel; W/S |
| Fine control | Shift / right mouse | Hold Shift for smaller adjustments | Small pointer movements |
| Special actions | Z: optic · Tab: target | **Space / right click: drop one bomb** · C: chase / cockpit view | G: grenade · V: air support |
| Pause | Escape / pause button | Escape / pause button | Escape / pause button |
| Leave the mission | Main menu / pause menu | Main menu / pause menu | Main menu / pause menu |

All stages have visible controls, mute and reduced-motion support. Leaving the tab pauses combat. Focused buttons retain normal keyboard behavior.

**Phones and tablets:** the game automatically switches to touch controls with a clear central view. In Stage 1, gently move and hold the left pad to aim; hold Fire to shoot again after reloading, tap the target readout to cycle ships, and tap the optic for a closer view. In Stage 3, slide the pad in any direction to fly. Tap Focus for more time to make a correction. Hold Strafe to fire. When the approach countdown ends, touch **Bomb** once per release. You can keep steering with your other thumb. The gold marker follows the newest bomb while it is visible, and the top readout confirms release and impact. In Stage 4, swipe the left pad to aim: the sight stops when your thumb stops. Lift and swipe again to keep moving. Hold Fire with your other thumb, use short bursts, and tap the grenade / air-support buttons beside the controls (above them in portrait). Both thumbs work independently, and dragging the battlefield also adjusts aim without firing.

Portrait and landscape are supported; landscape offers the widest view. Menus scroll on small screens, controls respect screen notches, and rotating or leaving the app pauses combat. Mobile rendering uses a lower pixel-density cap and shadow resolution. Device performance and touch feel still depend on the browser and hardware.

<details>
<summary><strong>Field notes: naval gunnery</strong></summary>

- Sink all three warships before your ship is destroyed. You have unlimited shells and a 2.2-second reload. Impact fires follow the struck part of the hull; sinking ships list, flood and leave drifting wreckage.
- Vanguard is under your sights at the start. Corsair accelerates after the first splash. Hitting a ship while it is ranging you interrupts its salvo.
- Lead a moving target, then watch where the splashes fall to correct bearing and range. Tracking reports a target's position without automatically aiming at it.
- The gun pose, muzzle flashes and shell launch share one firing solution. Flight timing and gun elevations are compressed for arcade play.
- Vertical mouse aiming compensates for perspective at longer ranges. The visible cursor updates every rendered frame.
- Standalone Stage 1 ends at mission selection; a campaign victory switches to the German coastal antiaircraft battery in Stage 2.

</details>

<details>
<summary><strong>Field notes: holding the beach</strong></summary>

- Fire controlled bursts. Overheating locks the gun until it cools; a better barrel can be chosen between waves.
- Soldiers occupy foxholes, peek and duck. Catch them exposed or use a rifle grenade to clear cover. Bullets pass through smoke; terrain and cover can protect soldiers.
- Toggle 2× to check the ramps. Each boat unloads independently. Jam a ramp to buy seven seconds or silence its gunner. Stop reinforcement jeeps before they unload and watch for squads taking cover behind wrecks. Watch for grenade throws and mortar or MG crews.
- G throws a rifle grenade toward your aim point, up to 115 m. V calls earned air support along the aimed line. Both actions also have buttons.
- After each wave, choose bunker repair, an improved barrel or extra grenades. Hold through three waves; retry starts Stage 4 again.
- Red rings on the sand mark where a grenade or mortar round will land. Chips at the edge of the view call out jeeps, MG teams and mortar crews by flank, and a note names what just hit the bunker and from which side.
- Kills build a streak that adds to the score; the reticle confirms hits and shows barrel heat.
- Enemy labels and health bars are intentionally absent from the battlefield itself.

[Detailed combat rules and tuning](docs/stage-2-threats.md)

</details>

## Run locally

Use **Node 22.13+** and npm.

```sh
npm ci
npm run dev -- --port 3077
```

Open the local URL printed by the server. The game uses React, TypeScript, Three.js and Vinext/Vite. Combat simulation is separated from rendering and audio.

<details>
<summary><strong>Checks, deployment and project map</strong></summary>

```sh
npm test
npm run typecheck
npm exec oxlint -- app lib/campaign.ts lib/campaign.test.ts lib/naval lib/pillbox lib/air lib/bunker lib/flak lib/tank
NEXT_PUBLIC_BASE_PATH=/BeachHead npm run build
```

The Pages workflow runs these checks and publishes `dist/client/` after a push to `main`. Its live badge is at the top of this README. A normal development build uses the root URL. Asset paths use `lib/asset-url.ts` so the public game works under `/BeachHead/`.

| Area | Location |
| --- | --- |
| Campaign routing and game interfaces | `app/campaign.tsx`, `app/naval-game.tsx`, `app/pillbox-game.tsx`, `app/air-game.tsx` |
| Naval simulation, gun solution, scene, models and audio | `lib/naval/` |
| Infantry, cover, landing craft, terrain and beach combat | `lib/pillbox/` |
| Guided flight, ballistic weapons, coastal targets, effects and audio | `lib/air/` |
| Local textures, models and sound effects | `public/` |
| Designs, validation notes and asset provenance | `docs/` |

Simulation tests cover combat, progression, pause/retry, trajectories and resource cleanup. Browser checks cover rendering and input. Frame rate, balance and subjective sound quality still need measurement on the intended player hardware. The generated component catalog has existing lint findings outside the authored game paths; the scoped check above is the release gate.

Optional WebMCP controls support game status and actions in compatible browsers. Ordinary play does not depend on them. `.openai/hosting.json` retains the separate Sites deployment configuration; the public play link above uses GitHub Pages.

</details>

## Credits and provenance

Inspired by the original **Beach-Head** games. This is an original six-stage arcade game.

- [Naval visuals and textures](docs/visual-assets.md) · [Naval audio](docs/audio-assets.md)
- [Infantry assets](docs/infantry-assets.md) · [Beach surfaces and detail](docs/pillbox-visual-assets.md)
- [Pillbox audio sources and adaptations](docs/pillbox-audio-assets.md), including **Light Machine Gun** by **KuraiWolf**, CC BY 4.0
- README banner: original SVG artwork. Screenshots: current game captures. Live issue badges: [Shields.io](https://shields.io/).

---

<p align="center"><a href="https://dbbaskette.github.io/BeachHead/"><strong>TAKE YOUR STATION → PLAY BEACH HEAD</strong></a></p>
