import * as T from 'three';
import { consolidateTank, type TankArt } from './art';
import { CRATERS, type Cover } from './map';

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export function terrainHeight(x: number, z: number) {
  // Keep the drivable village aligned with collision geometry; hills start outside it.
  const outside = Math.max(-86 - x, x - 69, z - 34, -379 - z, 0);
  const hills =
    smooth(0, 70, outside) *
    (7 + 5 * Math.sin(x * 0.019 + z * 0.012) + 3 * Math.cos(z * 0.031));
  const bank = 1 - smooth(10, 17, Math.abs(z + 322));
  return hills - bank * 2.4 || 0;
}
export const ROADS = [
  [0, -133, 15, 322],
  [-44, -144, 12, 270],
  [-22, -18, 55, 12],
  [-22, -280, 55, 16],
  [0, -299, 46, 29],
];
export function roadDistance(x: number, z: number) {
  return Math.min(
    ...ROADS.map(([cx, cz, w, d]) =>
      Math.max(Math.abs(x - cx) - w / 2, Math.abs(z - cz) - d / 2),
    ),
  );
}
function random(seed: number) {
  const n = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function paving(a: TankArt) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#484a40';
  ctx.fillRect(0, 0, 512, 512);
  // Rounded, imperfect individual stones with recessed mortar, not an outlined grid.
  for (let row = -1; row < 17; row++)
    for (let col = -1; col < 11; col++) {
      const seed = row * 37 + col * 13;
      const x = col * 52 + (row % 2) * 26;
      const y = row * 32;
      const shade = Math.floor(105 + random(seed) * 52);
      ctx.fillStyle = `rgb(${shade},${shade + 1},${shade - 4})`;
      ctx.beginPath();
      ctx.roundRect(x + 2, y + 2, 47 + random(seed + 5) * 2, 27, 5);
      ctx.fill();
      ctx.strokeStyle = '#d0c8b12d';
      ctx.lineWidth = 2;
      ctx.stroke();
      if (random(seed + 9) > 0.78) {
        ctx.strokeStyle = '#30352f70';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + 12, y + 2);
        ctx.lineTo(x + 22, y + 14);
        ctx.lineTo(x + 18, y + 28);
        ctx.stroke();
      }
    }
  for (let i = 0; i < 28000; i++) {
    ctx.fillStyle = i % 2 ? '#ffffff12' : '#121b1424';
    ctx.fillRect(random(i) * 512, random(i + 919) * 512, 1, 2);
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.anisotropy = 4;
  a.textures.add(texture);
  return texture;
}

/** Bake soft contact shading into one village-sized mask, including on phones. */
function villageShade(a: TankArt, cover: Cover[]) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(2, 2);
  ctx.translate(128, 424);
  ctx.fillStyle = '#000';
  for (const c of cover) {
    if (c.kind === 'fence' || c.kind === 'wall') continue;
    const spread = Math.min(5, c.h * 0.6);
    // Leave a soft base under the footprint even when a house becomes rubble.
    for (let i = 1; i <= 8; i++) {
      const r = (i * spread) / 8;
      ctx.globalAlpha = 0.12;
      ctx.beginPath();
      ctx.roundRect(
        c.x - c.w / 2 - r,
        c.z - c.d / 2 - r,
        c.w + 2 * r,
        c.d + 2 * r,
        r,
      );
      ctx.fill();
    }
  }
  const mask = new T.CanvasTexture(canvas);
  mask.flipY = false;
  a.textures.add(mask);
  return mask;
}

const GROUND_BANDS: ReadonlyArray<readonly [number, number, number]> = [
  [-750, -390, 60],
  [-390, -320, 18],
  [-320, -250, 18],
  [-250, -180, 18],
  [-180, -110, 18],
  [-110, -40, 18],
  [-40, 30, 18],
  [30, 450, 70],
];

