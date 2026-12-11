import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { roomIndexAt, roomsOverlappingBox, visibleRooms } from './pvs';
import {
  addBunkerDetail,
  addWeaponDetail,
  worldCylinderUV,
  worldLatheUV,
  worldUV,
} from './detail';
import { PELVIS_HEIGHT } from './reactions';
import { GuardMotion, loadGuardMotions } from './guard-motion';
import {
  animateGuard,
  resetGuardActor,
  type GuardActor,
} from './guard-animation';
import { uniformMaterial, guardClips, smoothGuardNormals } from './uniform';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { assetUrl } from '../asset-url';
import { addExpansion } from './expansion';
import { addBunkerArchitecture } from './architecture';
import { addBunkerBanners } from './banners';
import { addMissionProps } from './mission-props';
import { BunkerEquipment } from './equipment';
import { batchBunkerScenery } from './static-batches';
import { BunkerMobileLights } from './mobile-lights';
import { bakeBunkerEnvironment, createBunkerComposer } from './post-processing';
import {
  BillboardPool,
  createBloodSplatMaterial,
  createMuzzleFlashMesh,
} from '../vfx';
import {
  rooms,
  solids,
  guardSpawns,
  doorLayouts,
  worldSolids,
  rayBox,
  type BunkerState,
  type Effect,
} from './simulation';

type DustEffect = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  life: number;
  duration: number;
  spin: number;
  seed: number;
};

type FireEffect = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  life: number;
  duration: number;
  spin: number;
  seed: number;
};

type DebrisPiece = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  duration: number;
  blood: boolean;
  r: number;
  g: number;
  b: number;
  scale: number;
};

type BloodStain = {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  hasNormal: boolean;
  seed: number;
  scale: number;
  life: number;
};

const MAX_DUST = 80;
const MAX_FIRE = 24;
const MAX_DEBRIS = 160;
const MAX_STAINS = 32;

const SIGN_ATLAS_COLS = 2;
const SIGN_ATLAS_ROWS = 8;
const SIGN_TILES = [
  'FUNKRAUM / RADIO',
  'TRANSMITTER',
  'RADIO CONTROL',
  'RADIO  ↑',
  'QUARTERS  →',
  'INFIRMARY',
  'RECORDS',
  'RADIO  ←',
  'STORES / RETURN',
  'VERMITTLUNG',
  'MASCHINENRAUM',
  'EXIT / BEACH',
  'EXIT  ↑',
  'MUNITIONS',
  '04  /  KASEMATTE',
];

