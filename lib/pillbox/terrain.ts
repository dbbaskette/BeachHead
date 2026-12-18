import { COASTAL_SUN } from '../naval/daylight';
import * as THREE from 'three';
import { FOXHOLES, foxholeDepth } from './foxholes';

export const CRATERS: Array<[number, number, number]> = [
  [-8, -21, 4.1],
  [6, -36, 3.75],
  [-55, -32, 4.8],
  [-27, -40, 3.4],
  [10, -31, 3.1],
  [28, -39, 4.6],
  [53, -52, 3.7],
  [-47, -63, 3.2],
  [-9, -65, 4.1],
  [48, -76, 4.9],
  [-57, -92, 3.8],
  [-28, -101, 4.3],
  [10, -95, 3.6],
  [29, -111, 3.5],
  [55, -119, 4.6],
  [-9, -128, 3.2],
];
export function beachHeight(x: number, z: number): number {
  let height = -Math.max(0, -z - 119) * 0.035;
  height +=
    Math.max(0, Math.min(1, (Math.abs(x) - 45) / 20)) *
    (1.1 + Math.sin(x * 0.12 + z * 0.065) * 0.55 + Math.sin(z * 0.14) * 0.25);
  for (const [cx, cz, r] of CRATERS) {
    const dx = x - cx,
      dz = (z - cz) * 1.22,
      angle = Math.atan2(dz, dx);
    const distance =
      Math.hypot(dx, dz) / (r * (1 + 0.09 * Math.sin(angle * 5 + cx)));
    if (distance < 1.4)
      height +=
        -0.42 * Math.exp(-distance * distance * 3.5) +
        0.17 * Math.exp(-Math.pow((distance - 0.92) / 0.19, 2));
  }
  // A shallow, collapsed communication trench below the left gun port.
  if (x < 0 && x > -25 && z > -38 && z < -16) {
    const d = (z + 26 + x * 0.3 + Math.sin(x * 0.64) * 0.5) / 1.4;
    height -= 0.82 * Math.exp(-d * d - ((x + 13) / 8) ** 4);
  }
  return height + terrainRelief(x, z) + foxholeDepth(x, z);
}

const RELIEF_DUNES = [
  [-30, -91, 15, 7, 2.5],
  [29, -78, 14, 8, 2.8],
  [-24, -48, 13, 7, 1.6],
  [33, -35, 11, 8, 1.1],
] as const;

/** Long low dunes and drainage channels leave readable gaps through the beach. */
export function terrainRelief(x: number, z: number) {
  let h = 0;
  for (let i = 0; i < RELIEF_DUNES.length; i++) {
    const [cx, cz, w, d, high] = RELIEF_DUNES[i];
    h +=
      high * Math.exp(-Math.pow((x - cx) / w, 2) - Math.pow((z - cz) / d, 2));
  }
  h -=
    0.65 *
    Math.exp(-Math.pow((x - 2 - Math.sin(z * 0.045) * 3) / 4.5, 2)) *
    Math.exp(-Math.pow((z + 72) / 42, 2));
  // Keep foxhole lips readable and their depth consistent relative to nearby terrain.
  for (const hole of FOXHOLES)
    h *=
      1 -
      0.9 *
        Math.exp(
          -Math.pow((x - hole.x) / 5, 2) - Math.pow((z - hole.z) / 4, 2),
        );
  return h * Math.max(0, Math.min(1, (-z - 12) / 14));
}

export const GUN_Y = 4.275,
  GUN_Z = 3;
