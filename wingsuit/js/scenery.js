// Everything you see outside the suit: mountains, sky, forest, water, light gates, wind streaks.
// Tuned for Quest 3: a few dozen draw calls, no shadow maps (sun shadows are ray-marched once
// into the terrain), no post-processing.
import * as THREE from 'three';
import { World, ROWS, COLS, CHUNK_ROWS, ROW_STEP, S_MIN, WATER_Y, LEDGE_Y, rng } from './world.js';

const C = (hex) => new THREE.Color(hex);
export const SKIES = {
  dawn: { sun: [-0.62, 0.36, -0.55], sunCol: C(0xffc58a).multiplyScalar(3.3), zenith: C(0x2f5f9e), horizon: C(0xf2c3a0), fog: C(0xc9b3b4), amb: C(0x8fa9d6).multiplyScalar(1.15), density: 0.00011 },
  noon: { sun: [0.5, 0.74, -0.28], sunCol: C(0xfff3e0).multiplyScalar(3.4), zenith: C(0x1f63b8), horizon: C(0xc4def0), fog: C(0xb4cee4), amb: C(0x9fc0ea).multiplyScalar(0.95), density: 0.00009 },
  dusk: { sun: [0.66, 0.27, -0.66], sunCol: C(0xff8a4c).multiplyScalar(3.4), zenith: C(0x1d2352), horizon: C(0xf08a62), fog: C(0x8d6a86), amb: C(0x7f7fc4).multiplyScalar(1.15), density: 0.00013 },
};

// Uniforms shared by every outdoor shader, so changing the sky is one update.
export const U = {
  uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: C(0xffffff) }, uAmb: { value: C(0xffffff) },
  uZenith: { value: C(0) }, uHorizon: { value: C(0) }, uFog: { value: C(0) }, uDensity: { value: 0 },
  uTime: { value: 0 }, uNoise: { value: null }, uFlyer: { value: new THREE.Vector3(0, 1e5, 0) }, uFlyDir: { value: new THREE.Vector2(0, -1) },
};

const ATMOSPHERE = /* glsl */`
  uniform vec3 uSun, uSunCol, uAmb, uZenith, uHorizon, uFog; uniform float uDensity, uTime;
  // Distance haze that is thicker in the valleys and glows toward the sun.
  vec3 haze(vec3 col, vec3 p, vec3 eye) {
    vec3 d = p - eye; float dist = length(d);
    float thick = uDensity * (0.55 + 1.3 * exp(-max(0.0, min(p.y, eye.y) * 0.5 + p.y * 0.5) / 900.0));
    float f = 1.0 - exp(-dist * thick);
    float glow = pow(max(0.0, dot(d / dist, uSun)), 6.0);
    return mix(col, uFog + uSunCol * glow * 0.13, f);
  }`;
const OUTPUT = /* glsl */`
  #include <tonemapping_fragment>
  #include <colorspace_fragment>`;

// Tileable noise: RG = slope, B = height, A = fine speckle.
function noiseTexture(size = 256) {
  const grid = (n, seed) => { const r = rng(seed), g = Array.from({ length: n * n }, r); return (x, y) => {
    const X = (x / size) * n, Y = (y / size) * n, xi = Math.floor(X), yi = Math.floor(Y);
    let fx = X - xi, fy = Y - yi; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const at = (a, b) => g[(b % n) * n + (a % n)];
    return (at(xi, yi) * (1 - fx) + at(xi + 1, yi) * fx) * (1 - fy) + (at(xi, yi + 1) * (1 - fx) + at(xi + 1, yi + 1) * fx) * fy;
  }; };
  const oct = [4, 8, 16, 32, 64, 128].map((n, i) => grid(n, 7 + i)), fine = grid(128, 99);
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let a = 0.5, v = 0; for (const o of oct) { v += a * o(x, y); a *= 0.55; }
    h[y * size + x] = v;
  }
  const lo = h.reduce((a, b) => Math.min(a, b)), hi = h.reduce((a, b) => Math.max(a, b));
  const data = new Uint8Array(size * size * 4), w = size - 1;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, k = i * 4;
    data[k] = 128 + (h[y * size + ((x + 1) & w)] - h[y * size + ((x - 1) & w)]) * 1100;
    data[k + 1] = 128 + (h[((y + 1) & w) * size + x] - h[((y - 1) & w) * size + x]) * 1100;
    data[k + 2] = ((h[i] - lo) / (hi - lo)) * 255;
    data[k + 3] = fine(x, y) * 255;
  }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