function createClothLeatherTexture(kind: 'wool' | 'leather') {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  let seed = kind === 'wool' ? 51203 : 88193;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const pattern =
        kind === 'wool'
          ? ((x + (y & 1)) & 1 ? 10 : -10) + ((y + (x & 1)) & 1 ? 8 : -8)
          : Math.sin(x * 0.35 + y * 0.25) * Math.cos(x * 0.2 - y * 0.3) * 18;
      const v = Math.max(
        115,
        Math.min(250, Math.round(196 + pattern + (rand() - 0.5) * 26)),
      );
      data[idx] = data[idx + 1] = data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
  const tex = new T.DataTexture(data, size, size, T.RGBAFormat);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = T.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildSignAtlas() {
  const tileW = 512;
  const tileH = 128;
  const canvas = document.createElement('canvas');
  canvas.width = tileW * SIGN_ATLAS_COLS;
  canvas.height = tileH * SIGN_ATLAS_ROWS;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#242b27';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < SIGN_TILES.length; i++) {
    const col = i % SIGN_ATLAS_COLS;
    const row = Math.floor(i / SIGN_ATLAS_COLS);
    const ox = col * tileW;
    const oy = row * tileH;
    ctx.fillStyle = '#242b27';
    ctx.fillRect(ox, oy, tileW, tileH);
    ctx.strokeStyle = '#b4b09a';
    ctx.lineWidth = 3;
    ctx.strokeRect(ox + 6, oy + 14, tileW - 12, tileH - 28);
    ctx.font = 'bold 36px monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#d4ccac';
    ctx.fillText(SIGN_TILES[i], ox + tileW / 2, oy + tileH / 2 + 13);
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export class BunkerScene {
  private scene = new T.Scene();
  private camera = new T.PerspectiveCamera(68, 1, 0.05, 180);
  private renderer: T.WebGLRenderer;
  private post?: ReturnType<typeof createBunkerComposer>;
  private observer: ResizeObserver;
  private weapon = new T.Group();
  private muzzle: T.Mesh;
  private muzzleLight = new T.PointLight('#ffc57a', 0, 4);
  private guards: GuardActor[] = [];
  private dustPool: BillboardPool;
  private firePool: BillboardPool;
  private dusts: DustEffect[] = [];
  private fires: FireEffect[] = [];
  private debris: DebrisPiece[] = [];
  private stains: BloodStain[] = [];
  private debrisGeo: T.SphereGeometry;
  private debrisMat: T.MeshStandardMaterial;
  private debrisMesh: T.InstancedMesh;
  private stainGeo: T.PlaneGeometry;
  private stainMat: T.ShaderMaterial;
  private stainMesh: T.InstancedMesh;
  private stainAlpha: T.InstancedBufferAttribute;
  private stainSeed: T.InstancedBufferAttribute;
  private doors: T.Group[] = [];
  private missionProps: ReturnType<typeof addMissionProps>;
  private grenades = new Map<number, T.Group>();
  private grenadeBodyGeo = new T.SphereGeometry(0.085, 12, 8);
  private grenadeBodyMat = new T.MeshStandardMaterial({
    color: '#485043',
    metalness: 0.65,
    roughness: 0.55,
  });
  private grenadeCapGeo = new T.CylinderGeometry(0.035, 0.035, 0.05, 8);
  private grenadeCapMat = new T.MeshStandardMaterial({
    color: '#696d60',
    metalness: 0.8,
    roughness: 0.4,
  });
  private bulbGeo = new T.SphereGeometry(0.09, 10, 8);
  private bulbMat = new T.MeshBasicMaterial({
    color: new T.Color(2.4, 1.85, 0.95),
    toneMapped: false,
  });
  private lampGlowMat = new T.MeshStandardMaterial({
    color: '#b78c58',
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  private blastLight = new T.PointLight('#ffba70', 0, 12, 2);
  private embrasureSun = new T.SpotLight('#d9e9ed', 170, 28, 0.92, 0.55, 1.5);
  private blastAge = 0;
  private medkit = new T.Group();
  private exitLight = new T.MeshStandardMaterial({
    color: '#745b34',
    emissive: '#cf7e2c',
    emissiveIntensity: 1.8,
  });
  private sea: T.Mesh;
  private sky: Sky;
  private signMat: T.MeshStandardMaterial;
  private pvsEntries: Array<{ object: T.Object3D; rooms: number[] }> = [];
  private disposed = false;
  onResize?: () => void;
  private environment: T.WebGLRenderTarget;
  private resources = new Set<T.Texture>();
  private sunIntensity = 170;
  private warming = false;
  private mobileLights: BunkerMobileLights;
  private guardFrustum = new T.Frustum();
  private viewProjection = new T.Matrix4();
  private guardBounds = new T.Sphere();
  private prevMuzzle = false;
  private visualTime = 0;
  private dustColor = new T.Color('#756952');
  private scratchColor = new T.Color();
  private scratchDummy = new T.Object3D();
  private scratchPrev = new T.Vector3();
  private scratchTravel = new T.Vector3();
  private scratchUp = new T.Vector3(0, 1, 0);
  private scratchZ = new T.Vector3(0, 0, 1);
  private scratchNormal = new T.Vector3();
  private scratchMuzzleWorld = new T.Vector3();
  private metal = new T.MeshStandardMaterial({
    color: '#434b49',
    roughness: 0.58,
    metalness: 0.8,
  });
  private dark = new T.MeshStandardMaterial({
    color: '#1b2020',
    roughness: 0.6,
    metalness: 0.72,
  });
  private wood = new T.MeshStandardMaterial({
    color: '#b9a184',
    roughness: 0.92,
  });
  private brass = new T.MeshStandardMaterial({
    color: '#ac8550',
    metalness: 0.8,
    roughness: 0.37,
  });
  readonly ready: Promise<void>;
  constructor(host: HTMLElement, touch: boolean) {
    this.renderer = new T.WebGLRenderer({
      antialias: !touch,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio, touch ? 1 : 1.75),
    );
    this.renderer.outputColorSpace = T.SRGBColorSpace;
    this.renderer.toneMapping = T.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.shadowMap.enabled = !touch;
    this.renderer.shadowMap.type = T.PCFShadowMap;
    host.appendChild(this.renderer.domElement);
    this.environment = bakeBunkerEnvironment(this.renderer);
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 0.35;
    this.scene.background = new T.Color('#6f8991');
    this.scene.fog = new T.FogExp2('#33332f', 0.012);
    this.scene.add(new T.HemisphereLight('#c5d5d4', '#484035', 0.42));
    this.embrasureSun.intensity = this.sunIntensity = touch ? 45 : 170;
    this.embrasureSun.position.set(-15, 5.2, 9.5);
    this.embrasureSun.target.position.set(2.5, 1.1, 7.8);
    this.embrasureSun.castShadow = !touch;
    this.embrasureSun.shadow.mapSize.set(1024, 1024);
    this.embrasureSun.shadow.camera.near = 2;
    this.embrasureSun.shadow.camera.far = 28;
    this.embrasureSun.shadow.bias = -0.0005;
    this.embrasureSun.shadow.normalBias = 0.03;
    this.scene.add(this.embrasureSun, this.embrasureSun.target);
    const sky = new Sky();
    sky.scale.setScalar(150);
    sky.material.uniforms.turbidity.value = 8;
    sky.material.uniforms.rayleigh.value = 0.6;
    sky.material.uniforms.sunPosition.value.set(-1, 0.35, 0.4);
    this.sky = sky;
    this.scene.add(sky);

    const signAtlas = buildSignAtlas();
    this.resources.add(signAtlas);
    this.signMat = new T.MeshStandardMaterial({
      map: signAtlas,
      roughness: 1,
    });

    const loader = new T.TextureLoader();
    const steelMaps = this.createSteelPbr();
    for (const mat of [this.metal, this.dark]) {
      mat.map = steelMaps.map;
      mat.normalMap = steelMaps.normalMap;
      mat.roughnessMap = steelMaps.roughnessMap;
      mat.normalScale.set(0.35, 0.35);
    }
    this.metal.color.set('#a8ada8');
    this.metal.metalness = 0.45;
    this.metal.roughness = 0.62;
    this.dark.color.set('#5a605d');
    this.dark.metalness = 0.55;
    this.dark.roughness = 0.52;

    const loadPot = (path: string, repeat: number, srgb = false) => {
      const tex = loader.load(assetUrl(`/textures/${path}`));
      tex.wrapS = tex.wrapT = T.RepeatWrapping;
      tex.repeat.set(repeat, repeat);
      tex.anisotropy = srgb ? 8 : 4;
      if (srgb) tex.colorSpace = T.SRGBColorSpace;
      this.resources.add(tex);
      return tex;
    };
    this.wood.map = loadPot('deck-color.webp', 0.75, true);
    this.wood.normalMap = loadPot('deck-normal.webp', 0.75);
    this.wood.roughnessMap = loadPot('deck-roughness.webp', 0.75);
    this.wood.normalScale.set(0.45, 0.45);
    this.wood.color.set('#b9a184');
    this.wood.roughness = 0.92;

    const concreteDiffuse = loadPot(
      'pillbox-concrete-diffuse.webp',
      0.55,
      true,
    );
    const concreteNormal = loadPot('pillbox-concrete-normal.webp', 0.55);
    const concreteRoughness = loadPot('pillbox-concrete-roughness.webp', 0.55);
    const concrete = new T.MeshStandardMaterial({
      map: concreteDiffuse,
      normalMap: concreteNormal,
      roughnessMap: concreteRoughness,
      normalScale: new T.Vector2(0.55, 0.55),
      color: '#b4b1a6',
      roughness: 0.92,
    });
    const floor = new T.MeshStandardMaterial({
      map: concreteDiffuse,
      normalMap: concreteNormal,
      roughnessMap: concreteRoughness,
      normalScale: new T.Vector2(0.45, 0.45),
      color: '#7c7d73',
      roughness: 0.78,
      metalness: 0.18,
    });
    for (const r of rooms) {
      this.box(r.x, -0.15, r.z, r.w, 0.3, r.d, floor);
      this.box(r.x, r.h + 0.18, r.z, r.w, 0.36, r.d, concrete);
    }
    const equipment = new BunkerEquipment(
      this.metal,
      this.dark,
      this.wood,
      this.brass,
    );
    for (const s of solids) {
      if (s.kind === 'gun') continue;
      if (s.kind === 'crate') {
        const crate = equipment.crate(s.w, s.h, s.d);
        crate.position.set(s.x, s.y - s.h / 2, s.z);
        this.scene.add(crate);
        continue;
      }
      this.box(s.x, s.y, s.z, s.w, s.h, s.d, concrete);
    }
    // Steel lintels, ribs, pipes and cable runs give the corridor readable depth.
    addBunkerArchitecture(
      this.scene,
      concrete,
      this.metal,
      this.dark,
      this.brass,
    );
    const dampMat = new T.MeshStandardMaterial({
      color: '#555e51',
      roughness: 1,
      transparent: true,
      opacity: 0.28,
    });
    for (const r of rooms) {
      for (const x of [r.w / 2 - 0.4, r.w / 2 - 0.65])
        this.cylinder(r.x + x, r.h - 0.48, r.z, 0.065, r.d, this.metal, 'z');
      for (let z = r.z - r.d / 2 + 1; z < r.z + r.d / 2; z += 2.5) {
        this.box(
          r.x + r.w / 2 - 0.52,
          r.h - 0.48,
          z,
          0.43,
          0.055,
          0.08,
          this.dark,
        );
        this.box(
          r.x - r.w / 2 + 0.025,
          0.35,
          z,
          0.025,
          0.5,
          1.6,
          dampMat,
          false,
        );
      }
    }
    for (const [x, z, h] of [
      [-5, 4, 3.4],
      [5, 12, 3.4],
      [0, -1, 2.85],
      [0, -7, 2.85],
      [-4, -12, 3.1],
      [4, -20, 3.1],
    ])
      this.lamp(x, z, h);
    const gunFill = new T.SpotLight('#c9dbdf', 36, 13, 0.75, 0.65, 2);
    gunFill.position.set(-6, 3.2, 11);
    gunFill.target.position.set(-4.4, 1.2, 8.5);
    gunFill.castShadow = false;
    this.scene.add(gunFill, gunFill.target);
    const archLight = new T.SpotLight('#ffe0ac', 95, 13, 0.9, 0.7, 2);
    archLight.position.set(3.7, 2.35, 5.5);
    archLight.target.position.set(-1.3, 2.9, 2.05);
    archLight.castShadow = false;
    this.scene.add(archLight, archLight.target);
    // Embrasure: sea, distant shoreline, and a heavy gun pointing out of the slit.
    const seaMat = new T.MeshStandardMaterial({
      color: '#607d84',
      emissive: '#223338',
      emissiveIntensity: 0.45,
      roughness: 0.25,
      metalness: 0.35,
    });
    const waterNormal = new T.TextureLoader().load(
      assetUrl('/textures/water-normal.webp'),
    );
    waterNormal.wrapS = waterNormal.wrapT = T.RepeatWrapping;
    waterNormal.repeat.set(45, 45);
    this.resources.add(waterNormal);
    seaMat.normalMap = waterNormal;
    seaMat.normalScale.set(0.6, 0.6);
    this.sea = new T.Mesh(new T.PlaneGeometry(170, 170, 40, 40), seaMat);
    this.sea.rotation.x = -Math.PI / 2;
    this.sea.position.set(-65, -3, 0);
    this.scene.add(this.sea);
    for (let i = 0; i < 8; i++) {
      const rock = new T.Mesh(new T.DodecahedronGeometry(1, 1), concrete);
      rock.scale.set(7 + (i % 3), 4 + (i % 4), 8);
      rock.position.set(-50 - i * 5, -2, 20 - i * 9);
      this.scene.add(rock);
    }
    floor.roughness = 0.78;
    floor.metalness = 0.18;
    this.gun(equipment);
    this.doors = addExpansion(
      this.scene,
      this.metal,
      this.dark,
      this.brass,
      equipment,
    );
    this.missionProps = addMissionProps(
      this.scene,
      this.metal,
      this.dark,
      this.wood,
      equipment,
    );
    this.camera.add(this.missionProps.held);
    for (const r of rooms.slice(5)) this.lamp(r.x, r.z, r.h - 0.6);
    this.sign('FUNKRAUM / RADIO', 0, 3.2, -45.7, 2.5);
    this.sign('TRANSMITTER', -2, 2.5, -54.1, 1.7);
    this.sign('RADIO CONTROL', 2, 2.5, -54.1, 1.8);
    this.sign('RADIO  ↑', 0, 3.15, -41.7, 1.8);
    this.sign('QUARTERS  →', 2.8, 2.8, -23.7, 2.4);
    this.sign('INFIRMARY', 19, 3.2, -21.7, 2);
    this.sign('RECORDS', 19, 3.2, -35.7, 1.8);
    this.sign('RADIO  ←', 19, 3.15, -35.65, 1.7);
    this.sign('STORES / RETURN', 10, 2.7, -21.7, 2.3);
    this.scene.add(this.blastLight);
    this.lamp(0, -27, 3.25);
    this.lamp(-1, -36, 3.3);
    this.lamp(1, -40, 3.3);
    this.sign('VERMITTLUNG', 0, 3.32, -23.7, 1.8);
    this.sign('MASCHINENRAUM', 0, 3.32, -31.7, 2.1);
    addBunkerDetail(this.scene, concrete, this.metal, this.dark, this.brass);
    addBunkerBanners(this.scene, this.dark);
    for (let i = 0; i < 7; i++) {
      const z = 4.2 + i * 0.34;
      this.cylinder(-5.8, 0.55, z, 0.1, 1.1, this.brass);
      const tip = new T.Mesh(new T.ConeGeometry(0.1, 0.3, 12), this.dark);
      tip.position.set(-5.8, 1.24, z);
      this.scene.add(tip);
    }
    this.box(-5.8, 0.12, 5.2, 0.65, 0.18, 2.8, this.wood);
    // Small rubble, drainage gratings and ceiling beams break up broad surfaces.
    for (const r of rooms.filter((r) => r.w > 4)) {
      for (let z = r.z - r.d / 2 + 2; z < r.z + r.d / 2; z += 4)
        this.box(r.x, r.h - 0.18, z, r.w, 0.25, 0.32, concrete);
      for (let i = 0; i < 20; i++) {
        const x =
            r.x +
            (i % 2 ? 1 : -1) *
              (r.w / 2 - 0.55 - Math.abs(Math.sin(i * 4)) * 0.4),
          z = r.z - r.d / 2 + 1 + ((i * 0.63) % (r.d - 2));
        const chip = this.part(
          this.scene,
          new T.DodecahedronGeometry(0.035 + (i % 3) * 0.02, 0),
          concrete,
          [x, 0.04, z],
        );
        chip.scale.y = 0.5;
        chip.rotation.set(i, i * 0.3, i * 0.8);
      }
    }
    for (let z = 10; z > -41; z -= 3) {
      this.box(-0.8, 0.009, z, 0.32, 0.012, 1.2, this.dark);
      for (let i = 0; i < 8; i++)
        this.box(
          -0.8,
          0.025,
          z - 0.52 + i * 0.15,
          0.3,
          0.018,
          0.025,
          this.metal,
        );
    }
    // A radio bench and period stores in the final room.
    this.box(-5, 0.85, -20, 1.35, 0.15, 4, this.wood);
    for (const z of [-18.6, -21.3])
      this.box(-5, 0.43, z, 0.1, 0.85, 0.1, this.metal);
    for (let i = 0; i < 3; i++) {
      const receiver = equipment.radio(0.65, 0.5, 0.72);
      receiver.rotation.y = Math.PI / 2;
      receiver.position.set(-5, 0.95, -19 - i * 0.85);
      this.scene.add(receiver);
    }
    const exit = new T.Group();
    exit.rotation.y = Math.PI;
    exit.position.set(0, 0, 15.68);
    this.scene.add(exit);
    this.part(
      exit,
      new T.BoxGeometry(2.5, 2.65, 0.18),
      this.metal,
      [0, 1.325, 0],
    );
    this.part(
      exit,
      new T.BoxGeometry(1.8, 1.8, 0.08),
      this.dark,
      [0, 1.4, 0.15],
    );
    this.part(
      exit,
      new T.BoxGeometry(1.5, 0.18, 0.08),
      this.exitLight,
      [0, 2.82, 0.16],
      [0, 0, 0],
      false,
    );
    const exitSign = this.sign('EXIT / BEACH', 0, 3.2, 15.5, 2);
    exitSign.rotation.y = Math.PI;
    for (const [x, z] of [
      [0, -45.7],
      [0, -31.7],
      [0, -9.65],
      [19, -21.7],
    ]) {
      const arrow = this.sign('EXIT  ↑', x, 2.7, z - 0.62, 1.5);
      arrow.rotation.y = Math.PI;
    }
    this.sign('MUNITIONS', 0, 2.75, -9.66, 1.7);
    this.sign('04  /  KASEMATTE', 2.8, 2.9, 2.28, 2.4);
    this.box(0, 0, 0, 0.01, 0.01, 0.01, this.dark); // shared origin marker stays under the floor
    const kitMat = new T.MeshStandardMaterial({
      color: '#ddd2ac',
      roughness: 0.85,
    });
    const kit = new T.Mesh(
      new RoundedBoxGeometry(0.6, 0.28, 0.45, 3, 0.07),
      kitMat,
    );
    this.medkit.add(kit);
    const stripe = new T.Mesh(
      new T.BoxGeometry(0.32, 0.012, 0.08),
      new T.MeshStandardMaterial({ color: '#46704a' }),
    );
    stripe.position.y = 0.15;
    this.medkit.add(stripe);
    const cross = stripe.clone();
    cross.rotation.y = Math.PI / 2;
    this.medkit.add(cross);
    this.medkit.position.set(-4.8, 0.2, -12);
    this.scene.add(this.medkit);
    // Foreground MP40-inspired silhouette, with actual sights and a substantial receiver.
    this.camera.add(this.weapon);
    this.scene.add(this.camera);
    const weaponFill = new T.PointLight('#d6d3bd', 0.9, 1.6);
    weaponFill.position.set(-0.25, 0.1, -0.2);
    this.camera.add(weaponFill);
    this.weapon.position.set(0.25, -0.27, -0.48);
    this.part(
      this.weapon,
      new T.CylinderGeometry(0.037, 0.047, 0.38, 16),
      this.metal,
      [0, 0, -0.2],
      [Math.PI / 2, 0, 0],
    );
    this.part(
      this.weapon,
      new T.CylinderGeometry(0.016, 0.016, 0.31, 16),
      this.dark,
      [0, 0.009, -0.51],
      [Math.PI / 2, 0, 0],
    );
    this.part(
      this.weapon,
      new T.BoxGeometry(0.075, 0.06, 0.24),
      this.dark,
      [0, -0.025, -0.12],
    );
    this.part(
      this.weapon,
      new T.BoxGeometry(0.042, 0.23, 0.065),
      this.metal,
      [0, -0.16, -0.21],
      [0.15, 0, 0],
    );
    this.part(
      this.weapon,
      new T.BoxGeometry(0.045, 0.12, 0.06),
      this.wood,
      [0, -0.09, 0.06],
      [-0.2, 0, 0],
    );
    for (const z of [-0.58, -0.06]) {
      this.part(
        this.weapon,
        new T.TorusGeometry(0.027, 0.006, 6, 16),
        this.dark,
        [0, 0.051, z],
      );
      this.part(
        this.weapon,
        new T.BoxGeometry(0.007, 0.028, 0.008),
        this.metal,
        [0, 0.045, z],
      );
    }
    const woolTex = createClothLeatherTexture('wool');
    const leatherTex = createClothLeatherTexture('leather');
    this.resources.add(woolTex);
    this.resources.add(leatherTex);
    const sleeve = new T.MeshStandardMaterial({
        color: '#5a6350',
        map: woolTex,
        bumpMap: woolTex,
        bumpScale: 0.012,
        roughness: 0.96,
      }),
      glove = new T.MeshStandardMaterial({
        color: '#594a38',
        map: leatherTex,
        bumpMap: leatherTex,
        bumpScale: 0.015,
        roughness: 0.62,
        metalness: 0.06,
      });
    this.part(
      this.weapon,
      new T.CapsuleGeometry(0.054, 0.22, 4, 10),
      sleeve,
      [0.12, -0.22, 0.17],
      [0.9, 0, -0.35],
    );
    this.part(
      this.weapon,
      new T.SphereGeometry(0.06, 12, 8),
      glove,
      [0.02, -0.08, 0.05],
    );
    this.part(
      this.weapon,
      new T.CapsuleGeometry(0.05, 0.19, 4, 10),
      sleeve,
      [-0.13, -0.19, -0.14],
      [0.4, 0, 0.8],
    );
    this.part(
      this.weapon,
      new T.SphereGeometry(0.053, 12, 8),
      glove,
      [-0.025, -0.085, -0.23],
    );
    addWeaponDetail(this.weapon, this.metal, this.dark, this.wood);
    this.weapon.traverse((o) => {
      if (o instanceof T.Mesh) o.castShadow = false;
    });
    this.muzzle = createMuzzleFlashMesh(0.75);
    this.muzzle.position.set(0, 0.009, -0.72);
    this.muzzle.visible = false;
    this.weapon.add(this.muzzle);
    this.muzzleLight.position.set(0.1, -0.1, -0.7);
    this.camera.add(this.muzzleLight);
    // Shadow and ambient-occlusion passes resubmit the scene, so desktop gains most from batching.
    const dynamicRoots = new Set<T.Object3D>([
      this.camera,
      this.sea,
      this.sky,
      this.medkit,
      ...this.doors,
      ...this.missionProps.charges,
      ...this.missionProps.supplies,
    ]);
    batchBunkerScenery(this.scene, [...dynamicRoots]);
    for (const door of this.doors) batchBunkerScenery(door, []);
    batchBunkerScenery(this.weapon, [this.muzzle]);
    for (const child of this.scene.children) {
      if (dynamicRoots.has(child) || child instanceof T.Light) continue;
      let hasMesh = false;
      child.traverse((o) => {
        if (o instanceof T.Mesh) hasMesh = true;
      });
      if (!hasMesh) continue;
      const box =
        (child.userData.worldBounds as T.Box3 | undefined) ??
        new T.Box3().setFromObject(child);
      if (box.isEmpty()) continue;
      const overlap = roomsOverlappingBox(box, 0.75);
      if (overlap.length > 0) {
        this.pvsEntries.push({ object: child, rooms: overlap });
      } else if (box.max.x < -7.2) {
        // Exterior embrasure rocks are only visible from Room 0.
        this.pvsEntries.push({ object: child, rooms: [0] });
      }
    }

    this.dustPool = new BillboardPool(this.scene, MAX_DUST, {
      blending: 'normal',
      kind: 'smoke',
      renderOrder: 4,
    });
    this.firePool = new BillboardPool(this.scene, MAX_FIRE, {
      blending: 'additive',
      kind: 'fire',
      renderOrder: 5,
    });
    this.debrisGeo = new T.SphereGeometry(0.015, 5, 4);
    this.debrisMat = new T.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.85,
    });
    this.debrisMesh = new T.InstancedMesh(
      this.debrisGeo,
      this.debrisMat,
      MAX_DEBRIS,
    );
    this.debrisMesh.setColorAt(0, new T.Color(1, 1, 1));
    this.debrisMesh.count = 0;
    this.debrisMesh.frustumCulled = false;

    this.stainGeo = new T.PlaneGeometry(1, 1);
    this.stainAlpha = new T.InstancedBufferAttribute(
      new Float32Array(MAX_STAINS),
      1,
    );
    this.stainAlpha.setUsage(T.DynamicDrawUsage);
    this.stainSeed = new T.InstancedBufferAttribute(
      new Float32Array(MAX_STAINS),
      1,
    );
    this.stainSeed.setUsage(T.DynamicDrawUsage);
    this.stainGeo.setAttribute('aAlpha', this.stainAlpha);
    this.stainGeo.setAttribute('aSeed', this.stainSeed);
    this.stainMat = createBloodSplatMaterial();
    this.stainMat.side = T.DoubleSide;
    this.stainMesh = new T.InstancedMesh(
      this.stainGeo,
      this.stainMat,
      MAX_STAINS,
    );
    this.stainMesh.count = 0;
    this.stainMesh.frustumCulled = false;
    this.stainMesh.renderOrder = 2;
    this.scene.add(this.debrisMesh, this.stainMesh);

    this.mobileLights = new BunkerMobileLights(
      this.scene,
      [this.camera, this.blastLight, this.embrasureSun],
      touch
        ? { maxSpots: 5, maxPoints: 3, maxShadows: 0 }
        : { maxSpots: 6, maxPoints: 4, maxShadows: 2, shadowRange: 20 },
    );
    if (!touch) {
      this.post = createBunkerComposer(this.renderer, this.scene, this.camera, [
        this.weapon,
        this.missionProps.held,
      ]);
    }
    const resize = () => {
      if (this.disposed) return;
      this.camera.aspect = host.clientWidth / Math.max(1, host.clientHeight);
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(host.clientWidth, host.clientHeight);
      this.post?.setSize(host.clientWidth, host.clientHeight);
      this.onResize?.();
    };
    this.observer = new ResizeObserver(resize);
    this.observer.observe(host);
    resize();
    this.ready = this.loadGuards();
  }
  private createSteelPbr() {
    const size = 256;
    const stride = 4;
    const diffuse = new Uint8Array(size * size * stride);
    const normal = new Uint8Array(size * size * stride);
    const rough = new Uint8Array(size * size * stride);
    const heights = new Float32Array(size * size);
    const hash = (x: number, y: number) => {
      const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
      return n - Math.floor(n);
    };
    for (let y = 0; y < size; y++) {
      const seamY = y < 3 || Math.abs(y - 128) < 2;
      for (let x = 0; x < size; x++) {
        const seamX = x < 3 || Math.abs(x - 128) < 2;
        const idx = y * size + x;
        const brush =
          Math.sin(x * 0.25 + hash(Math.floor(x / 8), y) * 1.4) * 0.14 +
          (hash(x, Math.floor(y / 2)) - 0.5) * 0.2;
        const grain = (hash(x, y) - 0.5) * 0.14;
        const seam = seamX || seamY ? -0.35 : 0;
        heights[idx] = brush + grain + seam;
        const base = Math.max(
          90,
          Math.min(225, Math.round(168 + brush * 42 + grain * 28 + seam * 55)),
        );
        const o = idx * stride;
        diffuse[o] = base;
        diffuse[o + 1] = base + 2;
        diffuse[o + 2] = base + 3;
        diffuse[o + 3] = 255;
        const r = Math.max(
          95,
          Math.min(
            235,
            Math.round(158 - brush * 36 + (seam ? 42 : 0) + grain * 40),
          ),
        );
        rough[o] = rough[o + 1] = rough[o + 2] = r;
        rough[o + 3] = 255;
      }
    }
    for (let y = 0; y < size; y++) {
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size;
        const xp = (x + 1) % size;
        const dx = (heights[y * size + xp] - heights[y * size + xm]) * 2.2;
        const dy = (heights[yp * size + x] - heights[ym * size + x]) * 2.2;
        const inv = 1 / Math.hypot(dx, dy, 1);
        const o = (y * size + x) * stride;
        normal[o] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
        normal[o + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
        normal[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
        normal[o + 3] = 255;
      }
    }
    const make = (data: Uint8Array, srgb: boolean) => {
      const tex = new T.DataTexture(data, size, size, T.RGBAFormat);
      tex.wrapS = tex.wrapT = T.RepeatWrapping;
      tex.anisotropy = 4;
      if (srgb) tex.colorSpace = T.SRGBColorSpace;
      tex.needsUpdate = true;
      this.resources.add(tex);
      return tex;
    };
    return {
      map: make(diffuse, true),
      normalMap: make(normal, false),
      roughnessMap: make(rough, false),
    };
  }
  private part(
    parent: T.Object3D,
    geo: T.BufferGeometry,
    mat: T.Material,
    p: number[],
    r = [0, 0, 0],
    castShadow?: boolean,
  ) {
    const mesh = new T.Mesh(geo, mat);
    mesh.position.set(p[0], p[1], p[2]);
    mesh.rotation.set(r[0], r[1], r[2]);
    const transparent = !Array.isArray(mat) && mat.transparent;
    mesh.castShadow = castShadow ?? !transparent;
    mesh.receiveShadow = !transparent;
    parent.add(mesh);
    return mesh;
  }
  private box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: T.Material,
    castShadow?: boolean,
  ) {
    return this.part(
      this.scene,
      worldUV(
        new RoundedBoxGeometry(
          w,
          h,
          d,
          2,
          Math.min(0.035, w / 8, h / 8, d / 8),
        ),
      ),
      mat,
      [x, y, z],
      [0, 0, 0],
      castShadow,
    );
  }
  private cylinder(
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
    mat: T.Material,
    axis = 'y',
    castShadow?: boolean,
  ) {
    return this.part(
      this.scene,
      worldCylinderUV(new T.CylinderGeometry(r, r, h, 16), r, h),
      mat,
      [x, y, z],
      axis === 'x'
        ? [0, 0, Math.PI / 2]
        : axis === 'z'
          ? [Math.PI / 2, 0, 0]
          : [0, 0, 0],
      castShadow,
    );
  }
  private lamp(x: number, z: number, y: number) {
    this.cylinder(x, y + 0.22, z, 0.018, 0.45, this.dark);
    this.part(
      this.scene,
      new T.ConeGeometry(0.28, 0.15, 16, 1, true),
      this.dark,
      [x, y, z],
    );
    const bulb = this.part(
      this.scene,
      this.bulbGeo,
      this.bulbMat,
      [x, y - 0.09, z],
      [0, 0, 0],
      false,
    );
    bulb.receiveShadow = false;
    const light = new T.SpotLight('#ffd7a1', 75, 12, 1.15, 0.7, 2);
    light.target.position.set(x, 0, z);
    light.castShadow = false;
    this.scene.add(light.target);
    const bounce = new T.PointLight('#ffcf93', 4, 6, 2);
    bounce.position.set(x, y - 0.4, z);
    this.scene.add(bounce);
    light.position.set(x, y - 0.25, z);
    this.scene.add(light);
    this.cylinder(x, y - 0.1, z, 0.16, 0.24, this.lampGlowMat, 'y', false);
  }
  private gun(equipment: BunkerEquipment) {
    this.cylinder(-4.7, 0.15, 8.5, 1.75, 0.3, this.dark);
    const machinery = new T.Group();
    const profile = [
      [0, 0],
      [0.92, 0],
      [0.94, 0.08],
      [0.79, 0.15],
      [0.55, 0.7],
      [0.59, 0.8],
      [0, 0.8],
    ].map(([x, y]) => new T.Vector2(x, y));
    equipment.mesh(
      machinery,
      worldLatheUV(new T.LatheGeometry(profile, 48), profile),
      this.metal,
      [-4.7, 0.3, 8.5],
    );
    equipment.box(
      machinery,
      [-4.8, 1.1, 8.5],
      [2.4, 0.5, 0.95],
      this.metal,
      0.16,
    );
    equipment.rod(
      machinery,
      [-4.2, 1.7, 8.5],
      [-9.65, 1.7, 8.5],
      0.24,
      this.metal,
      0.115,
      40,
    );
    equipment.rod(
      machinery,
      [-9.64, 1.7, 8.5],
      [-9.69, 1.7, 8.5],
      0.082,
      this.dark,
      0.082,
      32,
    );
    for (const x of [-4.5, -5.15, -6.4])
      equipment.rod(
        machinery,
        [x, 1.7, 8.5],
        [x - 0.1, 1.7, 8.5],
        0.255 - (-4.5 - x) * 0.02,
        this.dark,
        0.25 - (-4.5 - x) * 0.02,
        32,
      );
    this.cylinder(-4.3, 1.9, 8.5, 0.13, 1.8, this.metal, 'x');
    equipment.box(
      machinery,
      [-3.65, 1.76, 8.5],
      [0.8, 0.72, 0.75],
      this.dark,
      0.13,
    );
    for (const z of [7.98, 9.02]) {
      const cheek = new T.Shape();
      cheek.moveTo(-5.65, 0.85);
      cheek.lineTo(-3.75, 0.85);
      cheek.lineTo(-3.85, 1.25);
      cheek.quadraticCurveTo(-4.25, 1.45, -4.38, 1.87);
      cheek.quadraticCurveTo(-4.65, 2.24, -5.02, 1.98);
      cheek.lineTo(-5.55, 1.48);
      cheek.closePath();
      equipment.mesh(
        machinery,
        new T.ExtrudeGeometry(cheek, {
          depth: 0.19,
          bevelEnabled: true,
          bevelSize: 0.035,
          bevelThickness: 0.025,
          bevelSegments: 3,
          steps: 1,
          curveSegments: 16,
        }),
        this.metal,
        [0, 0, z - 0.095],
      );
      const wheel = this.part(
        this.scene,
        new T.TorusGeometry(0.32, 0.032, 8, 24),
        this.dark,
        [-3.9, 1.28, z + (z < 8.5 ? -0.12 : 0.12)],
      );
      for (let i = 0; i < 4; i++) {
        const spoke = this.part(
          wheel,
          new T.BoxGeometry(0.6, 0.025, 0.025),
          this.metal,
          [0, 0, 0],
        );
        spoke.rotation.z = (i * Math.PI) / 4;
      }
    }
    this.scene.add(equipment.finish(machinery));
    for (let i = 0; i < 14; i++) {
      const a = (i * Math.PI * 2) / 14;
      this.cylinder(
        -4.7 + Math.cos(a) * 1.55,
        0.33,
        8.5 + Math.sin(a) * 1.55,
        0.045,
        0.07,
        this.brass,
      );
    }
  }
  private sign(text: string, x: number, y: number, z: number, w: number) {
    const idx = Math.max(0, SIGN_TILES.indexOf(text));
    const col = idx % SIGN_ATLAS_COLS;
    const row = Math.floor(idx / SIGN_ATLAS_COLS);
    const padU = 2 / (512 * SIGN_ATLAS_COLS);
    const padV = 12 / (128 * SIGN_ATLAS_ROWS);
    const u0 = col / SIGN_ATLAS_COLS + padU;
    const u1 = (col + 1) / SIGN_ATLAS_COLS - padU;
    const v1 = 1 - row / SIGN_ATLAS_ROWS - padV;
    const v0 = 1 - (row + 1) / SIGN_ATLAS_ROWS + padV;
    const geo = new T.PlaneGeometry(w, w / 5.12);
    const uv = geo.getAttribute('uv');
    uv.setXY(0, u0, v1);
    uv.setXY(1, u1, v1);
    uv.setXY(2, u0, v0);
    uv.setXY(3, u1, v0);
    uv.needsUpdate = true;
    return this.part(
      this.scene,
      geo,
      this.signMat,
      [x, y, z],
      [0, 0, 0],
      false,
    );
  }
  private async loadGuards() {
    const gltf = await new GLTFLoader().loadAsync(
      assetUrl('/models/bunker/ww2-soldier.glb'),
    );
    if (this.disposed) {
      this.release(gltf.scene);
      return;
    }
    const [material, motions] = await Promise.all([
      uniformMaterial(),
      loadGuardMotions(),
    ]);
    if (this.disposed) {
      material.map?.dispose();
      material.roughnessMap?.dispose();
      material.metalnessMap?.dispose();
      material.dispose();
      this.release(gltf.scene);
      return;
    }
    const bounds = new T.Box3().setFromObject(gltf.scene),
      scale = 1.8 / (bounds.max.y - bounds.min.y);
    gltf.scene.traverse((o) => {
      if (o instanceof T.Mesh) {
        (o.material as T.Material).dispose();
        o.material = material;
        smoothGuardNormals(o.geometry);
      }
    });
    const [idleClip, walkClip] = guardClips(gltf.scene);
    const colorizeRiflePart = (
      geo: T.BufferGeometry,
      c: T.Color,
    ): T.BufferGeometry => {
      const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
      if (nonIndexed !== geo) geo.dispose();
      const count = nonIndexed.getAttribute('position').count;
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }
      nonIndexed.setAttribute('color', new T.BufferAttribute(colors, 3));
      return nonIndexed;
    };
    const rifleParts = [
      colorizeRiflePart(
        new T.BoxGeometry(0.085, 0.095, 0.48).translate(0, 0, 0.1),
        new T.Color('#8f7556'),
      ),
      colorizeRiflePart(
        new T.CylinderGeometry(0.023, 0.023, 0.55, 12)
          .rotateX(Math.PI / 2)
          .translate(0, 0.04, -0.24),
        new T.Color('#28302f'),
      ),
      colorizeRiflePart(
        new T.BoxGeometry(0.045, 0.18, 0.075).translate(0, -0.13, 0.12),
        new T.Color('#5c6662'),
      ),
    ];
    const sharedRifleGeo = mergeGeometries(rifleParts, false)!;
    rifleParts.forEach((p) => p.dispose());
    const sharedRifleMat = new T.MeshStandardMaterial({
      vertexColors: true,
      normalMap: this.metal.normalMap,
      roughnessMap: this.metal.roughnessMap,
      roughness: 0.65,
      metalness: 0.35,
    });
    for (let i = 0; i < guardSpawns.length; i++) {
      const root = new T.Group(),
        model = clone(gltf.scene),
        body = new T.Group();
      root.add(body);
      body.position.y = -PELVIS_HEIGHT;
      model.scale.setScalar(scale);
      model.rotation.y = Math.PI;
      model.position.y = -bounds.min.y * scale;
      body.add(model);
      this.scene.add(root);
      let head: T.Object3D | undefined;
      model.traverse((o) => {
        if (o.name.endsWith('Head')) head = o;
        if (o instanceof T.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
          o.frustumCulled = false;
        }
      });
      const helmet = model.getObjectByName('Helmet');
      const flash = createMuzzleFlashMesh(0.65);
      flash.position.set(0.2, 1.28, -0.65);
      flash.visible = false;
      body.add(flash);
      const mixer = new T.AnimationMixer(model),
        idle = mixer.clipAction(idleClip),
        walk = mixer.clipAction(walkClip);
      idle.play();
      walk.play();
      walk.setEffectiveWeight(0);
      const arms = ['RightArm', 'RightForeArm', 'LeftArm', 'LeftForeArm'].map(
        (name) => {
          let result: T.Object3D | undefined;
          model.traverse((o) => {
            if (o.name.endsWith(name)) result = o;
          });
          return result;
        },
      );
      const rifle = new T.Group();
      body.add(rifle);
      this.part(rifle, sharedRifleGeo, sharedRifleMat, [0, 0, 0]);
      rifle.position.set(0, 1.25, -0.35);
      rifle.add(flash);
      flash.position.set(0, 0.04, -0.55);
      this.guards.push({
        root,
        body,
        model,
        mixer,
        idle,
        walk,
        helmet,
        head,
        flash,
        arms,
        rifle,
        walkWeight: 0,
        joints: [
          'Spine',
          'Spine1',
          'Spine2',
          'Neck',
          'Head',
          'LeftUpLeg',
          'RightUpLeg',
          'LeftLeg',
          'RightLeg',
          'LeftArm',
          'RightArm',
          'LeftForeArm',
          'RightForeArm',
        ].flatMap((name) => {
          const bone = model.getObjectByName(name);
          return bone ? [{ bone, rest: bone.quaternion.clone(), name }] : [];
        }),
      });
    }
    for (const actor of this.guards)
      actor.motion = new GuardMotion(actor, motions);
    // Instances share the source meshes; dispose its unused skeleton separately.
    gltf.scene.traverse((o) => {
      if (o instanceof T.SkinnedMesh) o.skeleton.dispose();
    });
  }
  reset() {
    for (const grenade of this.grenades.values()) {
      grenade.removeFromParent();
    }
    this.grenades.clear();
    this.blastAge = 0;
    this.blastLight.intensity = 0;
    this.prevMuzzle = false;
    this.doors.forEach((d, i) => (d.position.x = doorLayouts[i].x));
    this.dusts.length = 0;
    this.fires.length = 0;
    this.debris.length = 0;
    this.stains.length = 0;
    this.dustPool.clear();
    this.firePool.clear();
    this.debrisMesh.count = 0;
    this.stainMesh.count = 0;
    this.guards.forEach((a) => {
      resetGuardActor(a);
      a.root.visible = true;
      a.rifle.visible = true;
    });
  }
  private stain(
    x: number,
    z: number,
    seed: number,
    y = 0.016,
    normal?: T.Vector3,
  ) {
    if (this.stains.length >= MAX_STAINS) this.stains.shift();
    const hasNormal = Boolean(normal);
    const sx = normal ? x + normal.x * 0.012 : x;
    const sy = normal ? y + normal.y * 0.012 : y;
    const sz = normal ? z + normal.z * 0.012 : z;
    this.stains.push({
      x: sx,
      y: sy,
      z: sz,
      nx: normal?.x ?? 0,
      ny: normal?.y ?? 1,
      nz: normal?.z ?? 0,
      hasNormal,
      seed: Math.abs((seed * 0.6180339887) % 1),
      scale: 0.14 + Math.abs(Math.sin(seed * 19.7)) * 0.06,
      life: 18,
    });
  }
  private impactDust(x: number, y: number, z: number, ground: boolean) {
    const count = ground ? 7 : 3;
    for (let i = 0; i < count; i++) {
      if (this.dusts.length >= MAX_DUST) this.dusts.shift();
      const angle = i * 2.4;
      const life = ground ? 0.85 : 0.35;
      this.dusts.push({
        x: x + Math.sin(angle) * 0.1,
        y,
        z: z + Math.cos(angle) * 0.1,
        vx: Math.sin(angle) * (ground ? 0.4 : 0.12),
        vy: ground ? 0.12 : 0.05,
        vz: Math.cos(angle) * 0.28,
        size: ground ? 0.34 : 0.15,
        life,
        duration: life,
        spin: angle,
        seed: ((i + x * 3.1 + z * 5.7) * 0.6180339887) % 1,
      });
    }
  }
  private effects(events: Effect[]) {
    for (const e of events) {
      if (e.kind === 'blast') {
        this.blastLight.position.set(e.x, e.y + 0.3, e.z);
        this.blastAge = 0.24;
        for (let j = 0; j < 5; j++) {
          if (this.fires.length >= MAX_FIRE) this.fires.shift();
          const angle = j * 1.256 + e.x;
          const life = 0.22 + (j % 3) * 0.06;
          this.fires.push({
            x: e.x + Math.sin(angle) * 0.2,
            y: e.y + 0.18,
            z: e.z + Math.cos(angle) * 0.2,
            vx: Math.sin(angle) * 1.35,
            vy: 0.75 + (j % 2) * 0.55,
            vz: Math.cos(angle) * 1.35,
            size: 0.48 + (j % 3) * 0.22,
            life,
            duration: life,
            spin: angle,
            seed: (j * 0.6180339887) % 1,
          });
        }
        for (let j = 0; j < 4; j++)
          this.impactDust(
            e.x + Math.sin(j * 2.4) * 0.5,
            e.y + 0.2,
            e.z + Math.cos(j * 2.4) * 0.5,
            true,
          );
        for (const p of this.dusts.slice(-28)) {
          p.life = p.duration = 2.8;
          p.vx *= 2.2;
          p.vz *= 2.2;
          p.vy = 0.3;
          p.size = 0.65;
        }
      }
      if (!['stone', 'hit', 'blast'].includes(e.kind)) continue;
      const blood = e.kind === 'hit',
        count = blood ? (e.fatal ? 32 : 18) : e.kind === 'blast' ? 28 : 6,
        direction = e.direction ?? [0, 0, 1];
      if (!blood) this.impactDust(e.x, e.y, e.z, false);
      for (let i = 0; i < count; i++) {
        if (this.debris.length >= MAX_DEBRIS) this.debris.shift();
        this.scratchColor.set(
          blood
            ? i % 3
              ? '#792116'
              : '#38251f'
            : i % 2
              ? '#9d9584'
              : '#c1ac86',
        );
        const speed =
          (e.kind === 'blast' ? 4 : e.fatal ? 2.1 : 1.1) + (i % 7) * 0.27;
        this.debris.push({
          x: e.x,
          y: e.y,
          z: e.z,
          vx:
            (e.kind === 'blast' ? Math.sin(i * 2.4) : direction[0]) * speed +
            Math.sin(i * 7.2) * 0.9,
          vy: 0.15 + direction[1] * speed + Math.sin(i * 2.3) * 0.55,
          vz:
            (e.kind === 'blast' ? Math.cos(i * 2.4) : direction[2]) * speed +
            Math.cos(i * 4.1) * 0.9,
          life: blood ? 1.1 : 0.45,
          duration: blood ? 1.1 : 0.45,
          blood: blood && i % 3 !== 0,
          r: this.scratchColor.r,
          g: this.scratchColor.g,
          b: this.scratchColor.b,
          scale: blood ? 0.9 : 1,
        });
      }
    }
  }
  render(b: BunkerState, dt: number, events: Effect[], steady: boolean) {
    if (this.disposed) return;
    const active = b.status === 'playing',
      frame = active ? dt : 0;
    this.visualTime += frame;
    this.effects(events);
    const obstacles = worldSolids(b);
    this.doors.forEach(
      (door, i) => (door.position.x = b.doors[i].x + b.doors[i].progress * 3),
    );
    this.blastAge = Math.max(0, this.blastAge - frame);
    this.blastLight.intensity = 85 * Math.pow(this.blastAge / 0.24, 2);
    for (const p of b.activeGrenades) {
      let group = this.grenades.get(p.id);
      if (!group) {
        group = new T.Group();
        const body = new T.Mesh(this.grenadeBodyGeo, this.grenadeBodyMat);
        body.scale.y = 1.25;
        group.add(body);
        const cap = new T.Mesh(this.grenadeCapGeo, this.grenadeCapMat);
        cap.position.y = 0.115;
        group.add(cap);
        this.scene.add(group);
        this.grenades.set(p.id, group);
      }
      group.position.set(p.x, p.y, p.z);
      group.rotation.set(b.time * 7, p.id, b.time * 4);
    }
    for (const [id, group] of this.grenades)
      if (!b.activeGrenades.some((p) => p.id === id)) {
        group.removeFromParent();
        this.grenades.delete(id);
      }
    this.camera.position.set(
      b.x,
      1.65 + (steady ? 0 : Math.sin(b.steps * 8) * 0.018),
      b.z,
    );
    this.camera.rotation.order = 'YXZ';
    const vis = visibleRooms(roomIndexAt(b.x, b.z), b.doors);
    for (const entry of this.pvsEntries) {
      entry.object.visible = entry.rooms.some((r) => vis.has(r));
    }
    this.sea.visible = vis.has(0);
    this.sky.visible = vis.has(0);
    const nearEmbrasure = b.z >= -12 && b.x <= 10;
    // Dimmed, never hidden: toggling `visible` or `castShadow` changes the light set and
    // makes three.js recompile every material on screen, which froze the game mid-corridor.
    this.embrasureSun.intensity = nearEmbrasure ? this.sunIntensity : 0;
    this.embrasureSun.shadow.autoUpdate = nearEmbrasure;
    this.mobileLights.update(this.camera.position, frame, (pos) =>
      vis.has(roomIndexAt(pos.x, pos.z)),
    );
    this.camera.rotation.set(
      b.pitch + (steady ? 0 : Math.sin(b.time * 71) * b.blastShake * 0.024),
      b.yaw,
      steady ? 0 : Math.sin(b.time * 53) * b.blastShake * 0.018,
    );
    this.weapon.position.set(
      0.25 * Math.min(1, this.camera.aspect) +
        (steady ? 0 : Math.sin(b.steps * 4) * 0.01),
      -0.27 - Math.sin((b.reload / 1.65) * Math.PI) * 0.22,
      -0.48 + b.recoil * 0.035,
    );
    this.weapon.rotation.set(
      b.recoil * 0.055,
      -b.reload * 0.07,
      b.reload > 0 ? -0.3 : 0,
    );
    this.weapon.visible = b.weapon === 'mp40';
    this.missionProps.held.visible = b.weapon === 'charge';
    this.missionProps.held.position.x = 0.23 * Math.min(1, this.camera.aspect);
    this.missionProps.held.position.y =
      -0.32 + (b.planting !== null ? Math.sin(b.plantTime * 5) * 0.025 : 0);
    this.missionProps.charges.forEach(
      (charge, i) => (charge.visible = b.charges[i]),
    );
    this.missionProps.supplies.forEach(
      (supply, i) => (supply.visible = b.supplies[i]),
    );
    this.camera.updateMatrixWorld();
    const muzzleOn = active && b.weapon === 'mp40' && b.recoil > 0.7;
    this.muzzle.visible = muzzleOn;
    this.muzzle.rotation.z = b.time * 37;
    if (muzzleOn && !this.prevMuzzle) {
      this.muzzle.getWorldPosition(this.scratchMuzzleWorld);
      if (this.dusts.length >= MAX_DUST) this.dusts.shift();
      this.dusts.push({
        x: this.scratchMuzzleWorld.x,
        y: this.scratchMuzzleWorld.y,
        z: this.scratchMuzzleWorld.z,
        vx: (Math.random() - 0.5) * 0.15,
        vy: 0.28,
        vz: -0.5,
        size: 0.18,
        life: 0.45,
        duration: 0.45,
        spin: b.time * 5,
        seed: Math.abs((b.time * 0.6180339887) % 1),
      });
    }
    this.prevMuzzle = muzzleOn;
    this.muzzleLight.intensity = muzzleOn ? 9 : 0;
    this.medkit.visible = b.medkit;
    const cleared = b.mission === 'escape';
    this.exitLight.emissive.set(cleared ? '#5cce97' : '#cf7e2c');
    this.viewProjection.multiplyMatrices(
      this.camera.projectionMatrix,
      this.camera.matrixWorldInverse,
    );
    this.guardFrustum.setFromProjectionMatrix(this.viewProjection);
    b.guards.forEach((g, i) => {
      const a = this.guards[i];
      if (!a) return;
      const inPvs = vis.has(roomIndexAt(g.x, g.z));
      const motionSettled = a.ragdoll
        ? a.ragdoll.sleeping
        : a.motion
          ? a.motion.settled
          : g.down >= 1;
      const needsSettle =
        g.health <= 0 && (!a.dropped?.settled || !motionSettled);
      if (!inPvs && !needsSettle) {
        a.root.visible = false;
        if (a.dropped) a.rifle.visible = false;
        return;
      }
      animateGuard(a, g, frame, this.scene, active, obstacles);
      // Skinned submeshes have frustumCulled=false because bind-pose bounds
      // cannot follow animated limbs. Cull their whole actor conservatively.
      this.guardBounds.center.copy(a.root.position);
      this.guardBounds.radius = g.health > 0 ? 3 : 6;
      a.root.visible =
        inPvs && this.guardFrustum.intersectsSphere(this.guardBounds);
      if (a.dropped) {
        a.rifle.visible = vis.has(
          roomIndexAt(a.rifle.position.x, a.rifle.position.z),
        );
      }
      if (active && a.ragdoll?.wallImpact) {
        const p = a.ragdoll.wallImpact;
        this.impactDust(p.x, p.y, p.z, true);
        a.ragdoll.wallImpact = undefined;
      }
      if (
        active &&
        g.health <= 0 &&
        !a.contactEmitted &&
        (a.ragdoll?.floorImpact || a.motion?.floorImpact)
      ) {
        a.contactEmitted = true;
        const torso = a.ragdoll?.nodes.find((n) => n.name === 'Spine2');
        this.impactDust(torso?.p.x ?? g.x, 0.09, torso?.p.z ?? g.z, true);
      }
    });

    let dustWrite = 0;
    for (let i = 0; i < this.dusts.length; i++) {
      const d = this.dusts[i];
      d.life -= frame;
      if (d.life <= 0) continue;
      d.x += d.vx * frame;
      d.y += d.vy * frame;
      d.z += d.vz * frame;
      d.size += frame * 0.6;
      this.dustPool.set(
        dustWrite,
        d.x,
        d.y,
        d.z,
        d.size,
        d.size,
        this.dustColor.r,
        this.dustColor.g,
        this.dustColor.b,
        0.52 * (d.life / d.duration),
        d.spin + (d.duration - d.life) * 0.4,
        d.seed,
      );
      this.dusts[dustWrite++] = d;
    }
    this.dusts.length = dustWrite;
    this.dustPool.commit(dustWrite, this.visualTime);

    let fireWrite = 0;
    for (let i = 0; i < this.fires.length; i++) {
      const f = this.fires[i];
      f.life -= frame;
      if (f.life <= 0) continue;
      f.x += f.vx * frame;
      f.y += f.vy * frame;
      f.z += f.vz * frame;
      f.size += frame * 2.2;
      this.firePool.set(
        fireWrite,
        f.x,
        f.y,
        f.z,
        f.size,
        f.size,
        2.8,
        1.45,
        0.45,
        f.life / f.duration,
        f.spin + (f.duration - f.life) * 2.4,
        f.seed,
      );
      this.fires[fireWrite++] = f;
    }
    this.fires.length = fireWrite;
    this.firePool.commit(fireWrite, this.visualTime);

    let debrisWrite = 0;
    const prevDebris = this.debrisMesh.count;
    for (let i = 0; i < this.debris.length; i++) {
      const p = this.debris[i];
      p.life -= frame;
      if (p.life <= 0) continue;
      p.vy -= frame * 7.5;
      this.scratchPrev.set(p.x, p.y, p.z);
      p.x += p.vx * frame;
      p.y += p.vy * frame;
      p.z += p.vz * frame;
      if (p.blood && frame > 0) {
        this.scratchTravel.set(p.x, p.y, p.z).sub(this.scratchPrev);
        const distance = this.scratchTravel.length();
        if (distance > 0) {
          this.scratchTravel.divideScalar(distance);
          for (const wall of obstacles) {
            const hit = rayBox(
              [this.scratchPrev.x, this.scratchPrev.y, this.scratchPrev.z],
              [
                this.scratchTravel.x,
                this.scratchTravel.y,
                this.scratchTravel.z,
              ],
              wall,
            );
            if (hit > distance) continue;
            const hx = this.scratchPrev.x + this.scratchTravel.x * hit;
            const hy = this.scratchPrev.y + this.scratchTravel.y * hit;
            const hz = this.scratchPrev.z + this.scratchTravel.z * hit;
            const d0 = Math.abs(Math.abs(hx - wall.x) - wall.w / 2);
            const d1 = Math.abs(Math.abs(hy - wall.y) - wall.h / 2);
            const d2 = Math.abs(Math.abs(hz - wall.z) - wall.d / 2);
            if (d0 <= d1 && d0 <= d2)
              this.scratchNormal.set(Math.sign(hx - wall.x), 0, 0);
            else if (d1 <= d2)
              this.scratchNormal.set(0, Math.sign(hy - wall.y), 0);
            else this.scratchNormal.set(0, 0, Math.sign(hz - wall.z));
            this.stain(
              hx,
              hz,
              i + this.visualTime * 13,
              hy,
              this.scratchNormal,
            );
            p.life = 0;
            break;
          }
        }
      }
      if (p.blood && p.y <= 0.022 && p.life > 0) {
        this.stain(p.x, p.z, i + this.visualTime * 13);
        p.life = 0;
      }
      if (p.life <= 0) continue;
      const ratio = p.life / p.duration;
      const s = p.scale * Math.max(0.15, ratio);
      this.scratchDummy.position.set(p.x, p.y, p.z);
      if (p.blood) {
        this.scratchTravel.set(p.vx, p.vy, p.vz);
        if (this.scratchTravel.lengthSq() > 1e-6) {
          this.scratchTravel.normalize();
          this.scratchDummy.quaternion.setFromUnitVectors(
            this.scratchUp,
            this.scratchTravel,
          );
        }
        this.scratchDummy.scale.set(0.6 * s, 1.65 * s, 0.6 * s);
      } else {
        this.scratchDummy.rotation.set(0, 0, 0);
        this.scratchDummy.scale.setScalar(s);
      }
      this.scratchDummy.updateMatrix();
      this.debrisMesh.setMatrixAt(debrisWrite, this.scratchDummy.matrix);
      this.scratchColor.setRGB(p.r, p.g, p.b);
      this.debrisMesh.setColorAt(debrisWrite, this.scratchColor);
      this.debris[debrisWrite++] = p;
    }
    this.debris.length = debrisWrite;
    this.debrisMesh.count = debrisWrite;
    if (debrisWrite > 0 || prevDebris > 0) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
      if (this.debrisMesh.instanceColor)
        this.debrisMesh.instanceColor.needsUpdate = true;
    }

    let stainWrite = 0;
    const prevStains = this.stainMesh.count;
    for (let i = 0; i < this.stains.length; i++) {
      const s = this.stains[i];
      s.life -= frame;
      if (s.life <= 0) continue;
      this.scratchDummy.position.set(s.x, s.y, s.z);
      if (s.hasNormal) {
        this.scratchNormal.set(s.nx, s.ny, s.nz);
        this.scratchDummy.quaternion.setFromUnitVectors(
          this.scratchZ,
          this.scratchNormal,
        );
      } else {
        this.scratchDummy.rotation.set(-Math.PI / 2, 0, s.seed * Math.PI * 2);
      }
      this.scratchDummy.scale.setScalar(s.scale);
      this.scratchDummy.updateMatrix();
      this.stainMesh.setMatrixAt(stainWrite, this.scratchDummy.matrix);
      this.stainAlpha.setX(stainWrite, 0.72 * Math.min(1, s.life / 3));
      this.stainSeed.setX(stainWrite, s.seed);
      this.stains[stainWrite++] = s;
    }
    this.stains.length = stainWrite;
    this.stainMesh.count = stainWrite;
    if (stainWrite > 0 || prevStains > 0) {
      this.stainMesh.instanceMatrix.needsUpdate = true;
      this.stainAlpha.needsUpdate = true;
      this.stainSeed.needsUpdate = true;
    }

    this.sea.position.y = -3 + Math.sin(b.time * 0.45) * 0.07;
    const seaNormal = (this.sea.material as T.MeshStandardMaterial).normalMap;
    if (seaNormal) seaNormal.offset.set(b.time * 0.009, b.time * 0.004);
    const restore = this.warming ? this.exposeAll() : null;
    if (this.post) this.post.render();
    else this.renderer.render(this.scene, this.camera);
    restore?.();
  }
  /**
   * Draws one throwaway frame with every room, guard and effect switched on and culling off,
   * so each shader is compiled behind the briefing rather than the first time it is needed
   * mid-fight (first blood, first dust, first grenade, first step into a new room).
   */
  prewarm(b: BunkerState) {
    this.warming = true;
    try {
      this.render(b, 0, [], true);
    } finally {
      this.warming = false;
    }
  }
  private exposeAll() {
    const undo: Array<() => void> = [];
    this.scene.traverse((o) => {
      if (o instanceof T.Light) {
        // The light set itself must stay exactly as it is in play; only refresh its shadows.
        if (o instanceof T.SpotLight && o.castShadow)
          o.shadow.needsUpdate = true;
        return;
      }
      if (!o.visible) {
        o.visible = true;
        undo.push(() => (o.visible = false));
      }
      if (!(o instanceof T.Mesh)) return;
      if (o.frustumCulled) {
        o.frustumCulled = false;
        undo.push(() => (o.frustumCulled = true));
      }
      if (o instanceof T.InstancedMesh && o.count === 0) {
        o.count = 1;
        undo.push(() => (o.count = 0));
      }
    });
    return () => undo.forEach((step) => step());
  }
  private release(root: T.Object3D) {
    const geometries = new Set<T.BufferGeometry>(),
      materials = new Set<T.Material>(),
      textures = new Set<T.Texture>(this.resources);
    root.traverse((o) => {
      if (o instanceof T.SkinnedMesh) o.skeleton.dispose();
      if (o instanceof T.Mesh) {
        geometries.add(o.geometry);
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          materials.add(m);
          for (const v of Object.values(m))
            if (v instanceof T.Texture) textures.add(v);
        }
      }
    });
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    textures.forEach((t) => t.dispose());
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.observer.disconnect();
    this.guards.forEach((g) => {
      g.mixer.stopAllAction();
      g.mixer.uncacheRoot(g.model);
    });
    this.dustPool.dispose();
    this.firePool.dispose();
    this.debrisMesh.removeFromParent();
    this.debrisMesh.dispose();
    this.stainMesh.removeFromParent();
    this.stainMesh.dispose();
    this.scene.traverse((o) => {
      if (
        (o instanceof T.DirectionalLight || o instanceof T.SpotLight) &&
        o.shadow
      ) {
        o.shadow.dispose();
      }
    });
    this.release(this.scene);
    this.debrisGeo.dispose();
    this.debrisMat.dispose();
    this.stainGeo.dispose();
    this.stainMat.dispose();
    this.grenadeBodyGeo.dispose();
    this.grenadeBodyMat.dispose();
    this.grenadeCapGeo.dispose();
    this.grenadeCapMat.dispose();
    this.bulbGeo.dispose();
    this.bulbMat.dispose();
    this.lampGlowMat.dispose();
    this.post?.dispose();
    this.environment.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
