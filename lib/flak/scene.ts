import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  FlakArt,
  TROOPER_FEET,
  aircraft,
  gun,
  paratrooper,
  consolidate,
} from './art';
import { coastalMaterial } from '../air/surfaces';
import { makeOcean, makeSky } from '../naval/ocean';
import { bakeCoastalEnvironment, COASTAL_SUN } from '../naval/daylight';
import { TOUCH_LAYOUT_QUERY } from '../touch-input';
import { createBloomComposer } from '../post-processing';
import { BillboardPool, TracerPool, createBombGeometry } from '../vfx';
import {
  aimDirection,
  eyePosition,
  groundHeight,
  leadPoint,
  BATTERY,
  PLANE_SCALE,
  POOL,
  TROOP_POOL,
  TROOPER_SCALE,
  type Aircraft,
  type FlakState,
  type FlakEvent,
  type Vec,
} from './simulation';

/** Coastal dune profile that keeps the battery level and slopes smoothly below sea level. */
export const flakCoastHeight = groundHeight;
const FLAK_UP = new T.Vector3(0, 1, 0);

/** Screen-space gunnery aids, rewritten every frame for the DOM overlay. */
export const PIP_SLOTS = 8;
export const CUE_SLOTS = 12;
/** Values per lead mark: x, y (CSS px), state (0 hidden, 1 shown, 2 on target), kind (0 aircraft, 1 bomb, 2 diving fighter). */
export const PIP_STRIDE = 4;
/** Values per edge cue: x, y (CSS px), angle (rad), kind (0 bomber, 1 transport, 2 fighter, 3 bomb, 4 paratrooper, 5 landed troops, 6 diving fighter), shown. */
export const CUE_STRIDE = 5;
export type FlakSight = {
  pips: Float32Array;
  cues: Float32Array;
  /** True while the sight is laid on a firing solution. */
  onTarget: boolean;
};
const CUE_KIND = { bomber: 0, transport: 1, fighter: 2 } as const;

type Particle = {
  live: boolean;
  glow: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  drag: number;
  age: number;
  life: number;
  size: number;
  grow: number;
  r: number;
  g: number;
  b: number;
  alpha: number;
  spin: number;
  rot: number;
  seed: number;
};
type Chunk = {
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  wx: number;
  wy: number;
  size: number;
};
type PlaneSlot = {
  id: number;
  kind: Aircraft['kind'];
  root: T.Group;
  props: T.Group[];
  trail: number;
};
const PARTICLES = 360;
const CHUNKS = 48;
/** Canopies left lying where troops came down. */
const CANOPIES = 18;