const terrainMaterial = () => new THREE.ShaderMaterial({
  uniforms: U,
  vertexShader: /* glsl */`
    attribute float shade; varying vec3 vP, vN; varying float vShade;
    void main() { vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; vN = normal; vShade = shade; gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: /* glsl */`
    ${ATMOSPHERE}
    uniform sampler2D uNoise; uniform vec3 uFlyer; uniform vec2 uFlyDir;
    varying vec3 vP, vN; varying float vShade;
    void main() {
      vec3 N = normalize(vN);
      float dist = distance(vP, cameraPosition);
      vec4 big = texture2D(uNoise, vP.xz / 310.0);
      vec4 mid = texture2D(uNoise, vP.xz / 47.0);
      vec4 far = texture2D(uNoise, mat2(0.80, 0.60, -0.60, 0.80) * vP.xz / 163.0); // rotated, to hide tiling
      mid.b = mid.b * 0.45 + far.b * 0.55;
      vec4 fine = texture2D(uNoise, vP.xz / 6.5);
      // Cliffs are textured from the side, stretched into horizontal strata
      bool east = abs(N.x) > abs(N.z);
      vec2 side = east ? vP.zy : vP.xy;
      vec3 px = dFdx(vP), py = dFdy(vP); // explicit gradients, so there's no seam where the side switches
      vec2 gx = east ? px.zy : px.xy, gy = east ? py.zy : py.xy;
      vec4 wallA = textureGrad(uNoise, side / vec2(95.0, 38.0), gx / vec2(95.0, 38.0), gy / vec2(95.0, 38.0));
      vec4 wallB = textureGrad(uNoise, side / vec2(17.0, 9.0), gx / vec2(17.0, 9.0), gy / vec2(17.0, 9.0));
      float steep = smoothstep(0.80, 0.62, N.y + (mid.b - 0.5) * 0.22);

      vec2 bump = mix((mid.rg - 0.5) * 0.7 + (fine.rg - 0.5) * 0.7 * smoothstep(260.0, 20.0, dist), vec2(0.0), steep);
      vec3 T = east ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
      vec2 wb = ((wallA.rg - 0.5) * 2.2 + (wallB.rg - 0.5) * 2.0) * steep;
      N = normalize(N + vec3(-bump.x, 0.0, -bump.y) - T * wb.x - vec3(0.0, 1.0, 0.0) * wb.y);

      float strata = 0.5 + 0.5 * sin((vP.y + wallA.b * 26.0) * 0.42);
      vec3 rock = mix(vec3(0.125, 0.115, 0.115), vec3(0.34, 0.30, 0.265), wallA.b * 0.55 + wallB.b * 0.45);
      rock *= 0.72 + 0.42 * strata;
      float crack = min(abs(wallA.b - 0.5) * 9.0, abs(wallB.b - 0.47) * 7.0 + 0.25);
      rock *= 0.42 + 0.58 * smoothstep(0.0, 0.55, crack);
      rock *= 0.8 + 0.4 * textureGrad(uNoise, side / 3.1, gx / 3.1, gy / 3.1).b;
      rock = mix(rock, vec3(0.30, 0.19, 0.12), smoothstep(0.55, 0.85, big.b) * 0.45);
      vec3 grass = mix(vec3(0.052, 0.088, 0.026), vec3(0.155, 0.165, 0.055), mid.b * 0.65 + fine.b * 0.35);
      grass = mix(grass, vec3(0.20, 0.165, 0.085), smoothstep(900.0, 1900.0, vP.y + big.b * 500.0));
      grass = mix(grass, vec3(0.022, 0.040, 0.018), smoothstep(0.45, 0.7, big.b) * smoothstep(1500.0, 900.0, vP.y) * 0.7);
      vec3 scree = mix(vec3(0.17, 0.16, 0.15), vec3(0.33, 0.31, 0.29), fine.b);
      vec3 col = mix(grass, scree, smoothstep(0.52, 0.72, mid.b + smoothstep(1200.0, 2200.0, vP.y) * 0.25));
      col = mix(col, vec3(0.42, 0.39, 0.32), smoothstep(9.0, 2.0, vP.y));            // lake shore
      col = mix(col, rock, steep);
      float line = 1780.0 + (big.b - 0.5) * 700.0;
      float snow = smoothstep(line, line + 220.0, vP.y) * smoothstep(0.50, 0.70, vN.y + (mid.b - 0.5) * 0.25);
      col = mix(col, vec3(0.80, 0.84, 0.90) * (0.93 + fine.b * 0.1), snow);

      // Your own shadow, cast along the sun: the best cue for how low you are.
      vec3 toF = uFlyer - vP; float along = dot(toF, uSun);
      vec3 off = toF - uSun * along; float soft = 0.25 + along * 0.022;
      vec2 fwd = uFlyDir, rgt = vec2(-uFlyDir.y, uFlyDir.x);
      float body = length(vec2(dot(off.xz, rgt) / 0.95, dot(off.xz, fwd) / 1.05));
      float mine = along > 0.0 ? smoothstep(1.0 + soft, 1.0 - min(0.9, soft), body) / (1.0 + soft * 0.35) : 0.0;

      float sun = max(0.0, dot(N, uSun)) * vShade * (1.0 - 0.85 * mine);
      vec3 amb = uAmb * (0.42 + 0.58 * N.y) * mix(0.62, 1.0, vShade) + uSunCol * 0.035 * max(0.0, 0.6 - N.y * 0.5);
      col = col * (uSunCol * sun + amb);
      gl_FragColor = vec4(haze(col, vP, cameraPosition), 1.0);
      ${OUTPUT}
    }`,
});

const skyMaterial = () => new THREE.ShaderMaterial({
  uniforms: U, side: THREE.BackSide, depthWrite: false,
  vertexShader: /* glsl */`varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
  fragmentShader: /* glsl */`
    ${ATMOSPHERE}
    uniform sampler2D uNoise; varying vec3 vD;
    float ridge(float a, float seed) { return sin(a * 5.0 + seed) * 0.4 + sin(a * 11.0 + seed * 2.3) * 0.25 + abs(sin(a * 23.0 + seed * 1.7)) * 0.22 + abs(sin(a * 61.0 + seed)) * 0.09; }
    void main() {
      vec3 d = normalize(vD); float y = d.y;
      float s = max(0.0, dot(d, uSun));
      vec3 col = mix(uHorizon, uZenith, pow(clamp(y * 1.25, 0.0, 1.0), 0.55));
      // High cirrus, projected on a flat ceiling
      if (y > 0.02) {
        vec2 q = d.xz / (y + 0.12);
        float c = texture2D(uNoise, q * vec2(0.09, 0.22) + uTime * 0.0006).b * 0.65 + texture2D(uNoise, q * vec2(0.31, 0.62) - uTime * 0.001).b * 0.35;
        c = smoothstep(0.52, 0.86, c) * smoothstep(0.02, 0.3, y);
        col = mix(col, uHorizon * 0.55 + uSunCol * 0.22, c * 0.65);
      }
      col += uSunCol * (pow(s, 1400.0) * 14.0 + pow(s, 90.0) * 0.22 + pow(s, 9.0) * 0.10);
      // Far ranges fading into the haze
      float a = atan(d.x, -d.z);
      vec3 mist = uFog + uSunCol * pow(s, 6.0) * 0.13;
      col = mix(col, mix(mist, uZenith * 0.7, 0.28), smoothstep(0.0, 0.003, 0.035 + ridge(a, 1.0) * 0.05 - y));
      col = mix(col, mix(mist, uZenith * 0.7, 0.12), smoothstep(0.0, 0.003, 0.005 + ridge(a, 4.0) * 0.045 - y));
      col = mix(col, mist, smoothstep(0.0, -0.10, y));
      gl_FragColor = vec4(col, 1.0);
      ${OUTPUT}
    }`,
});

