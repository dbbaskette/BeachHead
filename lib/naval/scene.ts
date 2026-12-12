import { mobilePixelRatio, TOUCH_LAYOUT_QUERY } from '../touch-input';
import { CoastalAtmosphere } from './atmosphere';
import { bakeCoastalEnvironment, COASTAL_SUN } from './daylight';
import * as THREE from 'three';
import { makeShip, makePlayerDeck, makeIsland, aimPlayerDeck } from './models';
import { createNavalMaterials, createCanopyTexture } from './materials';
import { enableWaterReflection, makeOcean, makeSky } from './ocean';
import { NavalEffects } from './effects';
import { ShipDamageVisuals } from './ship-damage';
import { ShellSplashVisuals, shellVisualScale } from './shell-splashes';
import { shellPosition, type Battle, type BattleEvent } from './simulation';
import { createBloomComposer } from '../post-processing';
import { TracerPool } from '../vfx';

export type ScreenPoint = { x: number; y: number; visible: boolean };
const NAVAL_UP = new THREE.Vector3(0, 1, 0);
export class NavalScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(46, 1, 0.5, 18000);
  private atmosphere = new CoastalAtmosphere(this.scene, 'naval');
  private sky = makeSky();
  private materials = createNavalMaterials();
  private canopy = createCanopyTexture();
  private touch = window.matchMedia(TOUCH_LAYOUT_QUERY);
  private ocean = makeOcean({
    reflection: 'planar',
    textureSize: this.touch.matches ? 256 : 512,
  });
  private player = makePlayerDeck(this.materials);
  private effects = new NavalEffects(this.scene);
  private shellSplashes = new ShellSplashVisuals(this.scene);
  private shipDamage = new ShipDamageVisuals(this.scene, this.effects);
  private ships = new Map<string, THREE.Group>();
  private shells = new Map<string, THREE.Group>();
  private shellGeo = new THREE.CapsuleGeometry(0.36, 4, 3, 8);
  private shellMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.9, 1.55, 0.85),
    toneMapped: false,
  });
  private enemyMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.9, 0.9, 0.42),
    toneMapped: false,
  });
  private shellTrails: TracerPool;
  private reticle: THREE.Mesh;
  private environment: THREE.WebGLRenderTarget;
  private muzzleLight = new THREE.PointLight('#ffbb62', 0, 90, 1.4);
  private blastLight = new THREE.PointLight('#ff9d42', 0, 240, 1.4);
  private post?: ReturnType<typeof createBloomComposer>;
  private width = 1;
  private height = 1;
  onResize?: () => void;
  private recoil = 0;
  private damage = 0;
  private visualTime = 0;
  private shadowReady = false;
  private lastShadowHeading = NaN;
  private lastShadowRange = NaN;
  private lastShadowScope = false;
  private scratchVec = new THREE.Vector3();
  private scratchDir = new THREE.Vector3();
  private liveShellIds = new Set<string>();
  private observer: ResizeObserver;
  private onLost = (event: Event) => {
    event.preventDefault();
    this.onError(
      'Graphics were interrupted. Reload the game to reconnect to your GPU.',
    );
  };
  constructor(
    private host: HTMLElement,
    private onError: (message: string) => void,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(
      mobilePixelRatio(
        window.devicePixelRatio,
        window.matchMedia(TOUCH_LAYOUT_QUERY).matches,
      ),
    );
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.9;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onLost);
    this.scene.fog = new THREE.FogExp2('#9eb9c0', 0.00016);
    const sky = this.sky;
    enableWaterReflection(sky);
    this.scene.add(sky, this.ocean.mesh, this.player.root);
    this.environment = bakeCoastalEnvironment(
      this.renderer,
      sky,
      '#243d45',
      18000,
    );
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 0.52;
    const hemi = new THREE.HemisphereLight('#c7e0e6', '#344a50', 0.8);
    enableWaterReflection(hemi);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight('#ffe2b5', 3.1);
    sun.position
      .copy(COASTAL_SUN)
      .multiplyScalar(95)
      .add(new THREE.Vector3(0, 0, -16));
    sun.target.position.set(0, 0, -16);
    sun.castShadow = true;
    const shadowSize = window.matchMedia(TOUCH_LAYOUT_QUERY).matches
      ? 1024
      : 2048;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    Object.assign(sun.shadow.camera, {
      left: -42,
      right: 42,
      top: 65,
      bottom: -65,
      near: 1,
      far: 190,
    });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.025;
    sun.shadow.radius = 2;
    enableWaterReflection(sun);
    this.scene.add(sun, sun.target, this.muzzleLight, this.blastLight);
    this.shellTrails = new TracerPool(this.scene, 32);
    if (!this.touch.matches) {
      this.post = createBloomComposer(this.renderer, this.scene, this.camera, {
        strength: 0.25,
        radius: 0.4,
        threshold: 1.15,
      });
    }
    this.scene.add(
      makeIsland(-1700, -2700, 1300, 350, 3, this.canopy),
      makeIsland(1900, -3400, 1700, 470, 9, this.canopy),
      makeIsland(50, -5100, 2000, 320, 5, this.canopy),
    );
    this.reticle = new THREE.Mesh(
      new THREE.RingGeometry(13, 14.2, 48),
      new THREE.MeshBasicMaterial({
        color: '#edc782',
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.reticle.rotation.x = -Math.PI / 2;
    this.scene.add(this.reticle);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
  }
  private resize() {
    this.width = this.host.clientWidth;
    this.height = this.host.clientHeight;
    this.camera.aspect = this.width / Math.max(1, this.height);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.width, this.height);
    this.post?.setSize(this.width, this.height);
    this.onResize?.();
  }
  project(x: number, y: number, z: number): ScreenPoint {
    const p = new THREE.Vector3(x, y, z).project(this.camera);
    return {
      x: (p.x * 0.5 + 0.5) * this.width,
      y: (-0.5 * p.y + 0.5) * this.height,
      visible:
        p.z > -1 && p.z < 1 && Math.abs(p.x) < 0.95 && Math.abs(p.y) < 0.95,
    };
  }
  event(event: BattleEvent, battle: Battle) {
    if (event.type === 'fired') {
      const shell = battle.shells.find((s) => s.id === event.shellId);
      if (!shell?.muzzles || !shell.direction) return;
      this.recoil = 1;
      const d = new THREE.Vector3(
        shell.direction.x,
        shell.direction.y,
        shell.direction.z,
      );
      for (const muzzle of shell.muzzles)
        this.effects.muzzle(new THREE.Vector3(muzzle.x, muzzle.y, muzzle.z), d);
      this.muzzleLight.position.copy(shell.muzzles[0]);
      this.muzzleLight.intensity = 380;
    }
    if (event.type === 'hit' || event.type === 'sunk') {
      const ship = battle.ships.find((s) => s.id === event.shipId);
      const mesh = this.ships.get(event.shipId);
      if (ship && mesh && (event.type === 'sunk' || ship.health > 0)) {
        mesh.position.x = ship.x;
        mesh.position.z = ship.z;
        mesh.rotation.y = -ship.heading;
        mesh.updateWorldMatrix(true, false);
        const p = event.localPoint;
        const worldHit = mesh.localToWorld(new THREE.Vector3(p.x, p.y, p.z));
        this.effects.explosion(worldHit, event.type === 'sunk');
        this.blastLight.position.copy(worldHit).setY(worldHit.y + 4);
        this.blastLight.intensity = event.type === 'sunk' ? 900 : 420;
      }
    }
    if (event.type === 'enemy-fired') {
      const ship = battle.ships.find((s) => s.id === event.shipId);
      if (ship)
        this.effects.muzzle(
          new THREE.Vector3(ship.x, 10, ship.z),
          new THREE.Vector3(-ship.x, 0, -ship.z).normalize(),
        );
    }
    if (event.type === 'miss') this.shellSplashes.impact(event.x, event.z);
    if (event.type === 'damaged') {
      this.damage = 1;
      this.effects.explosion(new THREE.Vector3(11, 5, -12));
      this.effects.splash(21, -30);
    }
  }
  reset() {
    // Ships have stable identities: reset their transforms instead of rebuilding shared resources.
    for (const mesh of this.ships.values()) {
      mesh.position.y = 0;
      mesh.rotation.x = mesh.rotation.z = 0;
      mesh.visible = true;
    }
    for (const mesh of this.shells.values()) this.scene.remove(mesh);
    this.shells.clear();
    this.effects.reset();
    this.shellSplashes.reset();
    this.shipDamage.reset();
    this.recoil = 0;
    this.damage = 0;
    this.muzzleLight.intensity = 0;
    this.blastLight.intensity = 0;
    this.shellTrails.clear();
  }
  render(battle: Battle, dt: number, reducedMotion: boolean, scope = false) {
    const activeDt = battle.status === 'paused' ? 0 : dt;
    this.visualTime += activeDt;
    const t = this.visualTime;
    this.ocean.update(t, battle, {
      x: 0,
      z: -13,
      heading: 0,
      length: 108,
      health: battle.health,
    });
    this.sky.material.uniforms.time.value = t;
    this.atmosphere.update(battle.time);
    this.recoil = Math.max(0, this.recoil - activeDt * 3.5);
    this.damage = Math.max(0, this.damage - activeDt * 1.6);
    this.muzzleLight.intensity = Math.max(
      0,
      this.muzzleLight.intensity - activeDt * 3400,
    );
    this.blastLight.intensity = Math.max(
      0,
      this.blastLight.intensity - activeDt * 2400,
    );
    const angle = THREE.MathUtils.degToRad(battle.heading),
      bob = reducedMotion ? 0 : Math.sin(t * 0.8) * 0.11;
    const wantedFov = scope ? 22 : 46;
    const nextFov =
      dt > 0
        ? THREE.MathUtils.damp(this.camera.fov, wantedFov, 15, dt)
        : wantedFov;
    if (Math.abs(nextFov - this.camera.fov) > 1e-4) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }
    // A shell striking the hull jolts the bridge, not just the horizon line.
    const jolt = reducedMotion ? 0 : this.damage * this.damage;
    this.camera.position.set(
      Math.sin(angle) * 1.4 + Math.sin(t * 53) * jolt * 0.45,
      16 + bob + Math.cos(t * 67) * jolt * 0.32,
      23,
    );
    this.camera.lookAt(
      Math.sin(angle) * 900,
      scope ? 12 : 10 + (!reducedMotion ? this.recoil * 2 : 0),
      23 - Math.cos(angle) * 900,
    );
    if (!reducedMotion)
      this.camera.rotation.z =
        Math.sin(t * 0.45) * 0.0012 + Math.sin(t * 40) * this.damage * 0.011;
    this.player.root.visible = !scope;
    aimPlayerDeck(this.player, battle.heading, battle.range, this.recoil);
    for (const [i, ship] of battle.ships.entries()) {
      let mesh = this.ships.get(ship.id);
      if (!mesh) {
        mesh = makeShip(
          ship.length,
          ship.width,
          this.materials,
          ['D 17', 'C 42', 'B 09'][i],
        );
        enableWaterReflection(mesh);
        this.ships.set(ship.id, mesh);
        this.scene.add(mesh);
      }
      mesh.position.x = ship.x;
      mesh.position.z = ship.z;
      mesh.rotation.y = -ship.heading;
      if (ship.health > 0) {
        mesh.position.y = Math.sin(t * 0.7 + i) * 0.24;
        mesh.rotation.x = 0;
        mesh.rotation.z = Math.sin(t * 0.5 + i) * 0.006;
      }
      this.shipDamage.updateShip(ship, mesh, activeDt);
      if (
        activeDt > 0 &&
        ship.health > 0 &&
        Math.floor(t * 2) !== Math.floor((t - activeDt) * 2)
      ) {
        const exhaust = mesh.localToWorld(
          this.scratchVec.set(0, 20, ship.length * 0.04),
        );
        this.effects.smoke(exhaust);
      }
    }
    this.shipDamage.update(activeDt);
    this.liveShellIds.clear();
    for (let i = 0; i < battle.shells.length; i++)
      this.liveShellIds.add(battle.shells[i].id);
    for (const [id, mesh] of this.shells)
      if (!this.liveShellIds.has(id)) {
        this.scene.remove(mesh);
        this.shells.delete(id);
      }
    let trailCount = 0;
    for (const shell of battle.shells) {
      let salvo = this.shells.get(shell.id);
      if (!salvo) {
        salvo = new THREE.Group();
        for (let barrel = 0; barrel < (shell.muzzles?.length ?? 1); barrel++) {
          const mesh = new THREE.Mesh(
            this.shellGeo,
            shell.enemy ? this.enemyMaterial : this.shellMaterial,
          );
          Object.assign(mesh.userData, {
            targetX: shell.targetX,
            targetZ: shell.targetZ,
            enemy: shell.enemy,
          });
          salvo.add(mesh);
        }
        this.shells.set(shell.id, salvo);
        this.scene.add(salvo);
      }
      for (const [barrel, mesh] of salvo.children.entries()) {
        const p = shellPosition(shell, barrel),
          ahead = shellPosition(
            shell,
            barrel,
            Math.min(shell.duration, shell.age + 0.01),
          );
        mesh.position.set(p.x, p.y, p.z);
        this.scratchDir.set(ahead.x - p.x, ahead.y - p.y, ahead.z - p.z);
        if (this.scratchDir.lengthSq() > 0)
          mesh.quaternion.setFromUnitVectors(
            NAVAL_UP,
            this.scratchDir.normalize(),
          );
        const scale = shellVisualScale(
          mesh.position.distanceTo(this.camera.position),
          this.height,
          this.camera.fov,
          this.touch.matches && !shell.enemy,
        );
        mesh.scale.set(scale.width, scale.length, scale.width);
        if (trailCount < this.shellTrails.capacity) {
          const behind = shellPosition(
            shell,
            barrel,
            Math.max(0, shell.age - 0.045),
          );
          if (shell.enemy) {
            this.shellTrails.set(
              trailCount++,
              behind.x,
              behind.y,
              behind.z,
              p.x,
              p.y,
              p.z,
              0.38,
              1.9,
              0.85,
              0.38,
              0.85,
            );
          } else {
            this.shellTrails.set(
              trailCount++,
              behind.x,
              behind.y,
              behind.z,
              p.x,
              p.y,
              p.z,
              0.42,
              1.85,
              1.45,
              0.78,
              0.9,
            );
          }
        }
      }
    }
    this.shellTrails.commit(trailCount);
    this.effects.update(activeDt);
    this.shellSplashes.update(
      activeDt,
      this.camera,
      this.height,
      this.touch.matches,
      this.renderer.getPixelRatio(),
    );
    this.reticle.position.set(
      Math.sin(angle) * battle.range,
      0.4,
      -Math.cos(angle) * battle.range,
    );
    // The screen-space reticle is the sole aim cursor.
    this.reticle.visible = false;
    const shadowsDirty =
      !this.shadowReady ||
      battle.status === 'playing' ||
      battle.status === 'won' ||
      battle.status === 'lost' ||
      battle.heading !== this.lastShadowHeading ||
      battle.range !== this.lastShadowRange ||
      scope !== this.lastShadowScope;
    this.renderer.shadowMap.autoUpdate = shadowsDirty;
    if (shadowsDirty) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowReady = true;
      this.lastShadowHeading = battle.heading;
      this.lastShadowRange = battle.range;
      this.lastShadowScope = scope;
    }
    if (this.post) this.post.render();
    else this.renderer.render(this.scene, this.camera);
  }
  dispose() {
    this.observer.disconnect();
    this.renderer.domElement.removeEventListener(
      'webglcontextlost',
      this.onLost,
    );
    this.post?.dispose();
    this.shellTrails.dispose();
    this.shipDamage.dispose();
    this.effects.dispose();
    this.shellSplashes.dispose();
    this.atmosphere.dispose();
    this.ocean.dispose();
    this.environment.dispose();
    const materials = new Set<THREE.Material>(),
      geometries = new Set<THREE.BufferGeometry>();
    this.scene.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
      if (o instanceof THREE.Mesh || o instanceof THREE.Line) {
        geometries.add(o.geometry);
        (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) =>
          materials.add(m),
        );
      }
      if (o instanceof THREE.DirectionalLight) o.shadow.dispose();
    });
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    this.materials.dispose();
    this.canopy.dispose();
    this.shellGeo.dispose();
    this.shellMaterial.dispose();
    this.enemyMaterial.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
