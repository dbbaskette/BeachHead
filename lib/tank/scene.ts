import { BlastClouds } from '../blast-clouds';
import * as T from 'three';
import {
  TankArt,
  TANK_WHEEL_Z,
  makeTank,
  makeCover,
  makeEnemy,
  makeAlly,
} from './art';
import { consolidateTank as consolidate } from './art';
import { makeSky } from '../naval/ocean';
import {
  bakeCoastalEnvironment,
  snapDirectionalShadow,
} from '../naval/daylight';
import { createBloomComposer } from '../post-processing';
import { BillboardPool, TracerPool } from '../vfx';
import { TOUCH_LAYOUT_QUERY } from '../touch-input';
import {
  type TankState,
  type TankEvent,
  tankMuzzle,
  segmentBox,
} from './simulation';
import { SUPPLY, type Point } from './map';
import { buildTerrain, roadDistance } from './terrain';
import { COLLAPSE_SECONDS, collapsePose, stepFragment } from './impact';
import { HouseDamage } from './masonry';
import { ParticleBuffer, scatter } from './particles';
import { buildScenery, Flyover, PropField, SmokeColumns } from './scenery';

type Rgb = readonly [number, number, number];
const rgb = (hex: number): Rgb => {
  const c = new T.Color(hex);
  return [c.r, c.g, c.b];
};
const TINT = {
  dustRoad: rgb(0xd2cbb8),
  dustEarth: rgb(0xa8926c),
  masonry: rgb(0xb8ad97),
  earth: rgb(0x6a5a43),
  gun: rgb(0xc2bcad),
  grey: rgb(0x85847c),
  dark: rgb(0x47433c),
  black: rgb(0x24211e),
  leaf: rgb(0x6f8155),
  wood: rgb(0x8a7150),
  water: rgb(0xc9d2cc),
};

type Chip = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  wood: boolean;
  brick: boolean;
  tint: number;
  spin: number;
};
type Burn = {
  x: number;
  y: number;
  z: number;
  scale: number;
  until: number;
  jetFrom: number;
  jetUntil: number;
};
type Pending = {
  time: number;
  x: number;
  y: number;
  z: number;
  scale: number;
  /** Enemy tank whose turret this blast lifts, if any. */
  tank: number;
};
type TankModel = ReturnType<typeof makeTank> & {
  lastDist: number;
  wrecked: boolean;
  blown: boolean;
};

const CLAY = [0xa54a31, 0xc5633f, 0x813b28, 0xb98463, 0xa65235, 0xd4b48f];
const MAX_FRAGMENTS = 160;
const MAX_TRACK_MARKS = 900;
const TRACK_FADE_WINDOW = 120;
const MAX_SCARS = 72;
const MAX_TRACERS = 96;
const GLINTS = 12;
const UP: Point = { x: 0, y: 1, z: 0 };