// Low-poly conifer: three stacked cones, 1 m tall, scaled per instance.
function treeGeometry() {
  const pos = [], idx = [], SIDES = 6;
  for (const [y0, y1, r] of [[0.06, 0.52, 0.2], [0.3, 0.77, 0.15], [0.56, 1, 0.095]]) {
    const b = pos.length / 3;
    for (let i = 0; i < SIDES; i++) { const a = (i / SIDES) * Math.PI * 2; pos.push(Math.cos(a) * r, y0, Math.sin(a) * r); }
    pos.push(0, y1, 0);
    for (let i = 0; i < SIDES; i++) idx.push(b + SIDES, b + ((i + 1) % SIDES), b + i);
  }
  return { position: new THREE.Float32BufferAttribute(pos, 3), index: idx };
}

const TREE_FAR = 1500;
const treeMaterial = () => new THREE.ShaderMaterial({
  uniforms: U,
  vertexShader: /* glsl */`
    ${ATMOSPHERE}
    attribute vec4 inst; attribute float tint, lit; varying vec3 vCol, vP;
    void main() {
      float dist = distance(inst.xyz, cameraPosition);
      float grow = smoothstep(${TREE_FAR.toFixed(1)}, ${(TREE_FAR * 0.8).toFixed(1)}, dist);
      vec3 p = position * inst.w * grow;
      float a = tint * 40.0; p.xz = mat2(cos(a), -sin(a), sin(a), cos(a)) * p.xz;
      vec3 w = inst.xyz + p;
      vec3 n = normalize(vec3(p.x, 0.12 * inst.w, p.z) + 1e-4);
      vec3 base = mix(vec3(0.018, 0.042, 0.022), vec3(0.055, 0.080, 0.028), tint);
      float tip = position.y;
      vCol = base * (uSunCol * lit * (0.25 + 0.75 * max(0.0, dot(n, uSun))) * (0.35 + 0.75 * tip) + uAmb * (0.35 + 0.65 * tip));
      vP = w;
      gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
    }`,
  fragmentShader: /* glsl */`${ATMOSPHERE} varying vec3 vCol, vP; void main() { gl_FragColor = vec4(haze(vCol, vP, cameraPosition), 1.0); ${OUTPUT} }`,
});