export function terrainBlocksShot(x: number, z: number, height = 1.7) {
  const target = beachHeight(x, z) + height;
  for (let t = 0.08; t < 0.96; t += 0.04) {
    const px = x * t,
      pz = GUN_Z + (z - GUN_Z) * t;
    if (beachHeight(px, pz) > GUN_Y + (target - GUN_Y) * t + 0.12) return true;
  }
  return false;
}
export function createBeachGeometry() {
  const geometry = new THREE.PlaneGeometry(240, 190, 240, 190);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, 0, -77);
  const p = geometry.getAttribute('position');
  for (let i = 0; i < p.count; i++)
    p.setY(i, beachHeight(p.getX(i), p.getZ(i)));
  // Bake the churned sand and blast scars into a single attribute.
  const colors = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      z = p.getZ(i);
    let soot = 0;
    for (const [cx, cz, r] of CRATERS) {
      const d2 = ((x - cx) ** 2 + ((z - cz) * 1.22) ** 2) / (r * r);
      if (d2 < 3) soot = Math.max(soot, Math.exp(-d2 * 1.7));
    }
    const trench = Math.exp(
      -((z + 26 + x * 0.3 + Math.sin(x * 0.64) * 0.5) ** 2) / 3 -
        ((x + 13) / 8) ** 4,
    );
    const exposed = Math.max(soot, trench);
    colors.set(
      [1 - 0.54 * exposed, 1 - 0.66 * exposed, 1 - 0.71 * exposed],
      3 * i,
    );
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Layer large-scale colour variation over the existing scanned PBR sand textures. */
export function naturalSand(
  material: THREE.MeshStandardMaterial,
  tracks = new THREE.Vector2(-132, -132),
) {
  material.vertexColors = true;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tracks = { value: tracks };
    shader.uniforms.foxholes = {
      value: FOXHOLES.map((h) => new THREE.Vector3(h.x, h.z, h.radius)),
    };
    shader.vertexShader =
      'varying vec3 vBeachPosition;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvBeachPosition = (modelMatrix * vec4(position,1.)).xyz;',
    );
    shader.fragmentShader =
      `varying vec3 vBeachPosition;
      uniform vec3 foxholes[5];
      uniform vec2 tracks;
      float beachHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float beachNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(beachHash(i),beachHash(i+vec2(1,0)),f.x),mix(beachHash(i+vec2(0,1)),beachHash(i+1.),f.x),f.y);}
    ` + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      float broad = beachNoise(vBeachPosition.xz*.065)*.65 + beachNoise(vBeachPosition.xz*.19)*.35;
      float wet = smoothstep(112.,138.,-vBeachPosition.z + sin(vBeachPosition.x*.085)*2.);
      diffuseColor.rgb *= mix(vec3(.88,.85,.77),vec3(1.1,1.07,.99),broad);
      float damp = smoothstep(88.,118.,-vBeachPosition.z + beachNoise(vBeachPosition.xz*.05)*14.);
      diffuseColor.rgb *= mix(1.,.8,damp);
      diffuseColor.rgb *= mix(1.,.5,wet);
      float spoilGrain=.7+.3*beachNoise(vBeachPosition.xz*1.7);
      for(int i=0;i<5;i++){
        float holeDistance=length((vBeachPosition.xz-foxholes[i].xy)*vec2(1.,1.12))/foxholes[i].z;
        float dugout=1.-smoothstep(.65,1.22,holeDistance);
        float spoil=(1.-smoothstep(1.15,1.75,holeDistance))*spoilGrain;
        diffuseColor.rgb*=mix(vec3(1.),vec3(.62,.52,.4),spoil);
        diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.38,.31,.23),dugout);
      }
      // Parallel ruts follow the same dogleg as the reinforcement vehicles.
      float routeZ=vBeachPosition.z;
      float front=vBeachPosition.x<0.?tracks.x:tracks.y;
      if(routeZ<front && routeZ>-132.){
        float lane=10.+8.*(1.-smoothstep(-132.,-128.,routeZ))
          +8.*(smoothstep(-80.,-78.,routeZ)-smoothstep(-63.,-59.,routeZ));
        float rut=abs(abs(abs(vBeachPosition.x)-lane)-1.04);
        float tread=.78+.22*sin(routeZ*17.);
        diffuseColor.rgb*=1.-.5*(1.-smoothstep(.13,.33,rut))*spoilGrain*tread;
      }
      float ripplePhase=vBeachPosition.x*5.8+vBeachPosition.z*2.1+beachNoise(vBeachPosition.xz*.22)*6.;
      float rippleFade=1.-smoothstep(25.,100.,distance(cameraPosition,vBeachPosition));
      diffuseColor.rgb *= 1.+sin(ripplePhase)*.045*rippleFade*(1.-wet);

    `,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .22, smoothstep(110.,134.,-vBeachPosition.z + sin(vBeachPosition.x*.085)*2.));',
    );
  };
  material.customProgramCacheKey = () => 'natural-beach-foxholes-v5';
}

export class CoastalWater {
  private geometry = new THREE.PlaneGeometry(2400, 2400, 96, 96);
  private material: THREE.ShaderMaterial;
  readonly mesh: THREE.Mesh;
  constructor(scene: THREE.Scene) {
    // Keep more wave samples near the surf. The distant horizon needs few rows.
    const pos = this.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const t = (pos.getY(i) + 1200) / 2400;
      pos.setY(i, 2400 * (0.3 * t + 0.7 * t * t) - 1200);
    }
    this.material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          time: { value: 0 },
          sunDirection: { value: null },
          skyHorizon: { value: new THREE.Color(0.48, 0.58, 0.6) },
          skyZenith: { value: new THREE.Color(0.14, 0.28, 0.44) },
          sunTint: { value: new THREE.Color(1, 0.88, 0.68) },
          sunGlow: { value: 0.22 },
        },
      ]),
      transparent: true,
      depthWrite: false,
      fog: true,
      vertexShader: `uniform float time;
        varying vec3 vWorld;
        #include <common>
        #include <fog_pars_vertex>
        void main(){
          vec4 w=modelMatrix*vec4(position,1.);
          float offshore=smoothstep(134.,190.,-w.z);
          // Gravity-wave dispersion: omega squared = g*k, k = 2*pi / wavelength.
          float h=.36*sin(dot(w.xz,vec2(.022,.084))-sqrt(9.81*.087)*time);
          h+=.17*sin(dot(w.xz,vec2(-.115,.138))-sqrt(9.81*.18)*time);
          w.y=.04+offshore*h;
          vWorld=w.xyz;
          vec4 mvPosition=viewMatrix*w;
          gl_Position=projectionMatrix*mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `uniform float time;
        uniform vec3 sunDirection;
        uniform vec3 skyHorizon;
        uniform vec3 skyZenith;
        uniform vec3 sunTint;
        uniform float sunGlow;
        varying vec3 vWorld;
        #include <common>
        #include <fog_pars_fragment>
        float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
        void main(){
          float shore=132.+sin(vWorld.x*.06)*1.8+sin(vWorld.x*.19)*.5;
          float depth=-vWorld.z-shore;
          float surge=sin(time*.7+vWorld.x*.025)*1.7;
          if(depth+surge<0.)discard;
          float n=noise(vWorld.xz*.25+vec2(time*.12,-time*.18));
          float phase=depth*.46+time*1.35+sin(vWorld.x*.075)*2.1+noise(vWorld.xz*.04)*3.;
          float breaker=pow(max(0.,sin(phase)),14.)*(1.-smoothstep(8.,65.,depth));
          float wash=(1.-smoothstep(0.,2.4,depth+surge))*.8;
          float foam=clamp((breaker*.9+wash)*smoothstep(.15,.7,n),0.,1.);
          float swellA=dot(vWorld.xz,vec2(.022,.084))-sqrt(9.81*.087)*time;
          float swellB=dot(vWorld.xz,vec2(-.115,.138))-sqrt(9.81*.18)*time;
          vec2 slope=.36*vec2(.022,.084)*cos(swellA)+.17*vec2(-.115,.138)*cos(swellB);
          float detailFade=(1.-smoothstep(20.,240.,distance(cameraPosition,vWorld)))*(1.-smoothstep(.35,1.2,length(fwidth(vWorld.xz))));
          // Short wind ripples fade with distance to avoid sparkling aliasing.
          slope+=detailFade*(vec2(.052,.068)*cos(dot(vWorld.xz,vec2(1.3,1.7))-time*4.6)
            +vec2(-.035,.05)*cos(dot(vWorld.xz,vec2(-2.1,3.))-time*6.));
          vec3 normal=normalize(vec3(-slope.x,1.,-slope.y));
          vec3 eye=normalize(cameraPosition-vWorld);
          float fresnel=.0204+.9796*pow(clamp(1.-dot(eye,normal),0.,1.),5.);
          // Wavelength-dependent absorption gives shallow water its green tint.
          vec3 transmission=exp(-vec3(.19,.065,.035)*max(0.,depth)*.12);
          vec3 water=mix(vec3(.012,.075,.10),vec3(.23,.34,.26),transmission);
          vec3 refl=reflect(-eye,normal);
          float elev=clamp(refl.y,0.,1.);
          vec3 reflectedSky=mix(skyHorizon,skyZenith,pow(elev,.55))
            +sunTint*pow(max(dot(normalize(refl),sunDirection),0.),8.)*sunGlow;
          water=mix(water,reflectedSky,fresnel*.78);
          water *= .87+.16*n+.10*sin(phase);
          vec3 halfVector=normalize(eye+sunDirection);
          float glint=pow(max(dot(normal,halfVector),0.),240.)*3.;
          water+=sunTint*glint;
          water=mix(water,vec3(.8,.85,.78),foam*.85);
          gl_FragColor=vec4(water,smoothstep(0.,1.5,depth+surge));
          #include <fog_fragment>
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.material.uniforms.sunDirection.value = COASTAL_SUN.clone();
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.z = -1320;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    this.mesh.name = 'animated-coastal-surf';
    scene.add(this.mesh);
  }
  update(time: number) {
    this.material.uniforms.time.value = time;
  }
  /** Match reflections and glitter to the stage's own sky and sun. */
  setLighting(
    sun: THREE.Vector3,
    horizon: THREE.ColorRepresentation,
    zenith: THREE.ColorRepresentation,
    tint: THREE.ColorRepresentation,
    glow: number,
  ) {
    const u = this.material.uniforms;
    u.sunDirection.value.copy(sun);
    u.skyHorizon.value.set(horizon);
    u.skyZenith.value.set(zenith);
    u.sunTint.value.set(tint);
    u.sunGlow.value = glow;
  }
  dispose() {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