export class FlakScene {
  private renderer: T.WebGLRenderer;
  private scene = new T.Scene();
  private camera = new T.PerspectiveCamera(59, 1, 0.25, 12000);
  private art = new FlakArt();
  private weapon = gun(this.art);
  private sky = makeSky();
  private ocean = makeOcean({ reflection: 'environment', shorelineZ: -82 });
  private environment: T.WebGLRenderTarget;
  private smoke: BillboardPool;
  private flashes: BillboardPool;
  private clouds: BillboardPool;
  private particles: Particle[] = Array.from({ length: PARTICLES }, () => ({
    live: false,
    glow: false,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    gravity: 0,
    drag: 0,
    age: 0,
    life: 0,
    size: 0,
    grow: 0,
    r: 0,
    g: 0,
    b: 0,
    alpha: 0,
    spin: 0,
    rot: 0,
    seed: 0,
  }));
  private particleCursor = 0;
  private chunkState: Chunk[] = Array.from({ length: CHUNKS }, () => ({
    life: 0,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    rx: 0,
    ry: 0,
    rz: 0,
    wx: 0,
    wy: 0,
    size: 0,
  }));
  private chunkCursor = 0;
  private chunks: T.InstancedMesh;
  private serial = 0;
  private noise = 12345;
  private object = new T.Object3D();
  private activeIds = new Set<number>();
  private point = new T.Vector3();
  private eye: Vec = { x: 0, y: 0, z: 0 };
  private dir: Vec = { x: 0, y: 0, z: 0 };
  private lead: Vec = { x: 0, y: 0, z: 0 };
  private width = 1;
  private height = 1;
  private touch: boolean;
  readonly sight: FlakSight = {
    pips: new Float32Array(PIP_SLOTS * PIP_STRIDE),
    cues: new Float32Array(CUE_SLOTS * CUE_STRIDE),
    onTarget: false,
  };
  onResize?: () => void;
  private planes: PlaneSlot[] = (
    ['bomber', 'transport', 'fighter'] as const
  ).flatMap((kind) => {
    const proto = aircraft(this.art, kind);
    return Array.from({ length: POOL[kind] }, (_, idx) => {
      if (idx === 0) return { id: -1, ...proto, kind, trail: 0 };
      const root = proto.root.clone();
      const props = proto.props.map(
        (_, pIdx) => root.getObjectByName(`prop-${pIdx}`) as T.Group,
      );
      return { id: -1, root, props, kind, trail: 0 };
    });
  });
  private troops = (() => {
    const proto = paratrooper(this.art);
    return Array.from({ length: TROOP_POOL }, (_, idx) => {
      if (idx === 0) return { id: -1, ...proto };
      const root = proto.root.clone();
      const canopy = root.getObjectByName('canopy') as T.Group;
      const legs = root.children.filter((c) => c.name.startsWith('leg-'));
      return { id: -1, root, canopy, legs };
    });
  })();
  private canopies: T.InstancedMesh;
  private canopyCursor = 0;
  private tracers: TracerPool;
  private bombs: T.InstancedMesh;
  private shells: T.InstancedMesh;
  private observer: ResizeObserver;
  private light = new T.PointLight('#ffc27a', 0, 14, 1.6);
  private post?: ReturnType<typeof createBloomComposer>;
  private recoil = [0, 0, 0, 0];
  private flashClock = [0, 0, 0, 0];
  private flash = 0;
  private kick = 0;
  private shake = 0;
  private previous = 0;
  private ambientClock = 0;
  private disposed = false;
  private onLost = (e: Event) => {
    e.preventDefault();
    this.onError('Graphics interrupted. Return to the menu and try again.');
  };
  constructor(
    private host: HTMLElement,
    private onError: (message: string) => void,
  ) {
    const touch = window.matchMedia(TOUCH_LAYOUT_QUERY).matches;
    this.touch = touch;
    this.renderer = new T.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, touch ? 1.15 : 1.6));
    this.renderer.outputColorSpace = T.SRGBColorSpace;
    this.renderer.toneMapping = T.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = T.PCFShadowMap;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onLost);
    this.scene.add(this.sky, this.ocean.mesh, this.weapon.root, this.light);
    this.scene.fog = new T.FogExp2('#afc1c1', 0.00038);
    this.scene.add(new T.HemisphereLight('#cfdcdc', '#8a826a', 1.3));
    const sun = new T.DirectionalLight('#ffdfb0', 3.1);
    sun.target.position.set(0, 4.5, 4);
    sun.position.copy(COASTAL_SUN).multiplyScalar(80).add(sun.target.position);
    sun.castShadow = true;
    const shadowSize = touch ? 1024 : 2048;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    Object.assign(sun.shadow.camera, {
      left: -14,
      right: 14,
      top: 14,
      bottom: -12,
      near: 50,
      far: 120,
    });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.02;
    sun.shadow.radius = 2;
    this.scene.add(sun, sun.target);
    this.environment = bakeCoastalEnvironment(
      this.renderer,
      this.sky,
      '#5e5a49',
      12000,
    );
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 0.8;
    this.smoke = new BillboardPool(this.scene, touch ? 200 : 320, {
      blending: 'normal',
      kind: 'smoke',
    });
    this.flashes = new BillboardPool(this.scene, 160, {
      blending: 'additive',
      kind: 'fire',
    });
    this.clouds = new BillboardPool(this.scene, 48, {
      blending: 'normal',
      kind: 'smoke',
    });
    this.tracers = new TracerPool(this.scene, 64);
    this.buildCoast();
    this.buildFleet();
    for (const p of this.planes) {
      p.root.visible = false;
      p.root.scale.setScalar(PLANE_SCALE);
      this.scene.add(p.root);
    }
    for (const p of this.troops) {
      p.root.visible = false;
      p.root.scale.setScalar(TROOPER_SCALE);
      this.scene.add(p.root);
    }
    this.bombs = new T.InstancedMesh(
      this.art.geo(createBombGeometry(-1)),
      this.art.dark,
      8,
    );
    this.bombs.count = 0;
    this.bombs.frustumCulled = false;
    this.scene.add(this.bombs);
    this.canopies = new T.InstancedMesh(
      this.art.trooperDome!,
      this.art.trooperFabric!,
      CANOPIES,
    );
    this.canopies.count = 0;
    this.canopies.frustumCulled = false;
    this.canopies.receiveShadow = true;
    this.scene.add(this.canopies);
    this.chunks = new T.InstancedMesh(
      this.art.box,
      this.art.olivePaint,
      CHUNKS,
    );
    this.chunks.count = 0;
    this.chunks.frustumCulled = false;
    this.scene.add(this.chunks);
    this.shells = new T.InstancedMesh(this.art.cylinder, this.art.brass, 48);
    this.shells.frustumCulled = false;
    this.scene.add(this.shells);
    for (let i = 0; i < 48; i++) {
      const angle = i * 2.399;
      this.object.position.set(
        Math.cos(angle) * (1.9 + i * 0.036),
        4.53,
        4 + Math.sin(angle) * (2 + i * 0.04),
      );
      this.object.rotation.set(Math.PI / 2, 0, angle);
      this.object.scale.set(0.022, 0.14, 0.022);
      this.object.updateMatrix();
      this.shells.setMatrixAt(i, this.object.matrix);
    }
    this.shells.count = 0;
    const cloudPaletteA = new T.Color('#d9dfd8');
    const cloudPaletteB = new T.Color('#a8b6b5');
    for (let i = 0; i < 48; i++) {
      const angle = i * 2.399;
      const distance = 1100 + (i % 5) * 430;
      const c = i % 3 ? cloudPaletteA : cloudPaletteB;
      this.clouds.set(
        i,
        Math.sin(angle) * distance,
        450 + (i % 7) * 90,
        Math.cos(angle) * distance,
        420 + (i % 4) * 110,
        110 + (i % 3) * 50,
        c.r,
        c.g,
        c.b,
        0.78,
        ((i % 7) - 3) * 0.07,
        (i * 0.6180339887) % 1,
      );
    }
    this.clouds.commit(48, 0);
    if (!touch) {
      this.post = createBloomComposer(this.renderer, this.scene, this.camera, {
        strength: 0.42,
        radius: 0.5,
        threshold: 1.1,
      });
      // The HDR sun disc blooms into a white-out when the gunner lays on it;
      // the sky's own glow is enough to place the sun.
      const disc = this.sky.material.uniforms.showSunDisc;
      if (disc) disc.value = false;
    }
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
  }
  /** The invasion fleet standing off the beach: grey silhouettes in the haze. */
  private buildFleet() {
    const parts = [
      new T.BoxGeometry(1, 0.09, 0.13).translate(0, 0.045, 0),
      new T.BoxGeometry(0.34, 0.1, 0.09).translate(-0.02, 0.13, 0),
      new T.BoxGeometry(0.12, 0.09, 0.06).translate(0.04, 0.22, 0),
      new T.CylinderGeometry(0.022, 0.026, 0.13, 8).translate(-0.08, 0.24, 0),
      new T.BoxGeometry(0.012, 0.2, 0.012).translate(0.1, 0.27, 0),
      new T.BoxGeometry(0.16, 0.035, 0.05).translate(0.3, 0.105, 0),
      new T.BoxGeometry(0.16, 0.035, 0.05).translate(-0.32, 0.105, 0),
    ].map((g) => {
      const flat = g.toNonIndexed();
      g.dispose();
      return flat;
    });
    const hull = mergeGeometries(parts, false);
    parts.forEach((g) => g.dispose());
    if (!hull) return;
    const material = this.art.mat('#5c666b', 0.85);
    const fleet = new T.InstancedMesh(this.art.geo(hull), material, 26);
    let seed = 90210;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 26; i++) {
      // Spread across the seaward arc the raids arrive from.
      const bearing = -1.35 + rand() * 2.7;
      const range = 1500 + rand() * 2600;
      const length = 90 + rand() * 120;
      this.object.position.set(
        Math.sin(bearing) * range,
        -0.5,
        -Math.cos(bearing) * range - 250,
      );
      this.object.rotation.set(0, rand() * 0.5 - 0.25 + 0.6, 0);
      this.object.scale.set(length, length * (0.5 + rand() * 0.25), length);
      this.object.updateMatrix();
      fleet.setMatrixAt(i, this.object.matrix);
    }
    fleet.instanceMatrix.needsUpdate = true;
    fleet.frustumCulled = false;
    fleet.castShadow = fleet.receiveShadow = false;
    this.scene.add(fleet);
  }
  private buildCoast() {
    const a = this.art,
      root = new T.Group();
    const sandMap = a.texture('pillbox-sand-diffuse.webp', true);
    const sandNormal = a.texture('pillbox-sand-normal.webp');
    const sand = coastalMaterial(sandMap, sandNormal, {
      shoreAxis: 'z',
      shoreOffset: -82,
      grassStart: 36,
      grassEnd: 135,
      roadOffset: 9999,
    });
    a.materials.add(sand);
    const g = a.geo(new T.PlaneGeometry(3500, 2000, 100, 80));
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i),
        z = pos.getZ(i) + 860,
        h = flakCoastHeight(x, z);
      pos.setXYZ(i, x, h, z);
    }
    g.computeVertexNormals();
    const terrain = a.mesh(this.scene, g, sand, [0, 0, 0], [1, 1, 1]);
    terrain.castShadow = false;
    terrain.receiveShadow = true;
    const concrete = a.mat('#939383', 0.98);
    concrete.map = a.texture('pillbox-concrete-diffuse.webp', true);
    concrete.normalMap = a.texture('pillbox-concrete-normal.webp');
    concrete.roughnessMap = a.texture('pillbox-concrete-roughness.webp');
    for (const t of [concrete.map, concrete.normalMap, concrete.roughnessMap])
      t.repeat.set(3, 3);
    const baseCylinder = new T.CylinderGeometry(8, 8.5, 1.6, 48);
    a.mesh(root, baseCylinder, concrete, [0, 3.7, 4], [1, 1, 1]);
    for (let i = 0; i < 28; i++) {
      const angle = (i / 28) * Math.PI * 2;
      const block = a.block(
        root,
        concrete,
        [Math.sin(angle) * 7.5, 4.95, 4 + Math.cos(angle) * 7.5],
        [1.64, 1.2, 0.8],
      );
      block.rotation.y = angle;
    }
    for (let i = 0; i < 16; i++) {
      const x = ((i % 4) - 1.5) * 0.8,
        z = 7 + Math.floor(i / 4) * 0.5;
      a.block(root, a.wood, [x, 4.65, z], [0.68, 0.3, 0.43]);
      a.block(root, a.dark, [x, 4.81, z], [0.68, 0.02, 0.025]);
    }
    for (let i = 0; i < 5; i++) {
      const x = -11 - i * 2.6;
      a.block(root, concrete, [x, 3.5, 20], [2.5, 3.4, 3]);
      a.block(root, a.dark, [x, 4, 18.45], [1.2, 0.65, 0.02]);
    }
    // Layered canvas sandbags, with woven burlap bump and flattened seams.
    const burlapSize = 128;
    const burlapColor = new Uint8Array(burlapSize * burlapSize * 4);
    const burlapBump = new Uint8Array(burlapSize * burlapSize * 4);
    let bagSeed = 7717;
    for (let y = 0; y < burlapSize; y++) {
      for (let x = 0; x < burlapSize; x++) {
        bagSeed = (Math.imul(bagSeed, 1664525) + 1013904223) >>> 0;
        const weave =
          ((x + (y & 1)) & 1 ? 14 : -14) + ((y + (x & 1)) & 1 ? 10 : -10);
        const grain = ((bagSeed >>> 24) - 128) * 0.18;
        const v = Math.max(120, Math.min(250, Math.round(196 + weave + grain)));
        const idx = (y * burlapSize + x) * 4;
        burlapColor[idx] = v;
        burlapColor[idx + 1] = Math.round(v * 0.94);
        burlapColor[idx + 2] = Math.round(v * 0.78);
        burlapColor[idx + 3] = 255;
        burlapBump[idx] =
          burlapBump[idx + 1] =
          burlapBump[idx + 2] =
            Math.max(0, Math.min(255, Math.round(128 + weave * 3 + grain)));
        burlapBump[idx + 3] = 255;
      }
    }
    const bagColorTex = new T.DataTexture(
      burlapColor,
      burlapSize,
      burlapSize,
      T.RGBAFormat,
    );
    bagColorTex.wrapS = bagColorTex.wrapT = T.RepeatWrapping;
    bagColorTex.repeat.set(3, 2);
    bagColorTex.colorSpace = T.SRGBColorSpace;
    bagColorTex.needsUpdate = true;
    const bagBumpTex = new T.DataTexture(
      burlapBump,
      burlapSize,
      burlapSize,
      T.RGBAFormat,
    );
    bagBumpTex.wrapS = bagBumpTex.wrapT = T.RepeatWrapping;
    bagBumpTex.repeat.set(3, 2);
    bagBumpTex.needsUpdate = true;
    a.textures.add(bagColorTex);
    a.textures.add(bagBumpTex);
    const bagMaterial = a.mat('#a89b7c', 0.98);
    bagMaterial.map = bagColorTex;
    bagMaterial.bumpMap = bagBumpTex;
    bagMaterial.bumpScale = 0.04;
    const bagGeometry = new T.SphereGeometry(1, 16, 10);
    const seamGeometry = new T.TorusGeometry(1, 0.01, 4, 24);
    const bp = bagGeometry.attributes.position;
    for (let i = 0; i < bp.count; i++) {
      const x = bp.getX(i),
        y = bp.getY(i),
        z = bp.getZ(i);
      bp.setXYZ(
        i,
        Math.sign(x) * Math.abs(x) ** 0.7,
        Math.sign(y) *
          Math.abs(y) ** 0.65 *
          (1 + Math.sin(x * 24 + z * 17) * 0.035),
        Math.sign(z) * Math.abs(z) ** 0.7,
      );
    }
    bagGeometry.computeVertexNormals();
    for (let row = 0; row < 2; row++)
      for (let i = 0; i < 32; i++) {
        const angle = ((i + row * 0.5) / 32) * Math.PI * 2;
        const bag = a.mesh(
          root,
          bagGeometry,
          bagMaterial,
          [Math.sin(angle) * 7.3, 5.65 + row * 0.3, 4 + Math.cos(angle) * 7.3],
          [0.68, 0.19, 0.37],
        );
        bag.rotation.y = angle;
        const seam = a.mesh(
          root,
          seamGeometry,
          a.wood,
          [Math.sin(angle) * 7.3, 5.65 + row * 0.3, 4 + Math.cos(angle) * 7.3],
          [0.65, 0.18, 0.35],
        );
        seam.rotation.y = angle;
      }
    // Radial floor joints and drainage channels give the battery human scale.
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      const seam = a.block(
        root,
        a.dark,
        [Math.sin(angle) * 4.7, 4.506, 4 + Math.cos(angle) * 4.7],
        [0.012, 0.008, 4.4],
      );
      seam.rotation.y = angle;
    }
    consolidate(root, a);
    baseCylinder.dispose();
    bagGeometry.dispose();
    seamGeometry.dispose();
    this.scene.add(root);
    const tuftPositions: number[] = [];
    for (let b = 0; b < 3; b++) {
      const ang = (b * Math.PI) / 3;
      const dx = Math.cos(ang) * 0.28;
      const dz = Math.sin(ang) * 0.28;
      const nx = -Math.sin(ang) * 0.07;
      const nz = Math.cos(ang) * 0.07;
      tuftPositions.push(
        -dx,
        0,
        -dz,
        dx,
        0,
        dz,
        dx * 0.55 + nx,
        1,
        dz * 0.55 + nz,
        -dx,
        0,
        -dz,
        dx * 0.55 + nx,
        1,
        dz * 0.55 + nz,
        -dx * 0.55 + nx,
        1,
        -dz * 0.55 + nz,
      );
    }
    const tuftGeo = new T.BufferGeometry();
    tuftGeo.setAttribute(
      'position',
      new T.Float32BufferAttribute(tuftPositions, 3),
    );
    tuftGeo.computeVertexNormals();
    const grassMat = a.mat('#ffffff', 0.98);
    grassMat.side = T.DoubleSide;
    const grass = new T.InstancedMesh(a.geo(tuftGeo), grassMat, 900);
    const grassColor = new T.Color();
    let grassSeed = 42019;
    const grassRand = () => {
      grassSeed = (Math.imul(grassSeed, 1664525) + 1013904223) >>> 0;
      return grassSeed / 4294967296;
    };
    let placed = 0;
    for (let i = 0; i < 1600 && placed < 900; i++) {
      const x = (grassRand() - 0.5) * 260;
      const z = -70 + grassRand() * 205;
      const gy = flakCoastHeight(x, z);
      if (Math.hypot(x, z - 4) < 13.5 || gy < 0.75) continue;
      this.object.position.set(x, gy - 0.02, z);
      this.object.scale.set(
        0.75 + grassRand() * 0.75,
        0.45 + grassRand() * 0.85,
        0.75 + grassRand() * 0.75,
      );
      this.object.rotation.set(
        0,
        grassRand() * Math.PI * 2,
        (grassRand() - 0.5) * 0.25,
      );
      this.object.updateMatrix();
      grass.setMatrixAt(placed, this.object.matrix);
      grassColor.setHSL(
        0.19 + grassRand() * 0.06,
        0.24 + grassRand() * 0.16,
        0.24 + grassRand() * 0.14,
      );
      grass.setColorAt(placed, grassColor);
      placed++;
    }
    grass.count = placed;
    grass.instanceMatrix.needsUpdate = true;
    if (grass.instanceColor) grass.instanceColor.needsUpdate = true;
    this.scene.add(grass);
  }
  private resize() {
    const w = this.host.clientWidth,
      h = this.host.clientHeight;
    if (!w || !h) return;
    this.width = w;
    this.height = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.post?.setSize(w, h);
    this.onResize?.();
  }
  reset() {
    for (const p of this.particles) p.live = false;
    for (const c of this.chunkState) c.life = 0;
    this.chunks.count = 0;
    this.previous = 0;
    this.ambientClock = 0;
    this.flash = 0;
    this.kick = 0;
    this.shake = 0;
    this.recoil.fill(0);
    this.flashClock.fill(0);
    for (const f of this.weapon.flashes) f.visible = false;
    this.light.intensity = 0;
    this.bombs.count = 0;
    this.shells.count = 0;
    this.canopies.count = 0;
    this.canopyCursor = 0;
    this.smoke.clear();
    this.flashes.clear();
    this.tracers.clear();
    this.sight.pips.fill(0);
    this.sight.cues.fill(0);
    this.sight.onTarget = false;
    for (const p of this.planes) {
      p.id = -1;
      p.root.visible = false;
    }
    for (const p of this.troops) {
      p.id = -1;
      p.root.visible = false;
    }
  }
  /** Deterministic scatter in [-1, 1]; visual variety without Math.random in the frame. */
  private jitter() {
    this.noise = (Math.imul(this.noise, 1664525) + 1013904223) >>> 0;
    return this.noise / 2147483648 - 1;
  }
  private emit(
    glow: boolean,
    x: number,
    y: number,
    z: number,
    size: number,
    life: number,
    r: number,
    g: number,
    b: number,
    alpha: number,
    grow = 0.25,
  ): Particle {
    // Reuse the oldest slot when every particle is alive.
    let p = this.particles[this.particleCursor];
    for (let n = 0; n < PARTICLES && p.live; n++) {
      this.particleCursor = (this.particleCursor + 1) % PARTICLES;
      p = this.particles[this.particleCursor];
      if (n === PARTICLES - 1) break;
    }
    this.particleCursor = (this.particleCursor + 1) % PARTICLES;
    const seed = (++this.serial * 0.6180339887) % 1;
    p.live = true;
    p.glow = glow;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = glow ? 0 : 3;
    p.vy = glow ? 0 : 1.8;
    p.vz = 0;
    p.gravity = 0;
    p.drag = 0;
    p.age = 0;
    p.life = life;
    p.size = size;
    p.grow = grow;
    p.r = r;
    p.g = g;
    p.b = b;
    p.alpha = alpha;
    p.spin = ((this.serial % 11) - 5) * 0.08;
    p.rot = seed * Math.PI * 2;
    p.seed = seed;
    return p;
  }
  private smokePuff(
    at: Vec,
    size: number,
    life: number,
    shade: number,
    alpha = 0.72,
  ) {
    return this.emit(
      false,
      at.x,
      at.y,
      at.z,
      size,
      life,
      shade,
      shade,
      shade * 0.98,
      alpha,
    );
  }
  private fire(at: Vec, size: number, life: number, heat = 1) {
    return this.emit(
      true,
      at.x,
      at.y,
      at.z,
      size,
      life,
      2.8 * heat,
      1.35 * heat,
      0.35 * heat,
      0.95,
      0.6,
    );
  }
  private sparks(at: Vec, count: number, speed: number, size: number) {
    for (let i = 0; i < count; i++) {
      const p = this.emit(
        true,
        at.x,
        at.y,
        at.z,
        size,
        0.35 + this.jitter() * 0.12,
        3.2,
        2.1,
        0.8,
        1,
        -0.6,
      );
      p.vx = this.jitter() * speed;
      p.vy = this.jitter() * speed + speed * 0.3;
      p.vz = this.jitter() * speed;
      p.gravity = 30;
    }
  }
  private debris(
    at: Vec,
    vx: number,
    vy: number,
    vz: number,
    count: number,
    spread: number,
    size: number,
  ) {
    for (let i = 0; i < count; i++) {
      const c = this.chunkState[this.chunkCursor];
      this.chunkCursor = (this.chunkCursor + 1) % CHUNKS;
      c.life = 3.5 + this.jitter();
      c.x = at.x + this.jitter() * 3;
      c.y = at.y + this.jitter() * 2;
      c.z = at.z + this.jitter() * 3;
      c.vx = vx * 0.8 + this.jitter() * spread;
      c.vy = vy + this.jitter() * spread + spread * 0.35;
      c.vz = vz * 0.8 + this.jitter() * spread;
      c.rx = this.jitter() * 3;
      c.ry = this.jitter() * 3;
      c.rz = this.jitter() * 3;
      c.wx = this.jitter() * 9;
      c.wy = this.jitter() * 9;
      c.size = size * (0.6 + Math.abs(this.jitter()));
    }
  }
  /** World size that keeps an effect readable at the gunner's distance. */
  private legible(at: Vec, base: number, perMetre: number) {
    const d = Math.hypot(
      at.x - this.eye.x,
      at.y - this.eye.y,
      at.z - this.eye.z,
    );
    return base + d * perMetre;
  }
  private explosion(at: Vec, scale: number, smoke: number) {
    this.fire(at, 13 * scale, 0.55, 1.5);
    for (let i = 0; i < 4; i++) {
      const f = this.fire(at, (7 + i * 2) * scale, 0.5 + i * 0.12);
      f.x += this.jitter() * 5 * scale;
      f.y += this.jitter() * 4 * scale;
      f.z += this.jitter() * 5 * scale;
      f.vx = this.jitter() * 6;
      f.vy = 4 + this.jitter() * 4;
      f.vz = this.jitter() * 6;
    }
    for (let i = 0; i < smoke; i++) {
      const p = this.smokePuff(
        at,
        (8 + i * 1.6) * scale,
        4.5 + i * 0.45,
        0.08 + (i % 3) * 0.04,
        0.85,
      );
      p.x += this.jitter() * 6 * scale;
      p.y += this.jitter() * 4 * scale + i * scale;
      p.z += this.jitter() * 6 * scale;
      p.vy = 2.5 + i * 0.5;
      p.grow = 0.45;
    }
  }
  private effects(events: FlakEvent[], s: FlakState, reducedMotion: boolean) {
    for (const e of events) {
      const at = e.at;
      if (e.kind === 'shot') {
        const barrel = e.value ?? 0;
        this.flash = 1;
        this.kick = Math.min(1, this.kick + 0.5);
        this.recoil[barrel] = 1;
        this.flashClock[barrel] = 0.045;
        const flash = this.weapon.flashes[barrel];
        flash.rotation.z = this.jitter() * Math.PI;
        flash.scale.setScalar(0.85 + Math.abs(this.jitter()) * 0.45);
        this.light.position.set(at.x, at.y, at.z);
        if (s.fired % 2 === 0) {
          const p = this.smokePuff(at, 0.5, 0.7, 0.78, 0.2);
          p.vx = this.dir.x * 6;
          p.vy = this.dir.y * 6 + 0.6;
          p.vz = this.dir.z * 6;
          p.drag = 3;
          p.grow = 2.4;
        }
      } else if (e.kind === 'hit') {
        const size = this.legible(at, 3, 0.02);
        this.fire(at, size, 0.14, 1.6);
        if (!this.touch) this.sparks(at, 4, 26, size * 0.28);
        this.smokePuff(at, size * 0.7, 1.4, 0.22, 0.6);
        if (e.target === 'trooper') this.smokePuff(at, size, 1.2, 0.85, 0.35);
      } else if (e.kind === 'burst') {
        const size = this.legible(at, 3.5, 0.012);
        this.fire(at, size * 0.9, 0.1, 1.2);
        const p = this.smokePuff(at, size, 3.4, 0.09, 0.82);
        p.grow = 0.4;
        p.vx = 2;
        p.vy = 0.6;
      } else if (e.kind === 'down') {
        const plane = s.planes.find(
          (p) =>
            p.health <= 0 &&
            Math.abs(p.x - at.x) < 1 &&
            Math.abs(p.z - at.z) < 1,
        );
        this.explosion(at, 1.5, 6);
        this.sparks(at, this.touch ? 5 : 10, 40, 2.4);
        this.debris(
          at,
          plane?.vx ?? 0,
          6,
          plane?.vz ?? 0,
          this.touch ? 8 : 14,
          22,
          1.7,
        );
      } else if (e.kind === 'chute') {
        this.smokePuff(at, this.legible(at, 3, 0.01), 1.6, 0.9, 0.4);
      } else if (e.kind === 'bombkill') {
        this.explosion(at, 1.3, 4);
        this.sparks(at, 8, 45, 2);
        this.debris(at, 0, 0, 0, 6, 26, 0.9);
        if (!reducedMotion) this.shake = Math.max(this.shake, 0.25);
      } else if (e.kind === 'strafe') {
        this.fire(at, 3.2, 0.08, 1.3);
      } else if (e.kind === 'strike') {
        this.fire(at, 1.6, 0.1, 1.2);
        const dust = this.emit(
          false,
          at.x,
          0.8,
          at.z,
          2.6,
          1.6,
          0.62,
          0.56,
          0.42,
          0.7,
          0.9,
        );
        dust.vy = 6;
        dust.drag = 2;
        if (e.value) this.shake = Math.max(this.shake, 0.3);
      } else if (e.kind === 'landing') {
        const dust = this.emit(
          false,
          at.x,
          at.y + 1,
          at.z,
          4,
          1.8,
          0.66,
          0.6,
          0.45,
          0.5,
          0.6,
        );
        dust.vy = 1.5;
        // The canopy settles where the trooper came down and stays there.
        const slot = this.canopyCursor % CANOPIES;
        this.canopyCursor++;
        // Blown flat a few metres downwind of him.
        this.object.position.set(at.x + 2.2, at.y - 0.03, at.z + 4.6);
        this.object.rotation.set(0, at.x * 0.7, 0.04);
        this.object.scale.set(
          TROOPER_SCALE * 1.15,
          TROOPER_SCALE * 0.1,
          TROOPER_SCALE * 0.9,
        );
        this.object.updateMatrix();
        this.canopies.setMatrixAt(slot, this.object.matrix);
        this.canopies.count = Math.min(CANOPIES, this.canopyCursor);
        this.canopies.instanceMatrix.needsUpdate = true;
      } else if (e.kind === 'assault') {
        // A charge thrown into the parapet.
        this.explosion(at, 0.24, 3);
        this.sparks(at, this.touch ? 4 : 8, 22, 1);
        this.debris(at, 0, 8, 0, 4, 10, 0.5);
        this.shake = Math.max(this.shake, 0.75);
      } else if (e.kind === 'ground') {
        const size = this.legible(at, 1.2, 0.012);
        if (e.value) {
          const spray = this.emit(
            false,
            at.x,
            0.4,
            at.z,
            size,
            0.9,
            0.92,
            0.95,
            0.96,
            0.7,
            1.4,
          );
          spray.vx = 0;
          spray.vy = 9;
          spray.gravity = 16;
        } else {
          this.fire(at, size * 0.8, 0.07, 1.1);
          const dust = this.emit(
            false,
            at.x,
            at.y + 0.3,
            at.z,
            size * 1.2,
            1.3,
            0.6,
            0.54,
            0.4,
            0.6,
            1.2,
          );
          dust.vx = 0.6;
          dust.vy = 5;
          dust.drag = 2.5;
        }
      } else if (e.kind === 'crash' || e.kind === 'blast') {
        const ground = flakCoastHeight(at.x, at.z);
        const sea = ground < 0;
        const near = Math.hypot(at.x - BATTERY.x, at.z - BATTERY.z);
        const big = e.kind === 'blast' ? 1.25 : 1.6;
        this.point.set(at.x, Math.max(0, ground) + 2, at.z);
        if (sea) {
          // A column of white water with a short flash at its root.
          this.fire(this.point, 9 * big, 0.25, 1.1);
          for (let i = 0; i < 8; i++) {
            const w = this.emit(
              false,
              at.x + this.jitter() * 5,
              1 + i * 1.2,
              at.z + this.jitter() * 5,
              7 + i,
              2.6 + i * 0.2,
              0.92,
              0.95,
              0.96,
              0.8,
              0.5,
            );
            w.vx = this.jitter() * 3;
            w.vy = 26 + i * 5;
            w.vz = this.jitter() * 3;
            w.gravity = 22;
          }
        } else {
          this.explosion(this.point, big, 8);
          for (let i = 0; i < 6; i++) {
            const dirt = this.emit(
              false,
              at.x + this.jitter() * 4,
              this.point.y,
              at.z + this.jitter() * 4,
              5 + i,
              2.4 + i * 0.25,
              0.4,
              0.34,
              0.24,
              0.85,
              0.7,
            );
            dirt.vx = this.jitter() * 9;
            dirt.vy = 18 + i * 3;
            dirt.vz = this.jitter() * 9;
            dirt.gravity = 20;
          }
          this.sparks(this.point, this.touch ? 5 : 10, 34, 1.6);
          this.debris(this.point, 0, 12, 0, 6, 16, 0.8);
        }
        const felt = e.kind === 'blast' ? 1.25 : 0.7;
        this.shake = Math.max(
          this.shake,
          Math.min(1.2, (felt * 160) / (near + 90)),
        );
      }
    }
  }
  /** Fill one edge-of-screen cue slot for a threat outside the view. Returns the next slot. */
  private cue(slot: number, x: number, y: number, z: number, kind: number) {
    if (slot >= CUE_SLOTS) return slot;
    const v = this.point
      .set(x, y, z)
      .applyMatrix4(this.camera.matrixWorldInverse);
    const behind = v.z > -1;
    const depth = Math.max(1, -v.z);
    const f = this.camera.projectionMatrix.elements;
    let nx = (v.x * f[0]) / depth,
      ny = (v.y * f[5]) / depth;
    if (!behind && Math.abs(nx) < 0.94 && Math.abs(ny) < 0.9) return slot;
    if (behind) {
      // Behind the gunner: point the way round by the shorter turn.
      const length = Math.hypot(v.x, v.y) || 1;
      nx = (v.x / length) * 4;
      ny = (v.y / length) * 4;
    }
    const mx = 1 - 56 / (this.width * 0.5),
      my = 1 - 92 / (this.height * 0.5);
    const scale = 1 / Math.max(Math.abs(nx) / mx, Math.abs(ny) / my, 1e-6);
    const o = slot * CUE_STRIDE;
    this.sight.cues[o] = (nx * scale * 0.5 + 0.5) * this.width;
    this.sight.cues[o + 1] = (0.5 - ny * scale * 0.5) * this.height;
    this.sight.cues[o + 2] = Math.atan2(-ny, nx);
    this.sight.cues[o + 3] = kind;
    this.sight.cues[o + 4] = 1;
    return slot + 1;
  }
  /** Fill one lead-mark slot: where the sight must be laid to hit this target. */
  private pip(
    slot: number,
    target: Vec & { vx: number; vy: number; vz: number },
    kind: number,
    tolerance: number,
  ) {
    if (slot >= PIP_SLOTS) return slot;
    const lead = leadPoint(this.eye, target, this.lead);
    const dx = lead.x - this.eye.x,
      dy = lead.y - this.eye.y,
      dz = lead.z - this.eye.z;
    const range = Math.hypot(dx, dy, dz);
    const cos = (dx * this.dir.x + dy * this.dir.y + dz * this.dir.z) / range;
    if (cos < 0.2 || range > 1150) return slot;
    const v = this.point.set(lead.x, lead.y, lead.z).project(this.camera);
    if (Math.abs(v.x) > 1.02 || Math.abs(v.y) > 1.02) return slot;
    const on = Math.acos(Math.min(1, cos)) < tolerance / range;
    const o = slot * PIP_STRIDE;
    this.sight.pips[o] = (v.x * 0.5 + 0.5) * this.width;
    this.sight.pips[o + 1] = (0.5 - v.y * 0.5) * this.height;
    this.sight.pips[o + 2] = on ? 2 : 1;
    this.sight.pips[o + 3] = kind;
    if (on) this.sight.onTarget = true;
    return slot + 1;
  }
  render(s: FlakState, zoom: boolean, reducedMotion = false) {
    if (this.disposed) return;
    const dt = Math.max(0, Math.min(0.15, s.time - this.previous));
    this.previous = s.time;
    const d = aimDirection(s, this.dir),
      eye = eyePosition(s, this.eye);
    this.effects(s.events, s, reducedMotion);
    s.events = [];
    this.ambientClock += dt;
    this.flash = Math.max(0, this.flash - dt * 16);
    this.kick *= Math.exp(-dt * 13);
    this.shake = Math.max(0, this.shake - dt * 1.7);
    const shake = reducedMotion ? 0 : this.shake;
    const kick = reducedMotion ? 0 : this.kick;
    this.camera.position.set(
      eye.x + Math.sin(s.time * 47) * shake * 0.1 - d.x * kick * 0.018,
      eye.y + Math.sin(s.time * 61 + 1) * shake * 0.14 - d.y * kick * 0.018,
      eye.z + Math.sin(s.time * 53 + 2) * shake * 0.1 - d.z * kick * 0.018,
    );
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(eye.x + d.x * 500, eye.y + d.y * 500, eye.z + d.z * 500);
    if (kick > 0.001 || shake > 0.001) {
      this.camera.rotateX(
        kick * 0.0028 + Math.sin(s.time * 71) * shake * 0.008,
      );
      this.camera.rotateZ(
        Math.sin(s.time * 113) * kick * 0.0022 +
          Math.sin(s.time * 43) * shake * 0.012,
      );
    }
    const wantedFov = zoom ? 34 : this.camera.aspect < 0.85 ? 72 : 58;
    const nextFov =
      s.status === 'playing'
        ? T.MathUtils.damp(
            this.camera.fov,
            wantedFov,
            14,
            Math.max(dt, 1 / 120),
          )
        : wantedFov;
    if (Math.abs(nextFov - this.camera.fov) > 1e-4) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
    this.weapon.yaw.rotation.y = -s.yaw;
    this.weapon.cradle.rotation.x = s.pitch;
    let recoiling = 0;
    for (let i = 0; i < 4; i++) {
      this.recoil[i] *= Math.exp(-dt * 20);
      recoiling += this.recoil[i];
      this.weapon.barrels[i].position.z = -0.8 + this.recoil[i] * 0.11;
      this.flashClock[i] = Math.max(0, this.flashClock[i] - dt);
      this.weapon.flashes[i].visible = this.flashClock[i] > 0;
    }
    this.weapon.cradle.position.z = recoiling * 0.012;
    this.light.intensity = this.flash * 22;
    this.shells.count = Math.min(48, s.fired);
    this.activeIds.clear();
    for (let i = 0; i < s.planes.length; i++)
      this.activeIds.add(s.planes[i].id);
    for (const slot of this.planes)
      if (!this.activeIds.has(slot.id)) {
        slot.id = -1;
        slot.root.visible = false;
      }
    this.sight.pips.fill(0);
    this.sight.cues.fill(0);
    this.sight.onTarget = false;
    let pips = 0,
      cues = 0;
    const playing = s.status === 'playing';
    // Bombs and diving fighters first: they are the most urgent things in the sky.
    if (playing) {
      for (let i = 0; i < s.bombs.length; i++) {
        const b = s.bombs[i];
        pips = this.pip(pips, b, 1, 4);
        cues = this.cue(cues, b.x, b.y, b.z, 3);
      }
      for (const p of s.planes)
        if (p.health > 0 && p.mode === 'dive') {
          pips = this.pip(pips, p, 2, 5);
          cues = this.cue(cues, p.x, p.y, p.z, 6);
        }
    }
    for (const p of s.planes) {
      let slot = this.planes.find((v) => v.id === p.id);
      if (!slot) {
        slot = this.planes.find((v) => v.id === -1 && v.kind === p.kind);
        if (!slot) continue;
        slot.id = p.id;
        slot.trail = 0;
      }
      slot.root.visible = true;
      slot.root.position.set(p.x, p.y, p.z);
      const tumble = Math.sin(p.id * 12.9898) > 0 ? 1 : -1;
      slot.root.rotation.set(
        p.falling
          ? -0.12 - Math.min(1.05, p.falling * 0.2)
          : Math.atan2(p.vy, Math.hypot(p.vx, p.vz)) +
              Math.sin(p.age * 0.3) * 0.01,
        Math.atan2(-p.vx, -p.vz) + (p.falling ? tumble * p.falling * 0.08 : 0),
        p.falling
          ? tumble * p.falling * (0.55 + (p.id % 3) * 0.3)
          : p.kind === 'fighter'
            ? -p.roll
            : Math.sin(p.age * 0.4) * 0.025,
        'YXZ',
      );
      for (const prop of slot.props)
        prop.rotation.z = s.time * (p.health > 0 ? 41 : 12);
      if (p.health > 0 && playing && p.mode !== 'dive') {
        pips = this.pip(pips, p, 0, p.kind === 'fighter' ? 5 : 7);
        cues = this.cue(cues, p.x, p.y, p.z, CUE_KIND[p.kind]);
      }
      if (p.hit) {
        slot.trail += dt;
        const dead = p.health <= 0;
        const every = dead ? 0.05 : 0.1;
        if (slot.trail > every) {
          slot.trail = 0;
          // The impact offset starts at the damaged part and follows the wreck.
          const point = this.point.set(p.hit.x, p.hit.y, p.hit.z);
          point.applyAxisAngle(FLAK_UP, -slot.root.rotation.y);
          point.applyEuler(slot.root.rotation);
          point.add(slot.root.position);
          const hurt = p.health <= (p.kind === 'fighter' ? 1 : 2);
          if (dead) {
            const smoke = this.smokePuff(point, 7, 5.5, 0.06, 0.9);
            smoke.grow = 0.5;
            const flame = this.fire(point, 6.5, 0.24, 1.25);
            flame.vx = p.vx * 0.6;
            flame.vz = p.vz * 0.6;
          } else {
            const smoke = this.smokePuff(
              point,
              hurt ? 4.2 : 3,
              hurt ? 4 : 3,
              hurt ? 0.14 : 0.36,
              hurt ? 0.8 : 0.55,
            );
            smoke.grow = 0.5;
            if (hurt) {
              const flame = this.fire(point, 3.4, 0.16, 1.1);
              flame.vx = p.vx * 0.8;
              flame.vz = p.vz * 0.8;
            }
          }
        }
      }
    }
    this.activeIds.clear();
    for (let i = 0; i < s.troops.length; i++)
      this.activeIds.add(s.troops[i].id);
    for (const slot of this.troops)
      if (!this.activeIds.has(slot.id)) {
        slot.id = -1;
        slot.root.visible = false;
      }
    // Troops on the ground come before those still under canopy.
    if (playing)
      for (const t of s.troops)
        if (t.state === 'ground' && t.health > 0)
          cues = this.cue(cues, t.x, t.y + 2, t.z, 5);
    const feet = TROOPER_FEET * TROOPER_SCALE;
    for (const t of s.troops) {
      let slot = this.troops.find((v) => v.id === t.id);
      if (!slot) {
        slot = this.troops.find((v) => v.id === -1);
        if (!slot) continue;
        slot.id = t.id;
      }
      slot.root.visible = true;
      const [left, right] = slot.legs;
      if (t.state === 'air') {
        slot.root.position.set(t.x, t.y, t.z);
        slot.root.rotation.set(0, 0.6, Math.sin(t.age * 1.7 + t.id) * 0.1);
        slot.canopy.visible = t.age > 0.65;
        const opening = Math.min(1, (t.age - 0.65) * 2.5);
        slot.canopy.scale.set(
          t.health > 0 ? Math.max(0.08, opening) : 0.23,
          t.health > 0 ? 1 : 1.7,
          t.health > 0 ? Math.max(0.08, opening) : 0.2,
        );
        // Knees together for the landing.
        left.rotation.x = right.rotation.x = 0.22;
        // Only the ones about to touch down earn a warning.
        if (playing && t.health > 0 && t.y < 70)
          cues = this.cue(cues, t.x, t.y + 5, t.z, 4);
        continue;
      }
      slot.canopy.visible = false;
      const heading = Math.atan2(BATTERY.x - t.x, BATTERY.z - t.z) + Math.PI;
      if (t.state === 'spent') {
        // Gone to ground after throwing the charge.
        slot.root.position.set(t.x, t.y + 0.34 * TROOPER_SCALE, t.z);
        slot.root.rotation.set(-1.42, heading, 0, 'YXZ');
        left.rotation.x = 0.12;
        right.rotation.x = -0.3;
        continue;
      }
      const stride = t.ground * (t.y < 0 ? 5 : 9.5) + t.id;
      const swing = Math.sin(stride);
      slot.root.position.set(
        t.x,
        t.y + feet - 0.08 + Math.abs(Math.cos(stride)) * 0.1,
        t.z,
      );
      slot.root.rotation.set(-0.3, heading, swing * 0.05, 'YXZ');
      left.rotation.x = 0.3 + swing * 0.85;
      right.rotation.x = 0.3 - swing * 0.85;
    }
    let tracerCount = 0;
    let flashCount = 0;
    for (let i = 0; i < s.rounds.length && tracerCount < 40; i++) {
      const r = s.rounds[i];
      const range = Math.hypot(r.x - eye.x, r.y - eye.y, r.z - eye.z);
      // The streak grows out of the muzzle rather than starting behind it.
      const scale = Math.min(0.03, r.age);
      this.tracers.set(
        tracerCount++,
        r.x - r.vx * scale,
        r.y - r.vy * scale,
        r.z - r.vz * scale,
        r.x,
        r.y,
        r.z,
        Math.max(0.03, range * 0.0026),
        3.2,
        2.1,
        0.7,
        Math.min(1, range / 40),
      );
      // A glowing head keeps each shell visible as it recedes down the sight line.
      const glow = range * 0.0085;
      this.flashes.set(
        flashCount++,
        r.x,
        r.y,
        r.z,
        glow,
        glow,
        3,
        1.7,
        0.5,
        Math.min(0.9, range / 60),
        0,
        0.3,
      );
    }
    for (let i = 0; i < s.enemyRounds.length && tracerCount < 64; i++) {
      const r = s.enemyRounds[i];
      const range = Math.hypot(r.x - eye.x, r.y - eye.y, r.z - eye.z);
      this.tracers.set(
        tracerCount++,
        r.x - r.vx * 0.05,
        r.y - r.vy * 0.05,
        r.z - r.vz * 0.05,
        r.x,
        r.y,
        r.z,
        Math.max(0.12, range * 0.003),
        2.6,
        0.7,
        0.3,
        1,
      );
    }
    this.tracers.commit(tracerCount);
    this.bombs.count = Math.min(8, s.bombs.length);
    for (let i = 0; i < this.bombs.count; i++) {
      const b = s.bombs[i];
      this.object.position.set(b.x, b.y, b.z);
      this.object.rotation.set(
        Math.atan2(-b.vy, Math.hypot(b.vx, b.vz)),
        Math.atan2(-b.vx, -b.vz),
        0,
        'YXZ',
      );
      this.object.scale.setScalar(3.2);
      this.object.updateMatrix();
      this.bombs.setMatrixAt(i, this.object.matrix);
    }
    if (this.bombs.count > 0) this.bombs.instanceMatrix.needsUpdate = true;
    let chunkCount = 0;
    for (const c of this.chunkState) {
      if (c.life <= 0) continue;
      c.life -= dt;
      c.vy -= 9.81 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.z += c.vz * dt;
      c.rx += c.wx * dt;
      c.ry += c.wy * dt;
      if (c.y < 0) c.life = 0;
      this.object.position.set(c.x, c.y, c.z);
      this.object.rotation.set(c.rx, c.ry, c.rz);
      this.object.scale.set(c.size * 1.8, c.size * 0.18, c.size);
      this.object.updateMatrix();
      this.chunks.setMatrixAt(chunkCount++, this.object.matrix);
    }
    if (chunkCount || this.chunks.count)
      this.chunks.instanceMatrix.needsUpdate = true;
    this.chunks.count = chunkCount;
    if (this.ambientClock > 2.3) {
      // Other batteries along the coast are firing too.
      this.ambientClock = 0;
      const t = s.time;
      const p = this.emit(
        false,
        Math.sin(t * 3.17) * 620,
        200 + Math.sin(t * 1.83) * 80,
        -700 - Math.cos(t) * 220,
        14,
        11,
        0.12,
        0.12,
        0.12,
        0.72,
      );
      p.grow = 0.25;
    }
    let smokeCount = 0;
    for (const p of this.particles) {
      if (!p.live) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.live = false;
        continue;
      }
      if (p.drag) {
        const keep = Math.exp(-p.drag * dt);
        p.vx *= keep;
        p.vy *= keep;
        p.vz *= keep;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (!p.glow) p.rot += p.spin * dt;
      const size = Math.max(0.01, p.size * (1 + p.age * p.grow));
      const fade = 1 - p.age / p.life;
      if (p.glow) {
        if (flashCount < this.flashes.capacity)
          this.flashes.set(
            flashCount++,
            p.x,
            p.y,
            p.z,
            size,
            size,
            p.r,
            p.g,
            p.b,
            fade * p.alpha,
            p.rot,
            p.seed,
          );
      } else if (smokeCount < this.smoke.capacity) {
        // Smoke thins quickly at first, then lingers.
        this.smoke.set(
          smokeCount++,
          p.x,
          p.y,
          p.z,
          size,
          size,
          p.r,
          p.g,
          p.b,
          Math.min(1, fade * 1.6) * p.alpha,
          p.rot,
          p.seed,
        );
      }
    }
    this.smoke.commit(smokeCount, s.time);
    this.flashes.commit(flashCount, s.time);
    this.clouds.material.uniforms.uTime.value = s.time;
    this.sky.material.uniforms.time.value = s.time;
    this.ocean.update(s.time, { ships: [] });
    if (this.post) this.post.render();
    else this.renderer.render(this.scene, this.camera);
  }
  dispose() {
    this.disposed = true;
    this.observer.disconnect();
    this.renderer.domElement.removeEventListener(
      'webglcontextlost',
      this.onLost,
    );
    this.renderer.domElement.remove();
    this.post?.dispose();
    this.smoke.dispose();
    this.flashes.dispose();
    this.clouds.dispose();
    this.tracers.dispose();
    this.scene.traverse((o) => {
      if (o instanceof T.InstancedMesh) o.dispose();
      if (o instanceof T.Light && 'shadow' in o)
        (o as T.DirectionalLight).shadow?.dispose();
    });
    this.ocean.dispose();
    (this.sky.material as T.Material).dispose();
    this.sky.geometry.dispose();
    this.environment.dispose();
    this.art.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    for (const p of this.particles) p.live = false;
  }
}