const waterMaterial = () => new THREE.ShaderMaterial({
  uniforms: U,
  vertexShader: /* glsl */`varying vec3 vP; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: /* glsl */`
    ${ATMOSPHERE} uniform sampler2D uNoise; varying vec3 vP;
    void main() {
      vec3 V = normalize(cameraPosition - vP);
      vec2 r = texture2D(uNoise, vP.xz / 60.0 + uTime * 0.012).rg + texture2D(uNoise, vP.zx / 23.0 - uTime * 0.02).rg - 1.0;
      vec3 N = normalize(vec3(r.x * 0.16, 1.0, r.y * 0.16));
      float f = 0.03 + 0.97 * pow(1.0 - max(0.0, dot(N, V)), 5.0);
      vec3 R = reflect(-V, N);
      vec3 sky = mix(uHorizon, uZenith, pow(clamp(R.y, 0.0, 1.0), 0.6));
      vec3 col = mix(vec3(0.008, 0.045, 0.058) * uAmb * 2.0, sky, f) + uSunCol * pow(max(0.0, dot(R, uSun)), 260.0) * 3.0;
      gl_FragColor = vec4(haze(col, vP, cameraPosition), 1.0);
      ${OUTPUT}
    }`,
});

const GATE_R = 15;
const gateMaterial = () => new THREE.ShaderMaterial({
  uniforms: { ...U, uState: { value: 0 } }, transparent: true, depthWrite: false,
  vertexShader: /* glsl */`varying vec3 vL, vP; void main() { vL = position; vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: /* glsl */`
    uniform float uState, uTime; varying vec3 vL, vP;
    void main() {
      float t = clamp(vL.y / ${GATE_R.toFixed(1)} * 0.5 + 0.5, 0.0, 1.0);
      vec3 c = t > 0.5 ? mix(vec3(0.06, 0.66, 0.80), vec3(0.27, 0.87, 0.37), t * 2.0 - 1.0) : mix(vec3(0.024, 0.34, 1.0), vec3(0.06, 0.66, 0.80), t * 2.0);
      float pulse = 0.75 + 0.25 * sin(uTime * 5.0 + atan(vL.y, vL.x) * 3.0);
      float dist = distance(vP, cameraPosition);
      float a = mix(0.28, 1.0 * pulse, uState) * smoothstep(1700.0, 900.0, dist);
      gl_FragColor = vec4(c, a);
      #include <colorspace_fragment>
    }`,
});

// Ice dust rushing past: lines in a box that wraps around you, stretched by your speed.
function streaks(count = 340) {
  const r = rng(5), seed = new Float32Array(count * 6), end = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const p = [r(), r(), r()];
    seed.set(p, i * 6); seed.set(p, i * 6 + 3); end[i * 2 + 1] = 1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(seed, 3));
  g.setAttribute('end', new THREE.BufferAttribute(end, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: { ...U, uCam: { value: new THREE.Vector3() }, uVel: { value: new THREE.Vector3() }, uAlpha: { value: 0 } },
    transparent: true, depthWrite: false,
    vertexShader: /* glsl */`
      attribute float end; uniform vec3 uCam, uVel; uniform float uTime, uAlpha; varying float vA;
      void main() {
        const float B = 36.0;
        vec3 q = mod(position * B - uCam + vec3(sin(uTime + position.y * 40.0), 0.0, cos(uTime * 0.8 + position.x * 40.0)) * 0.3, B) - B * 0.5;
        float d = length(q);
        vA = uAlpha * smoothstep(1.2, 4.0, d) * smoothstep(B * 0.5, B * 0.28, d) * (1.0 - end * 0.9);
        gl_Position = projectionMatrix * viewMatrix * vec4(uCam + q + uVel * end * 0.022, 1.0);
      }`,
    fragmentShader: /* glsl */`varying float vA; void main() { gl_FragColor = vec4(vec3(1.0), vA); }`,
  });
  const l = new THREE.LineSegments(g, m);
  l.frustumCulled = false; l.renderOrder = 20;
  return l;
}

