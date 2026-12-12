import * as THREE from 'three';

/**
 * A low sun over the sea, well to the left of the embrasure and just out of view. It rakes the
 * beach with long shadows, rims the advancing infantry and lays a glitter path
 * on the surf. Direct light, sky and water all share this direction.
 */
export const BEACH_SUN = new THREE.Vector3(-0.86, 0.27, -0.43).normalize();

/** Linear-space sky tones, shared with the fog and the water's reflections. */
export const SKY_HORIZON = new THREE.Color(0.86, 0.66, 0.44);
export const SKY_ZENITH = new THREE.Color(0.16, 0.34, 0.6);
export const SUN_TINT = new THREE.Color(1, 0.8, 0.56);
export const BEACH_HAZE = SKY_HORIZON;
export const SEA_REFLECTION = new THREE.Color(0.24, 0.34, 0.38);

/**
 * Hazy early-morning sky dome. It is a closed-form gradient rather than the
 * analytic atmosphere model: every value is bounded, so nothing here can
 * overflow the half-float bloom buffer, and the side away from the sun stays
 * bright enough to silhouette the landing craft.
 */
export function makeBattleSky() {
  const geometry = new THREE.SphereGeometry(1, 48, 24);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      sunDirection: { value: BEACH_SUN.clone() },
      horizonColor: { value: SKY_HORIZON.clone() },
      zenithColor: { value: SKY_ZENITH.clone() },
      midColor: { value: new THREE.Color(0.52, 0.63, 0.74) },
      sunTint: { value: SUN_TINT.clone() },
      time: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDirection;
      void main() {
        vDirection = position;
        vec4 world = modelMatrix * vec4( position, 1.0 );
        gl_Position = projectionMatrix * viewMatrix * world;
        gl_Position.z = gl_Position.w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 sunDirection;
      uniform vec3 horizonColor;
      uniform vec3 zenithColor;
      uniform vec3 midColor;
      uniform vec3 sunTint;
      uniform float time;
      varying vec3 vDirection;
      float skyHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
      float skyNoise( vec2 p ) {
        vec2 i = floor( p ), f = fract( p );
        f = f * f * ( 3.0 - 2.0 * f );
        return mix( mix( skyHash( i ), skyHash( i + vec2( 1.0, 0.0 ) ), f.x ),
          mix( skyHash( i + vec2( 0.0, 1.0 ) ), skyHash( i + vec2( 1.0 ) ), f.x ), f.y );
      }
      float skyFbm( vec2 p ) {
        float sum = 0.0, amp = 0.5;
        for ( int i = 0; i < 5; i++ ) { sum += amp * skyNoise( p ); p = p * 2.03 + 17.0; amp *= 0.5; }
        return sum;
      }
      void main() {
        vec3 dir = normalize( vDirection );
        float up = max( dir.y, 0.0 );
        float toSun = max( dot( dir, sunDirection ), 0.0 );
        vec3 flatSun = normalize( vec3( sunDirection.x, 0.0, sunDirection.z ) );
        float sunSide = max( dot( normalize( vec3( dir.x, 0.0001, dir.z ) ), flatSun ), 0.0 );

        // Thick warm haze on the horizon, clearing quickly to a cool morning blue:
        // the embrasure only shows the lowest fifteen degrees of sky.
        vec3 sky = mix( horizonColor, midColor, smoothstep( 0.0, 0.085, up ) );
        sky = mix( sky, zenithColor, smoothstep( 0.06, 0.4, up ) );
        // The whole horizon warms and brightens toward the sun.
        sky += sunTint * sunSide * sunSide * ( 1.0 - smoothstep( 0.0, 0.3, up ) ) * 0.34;
        sky += sunTint * ( pow( toSun, 5.0 ) * 0.4 + pow( toSun, 40.0 ) * 0.9 + pow( toSun, 700.0 ) * 2.2 );

        // Broken stratus, stretched along the coast and lit from the sun's side.
        vec2 plane = dir.xz / ( up + 0.2 );
        vec2 uv = plane * vec2( 0.42, 1.5 ) + vec2( time * 0.004, 0.0 );
        float body = skyFbm( uv * 1.2 );
        float cloud = smoothstep( 0.43, 0.7, body + skyFbm( uv * 4.6 + 9.0 ) * 0.14 );
        float lit = skyFbm( uv * 1.2 + sunDirection.xz * 0.2 );
        float shade = clamp( 0.5 + ( body - lit ) * 3.4, 0.0, 1.0 );
        vec3 cloudShadow = vec3( 0.36, 0.37, 0.43 );
        vec3 cloudLight = mix( vec3( 1.0, 0.93, 0.84 ), sunTint * 1.3, 0.3 + 0.55 * toSun );
        vec3 cloudColor = mix( cloudShadow, cloudLight, shade );
        sky = mix( sky, cloudColor, cloud * 0.8 * smoothstep( 0.012, 0.07, up ) );

        // Below the horizon the dome is plain haze, matching the fog.
        sky = mix( horizonColor, sky, smoothstep( -0.02, 0.012, dir.y ) );
        gl_FragColor = vec4( sky, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(geometry, material);
  sky.name = 'beach-assault-sky';
  sky.scale.setScalar(14000);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  sky.castShadow = sky.receiveShadow = false;
  return sky;
}

const _corner = new THREE.Vector3();

/** Fit an orthographic shadow frustum around a world-space box for a given sun. */
export function fitSunShadow(
  sun: THREE.DirectionalLight,
  direction: THREE.Vector3,
  box: THREE.Box3,
  distance = 170,
) {
  const target = box.getCenter(new THREE.Vector3());
  sun.position.copy(direction).multiplyScalar(distance).add(target);
  sun.target.position.copy(target);
  sun.updateMatrixWorld();
  sun.target.updateMatrixWorld();
  const view = new THREE.Matrix4()
    .lookAt(sun.position, target, new THREE.Vector3(0, 1, 0))
    .setPosition(sun.position)
    .invert();
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity,
    near = Infinity,
    far = -Infinity;
  for (let i = 0; i < 8; i++) {
    _corner
      .set(
        i & 1 ? box.max.x : box.min.x,
        i & 2 ? box.max.y : box.min.y,
        i & 4 ? box.max.z : box.min.z,
      )
      .applyMatrix4(view);
    minX = Math.min(minX, _corner.x);
    maxX = Math.max(maxX, _corner.x);
    minY = Math.min(minY, _corner.y);
    maxY = Math.max(maxY, _corner.y);
    near = Math.min(near, -_corner.z);
    far = Math.max(far, -_corner.z);
  }
  const camera = sun.shadow.camera;
  camera.left = minX;
  camera.right = maxX;
  camera.bottom = minY;
  camera.top = maxY;
  camera.near = Math.max(1, near - 12);
  camera.far = far + 12;
  camera.updateProjectionMatrix();
}