export class TankScene {
  private renderer: T.WebGLRenderer;
  private scene = new T.Scene();
  private blasts = new BlastClouds(this.scene);
  private camera = new T.PerspectiveCamera(60, 1, 0.12, 1800);
  private art = new TankArt();
  private sky = makeSky();
  private player: TankModel;
  private tanks = new Map<number, TankModel>();
  private damagedHouses = new Map<number, HouseDamage>();
  private covers = new Map<number, ReturnType<typeof makeCover>>();
  private enemies = new Map<number, ReturnType<typeof makeEnemy>>();
  private smoke: ParticleBuffer;
  private fire: ParticleBuffer;
  private smokePool: BillboardPool;
  private firePool: BillboardPool;
  private tracers: TracerPool;
  private columns: SmokeColumns;
  private flyover: Flyover;
  private props: PropField;
  private post?: ReturnType<typeof createBloomComposer>;
  private fragments: T.InstancedMesh;
  private bricks: T.InstancedMesh;
  private chips: Chip[] = [];
  private chipHead = 0;
  private scars: T.InstancedMesh;
  private scarSerial = 0;
  private scarOwners = new Map<number, number>();
  private collapses = new Map<
    number,
    { start: number; pulse: number; at: Point }
  >();
  private coverStates = new Map<
    number,
    'intact' | 'collapsing' | 'collapsed'
  >();
  private burns: Burn[] = [];
  private pending: Pending[] = [];
  private shells: T.InstancedMesh;
  private object = new T.Object3D();
  private color = new T.Color();
  private scratchZ = new T.Vector3(0, 0, 1);
  private scratchVec = new T.Vector3();
  private scratchEye = new T.Vector3();
  private camA: Point = { x: 0, y: 0, z: 0 };
  private camB: Point = { x: 0, y: 0, z: 0 };
  private camHalf: Point = { x: 0, y: 0, z: 0 };
  private camT = 1;
  private portrait = false;
  /** Screen height fraction where the gun line meets the view; the HUD reticle follows it. */
  aimY = 0.5;
  // The portrait view offset moves the optical axis up to the HUD reticle.
  readonly sight = { origin: new T.Vector3(), direction: new T.Vector3() };
  private glintData = new Float32Array(GLINTS * 5);
  private last = 0;
  private visualTime = 0;
  private seed = 1;
  private shake = 0;
  private kick = 0;
  private joltX = 0;
  private joltZ = 0;
  private hullRock = 0;
  private lastSpeed = 0;
  private trackPhase = 0;
  private trackMarks: T.InstancedMesh;
  private markSerials = new Int32Array(MAX_TRACK_MARKS);
  private markAlphaAttr: T.InstancedBufferAttribute;
  private markCount = 0;
  private markDistance = 0;
  private markX = 0;
  private markZ = 18;
  private cameraReady = false;
  private observer: ResizeObserver;
  private disposed = false;
  onResize?: () => void;
  /** Set when fighter-bombers begin a pass so the mission can add their engine note. */
  onFlyover?: () => void;
  private emitClock = 0;
  private burnClock = 0;
  private burnTick = 0;
  private river: T.Mesh;
  private riverUniforms = { uTime: { value: 0 } };
  private supply = new T.Group();
  private bridge = new T.Group();
  private allies: ReturnType<typeof makeAlly>[] = [];
  private hullShade: T.Vector4;
  private sun = new T.DirectionalLight('#ffe0b0', 3.2);
  private flashLight = new T.PointLight('#ffbe66', 0, 38, 1.5);
  private fireLight = new T.PointLight('#ff8a3a', 0, 30, 1.6);
  private env: T.WebGLRenderTarget;
  private touch: boolean;
  private lost = (e: Event) => {
    e.preventDefault();
    this.onError('Graphics interrupted. Return to missions and try again.');
  };
  constructor(
    private host: HTMLElement,
    s: TankState,
    private onError: (s: string) => void,
  ) {
    const touch = (this.touch = matchMedia(TOUCH_LAYOUT_QUERY).matches);
    this.renderer = new T.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, touch ? 1.35 : 1.5));
    this.renderer.outputColorSpace = T.SRGBColorSpace;
    this.renderer.toneMapping = T.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = !touch;
    this.renderer.shadowMap.type = T.PCFShadowMap;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.addEventListener('webglcontextlost', this.lost);
    this.scene.background = new T.Color('#c4d1cd');
    this.scene.fog = new T.FogExp2('#b6bdc2', 0.0052);
    this.scene.add(this.sky, new T.HemisphereLight('#c5d9f1', '#95836d', 1.03));
    // A cool kicker from up the road lifts the hull and roof edges off the ground.
    const rim = new T.DirectionalLight('#cfe0ff', 0.68);
    rim.position.set(38, 46, -90);
    this.scene.add(rim);
    this.sun.castShadow = !touch;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, {
      left: -56,
      right: 56,
      top: 56,
      bottom: -56,
      near: 1,
      far: 420,
    });
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.035;
    this.sun.shadow.radius = 2;
    this.sun.shadow.camera.updateProjectionMatrix();
    this.scene.add(this.sun, this.sun.target, this.flashLight, this.fireLight);
    snapDirectionalShadow(this.sun, s.x, 0, s.z - 14, 200);
    this.env = bakeCoastalEnvironment(this.renderer, this.sky, '#5c5947', 1800);
    this.scene.environment = this.env.texture;
    this.scene.environmentIntensity = 0.42;
    this.hullShade = buildTerrain(this.art, this.scene, s.cover, touch).hull;
    const treadCanvas = document.createElement('canvas');
    treadCanvas.width = 64;
    treadCanvas.height = 128;
    const tread = treadCanvas.getContext('2d')!;
    for (let i = 0; i < 8; i++) {
      tread.fillStyle = i % 2 ? '#20190fb0' : '#20190f80';
      tread.fillRect(3, i * 16 + 2, 58, 10);
    }
    const treadMap = new T.CanvasTexture(treadCanvas);
    treadMap.colorSpace = T.SRGBColorSpace;
    this.art.textures.add(treadMap);
    this.markAlphaAttr = new T.InstancedBufferAttribute(
      new Float32Array(MAX_TRACK_MARKS),
      1,
    ).setUsage(T.DynamicDrawUsage);
    const treadGeo = this.art.geo(new T.PlaneGeometry(0.5, 0.72));
    treadGeo.rotateX(-Math.PI / 2);
    treadGeo.setAttribute('aAlpha', this.markAlphaAttr);
    const treadMat = new T.ShaderMaterial({
      uniforms: T.UniformsUtils.merge([
        T.UniformsLib.fog,
        { uMap: { value: treadMap } },
      ]),
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        varying vec2 vUv;
        varying float vAlpha;
        #include <common>
        #include <fog_pars_vertex>
        void main() {
          vUv = uv;
          vAlpha = aAlpha;
          vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4( position, 1.0 );
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec2 vUv;
        varying float vAlpha;
        #include <common>
        #include <fog_pars_fragment>
        void main() {
          vec4 tex = texture2D( uMap, vUv );
          float alpha = tex.a * 0.34 * vAlpha;
          if ( alpha < 0.005 ) discard;
          gl_FragColor = vec4( tex.rgb, alpha );
          #include <fog_fragment>
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      fog: true,
    });
    this.art.materials.add(treadMat);
    this.trackMarks = new T.InstancedMesh(treadGeo, treadMat, MAX_TRACK_MARKS);
    this.trackMarks.count = 0;
    this.trackMarks.frustumCulled = false;
    this.trackMarks.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.scene.add(this.trackMarks);
    const water = this.art.mat('#596d60', 0.22);
    water.normalMap = this.art.texture('water-normal.webp');
    water.normalMap.repeat.set(18, 2);
    water.normalScale.set(0.35, 0.35);
    water.metalness = 0.08;
    water.transparent = true;
    water.depthWrite = false;
    water.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.riverUniforms.uTime;
      shader.vertexShader = 'varying vec2 vRiverXZ;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvRiverXZ = (modelMatrix * vec4(transformed, 1.0)).xz;',
      );
      shader.fragmentShader =
        'varying vec2 vRiverXZ;\nuniform float uTime;\n' +
        shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
         float bankDist = abs(vRiverXZ.y + 322.0);
         float bankFactor = 1.0 - smoothstep(10.0, 17.0, bankDist);
         float waterDepth = max(0.0, bankFactor * 2.4 - 0.95);
         float shallow = smoothstep(0.0, 0.55, waterDepth);
         vec3 shallowCol = vec3(0.21, 0.23, 0.16);
         vec3 deepCol = vec3(0.08, 0.15, 0.13);
         float ripple = texture2D(normalMap, vRiverXZ * vec2(0.08, 0.14) + vec2(uTime * 0.045, uTime * 0.018)).r;
         float shoreFoam = (1.0 - smoothstep(0.03, 0.36, waterDepth)) * smoothstep(0.48, 0.78, ripple);
         diffuseColor.rgb = mix(shallowCol, deepCol, shallow) + vec3(0.32, 0.34, 0.29) * shoreFoam * 0.45;
         diffuseColor.a *= smoothstep(0.0, 0.22, waterDepth);`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         roughnessFactor = mix(0.45, 0.14, shallow);`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
           vec2 flowUvA = vNormalMapUv + vec2(uTime * 0.035, uTime * 0.012);
           vec2 flowUvB = vNormalMapUv * 1.65 + vec2(-uTime * 0.022, uTime * 0.028);
           vec3 mapN1 = texture2D(normalMap, flowUvA).xyz * 2.0 - 1.0;
           vec3 mapN2 = texture2D(normalMap, flowUvB).xyz * 2.0 - 1.0;
           vec3 mapN = normalize(vec3((mapN1.xy + mapN2.xy) * 0.55 * normalScale, 1.0));
           normal = normalize(tbn * mapN);
         #endif`,
      );
    };
    water.customProgramCacheKey = () => 'normandy-river-v1';
    this.river = this.art.mesh(
      this.scene,
      this.art.geo(new T.PlaneGeometry(900, 28, 32, 8)),
      water,
      [0, -0.95, -322],
      [1, 1, 1],
    );
    this.river.rotation.x = -Math.PI / 2;
    this.river.receiveShadow = true;
    this.buildBridge();
    this.scene.add(this.bridge);
    for (const c of s.cover) {
      const model = makeCover(this.art, c);
      this.covers.set(c.id, model);
      this.scene.add(model.root);
    }
    buildScenery(this.art, this.scene, s.cover, touch);
    this.props = new PropField(this.art, this.scene, s.props);
    this.player = this.tankModel(false);
    this.scene.add(this.player.root);
    for (const e of s.enemies) {
      if (e.kind === 'tank') {
        const model = this.tankModel(true);
        this.tanks.set(e.id, model);
        this.scene.add(model.root);
        continue;
      }
      const model = makeEnemy(this.art, e.kind, e.y > 1.6);
      this.enemies.set(e.id, model);
      model.perch.position.set(e.x, e.y - 0.8, e.z);
      this.scene.add(model.root, model.perch);
    }
    for (let i = 0; i < 3; i++) {
      this.art.soft(
        this.supply,
        this.art.wood,
        [(i - 1) * 1.6, 0.55, 0],
        [1.3, 1.1, 1.3],
      );
      this.art.soft(
        this.supply,
        this.art.pale,
        [(i - 1) * 1.6, 0.65, -0.66],
        [0.8, 0.65, 0.02],
      );
    }
    // Spare track, fuel and a marker pennant make the dump readable from the lane.
    this.art.soft(
      this.supply,
      this.art.dark,
      [2.9, 0.35, 0.2],
      [0.5, 0.7, 1.6],
    );
    for (const x of [-2.9, -2.4])
      this.art.soft(
        this.supply,
        this.art.olive,
        [x, 0.35, 0.3],
        [0.36, 0.7, 0.5],
      );
    this.art.mesh(
      this.supply,
      this.art.cylinder,
      this.art.wood,
      [-3.3, 2.4, -0.6],
      [0.05, 4.8, 0.05],
    );
    this.art.block(
      this.supply,
      this.art.pale,
      [-2.8, 4.4, -0.6],
      [1, 0.6, 0.03],
    );
    consolidate(this.supply, this.art);
    this.supply.position.set(SUPPLY.x, 0, SUPPLY.z);
    this.scene.add(this.supply);
    for (let i = 0; i < 5; i++) {
      const ally = makeAlly(this.art);
      ally.root.position.set((i % 2 ? 1 : -1) * 2, 0, 35 + i * 2);
      this.allies.push(ally);
      this.scene.add(ally.root);
    }
    const smokeCap = touch ? 220 : 440,
      fireCap = touch ? 110 : 220;
    this.smoke = new ParticleBuffer(smokeCap, 'smoke');
    this.fire = new ParticleBuffer(fireCap, 'fire');
    this.columns = new SmokeColumns(this.scene, touch);
    this.smokePool = new BillboardPool(this.scene, smokeCap, {
      blending: 'normal',
      kind: 'smoke',
      renderOrder: 4,
    });
    this.firePool = new BillboardPool(this.scene, fireCap + GLINTS, {
      blending: 'additive',
      kind: 'fire',
      renderOrder: 5,
    });
    this.tracers = new TracerPool(this.scene, MAX_TRACERS);
    this.tracers.mesh.renderOrder = 6;
    this.flyover = new Flyover(this.art, this.scene);
    const glow = new T.MeshBasicMaterial({
      color: new T.Color(2.4, 1.85, 0.75),
      toneMapped: false,
    });
    this.art.materials.add(glow);
    this.shells = new T.InstancedMesh(this.art.sphere, glow, 80);
    this.shells.frustumCulled = false;
    this.fragments = new T.InstancedMesh(
      this.art.geo(new T.IcosahedronGeometry(1, 0)),
      this.art.mat('#ffffff', 0.94),
      MAX_FRAGMENTS,
    );
    const brickMaterial = this.art.mat('#ffffff', 0.95);
    brickMaterial.map = this.art.stone.map;
    brickMaterial.normalMap = this.art.stone.normalMap;
    brickMaterial.color.multiplyScalar(1.5);
    this.bricks = new T.InstancedMesh(
      this.art.rounded,
      brickMaterial,
      MAX_FRAGMENTS,
    );
    this.bricks.frustumCulled = false;
    this.bricks.castShadow = !this.touch;
    this.bricks.receiveShadow = true;
    this.bricks.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.bricks.count = 0;
    this.fragments.castShadow = true;
    this.fragments.receiveShadow = true;
    this.fragments.setColorAt(0, new T.Color(0xffffff));
    this.fragments.frustumCulled = false;
    this.fragments.count = 0;
    this.fragments.instanceMatrix.setUsage(T.DynamicDrawUsage);
    for (let i = 0; i < MAX_FRAGMENTS; i++)
      this.chips.push({
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 1,
        life: 0,
        size: 0,
        wood: false,
        brick: false,
        tint: 0,
        spin: 0,
      });
    const scarCanvas = document.createElement('canvas');
    scarCanvas.width = scarCanvas.height = 128;
    const scarContext = scarCanvas.getContext('2d')!;
    const scorch = scarContext.createRadialGradient(64, 64, 7, 64, 64, 61);
    scorch.addColorStop(0, '#171511ed');
    scorch.addColorStop(0.25, '#2b251be0');
    scorch.addColorStop(0.55, '#473e2a80');
    scorch.addColorStop(1, '#473e2a00');
    scarContext.fillStyle = scorch;
    scarContext.fillRect(0, 0, 128, 128);
    scarContext.strokeStyle = '#171512a0';
    scarContext.lineWidth = 1;
    for (let i = 0; i < 13; i++) {
      const angle = i * 2.399;
      scarContext.beginPath();
      scarContext.moveTo(64 + Math.sin(angle) * 8, 64 + Math.cos(angle) * 8);
      scarContext.lineTo(
        64 + Math.sin(angle + 0.09) * 29,
        64 + Math.cos(angle + 0.09) * 29,
      );
      scarContext.lineTo(64 + Math.sin(angle) * 53, 64 + Math.cos(angle) * 53);
      scarContext.stroke();
    }
    const scarMap = new T.CanvasTexture(scarCanvas);
    this.art.textures.add(scarMap);
    const scarMaterial = new T.MeshBasicMaterial({
      map: scarMap,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.art.materials.add(scarMaterial);
    this.scars = new T.InstancedMesh(
      this.art.geo(new T.PlaneGeometry(1, 1)),
      scarMaterial,
      MAX_SCARS,
    );
    this.scars.count = 0;
    this.scars.frustumCulled = false;
    this.scene.add(this.shells, this.fragments, this.bricks, this.scars);
    if (!touch) {
      this.post = createBloomComposer(this.renderer, this.scene, this.camera, {
        strength: 0.3,
        radius: 0.45,
        threshold: 1.1,
      });
    }
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
    this.render(s, false, true);
  }
  private tankModel(enemy: boolean): TankModel {
    return {
      ...makeTank(this.art, enemy),
      lastDist: NaN,
      wrecked: false,
      blown: false,
    };
  }
  private buildBridge() {
    const a = this.art;
    const temps: T.BufferGeometry[] = [];
    a.soft(this.bridge, a.stone, [0, 0.15, -322], [12, 0.55, 31]);
    for (const side of [-1, 1]) {
      for (let z = -335; z <= -309; z += 2)
        a.soft(this.bridge, a.stone, [side * 5.8, 1, z], [0.85, 1.7, 1.9]);
      const archGeo = new T.TorusGeometry(8, 0.9, 8, 28, Math.PI);
      temps.push(archGeo);
      const arch = a.mesh(
        this.bridge,
        archGeo,
        a.stone,
        [side * 5.8, -7.5, -322],
        [1, 1, 1],
      );
      arch.rotation.y = Math.PI / 2;
    }
    // End piers with capstones mark the crossing from the far end of the street.
    for (const x of [-6.3, 6.3])
      for (const z of [-337, -307]) {
        a.soft(this.bridge, a.stone, [x, 1.5, z], [1.7, 3, 1.7]);
        a.soft(this.bridge, a.stone, [x, 3.15, z], [2, 0.35, 2]);
      }
    for (const z of [-314, -322, -330])
      a.soft(this.bridge, a.stone, [0, -1.6, z], [13.4, 3.6, 1.6]);
    const cable = new T.CatmullRomCurve3([
      new T.Vector3(17, 0.14, -297),
      new T.Vector3(9, 0.1, -305),
      new T.Vector3(5, 0.2, -314),
      new T.Vector3(5, 0.2, -330),
    ]);
    const cableGeo = new T.TubeGeometry(cable, 24, 0.04, 5, false);
    temps.push(cableGeo);
    a.mesh(this.bridge, cableGeo, a.dark, [0, 0, 0], [1, 1, 1]);
    consolidate(this.bridge, a);
    temps.forEach((g) => g.dispose());
  }
  private resize() {
    const { width, height } = this.host.getBoundingClientRect();
    if (width && height) {
      // Keep the canvas in CSS pixels like the HUD. Only its drawing buffer
      // should grow with devicePixelRatio, or the reticle misses on phones.
      this.renderer.setSize(width, height);
      this.post?.setSize(width, height);
      // Held upright, a phone's thumbs cover the lower third: lift the horizon and
      // the aim point so the tank rides above the controls.
      this.portrait = width / height < 0.8;
      this.aimY = this.portrait ? 0.4 : 0.5;
      if (this.portrait) {
        this.camera.setViewOffset(
          width,
          height * 1.2,
          0,
          height * 0.2,
          width,
          height,
        );
        this.camera.aspect = width / (height * 1.2);
      } else {
        this.camera.clearViewOffset();
        this.camera.aspect = width / height;
      }
      this.camera.updateProjectionMatrix();
      this.onResize?.();
    }
  }
  /** Signed deterministic jitter in -1..1. */
  private j() {
    return scatter(++this.seed) * 2 - 1;
  }
  private r() {
    return scatter(++this.seed);
  }
  private puff(
    tint: Rgb,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    grow: number,
    alpha = 0.6,
    drag = 1.1,
    lift = 0,
  ) {
    this.smoke.emit(
      x,
      y,
      z,
      vx,
      vy,
      vz,
      life,
      size,
      grow,
      tint[0],
      tint[1],
      tint[2],
      alpha,
      drag,
      lift,
    );
  }
  private flame(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    grow: number,
    heat = 1,
    lift = 0,
    drag = 1.5,
  ) {
    this.fire.emit(
      x,
      y,
      z,
      vx,
      vy,
      vz,
      life,
      size,
      grow,
      2.6 * heat,
      1.45 * heat,
      0.45 * heat,
      1,
      drag,
      lift,
    );
  }
  private sparks(
    count: number,
    x: number,
    y: number,
    z: number,
    n: Point,
    speed: number,
  ) {
    for (let i = 0; i < count; i++)
      this.flame(
        x,
        y,
        z,
        n.x * speed * 0.5 + this.j() * speed,
        Math.abs(n.y) * speed * 0.5 + this.r() * speed,
        n.z * speed * 0.5 + this.j() * speed,
        0.35 + this.r() * 0.45,
        0.16 + this.r() * 0.12,
        0,
        1.35,
        -12,
        0.4,
      );
  }
  private chip(
    count: number,
    x: number,
    y: number,
    z: number,
    n: Point,
    speed: number,
    tint: number,
    wood = false,
    size = 0.12,
    brick = false,
  ) {
    for (let i = 0; i < count; i++) {
      const p = this.chips[this.chipHead];
      this.chipHead = (this.chipHead + 1) % MAX_FRAGMENTS;
      p.x = x + n.x * 0.08;
      p.y = y + n.y * 0.08;
      p.z = z + n.z * 0.08;
      p.vx = n.x * speed * 0.6 + this.j() * speed * 0.8;
      p.vy = Math.max(0.5, n.y * speed) + this.r() * speed;
      p.vz = n.z * speed * 0.6 + this.j() * speed * 0.8;
      p.age = 0;
      p.life = 3.5 + this.r() * 2.5;
      p.size = size * (0.7 + this.r() * 1.1);
      p.wood = wood;
      p.brick = brick;
      if (brick) {
        p.x += this.j() * 0.65 + n.x * 0.7;
        p.z += this.j() * 0.65 + n.z * 0.7;
        p.y += this.j() * 0.55;
        p.life += 2;
        p.vx += n.x * 2.6;
        p.vz += n.z * 2.6;
      }
      p.tint = brick ? CLAY[Math.floor(this.r() * CLAY.length)] : tint;
      p.spin = this.r() * 6;
    }
  }
  private ring(
    tint: Rgb,
    x: number,
    z: number,
    count: number,
    speed: number,
    size: number,
    alpha: number,
  ) {
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + this.r() * 0.3;
      const v = speed * (0.75 + this.r() * 0.5);
      this.puff(
        tint,
        x + Math.sin(angle) * 0.9,
        0.25,
        z + Math.cos(angle) * 0.9,
        Math.sin(angle) * v,
        0.4,
        Math.cos(angle) * v,
        1.2 + this.r() * 0.8,
        size,
        size * 1.9,
        alpha,
        3,
        0.2,
      );
    }
  }
  private groundTint(x: number, z: number) {
    return roadDistance(x, z) < 0 && Math.abs(x) < 8
      ? TINT.dustRoad
      : TINT.dustEarth;
  }
  private light(x: number, y: number, z: number, intensity: number) {
    if (intensity < this.flashLight.intensity) return;
    this.flashLight.position.set(x, y, z);
    this.flashLight.intensity = intensity;
  }
  private rumble(x: number, z: number, strength: number, reach = 110) {
    const distance = Math.hypot(
      x - this.player.root.position.x,
      z - this.player.root.position.z,
    );
    this.shake = Math.max(
      this.shake,
      strength * Math.max(0, 1 - distance / reach),
    );
  }
  /** Fireball, rolling black smoke, sparks, a ground shock ring and thrown debris. */
  private explode(
    x: number,
    y: number,
    z: number,
    scale: number,
    tint: number,
  ) {
    const lite = this.touch;
    this.blasts.emit(x, y, z, 5.5 * scale);
    this.flame(x, y + 0.3, z, 0, 2, 0, 0.11, 3.5 * scale, 5, 1.1);
    for (let i = 0; i < (lite ? 7 : 14); i++)
      this.puff(
        i % 3 ? TINT.black : TINT.dark,
        x + this.j() * scale,
        y + 0.4 + this.r() * scale,
        z + this.j() * scale,
        this.j() * 2.6,
        2.4 + this.r() * 4,
        this.j() * 2.6,
        3.4 + this.r() * 3,
        1.9 * scale,
        1.7 * scale,
        0.74,
        1.3,
        0.8,
      );
    this.sparks(lite ? 8 : 18, x, y + 0.4, z, UP, 9 + scale * 3);
    this.ring(this.groundTint(x, z), x, z, lite ? 8 : 14, 7 * scale, 1.3, 0.42);
    this.chip(
      lite ? 8 : 16,
      x,
      y + 0.3,
      z,
      UP,
      6 + scale * 2,
      tint,
      false,
      0.16,
    );
    this.light(x, y + 1.5, z, 110 + scale * 40);
    this.rumble(x, z, 0.5 + scale * 0.25, 140);
  }
  private scar(e: TankEvent, normal: Point, size: number) {
    const slot = this.scarSerial++ % MAX_SCARS;
    this.object.position.set(
      e.at.x + normal.x * 0.025,
      e.at.y + normal.y * 0.025,
      e.at.z + normal.z * 0.025,
    );
    this.scratchVec.set(normal.x, normal.y, normal.z).normalize();
    this.object.quaternion.setFromUnitVectors(this.scratchZ, this.scratchVec);
    this.object.rotateZ(this.scarSerial * 2.399);
    this.object.scale.setScalar(size);
    this.object.updateMatrix();
    this.scars.setMatrixAt(slot, this.object.matrix);
    this.scars.count = Math.min(MAX_SCARS, this.scarSerial);
    this.scars.instanceMatrix.needsUpdate = true;
    this.scarOwners.delete(slot);
    if (e.coverId !== undefined) this.scarOwners.set(slot, e.coverId);
  }
  private muzzle(e: TankEvent, s: TankState) {
    const { x, y, z } = e.at;
    if (e.kind === 'mg') {
      this.flame(x, y, z, 0, 0, 0, 0.05, 0.55, 2, 1.2);
      if (this.seed % 3 === 0)
        this.puff(
          TINT.gun,
          x,
          y,
          z,
          this.j(),
          0.6,
          this.j(),
          0.7,
          0.35,
          0.9,
          0.3,
        );
      this.seed++;
      return;
    }
    if (e.source && e.source !== 'player') {
      const enemy = s.enemies.find((n) => n.id === e.enemyId);
      const ax = (enemy?.aim.x ?? s.x) - x,
        az = (enemy?.aim.z ?? s.z) - z,
        len = Math.hypot(ax, az) || 1;
      const dx = ax / len,
        dz = az / len;
      if (e.source === 'rocket') {
        // Backblast: flame and a rolling grey cloud behind the launcher.
        this.flame(x - dx, y, z - dz, -dx * 9, 0.5, -dz * 9, 0.22, 1.4, 4, 1.1);
        for (let i = 0; i < 7; i++)
          this.puff(
            TINT.grey,
            x - dx * (1 + i * 0.3),
            y + this.j() * 0.3,
            z - dz * (1 + i * 0.3),
            -dx * (3 + i * 1.4) + this.j(),
            0.6 + this.r(),
            -dz * (3 + i * 1.4) + this.j(),
            1.6 + this.r() * 1.2,
            0.8,
            1.6,
            0.55,
            2.2,
            0.3,
          );
      } else {
        this.flame(
          x + dx * 3,
          y,
          z + dz * 3,
          dx * 8,
          0,
          dz * 8,
          0.1,
          2.4,
          5,
          1.4,
        );
        for (let i = 0; i < 6; i++)
          this.puff(
            TINT.gun,
            x + dx * 3,
            y,
            z + dz * 3,
            dx * (4 + i * 2) + this.j() * 1.5,
            0.5 + this.r(),
            dz * (4 + i * 2) + this.j() * 1.5,
            1.5 + this.r() * 1.3,
            0.9,
            1.8,
            0.5,
            2.6,
            0.4,
          );
        this.ring(this.groundTint(x, z), x + dx * 2, z + dz * 2, 8, 5, 1, 0.32);
      }
      this.light(x, y + 0.6, z, 70);
      return;
    }
    const cp = Math.cos(s.pitch),
      dx = Math.sin(s.turret) * cp,
      dy = Math.sin(s.pitch),
      dz = -Math.cos(s.turret) * cp;
    // Blinding core, a tongue of flame down the bore line, then the smoke it leaves.
    this.flame(
      x + dx,
      y + dy,
      z + dz,
      dx * 5,
      dy * 5,
      dz * 5,
      0.17,
      3.8,
      9,
      1.7,
    );
    for (let i = 0; i < 4; i++)
      this.flame(
        x + dx * (0.8 + i * 0.9),
        y + dy * (0.8 + i * 0.9),
        z + dz * (0.8 + i * 0.9),
        dx * (16 + i * 9),
        dy * (16 + i * 9),
        dz * (16 + i * 9),
        0.1 + i * 0.03,
        1.9 - i * 0.28,
        4,
        1.35,
      );
    for (let i = 0; i < 7; i++)
      this.flame(
        x + dx,
        y + dy,
        z + dz,
        dx * (26 + this.r() * 26) + this.j() * 5,
        dy * 30 + this.j() * 4,
        dz * (26 + this.r() * 26) + this.j() * 5,
        0.22 + this.r() * 0.2,
        0.17,
        0,
        1.4,
        -6,
        0.6,
      );
    const lite = this.touch;
    for (let i = 0; i < (lite ? 6 : 11); i++)
      this.puff(
        TINT.gun,
        x + dx * 1.2,
        y + dy * 1.2,
        z + dz * 1.2,
        dx * (4 + i * 2.1) + this.j() * 2,
        dy * (4 + i * 2) + 0.4 + this.r() * 1.2,
        dz * (4 + i * 2.1) + this.j() * 2,
        1.5 + this.r() * 1.5,
        1.4 + this.r() * 0.8,
        2.3,
        0.4,
        2.5,
        0.7,
      );
    // The blast flattens the grass and lifts a ring of dust from under the barrel.
    this.ring(
      this.groundTint(s.x, s.z),
      x - dx * 1.6,
      z - dz * 1.6,
      lite ? 10 : 18,
      9.5,
      1.6,
      0.36,
    );
    this.light(x + dx * 1.5, y + 0.4, z + dz * 1.5, 170);
    this.kick = 1;
    this.hullRock = 1;
    this.shake = Math.max(this.shake, 0.5);
  }
  private masonryBurst(e: TankEvent) {
    const { x, y, z } = e.at;
    const n = e.normal ?? UP;
    const fx = x + n.x * 1.15,
      fy = y + n.y * 1.15,
      fz = z + n.z * 1.15;
    this.blasts.emit(fx, fy, fz, 7.2, 'masonry');
    this.flame(fx, fy, fz, n.x * 2, 1, n.z * 2, 0.18, 4.8, 6, 1.45);
    this.light(fx, fy, fz, 310);
    this.sparks(this.touch ? 12 : 19, fx, fy, fz, n, 10);
    this.chip(this.touch ? 22 : 34, x, y, z, n, 7, 0, false, 0.53, true);
  }
  private impact(e: TankEvent, breached = false) {
    const n = e.normal ?? UP,
      { x, y, z } = e.at,
      surface = e.surface ?? 'metal';
    if (e.strength < 0.3) {
      // Machine-gun strike: a flick of dust or a spark, nothing more.
      if (surface === 'metal') this.sparks(3, x, y, z, n, 4);
      else
        this.puff(
          surface === 'leaf'
            ? TINT.leaf
            : surface === 'masonry'
              ? TINT.masonry
              : surface === 'wood'
                ? TINT.wood
                : TINT.dustEarth,
          x,
          y + 0.05,
          z,
          n.x * 2 + this.j(),
          1 + n.y * 2,
          n.z * 2 + this.j(),
          0.7 + this.r() * 0.4,
          0.32,
          1.1,
          0.5,
          2,
        );
      if (surface === 'masonry' || surface === 'earth')
        this.chip(1, x, y, z, n, 2.5, 0x9a9079, false, 0.05);
      if (surface === 'masonry' || surface === 'wood') this.scar(e, n, 0.23);
      return;
    }
    const lite = this.touch;
    if (surface === 'earth') {
      this.blasts.emit(x, y + 0.18, z, 4.8, 'earth');
      // Dirt fountain: clods go up and come back down, dust rolls out low.
      for (let i = 0; i < (lite ? 7 : 13); i++)
        this.puff(
          TINT.earth,
          x + this.j() * 0.5,
          0.3,
          z + this.j() * 0.5,
          this.j() * 2.6,
          7 + this.r() * 8,
          this.j() * 2.6,
          1.5 + this.r() * 1.2,
          0.9 + this.r() * 0.7,
          1.5,
          0.78,
          0.6,
          -10,
        );
      this.ring(TINT.dustEarth, x, z, lite ? 7 : 12, 5.5, 1.1, 0.4);
      this.flame(x, 0.5, z, 0, 3, 0, 0.13, 1.9, 5, 1.1);
      this.chip(lite ? 6 : 12, x, 0.2, z, UP, 6, 0x5f5240, false, 0.13);
      this.scar(e, n, 2.6);
      this.light(x, 1.2, z, 60);
    } else if (surface === 'metal') {
      this.blasts.emit(
        x + n.x * 0.35,
        y + n.y * 0.35,
        z + n.z * 0.35,
        3.6,
        'spark',
      );
      this.sparks(lite ? 10 : 20, x, y, z, n, 9);
      this.flame(x, y, z, n.x * 2, 1, n.z * 2, 0.14, 1.6, 4, 1.4);
      for (let i = 0; i < 5; i++)
        this.puff(
          TINT.dark,
          x,
          y,
          z,
          n.x * 2 + this.j() * 1.5,
          1.5 + this.r() * 2,
          n.z * 2 + this.j() * 1.5,
          1.6 + this.r(),
          0.8,
          1.3,
          0.55,
        );
      this.chip(5, x, y, z, n, 5, 0x3a3936, false, 0.08);
      this.light(x + n.x, y + 0.5, z + n.z, 80);
    } else if (surface === 'leaf') {
      for (let i = 0; i < 9; i++)
        this.puff(
          i % 2 ? TINT.leaf : TINT.dustEarth,
          x,
          y,
          z,
          n.x * 3 + this.j() * 3,
          1 + this.r() * 4,
          n.z * 3 + this.j() * 3,
          1.4 + this.r(),
          0.8,
          1.4,
          0.55,
          1.8,
          -2,
        );
      this.chip(8, x, y, z, n, 5, 0x55663f, true, 0.07);
      this.flame(x, y, z, 0, 1, 0, 0.1, 1.3, 4);
    } else {
      const wood = surface === 'wood';
      const tint = wood
        ? TINT.wood
        : surface === 'soft'
          ? TINT.dustEarth
          : TINT.masonry;
      for (let i = 0; i < (lite ? 7 : 13); i++)
        this.puff(
          tint,
          x + n.x * 0.2,
          y,
          z + n.z * 0.2,
          n.x * (2.5 + this.r() * 6) + this.j() * 2.4,
          1 + this.r() * 3.5,
          n.z * (2.5 + this.r() * 6) + this.j() * 2.4,
          2.6 + this.r() * 2.2,
          1.6 + this.r() * 0.8,
          2.3,
          0.68,
          1.8,
          0.25,
        );
      if (surface === 'masonry') this.masonryBurst(e);
      else {
        this.blasts.emit(
          x + n.x * 0.4,
          y + n.y * 0.4,
          z + n.z * 0.4,
          4.4,
          wood ? 'spark' : 'earth',
        );
        this.sparks(5, x, y, z, n, 6);
      }
      this.chip(
        lite ? 6 : 13,
        x,
        y,
        z,
        n,
        6,
        wood ? 0x786044 : 0xa69b81,
        wood,
        wood ? 0.1 : 0.15,
      );
      if (surface !== 'soft' && !breached)
        this.scar(e, n, surface === 'masonry' ? 3.2 : 1.7);
      this.light(x + n.x * 0.6, y + 0.6, z + n.z * 0.6, 60);
    }
    this.rumble(x, z, 0.28, 90);
  }
  private destroy(e: TankEvent, s: TankState) {
    const { x, y, z } = e.at;
    if (e.coverId !== undefined) {
      const c = s.cover.find((cover) => cover.id === e.coverId);
      for (const [slot, owner] of this.scarOwners)
        if (owner === e.coverId) {
          this.object.scale.setScalar(0);
          this.object.updateMatrix();
          this.scars.setMatrixAt(slot, this.object.matrix);
          this.scarOwners.delete(slot);
        }
      this.scars.instanceMatrix.needsUpdate = true;
      if (e.surface === 'masonry') this.masonryBurst(e);
      if (c?.kind === 'house') {
        this.collapses.set(e.coverId, { start: s.time, pulse: -1, at: e.at });
        this.ring(TINT.masonry, x, z, this.touch ? 9 : 15, 8, 1.8, 0.5);
        this.rumble(c.x, c.z, 0.9, 160);
      } else {
        // Garden walls and fences burst apart along the line of the blow.
        const wood = c?.kind === 'fence';
        const n = e.normal ?? UP;
        this.chip(
          wood ? 14 : 20,
          x,
          0.7,
          z,
          n,
          5,
          wood ? 0x786044 : 0xa69b81,
          wood,
          wood ? 0.1 : 0.17,
        );
        for (let i = 0; i < (wood ? 5 : 12); i++)
          this.puff(
            wood ? TINT.wood : TINT.masonry,
            x + this.j() * (c ? c.w * 0.3 : 1),
            0.6,
            z + this.j() * 0.6,
            this.j() * 3,
            1 + this.r() * 3,
            this.j() * 3,
            1.8 + this.r() * 1.5,
            1.1,
            1.6,
            0.55,
            1.6,
            0.2,
          );
        this.rumble(x, z, 0.3, 60);
      }
      return;
    }
    if (!e.target) {
      // The bridge goes up: stone, water and the mission with it.
      for (let i = 0; i < 4; i++) {
        this.explode(this.j() * 3, 1, -312 - i * 6, 2.4, 0xa69b81);
        for (let k = 0; k < 6; k++)
          this.puff(
            TINT.water,
            this.j() * 8,
            0.3,
            -312 - i * 6,
            this.j() * 3,
            12 + this.r() * 10,
            this.j() * 3,
            2.4,
            1.6,
            2,
            0.7,
            0.5,
            -9,
          );
      }
      this.shake = 1;
      return;
    }
    if (e.target === 'rocket') {
      for (let i = 0; i < 6; i++)
        this.puff(
          TINT.dustEarth,
          x,
          y,
          z,
          this.j() * 2.5,
          1 + this.r() * 2.5,
          this.j() * 2.5,
          1.6 + this.r(),
          0.8,
          1.4,
          0.55,
        );
      this.chip(6, x, y, z, UP, 4, 0x6f5b3f, true, 0.08);
      return;
    }
    const scale = e.target === 'gun' ? 1.5 : 2.2;
    this.explode(
      x,
      Math.max(1, y),
      z,
      scale,
      e.target === 'demolition' ? 0x786044 : 0x3a3936,
    );
    const enemy = s.enemies.find((n) => n.id === e.enemyId);
    const bx = enemy?.x ?? x,
      bz = enemy?.z ?? z;
    this.burns.push({
      x: bx,
      y: e.target === 'tank' ? 1.9 : 0.8,
      z: bz,
      scale: e.target === 'gun' ? 0.75 : 1.2,
      until: s.time + (e.target === 'gun' ? 22 : 90),
      jetFrom: e.target === 'tank' ? s.time + 0.55 : 0,
      jetUntil: e.target === 'tank' ? s.time + 3.4 : 0,
    });
    if (e.target === 'tank') {
      // Ammunition cooks off: a second, larger blast lifts the turret off its ring.
      this.pending.push({
        time: s.time + 1.35,
        x: bx,
        y: 2.2,
        z: bz,
        scale: 2.6,
        tank: e.enemyId ?? 0,
      });
      const model = this.tanks.get(e.enemyId ?? 0);
      if (model) this.setWrecked(model, true);
    } else if (e.target === 'demolition') {
      // The stacked charges go in a ragged chain.
      for (let i = 0; i < 4; i++)
        this.pending.push({
          time: s.time + 0.22 + i * 0.27,
          x: bx + this.j() * 3.2,
          y: 0.8 + this.r() * 1.5,
          z: bz + this.j() * 3.2,
          scale: 1.5 + this.r() * 0.9,
          tank: 0,
        });
    }
  }
  private playerHit(e: TankEvent, s: TankState) {
    const bearing = e.bearing ?? s.yaw,
      bx = Math.sin(bearing),
      bz = -Math.cos(bearing);
    const x = s.x + bx * 2,
      z = s.z + bz * 2,
      n = { x: bx, y: 0.3, z: bz };
    this.sparks(e.kind === 'ricochet' ? 22 : 14, x, 1.7, z, n, 10);
    this.flame(
      x,
      1.7,
      z,
      bx * 2,
      1,
      bz * 2,
      0.16,
      e.kind === 'ricochet' ? 1.4 : 2.6,
      5,
      1.4,
    );
    if (e.kind === 'damage')
      for (let i = 0; i < 9; i++)
        this.puff(
          i % 2 ? TINT.black : TINT.dark,
          x,
          1.6,
          z,
          bx * 2 + this.j() * 2,
          1.5 + this.r() * 3,
          bz * 2 + this.j() * 2,
          1.8 + this.r() * 1.4,
          1,
          1.6,
          0.6,
        );
    this.chip(6, x, 1.6, z, n, 6, 0x3a3936, false, 0.09);
    this.light(x, 2.4, z, 120);
    this.shake = e.kind === 'ricochet' ? 0.6 : 1;
    // The camera is shoved away from the blow so its direction registers at once.
    this.joltX = -bx * (e.kind === 'ricochet' ? 0.5 : 1);
    this.joltZ = -bz * (e.kind === 'ricochet' ? 0.5 : 1);
    this.hullRock = -0.7;
  }
  private crush(e: TankEvent, s: TankState) {
    const p = s.props[(e.propId ?? 0) - 1];
    if (!p) return;
    const heading = s.speed < 0 ? s.yaw + Math.PI : s.yaw;
    this.props.crush(p, heading);
    const wood = e.surface === 'wood',
      soft = e.surface === 'soft';
    const tint =
      p.kind === 'bale'
        ? 0xb59c58
        : soft
          ? 0x978963
          : wood
            ? 0x8a7150
            : 0x55604f;
    this.chip(
      wood ? 9 : 6,
      p.x,
      0.5,
      p.z,
      UP,
      3.2,
      tint,
      wood || p.kind === 'bale',
      0.09,
    );
    for (let i = 0; i < 4; i++)
      this.puff(
        p.kind === 'bale' ? TINT.gun : this.groundTint(p.x, p.z),
        p.x,
        0.3,
        p.z,
        this.j() * 2,
        0.6 + this.r(),
        this.j() * 2,
        1.2,
        0.7,
        1.3,
        0.4,
        2,
      );
    if (e.surface === 'metal') this.sparks(4, p.x, 0.4, p.z, UP, 3);
    this.shake = Math.max(this.shake, 0.12);
  }
  private burst(e: TankEvent, s: TankState) {
    switch (e.kind) {
      case 'cannon':
      case 'mg':
        this.muzzle(e, s);
        break;
      case 'impact':
        this.impact(
          e,
          !e.normal?.y &&
            !!s.cover.find((c) => c.id === e.coverId)?.breaches?.length,
        );
        break;
      case 'destroy':
        this.destroy(e, s);
        break;
      case 'damage':
      case 'ricochet':
        this.playerHit(e, s);
        break;
      case 'crush':
        this.crush(e, s);
        break;
      case 'wave':
        // Reinforcements arrive through the smoke drifting off the far bank.
        for (let i = 0; i < 14; i++)
          this.puff(
            TINT.grey,
            e.at.x + this.j() * 14,
            1 + this.r() * 3,
            e.at.z + this.j() * 6,
            this.j(),
            0.4,
            1 + this.r(),
            5 + this.r() * 3,
            4,
            1.2,
            0.5,
            0.3,
          );
        break;
      default:
        break;
    }
  }
  /** Swap a knocked-out tank to burnt plate; restored when the mission restarts. */
  private setWrecked(model: TankModel, wrecked: boolean) {
    if (model.wrecked === wrecked) return;
    model.wrecked = wrecked;
    const live = this.art.enemyPaint,
      dead = this.art.charred;
    model.root.traverse((o) => {
      if (!(o instanceof T.Mesh) || o instanceof T.InstancedMesh) return;
      if (wrecked && o.material === live) o.material = dead;
      else if (!wrecked && o.material === dead) o.material = live;
    });
    if (!wrecked) {
      model.blown = false;
      model.turret.position.set(0, 2, 0);
      model.turret.rotation.set(0, 0, 0);
    }
  }
  private animateTank(
    model: TankModel,
    distance: number,
    yaw: number,
    turret: number,
    pitch: number,
    recoil: number,
  ) {
    model.root.rotation.y = -yaw;
    if (!model.blown) model.turret.rotation.y = -(turret - yaw);
    model.barrel.rotation.x = pitch;
    model.barrel.position.z = -1.03 + recoil * 0.55;
    if (distance === model.lastDist) return;
    model.lastDist = distance;
    let w = 0;
    for (const side of [-1, 1]) {
      for (const z of TANK_WHEEL_Z) {
        this.object.position.set(side * 1.43, 0.52, z);
        this.object.rotation.set(distance * 1.5, 0, Math.PI / 2);
        this.object.scale.set(0.4, 0.28, 0.4);
        this.object.updateMatrix();
        model.wheelMesh.setMatrixAt(w++, this.object.matrix);
      }
    }
    model.wheelMesh.instanceMatrix.needsUpdate = true;
    for (const sprocket of model.sprockets)
      sprocket.rotation.x = distance * 1.5;
    let i = 0;
    for (const side of [-1, 1])
      for (let j = 0; j < 44; j++) {
        // Flat ground-contact runs joined by rounded sprocket ends.
        const straight = 4.3,
          arc = Math.PI * 0.56,
          length = straight * 2 + arc * 2;
        const travel =
          ((((j / 44) * length + distance) % length) + length) % length;
        let y = 0.06,
          z = 0,
          rotation = 0;
        if (travel < straight) {
          y = 1.18;
          z = -2.15 + travel;
        } else if (travel < straight + arc) {
          const a = (travel - straight) / 0.56;
          y = 0.62 + 0.56 * Math.cos(a);
          z = 2.15 + 0.56 * Math.sin(a);
          rotation = a;
        } else if (travel < straight * 2 + arc) {
          z = 2.15 - (travel - straight - arc);
          rotation = Math.PI;
        } else {
          const a = Math.PI + (travel - straight * 2 - arc) / 0.56;
          y = 0.62 + 0.56 * Math.cos(a);
          z = -2.15 + 0.56 * Math.sin(a);
          rotation = a;
        }
        this.object.position.set(side * 1.43, y, z);
        this.object.rotation.set(rotation, 0, 0);
        this.object.scale.set(0.52, 0.13, 0.31);
        this.object.updateMatrix();
        model.tracks.setMatrixAt(i++, this.object.matrix);
      }
    model.tracks.instanceMatrix.needsUpdate = true;
  }
  /** Dust off the tracks, exhaust, burning wrecks and rocket trails. */
  private emitters(s: TankState, dt: number) {
    const speed = Math.abs(s.speed);
    this.emitClock += dt;
    if (this.emitClock > (this.touch ? 0.09 : 0.05)) {
      this.emitClock = 0;
      const fx = Math.sin(s.yaw),
        fz = -Math.cos(s.yaw),
        back = s.speed >= 0 ? -1 : 1;
      if (speed > 0.6) {
        const tint = this.groundTint(s.x, s.z),
          earth = tint === TINT.dustEarth;
        for (const side of [-1, 1]) {
          this.puff(
            tint,
            s.x + fx * back * 2.6 - fz * side * 1.43 + this.j() * 0.3,
            0.3,
            s.z + fz * back * 2.6 + fx * side * 1.43 + this.j() * 0.3,
            fx * back * 1.6 + this.j() * 0.6,
            0.7 + this.r() * 0.7,
            fz * back * 1.6 + this.j() * 0.6,
            (earth ? 1.9 : 1.3) + this.r() * 0.8,
            0.7,
            earth ? 1.7 : 1.2,
            Math.min(1, speed / 4.5) * (earth ? 0.36 : 0.2),
            1.6,
            0.25,
          );
        }
      }
      // Radial engine: a thin haze at idle, a dark cough when the driver opens up.
      const accel = (speed - this.lastSpeed) / 0.05;
      this.lastSpeed = speed;
      if (s.status === 'playing' && (accel > 0.25 || this.seed % 4 === 0))
        this.puff(
          accel > 0.25 ? TINT.black : TINT.dark,
          s.x - fx * 2.75 + this.j() * 0.5,
          1.15,
          s.z - fz * 2.75 + this.j() * 0.5,
          -fx * 2 + this.j() * 0.4,
          1.1,
          -fz * 2 + this.j() * 0.4,
          0.9 + this.r() * 0.6,
          0.4,
          1.1,
          accel > 0.25 ? 0.45 : 0.14,
          2,
          0.6,
        );
      this.seed++;
      for (const r of s.shells)
        if (r.source === 'rocket')
          this.puff(
            TINT.gun,
            r.x,
            r.y,
            r.z,
            this.j() * 0.4,
            0.3,
            this.j() * 0.4,
            1.1,
            0.4,
            1.1,
            0.5,
            1,
          );
    }
    this.burnClock += dt;
    if (this.burnClock > (this.touch ? 0.13 : 0.075)) {
      this.burnClock = 0;
      this.burnTick++;
      let nearest = 70,
        lit: Burn | null = null;
      for (let i = this.burns.length - 1; i >= 0; i--) {
        const b = this.burns[i];
        if (s.time > b.until) {
          this.burns.splice(i, 1);
          continue;
        }
        const distance = Math.hypot(b.x - s.x, b.z - s.z);
        if (distance < nearest) {
          nearest = distance;
          lit = b;
        }
        if (distance > 170) continue;
        // Fires die back to a smoulder over their last ten seconds.
        const vigour = Math.min(1, (b.until - s.time) / 10);
        if (vigour > 0.25 || this.burnTick % 2 === 0)
          this.flame(
            b.x + this.j() * 0.7 * b.scale,
            b.y + this.r() * 0.3,
            b.z + this.j() * 0.7 * b.scale,
            this.j() * 0.4,
            1.5 + this.r() * 1.6,
            this.j() * 0.4,
            0.45 + this.r() * 0.4,
            (0.9 + this.r() * 0.9) * b.scale * (0.5 + vigour * 0.5),
            0.5,
            0.95,
            2.4,
          );
        if (this.burnTick % 3 === 0)
          this.puff(
            TINT.black,
            b.x + this.j() * 0.5,
            b.y + 1.3 * b.scale,
            b.z + this.j() * 0.5,
            0.9 + this.j() * 0.3,
            2.3 + this.r(),
            0.3,
            4.6 + this.r() * 2,
            1.2 * b.scale,
            1.25,
            0.58,
            0.2,
            0.3,
          );
        if (s.time > b.jetFrom && s.time < b.jetUntil) {
          // Propellant fire roars out of the hatches like a blowtorch.
          for (let k = 0; k < 2; k++)
            this.flame(
              b.x + this.j() * 0.3,
              b.y + 0.9,
              b.z + this.j() * 0.3,
              this.j() * 1.5,
              12 + this.r() * 9,
              this.j() * 1.5,
              0.3 + this.r() * 0.2,
              1.2,
              2.2,
              1.5,
              0,
              0.8,
            );
          this.sparks(2, b.x, b.y + 1, b.z, UP, 9);
        }
      }
      if (lit) {
        this.fireLight.position.set(lit.x, lit.y + 1.4, lit.z);
        this.fireLight.intensity = 22 + this.r() * 16;
      } else this.fireLight.intensity = 0;
    }
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i];
      if (s.time < p.time) continue;
      this.pending.splice(i, 1);
      this.explode(p.x, p.y, p.z, p.scale, 0x3a3936);
      const model = this.tanks.get(p.tank);
      if (model) {
        model.blown = true;
        model.turret.position.set(0.5, 2.3, 0.7);
        model.turret.rotation.set(0.14, model.turret.rotation.y + 0.9, 0.3);
      }
    }
  }
  private poseCamera(
    s: TankState,
    zoom: boolean,
    reduced: boolean,
    dt: number,
  ) {
    const sinT = Math.sin(s.turret),
      cosT = Math.cos(s.turret);
    const tall = this.portrait;
    const follow = zoom ? 3.6 : tall ? 18.8 : 10.6,
      height = zoom ? 4 : tall ? 7.7 : 4.38;
    const a = this.camA,
      b = this.camB;
    a.x = s.x;
    a.y = 3.4;
    a.z = s.z;
    b.x = s.x - sinT * follow;
    b.y = height;
    b.z = s.z + cosT * follow;
    // Keep the lens outside buildings: pull in along the boom rather than clip a wall.
    let t = 1;
    for (const c of s.cover) {
      if (c.health <= 0 || (c.kind !== 'house' && c.kind !== 'church'))
        continue;
      if (Math.abs(c.x - s.x) > 40 || Math.abs(c.z - s.z) > 40) continue;
      this.camHalf.x = c.w / 2 + 0.7;
      this.camHalf.y = c.h / 2 + 4;
      this.camHalf.z = c.d / 2 + 0.7;
      const hit = segmentBox(a, b, c, this.camHalf);
      if (hit !== null && hit < t) t = hit;
    }
    this.camT =
      t < this.camT ? t : this.camT + (t - this.camT) * Math.min(1, dt * 3);
    const reach = Math.max(0.2, this.camT * 0.96);
    const still = reduced ? 0 : 1;
    this.scratchEye.set(
      a.x +
        (b.x - a.x) * reach +
        this.joltX * 0.9 * still -
        sinT * this.kick * 0.45 * still,
      a.y +
        (b.y - a.y) * reach +
        (1 - this.camT) * 2.4 +
        this.kick * 0.12 * still,
      a.z +
        (b.z - a.z) * reach +
        this.joltZ * 0.9 * still +
        cosT * this.kick * 0.45 * still,
    );
    if (!this.cameraReady || s.status !== 'playing') {
      this.camera.position.copy(this.scratchEye);
      this.cameraReady = true;
    } else this.camera.position.lerp(this.scratchEye, Math.min(1, dt * 10));
    const muzzle = tankMuzzle(s);
    const wobble = this.shake * still;
    this.camera.lookAt(
      muzzle.x + sinT * 100 + cosT * Math.sin(s.time * 41) * wobble * 0.5,
      muzzle.y +
        Math.sin(s.pitch) * 100 +
        Math.sin(s.time * 53) * wobble * 0.5 +
        this.kick * 1.5 * still,
      muzzle.z - cosT * 100 + sinT * Math.sin(s.time * 41) * wobble * 0.5,
    );
    this.sight.origin.copy(this.camera.position);
    this.camera.getWorldDirection(this.sight.direction);
    const targetFov =
      (zoom ? (tall ? 38 : 30) : tall ? 74 : 60) + this.kick * 2.6 * still;
    if (Math.abs(this.camera.fov - targetFov) > 0.01) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }
  }
  render(s: TankState, zoom: boolean, reduced: boolean) {
    if (this.disposed) return;
    const dt = Math.max(0, Math.min(0.15, s.time - this.last));
    this.last = s.time;
    this.visualTime += dt;
    for (const e of s.events) this.burst(e, s);
    s.events = [];
    this.flashLight.intensity = Math.max(
      0,
      this.flashLight.intensity - dt * 520 - this.flashLight.intensity * dt * 6,
    );
    this.shake = Math.max(0, this.shake - dt * 2.2);
    this.kick *= Math.exp(-dt * 7);
    this.joltX *= Math.exp(-dt * 6);
    this.joltZ *= Math.exp(-dt * 6);
    this.hullRock *= Math.exp(-dt * 5);
    this.trackPhase += s.speed * dt;
    this.markDistance += Math.hypot(s.x - this.markX, s.z - this.markZ);
    this.markX = s.x;
    this.markZ = s.z;
    if (this.markDistance > 0.6 && Math.abs(s.z + 322) > 17) {
      this.markDistance = 0;
      for (const side of [-1, 1]) {
        this.object.position.set(
          s.x + Math.cos(s.yaw) * side * 1.43,
          0.015,
          s.z + Math.sin(s.yaw) * side * 1.43,
        );
        this.object.rotation.set(0, -s.yaw, 0);
        this.object.scale.setScalar(1);
        this.object.updateMatrix();
        const serial = this.markCount++;
        const slot = serial % MAX_TRACK_MARKS;
        this.markSerials[slot] = serial;
        this.trackMarks.setMatrixAt(slot, this.object.matrix);
      }
      const activeCount = Math.min(MAX_TRACK_MARKS, this.markCount);
      for (let k = 0; k < activeCount; k++) {
        const age = this.markCount - 1 - this.markSerials[k];
        const remaining = MAX_TRACK_MARKS - 1 - age;
        this.markAlphaAttr.setX(
          k,
          Math.max(0, Math.min(1, remaining / TRACK_FADE_WINDOW)),
        );
      }
      this.trackMarks.count = activeCount;
      this.trackMarks.instanceMatrix.needsUpdate = true;
      this.markAlphaAttr.needsUpdate = true;
    }

    this.sky.material.uniforms.time.value = s.time;
    this.hullShade.set(s.x, s.z, Math.cos(s.yaw), Math.sin(s.yaw));
    this.player.root.position.set(
      s.x,
      0.005 +
        (reduced
          ? 0
          : Math.sin(s.distance * 3) *
            Math.min(0.05, Math.abs(s.speed) * 0.009)),
      s.z,
    );
    snapDirectionalShadow(
      this.sun,
      s.x + Math.sin(s.turret) * 14,
      0,
      s.z - Math.cos(s.turret) * 14,
      200,
    );
    this.animateTank(
      this.player,
      this.trackPhase,
      s.yaw,
      s.turret,
      s.pitch,
      s.recoil,
    );
    // The hull squats on its springs under recoil and rocks when struck.
    const aligned = Math.cos(s.turret - s.yaw);
    this.player.root.rotation.x = reduced
      ? 0
      : Math.sin(s.distance * 1.4) *
          Math.min(0.013, Math.abs(s.speed) * 0.002) +
        this.hullRock * 0.045 * aligned;
    this.player.root.rotation.z = reduced
      ? 0
      : this.hullRock * 0.04 * Math.sin(s.turret - s.yaw);
    for (const c of s.cover) {
      const m = this.covers.get(c.id)!;
      if (c.breaches?.length) {
        let damage = this.damagedHouses.get(c.id);
        if (!damage) {
          damage = new HouseDamage(m, this.art);
          this.damagedHouses.set(c.id, damage);
        }
        damage.update(c);
      }
      const collapse = this.collapses.get(c.id);
      const age = collapse ? s.time - collapse.start : 99;
      m.intact.visible = c.health > 0;
      m.fractured.visible =
        c.health <= 0 && c.kind === 'house' && age < COLLAPSE_SECONDS;
      m.ruin.visible = c.health <= 0 && age > 0.45;
      if (c.kind === 'house' && c.health <= 0 && collapse) {
        const coverState = this.coverStates.get(c.id);
        if (age < COLLAPSE_SECONDS || coverState !== 'collapsed') {
          const poseAge = Math.min(COLLAPSE_SECONDS, age);
          for (let index = 0; index < m.collapseParts.length; index++) {
            const part = m.collapseParts[index];
            const base = m.origins[index];
            const distance = Math.hypot(
              c.x + base.x - collapse.at.x,
              c.z + base.z - collapse.at.z,
            );
            const pose = collapsePose(poseAge, index, c.h, c.id, distance);
            part.visible = pose.visible;
            part.position.set(
              base.x + pose.dx,
              base.y + pose.y - pose.sink,
              base.z + pose.dz,
            );
            part.rotation.set(pose.x, pose.yaw, pose.z);
          }
          this.coverStates.set(
            c.id,
            age < COLLAPSE_SECONDS ? 'collapsing' : 'collapsed',
          );
        }
        const pulse = Math.floor(age / 0.35);
        if (pulse !== collapse.pulse && age < 2.5) {
          collapse.pulse = pulse;
          // Each failing panel throws a wall of plaster dust that hangs in the street.
          const count = this.touch ? 9 : 16;
          for (let i = 0; i < count; i++) {
            const angle = (i / count) * Math.PI * 2 + pulse;
            this.puff(
              i % 3 ? TINT.masonry : TINT.grey,
              c.x + Math.sin(angle) * c.w * 0.45,
              0.4 + (pulse < 4 ? this.r() * c.h * (0.8 - pulse * 0.18) : 0),
              c.z + Math.cos(angle) * c.d * 0.45,
              Math.sin(angle) * (2.5 + pulse * 1.3),
              0.9 + this.r() * 1.6,
              Math.cos(angle) * (2.5 + pulse * 1.3),
              3.4 + this.r() * 2.6,
              2.4 + pulse * 0.5,
              1.5,
              0.48,
              1.1,
              0.12,
            );
          }
          if (pulse > 0 && pulse < 5) {
            const n =
              Math.abs(c.x - collapse.at.x) / c.w >
              Math.abs(c.z - collapse.at.z) / c.d
                ? { x: Math.sign(collapse.at.x - c.x), y: 0, z: 0 }
                : { x: 0, y: 0, z: Math.sign(collapse.at.z - c.z) };
            this.chip(
              this.touch ? 8 : 14,
              c.x + c.w * (n.x ? n.x * 0.5 : this.j() * 0.44),
              c.h * (0.96 - pulse * 0.19),
              c.z + c.d * (n.z ? n.z * 0.5 : this.j() * 0.44),
              n,
              3.4,
              0,
              false,
              0.51,
              true,
            );
          }
          this.rumble(c.x, c.z, 0.45, 150);
        }
      } else if (c.health > 0 && this.coverStates.get(c.id) !== 'intact') {
        for (let index = 0; index < m.collapseParts.length; index++) {
          const part = m.collapseParts[index];
          part.visible = true;
          part.position.copy(m.origins[index]);
          part.rotation.set(0, 0, 0);
        }
        this.coverStates.set(c.id, 'intact');
      }
    }
    let glints = 0;
    const glint = this.glintData;
    for (const e of s.enemies) {
      if (e.kind === 'tank') {
        const model = this.tanks.get(e.id)!;
        model.root.visible = e.active;
        if (!e.active) continue;
        if (e.health > 0 && model.wrecked) this.setWrecked(model, false);
        model.root.position.set(e.x, 0.005, e.z);
        this.animateTank(model, e.z, e.yaw, e.yaw, 0, 0);
        model.root.rotation.z = e.health <= 0 ? 0.07 : 0;
      } else {
        const m = this.enemies.get(e.id)!;
        const dead = e.health <= 0;
        m.root.visible = m.perch.visible = e.active;
        if (!e.active) continue;
        m.root.position.set(e.x, e.kind === 'rocket' ? e.y - 0.8 : 0, e.z);
        if (!dead) m.root.rotation.y = -Math.atan2(s.x - e.x, -(s.z - e.z));
        m.soldier.rotation.x = dead ? 1.5 : 0;
        m.soldier.position.y = dead ? (e.kind === 'gun' ? 0.25 : -0.5) : 0;
        if (e.kind === 'rocket') {
          m.weapon.visible = !dead;
          m.weapon.rotation.x =
            e.warning > 0 ? -Math.max(0, e.warning - 1.1) * 0.6 : -0.6;
          if (e.warning > 0 && !dead)
            m.soldier.position.y = Math.sin(e.warning * 8) * 0.06;
        } else if (e.kind === 'gun') {
          // A knocked-out gun slumps on a broken axle instead of vanishing.
          m.weapon.rotation.set(dead ? 0.16 : 0, 0, dead ? 0.42 : 0);
          m.weapon.position.y = dead ? -0.12 : 0;
        } else {
          m.weapon.scale.set(1, dead ? 0.3 : 1, 1);
          m.weapon.rotation.y = dead ? 0.6 : 0;
        }
      }
      // Sight glint: the last warning before a crew that has drawn a bead fires.
      if (e.warning > 0 && e.health > 0 && glints < GLINTS) {
        const total = e.kind === 'rocket' ? 2.3 : 1.8,
          urgency = 1 - e.warning / total;
        const dx = s.x - e.x,
          dz = s.z - e.z,
          len = Math.hypot(dx, dz) || 1;
        const size =
          (0.7 + urgency * 1.5) *
          (0.75 + 0.25 * Math.sin(s.time * 38)) *
          Math.max(1, len / 45);
        const o = glints++ * 5;
        glint[o] = e.x + (dx / len) * 1.4;
        glint[o + 1] = e.y + (e.kind === 'rocket' ? 0.55 : 0.2);
        glint[o + 2] = e.z + (dz / len) * 1.4;
        glint[o + 3] = size;
        glint[o + 4] = 0.55 + urgency * 0.45;
      }
    }
    this.supply.visible = !s.supplied;
    this.bridge.visible = !(s.status === 'lost' && s.demolition === 0);
    this.emitters(s, dt);
    if (this.flyover.update(dt, s.x, s.z)) this.onFlyover?.();
    this.poseCamera(s, zoom, reduced, dt);

    this.fragments.count = 0;
    this.bricks.count = 0;
    for (let i = 0; i < MAX_FRAGMENTS; i++) {
      const p = this.chips[i];
      if (p.age >= p.life) continue;
      p.age += dt;
      if (p.age >= p.life) continue;
      const floor = p.brick ? 0.23 * p.size : 0.08;
      stepFragment(p, dt, floor);
      if (p.y > floor + 0.01 || Math.abs(p.vx) + Math.abs(p.vz) > 0.3)
        p.spin += dt;
      const fade = Math.max(0, Math.min(1, (p.life - p.age) / 0.6));
      const size = p.size * fade;
      this.object.position.set(p.x, Math.max(0.05, p.y), p.z);
      const tumble = p.brick ? Math.min(1, (p.y - floor) * 3) : 1;
      this.object.rotation.set(
        p.brick ? Math.sin(p.spin * 4) * 2 * tumble : p.spin * 3.1,
        p.spin * 2.3,
        p.brick ? Math.cos(p.spin * 3) * 2 * tumble : p.spin * 1.7,
      );
      if (p.brick) this.object.scale.set(size, size * 0.46, size * 0.56);
      else
        this.object.scale.set(
          size * (p.wood ? 0.45 : 1),
          size * (p.wood ? 2.6 : 1),
          size,
        );
      this.object.updateMatrix();
      const mesh = p.brick ? this.bricks : this.fragments;
      mesh.setMatrixAt(mesh.count, this.object.matrix);
      mesh.setColorAt(mesh.count++, this.color.setHex(p.tint));
    }
    for (const mesh of [this.fragments, this.bricks]) {
      if (!mesh.count) continue;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }

    const flames = this.fire.update(dt, this.firePool);
    for (let g = 0, o = 0; g < glints; g++, o += 5)
      this.firePool.set(
        flames + g,
        glint[o],
        glint[o + 1],
        glint[o + 2],
        glint[o + 3],
        glint[o + 3],
        2.9,
        2.5,
        1.7,
        glint[o + 4],
        s.time * 3,
        0.3,
      );
    this.blasts.update(dt);
    this.firePool.commit(flames + glints, this.visualTime);
    this.smokePool.commit(
      this.smoke.update(dt, this.smokePool),
      this.visualTime,
    );
    this.columns.update(this.visualTime);

    const prevShells = this.shells.count;
    this.shells.count = Math.min(80, s.shells.length);
    let tracer = 0;
    for (let i = 0; i < this.shells.count; i++) {
      const r = s.shells[i];
      const speed = Math.hypot(r.vx, r.vy, r.vz) || 1;
      const ux = r.vx / speed,
        uy = r.vy / speed,
        uz = r.vz / speed;
      const rocket = r.source === 'rocket';
      this.object.position.set(r.x, r.y, r.z);
      this.scratchVec.set(ux, uy, uz);
      this.object.quaternion.setFromUnitVectors(this.scratchZ, this.scratchVec);
      this.object.scale.set(
        r.mg ? 0.03 : rocket ? 0.11 : 0.1,
        r.mg ? 0.03 : rocket ? 0.11 : 0.1,
        r.mg ? 0.8 : rocket ? 0.7 : 1.6,
      );
      this.object.updateMatrix();
      this.shells.setMatrixAt(i, this.object.matrix);
      // Seen from behind a streak foreshortens to nothing, so the round carries a glow.
      if (!r.mg)
        this.flame(r.x, r.y, r.z, 0, 0, 0, 0.07, rocket ? 1.1 : 0.9, 0, 1.2);
      if (tracer < MAX_TRACERS) {
        // The streak never reaches back past the muzzle it left.
        const length = Math.min(
          r.mg ? 9 : rocket ? 3.2 : r.enemy ? 13 : 18,
          r.age * speed,
        );
        this.tracers.set(
          tracer++,
          r.x - ux * length,
          r.y - uy * length,
          r.z - uz * length,
          r.x,
          r.y,
          r.z,
          r.mg ? 0.035 : rocket ? 0.16 : 0.1,
          r.enemy && !rocket ? 1.5 : 3.2,
          r.enemy && !rocket ? 2.6 : r.mg ? 2.2 : 1.7,
          r.enemy && !rocket ? 1.6 : 0.6,
          r.mg ? 0.8 : 1,
        );
      }
    }
    this.tracers.commit(tracer);
    if (this.shells.count > 0 || prevShells > 0)
      this.shells.instanceMatrix.needsUpdate = true;
    this.riverUniforms.uTime.value = s.time;
    const marching = s.phase === 'hold' || s.status === 'won';
    for (let i = 0; i < this.allies.length; i++) {
      const ally = this.allies[i];
      ally.root.visible = marching;
      if (!marching) continue;
      const walking = s.phase === 'hold' && s.status !== 'won';
      const stride = walking ? Math.sin(s.time * 6.5 + i * 1.3) * 0.42 : 0;
      const bob = walking
        ? Math.abs(Math.sin(s.time * 6.5 + i * 1.3)) * 0.045
        : 0;
      ally.root.position.set(
        (i % 2 ? 1 : -1) * (2 + i * 0.3),
        bob,
        s.z + Math.max(8, 65 - s.hold * 1.3) + i * 2,
      );
      ally.root.rotation.y = Math.PI;
      ally.leftLeg.rotation.x = stride;
      ally.rightLeg.rotation.x = -stride;
      ally.leftArm.rotation.x = -stride * 0.55;
      ally.rightArm.rotation.x = stride * 0.35;
    }
    if (this.post) this.post.render();
    else this.renderer.render(this.scene, this.camera);
  }
  /** Read-only renderer counters for the inspection route; no gameplay UI polling. */
  metrics() {
    return {
      draws: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      particles:
        this.smoke.alive +
        this.fire.alive +
        this.fragments.count +
        this.bricks.count,
      marks: this.scars.count,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
    };
  }
  /** `s` is the fresh battle; without it only transient effects are cleared. */
  reset(s?: TankState) {
    this.smoke.clear();
    this.fire.clear();
    for (const p of this.chips) p.life = 0;
    this.smokePool.clear();
    this.blasts.clear();
    this.firePool.clear();
    this.tracers.clear();
    this.fragments.count = 0;
    this.bricks.count = 0;
    this.flashLight.intensity = 0;
    this.fireLight.intensity = 0;
    this.burns.length = 0;
    this.pending.length = 0;
    this.collapses.clear();
    this.coverStates.clear();
    this.player.lastDist = NaN;
    for (const model of this.tanks.values()) {
      model.lastDist = NaN;
      this.setWrecked(model, false);
    }
    if (s) {
      this.props.reset(s.props);
      for (const damage of this.damagedHouses.values()) damage.reset();
    }
    this.flyover.reset();
    this.scarOwners.clear();
    this.scarSerial = 0;
    this.scars.count = 0;
    this.last = 0;
    this.trackPhase = 0;
    this.markSerials.fill(0);
    this.markCount = 0;
    this.markDistance = 0;
    this.markX = 0;
    this.markZ = 18;
    this.trackMarks.count = 0;
    this.markAlphaAttr.needsUpdate = true;
    this.shake = this.kick = this.joltX = this.joltZ = this.hullRock = 0;
    this.camT = 1;
    this.cameraReady = false;
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.observer.disconnect();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.lost);
    this.renderer.domElement.remove();
    this.smokePool.dispose();
    this.blasts.dispose();
    this.firePool.dispose();
    this.tracers.dispose();
    this.columns.dispose();
    this.post?.dispose();
    this.scene.traverse((o) => {
      if (o instanceof T.InstancedMesh) o.dispose();
      if (o instanceof T.DirectionalLight) o.shadow.dispose();
    });
    this.sky.geometry.dispose();
    (this.sky.material as T.Material).dispose();
    this.env.dispose();
    for (const damage of this.damagedHouses.values()) damage.reset();
    this.art.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