const pause = () => new Promise((r) => setTimeout(r));

export class Scenery {
  constructor(scene) { this.scene = scene; }

  async build(progress) {
    const { scene } = this;
    progress(0.05); await pause();
    this.world = new World();
    U.uNoise.value = noiseTexture();
    progress(0.4); await pause();
    await this.#terrain((f) => progress(0.4 + f * 0.25));

    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), skyMaterial());
    this.sky.frustumCulled = false; this.sky.renderOrder = 10; // after the ground, so hidden sky costs nothing
    scene.add(this.sky);

    const water = new THREE.Mesh(new THREE.PlaneGeometry(2600, 2400), waterMaterial());
    water.rotation.x = -Math.PI / 2; water.position.set(0, WATER_Y, -7500);
    scene.add(water);

    this.#forest(); this.#gates(); this.#ledge();
    this.streaks = streaks(); scene.add(this.streaks);

    // Standard lights, for the suit, ledge and parachute
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x6a655c, 2.6);
    this.sunLight = new THREE.DirectionalLight(0xffffff, 1);
    scene.add(this.hemi, this.sunLight, this.sunLight.target);
  }

  async #terrain(progress) {
    const { world: w } = this, n = ROWS * COLS;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
    for (let i = 0; i < ROWS; i++) for (let j = 0; j < COLS; j++) {
      const k = (i * COLS + j) * 3;
      pos[k] = w.rowC[i] + w.colU[j]; pos[k + 1] = w.h[i * COLS + j]; pos[k + 2] = -(S_MIN + i * ROW_STEP);
    }
    const a = new THREE.Vector3(), b = new THREE.Vector3(), P = (i, j, o) => o.fromArray(pos, (i * COLS + j) * 3);
    const t = new THREE.Vector3();
    for (let i = 0; i < ROWS; i++) for (let j = 0; j < COLS; j++) {
      P(i, Math.min(COLS - 1, j + 1), a).sub(P(i, Math.max(0, j - 1), t));
      P(Math.min(ROWS - 1, i + 1), j, b).sub(P(Math.max(0, i - 1), j, t));
      a.cross(b).normalize().toArray(nor, (i * COLS + j) * 3);
    }
    this.positions = pos; this.normals = nor;
    const shade = this.shade = new THREE.BufferAttribute(new Float32Array(n).fill(1), 1);
    const position = new THREE.BufferAttribute(pos, 3), normal = new THREE.BufferAttribute(nor, 3);
    const mat = terrainMaterial();
    this.chunks = [];
    for (let r0 = 0; r0 < ROWS - 1; r0 += CHUNK_ROWS) {
      const make = (stride) => {
        const idx = [];
        for (let i = r0; i < Math.min(ROWS - 1, r0 + CHUNK_ROWS); i += stride) for (let j = 0; j < COLS - 1; j++) {
          const p = i * COLS + j, q = Math.min(ROWS - 1, i + stride) * COLS + j;
          idx.push(p, p + 1, q, p + 1, q + 1, q);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', position); g.setAttribute('normal', normal); g.setAttribute('shade', shade);
        g.setIndex(idx);
        // Bounds of this chunk only (the vertex buffer is shared by all of them)
        const box = new THREE.Box3();
        for (let i = r0; i <= Math.min(ROWS - 1, r0 + CHUNK_ROWS); i++) for (let j = 0; j < COLS; j++) box.expandByPoint(P(i, j, t));
        g.boundingBox = box; g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
        return g;
      };
      const near = make(1), far = make(4), mesh = new THREE.Mesh(near, mat);
      mesh.matrixAutoUpdate = false;
      this.scene.add(mesh);
      this.chunks.push({ mesh, near, far, z: -(S_MIN + (r0 + CHUNK_ROWS / 2) * ROW_STEP) });
      if (r0 % (CHUNK_ROWS * 4) === 0) { progress(r0 / ROWS); await pause(); }
    }
  }

  // Marches from every terrain vertex toward the sun. Runs once per sky.
  async #bakeShadows(sun, progress) {
    const { positions: p, shade, world } = this, arr = shade.array;
    for (let v = 0; v < arr.length; v++) {
      const x = p[v * 3], y = p[v * 3 + 1] + 2, z = p[v * 3 + 2];
      let light = 1, d = 14;
      for (let k = 0; k < 19 && light > 0; k++) {
        const ry = y + sun.y * d;
        if (ry > 4400) break;
        light = Math.min(light, 0.5 + ((ry - world.height(x + sun.x * d, z + sun.z * d)) / d) * 16);
        d *= 1.3;
      }
      arr[v] = Math.max(0, light);
      if (v % 30000 === 29999) { progress?.(v / arr.length); await pause(); }
    }
    shade.needsUpdate = true;
    for (const { geometry: { attributes: { inst, lit } } } of this.forest) { // trees share the ground's shadow
      for (let i = 0; i < lit.count; i++) lit.array[i] = arr[world.nearestVertex(inst.getX(i), inst.getZ(i))];
      lit.needsUpdate = true;
    }
  }

  async setSky(name, progress) {
    const s = SKIES[name] || SKIES.dawn;
    U.uSun.value.fromArray(s.sun).normalize();
    U.uSunCol.value.copy(s.sunCol); U.uAmb.value.copy(s.amb); U.uZenith.value.copy(s.zenith);
    U.uHorizon.value.copy(s.horizon); U.uFog.value.copy(s.fog); U.uDensity.value = s.density;
    this.hemi.color.copy(s.amb); this.sunLight.color.copy(s.sunCol).multiplyScalar(0.9);
    await this.#bakeShadows(U.uSun.value, progress);
  }

  #forest() {
    const base = treeGeometry(), mat = treeMaterial();
    this.forest = this.world.trees.filter((t) => t.length).map((list) => {
      const count = list.length / 5, inst = new Float32Array(count * 4), tint = new Float32Array(count), box = new THREE.Box3(), v = new THREE.Vector3();
      for (let i = 0; i < count; i++) {
        inst.set(list.subarray(i * 5, i * 5 + 4), i * 4); tint[i] = list[i * 5 + 4];
        box.expandByPoint(v.fromArray(inst, i * 4));
      }
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', base.position); g.setIndex(base.index);
      g.setAttribute('inst', new THREE.InstancedBufferAttribute(inst, 4));
      g.setAttribute('tint', new THREE.InstancedBufferAttribute(tint, 1));
      g.setAttribute('lit', new THREE.InstancedBufferAttribute(new Float32Array(count).fill(1), 1));
      g.instanceCount = count;
      box.expandByScalar(25);
      g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      const m = new THREE.Mesh(g, mat);
      this.scene.add(m);
      return m;
    });
  }

  #gates() {
    const torus = new THREE.TorusGeometry(GATE_R, 0.55, 6, 56);
    this.gates = this.world.gates.map((g) => {
      const m = new THREE.Mesh(torus, gateMaterial());
      m.position.set(g.x, g.y, g.z); m.rotation.y = -g.heading; m.renderOrder = 15;
      this.scene.add(m);
      return m;
    });
  }

  // The exit point: a small steel-and-timber platform over the drop.
  #ledge() {
    const g = this.ledge = new THREE.Group();
    const wood = new THREE.MeshLambertMaterial({ color: 0x7a5a3c }), steel = new THREE.MeshLambertMaterial({ color: 0x3b4148 });
    const box = (w, h, d, x, y, z, m) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); g.add(b); return b; };
    for (let i = 0; i < 12; i++) box(2.6, 0.05, 0.27, 0, -0.025, 2.3 - i * 0.3, wood);
    for (const x of [-1.2, 1.2]) { box(0.09, 0.14, 3.8, x, -0.12, 0.6, steel); const s = box(0.08, 0.08, 3, x, -0.95, 0.1, steel); s.rotation.x = 0.62; }
    g.position.set(0, LEDGE_Y, 0);
    this.scene.add(g);
  }

  showGates(on) { this.gatesOn = on; }

  update(dt, eye, vel, nextGate) {
    U.uTime.value += dt;
    this.sky.position.copy(eye);
    for (const c of this.chunks) {
      const g = Math.abs(c.z - eye.z) < 1100 ? c.near : c.far;
      if (c.mesh.geometry !== g) c.mesh.geometry = g;
    }
    for (const f of this.forest) f.visible = f.geometry.boundingSphere.distanceToPoint(eye) < TREE_FAR;
    this.gates.forEach((m, i) => {
      m.visible = this.gatesOn && i >= nextGate && i < nextGate + 6;
      const s = m.material.uniforms.uState; s.value += ((i === nextGate ? 1 : 0) - s.value) * Math.min(1, dt * 6);
    });
    const u = this.streaks.material.uniforms, speed = vel.length();
    u.uCam.value.copy(eye); u.uVel.value.copy(vel);
    u.uAlpha.value = THREE.MathUtils.smoothstep(speed, 14, 75) * 0.55;
    this.sunLight.target.position.copy(eye);
    this.sunLight.position.copy(eye).addScaledVector(U.uSun.value, 50);
  }
}