export function buildTerrain(
  a: TankArt,
  scene: T.Scene,
  cover: Cover[],
  touch: boolean,
) {
  const ground = a.mat('#ffffff', 0.96);
  ground.map = a.texture('pillbox-sand-diffuse.webp', true);
  ground.normalMap = a.texture('pillbox-sand-normal.webp');
  ground.normalScale.set(0.35, 0.35);
  ground.map.repeat.set(200, 200);
  ground.normalMap.repeat.copy(ground.map.repeat);
  const stone = paving(a);
  const shade = villageShade(a, cover);
  const hull = new T.Vector4();
  ground.onBeforeCompile = (shader) => {
    shader.uniforms.shadeMap = { value: shade };
    shader.uniforms.hull = { value: hull };
    shader.uniforms.paving = { value: stone };
    shader.uniforms.craters = {
      value: CRATERS.map(([x, z, r]) => new T.Vector3(x, z, r)),
    };
    shader.vertexShader = 'varying vec2 terrainXZ;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nterrainXZ = (modelMatrix * vec4(transformed, 1.0)).xz;',
    );
    shader.fragmentShader =
      `
      varying vec2 terrainXZ;
      uniform sampler2D paving, shadeMap;
      uniform vec4 hull;
      uniform vec3 craters[${CRATERS.length}];
      float thash(vec2 p) { return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float tnoise(vec2 p) {
        vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        return mix(mix(thash(i),thash(i+vec2(1,0)),f.x),
          mix(thash(i+vec2(0,1)),thash(i+vec2(1,1)),f.x),f.y);
      }
      float rect(vec2 p,vec2 c,vec2 h) { vec2 d=abs(p-c)-h; return max(d.x,d.y); }
    ` + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `
      vec2 p=terrainXZ;
      float grain=tnoise(p*1.6), broad=tnoise(p*.075), fine=tnoise(p*7.0);
      float high=rect(p,vec2(0,-133),vec2(7.5,161));
      high=min(high,rect(p,vec2(-22,-280),vec2(27.5,8)));
      high=min(high,rect(p,vec2(0,-299),vec2(23,14.5)));
      float lane=min(rect(p,vec2(-44,-144),vec2(6,135)),rect(p,vec2(-22,-18),vec2(27.5,6)));
      lane=min(lane,rect(p,vec2(0,-368),vec2(5.2,31)));
      float edge=(grain-.5)*1.25+(broad-.5)*1.1;
      float cobble=1.0-smoothstep(-.7,1.1,high+edge);
      float road=1.0-smoothstep(-.8,2.8,min(high,lane)+edge);
      vec3 soil=texture2D(map,vMapUv).rgb;
      // Patchwork of small Norman fields: pasture, ripening wheat, clover and plough.
      vec2 q=p+vec2(tnoise(p*.021)*16.0,tnoise(p*.021+7.3)*16.0);
      vec2 plot=vec2(54.0,43.0);
      vec2 cell=floor(q/plot), inCell=fract(q/plot);
      float crop=thash(cell+3.1);
      float border=min(min(inCell.x,1.0-inCell.x)*plot.x,min(inCell.y,1.0-inCell.y)*plot.y);
      float fields=clamp(smoothstep(36.0,46.0,p.x)+1.0-smoothstep(-86.0,-78.0,p.x)
        +smoothstep(26.0,38.0,p.y)+1.0-smoothstep(-392.0,-380.0,p.y),0.0,1.0);
      vec3 pasture=mix(vec3(.13,.18,.078),vec3(.30,.33,.15),broad);
      pasture=mix(pasture,vec3(.33,.34,.16),smoothstep(.62,.8,tnoise(p*.19))*.5);
      vec3 wheat=mix(vec3(.40,.34,.15),vec3(.56,.48,.22),grain)*(.9+.1*sin(q.y*2.1));
      vec3 clover=mix(vec3(.10,.16,.075),vec3(.19,.26,.11),grain);
      vec3 plough=mix(vec3(.19,.145,.095),vec3(.30,.23,.15),fine)*(.8+.2*sin(q.x*2.6+cell.y));
      vec3 sown=crop<.36?pasture:crop<.6?wheat:crop<.82?clover:plough;
      sown*=mix(.66,1.0,smoothstep(0.0,2.4,border));
      vec3 grass=mix(pasture,sown,fields);
      vec3 earth=mix(vec3(.15,.12,.078),vec3(.31,.265,.17),grain);
      vec2 pavingUV=p*.355+vec2(grain,broad)*.034;
      vec3 stones=texture2D(paving,pavingUV).rgb;
      stones*=mix(vec3(.51,.48,.43),vec3(1.0,.97,.91),broad);
      stones*=mix(vec3(.75),soil*1.8,.42);
      vec3 base=mix(grass,earth,road);
      base*=mix(vec3(.8),soil*1.6,.55);
      // Years of carts and a week of armour: wheel lanes, mud drift and oil on the setts.
      float wheelDist=(abs(p.x+(broad-.5)*.85)-1.52)*(1.45+grain);
      float wheels=exp(-wheelDist*wheelDist)*(1.0-smoothstep(-1.0,.5,rect(p,vec2(0,-133),vec2(7.5,161))));
      float shoulder=smoothstep(-3.5,.25,high+edge);
      float mud=smoothstep(.42,.84,tnoise(p*.13+3.0)+(broad-.5)*.38+shoulder*.46+grain*.12)*.82;
      stones=mix(stones,earth*(.78+fine*.48),mud);
      stones*=1.0-wheels*(.22+grain*.26);
      base=mix(base,stones*.73,cobble);
      float worn=(1.0-smoothstep(1.0,6.5,min(high,lane)))*(1.0-road)*smoothstep(.35,.7,grain);
      base=mix(base,earth*.8,worn*.55);
      float rutDist=(abs(p.x+44.0)-1.65)*2.0;
      float ruts=exp(-rutDist*rutDist);
      float rutMask=ruts*(1.0-smoothstep(-1.0,1.0,lane));
      base*=1.0-rutMask*.30;
      float scars=0.0;
      scars+=exp(-dot((p-vec2(10,-66))/vec2(2.5,4),(p-vec2(10,-66))/vec2(2.5,4)));
      scars+=exp(-dot((p-vec2(-10,-159))/vec2(3,4),(p-vec2(-10,-159))/vec2(3,4)));
      scars+=exp(-dot((p-vec2(16,-287))/vec2(4,3),(p-vec2(16,-287))/vec2(4,3)));
      base=mix(base,vec3(.065,.057,.044),clamp(scars*(.6+grain*.3),0.0,.8));
      // Shell holes from the naval bombardment: scorched bowl, pale thrown-earth rim.
      for(int i=0;i<${CRATERS.length};i++){
        float cd=length(p-craters[i].xy)/craters[i].z+(grain-.5)*.22;
        float bowl=1.0-smoothstep(.5,1.0,cd);
        float lip=smoothstep(.8,1.05,cd)*(1.0-smoothstep(1.05,1.9,cd));
        base=mix(base,vec3(.07,.06,.05)+fine*.03,bowl*.88);
        base=mix(base,vec3(.33,.27,.18),lip*.6);
      }
      // Local contact beneath the moving hull needs no extra shadow pass.
      vec2 under=abs(mat2(hull.z,-hull.w,hull.w,hull.z)*(p-hull.xy));
      float footprint=max(under.x-1.54,under.y-2.42);
      float contact=1.0-smoothstep(-.32,1.05,footprint);
      float shade=texture2D(shadeMap,(p+vec2(128.,424.))/vec2(256.,512.)).r;
      // Broken light on the fields and a directional shadow behind the hull.
      // Reuse the terrain noise and the live hull transform on mobile.
      float sunPatch=smoothstep(.23,.76,tnoise(p*.022+grain*.024));
      vec2 offset=mat2(hull.z,-hull.w,hull.w,hull.z)*(p-hull.xy-vec2(.95,-.85));
      float hullShade=1.-smoothstep(-.28,.46,max(abs(offset.x)-1.53,abs(offset.y)-2.6));
      vec3 daylight=mix(vec3(.53,.61,.71),vec3(1.08,1.02,.96),sunPatch);
      diffuseColor.rgb*=base*(.94+fine*.12)*shade*daylight*(1.0-max(.79*contact,.53*hullShade));
    `,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      `
      #include <roughnessmap_fragment>
      float grassRough=0.95;
      float earthRough=mix(0.88,0.38,rutMask);
      float stoneLuma=dot(stones,vec3(0.333));
      float cobbleRough=mix(0.92,0.66,smoothstep(0.32,0.62,stoneLuma))*mix(0.88,1.04,broad);
      roughnessFactor=clamp(mix(mix(grassRough,earthRough,road),cobbleRough,cobble),0.28,1.0);
    `,
    );
    // Per-fragment relief follows the same world-space cobbles as the albedo.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      `
      #include <normal_fragment_maps>
      float relief=dot(stones,vec3(.333))*.07*cobble + fine*.004;
      vec3 sx=dFdx(vViewPosition), sy=dFdy(vViewPosition);
      vec3 r1=cross(sy,normal), r2=cross(normal,sx);
      float det=dot(sx,r1);
      normal=normalize(abs(det)*normal-sign(det)*(dFdx(relief)*r1+dFdy(relief)*r2));
    `,
    );
  };
  ground.customProgramCacheKey = () => 'breakout-terrain-v5';
  for (const [zMin, zMax, zSegs] of GROUND_BANDS) {
    const geometry = a.geo(
      new T.PlaneGeometry(1200, zMax - zMin, touch ? 120 : 200, zSegs),
    );
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(0, 0, (zMin + zMax) / 2);
    const position = geometry.attributes.position;
    const normal = geometry.attributes.normal;
    const uv = geometry.attributes.uv;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i),
        z = position.getZ(i);
      position.setY(i, terrainHeight(x, z));
      uv.setXY(i, (x + 600) / 1200, (450 - z) / 1200);
      const dhdx = terrainHeight(x + 0.5, z) - terrainHeight(x - 0.5, z);
      const dhdz = terrainHeight(x, z + 0.5) - terrainHeight(x, z - 0.5);
      const invLen = 1 / Math.hypot(dhdx, 1, dhdz);
      normal.setXYZ(i, -dhdx * invLen, invLen, -dhdz * invLen);
    }
    position.needsUpdate = true;
    normal.needsUpdate = true;
    uv.needsUpdate = true;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const mesh = new T.Mesh(geometry, ground);
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  // Small silhouettes at verge level make the ground read in depth, including on mobile.
  const blades = new T.BufferGeometry();
  const vertices: number[] = [];
  for (let i = 0; i < 9; i++) {
    const angle = i * 2.399,
      x = Math.cos(angle) * 0.23,
      z = Math.sin(angle) * 0.23;
    const h = 0.16 + random(i + 4) * 0.23,
      lean = 0.04 + random(i) * 0.08;
    // A bent ribbon tapers through a knee into a fine tip.
    vertices.push(
      x - 0.014,
      0,
      z,
      x + 0.014,
      0,
      z,
      x + lean + 0.008,
      h * 0.6,
      z + 0.025,
      x - 0.014,
      0,
      z,
      x + lean + 0.008,
      h * 0.6,
      z + 0.025,
      x + lean - 0.008,
      h * 0.6,
      z + 0.025,
      x + lean - 0.008,
      h * 0.6,
      z + 0.025,
      x + lean + 0.008,
      h * 0.6,
      z + 0.025,
      x + lean * 1.8,
      h,
      z + 0.07,
    );
  }
  blades.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  blades.computeVertexNormals();
  a.geo(blades);
  const grassMat = a.mat('#bfc3a1', 1);
  grassMat.side = T.DoubleSide;
  const count = touch ? 3200 : 6400;
  const grassBuckets: Array<{ matrix: T.Matrix4; color: T.Color }[]> =
    Array.from({ length: 6 }, () => []);
  const rocks = new T.InstancedMesh(
    a.geo(new T.IcosahedronGeometry(1, 0)),
    a.stone,
    380,
  );
  const transform = new T.Object3D(),
    color = new T.Color();
  let n = 0,
    r = 0;
  for (let i = 0; i < 36000 && n < count; i++) {
    const x = -101 + random(i * 3) * 192,
      z = 26 - random(i * 3 + 1) * 398;
    const distance = roadDistance(x, z);
    if (distance < 0.3 || Math.abs(z + 322) < 17) continue;
    if (
      cover.some(
        (c) =>
          c.kind === 'house' &&
          Math.abs(x - c.x) < c.w / 2 + 0.4 &&
          Math.abs(z - c.z) < c.d / 2 + 0.4,
      )
    )
      continue;
    if (distance > 5 && random(i + 76) > 0.4) continue;
    transform.position.set(x, terrainHeight(x, z), z);
    transform.rotation.set(0, random(i + 6) * 6.28, 0);
    transform.scale.setScalar(0.65 + random(i + 11) * 0.8);
    transform.updateMatrix();
    color.setHSL(
      0.19 + random(i + 2) * 0.05,
      0.22 + random(i + 3) * 0.16,
      0.21 + random(i + 4) * 0.13,
    );
    const band = Math.max(0, Math.min(5, Math.floor((z + 372) / 67)));
    grassBuckets[band].push({
      matrix: transform.matrix.clone(),
      color: color.clone(),
    });
    n++;
    if (r < 380 && distance < 4.5 && i % 3 === 0) {
      transform.position.y += 0.035;
      transform.rotation.set(i, 0.3 * i, 0.7 * i);
      transform.scale.set(
        0.07 + random(i) * 0.19,
        0.045 + random(i + 7) * 0.06,
        0.09 + random(i + 8) * 0.2,
      );
      transform.updateMatrix();
      rocks.setMatrixAt(r++, transform.matrix);
    }
  }
  for (const entries of grassBuckets) {
    if (entries.length === 0) continue;
    const bandGrass = new T.InstancedMesh(blades, grassMat, entries.length);
    for (let j = 0; j < entries.length; j++) {
      bandGrass.setMatrixAt(j, entries[j].matrix);
      bandGrass.setColorAt(j, entries[j].color);
    }
    bandGrass.instanceMatrix.needsUpdate = true;
    if (bandGrass.instanceColor) bandGrass.instanceColor.needsUpdate = true;
    bandGrass.receiveShadow = true;
    bandGrass.computeBoundingBox();
    bandGrass.computeBoundingSphere();
    scene.add(bandGrass);
  }
  rocks.count = r;
  rocks.receiveShadow = true;
  rocks.computeBoundingBox();
  rocks.computeBoundingSphere();
  scene.add(rocks);

  // Shallow irregular puddles and damp margins lie in orchard wheel ruts.
  const wet = a.mat('#454c42', 0.17);
  wet.metalness = 0.12;
  wet.polygonOffset = true;
  wet.polygonOffsetFactor = -2;
  wet.polygonOffsetUnits = -2;
  const puddles = new T.Group();
  for (let i = 0; i < 20; i++) {
    const shape = new T.Shape();
    for (let j = 0; j <= 24; j++) {
      const angle = (j / 24) * Math.PI * 2,
        radius = 0.7 + random(i * 91 + (j % 24)) * 0.3;
      const x = Math.cos(angle) * radius,
        y = Math.sin(angle) * radius;
      if (j === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    }
    const g = a.geo(new T.ShapeGeometry(shape));
    g.rotateX(-Math.PI / 2);
    const m = new T.Mesh(g, wet);
    m.position.set(-44 + (i % 2 ? 1.6 : -1.6), 0.012, -27 - i * 12.4);
    m.scale.set(0.45 + random(i + 1) * 0.4, 1, 1.1 + random(i + 2) * 1.5);
    puddles.add(m);
  }
  consolidateTank(puddles, a);
  puddles.children.forEach((m) => {
    (m as T.Mesh).castShadow = false;
  });
  scene.add(puddles);
  return { ground, hull };
}
