// Things of a size everyone knows (houses, people, a train, balloons), things that move, and
// water. The makers of RUSH found that rocks and waterfalls alone never felt fast; familiar
// objects are what give the eye a scale to measure speed against.
import * as THREE from 'three';
import { ATMOSPHERE, OUTPUT } from './scenery.js';
import { RIVER_FROM, RIVER_TO, riverU, riverY, center, rng } from './world.js';

const M = (x = 0, y = 0, z = 0, ry = 0, sx = 1, sy = sx, sz = sx, rx = 0, rz = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (r0, r1, h, n = 8) => new THREE.CylinderGeometry(r1, r0, h, n);
const roofGeo = (w, h, d) => { // a gabled roof
  const s = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, h)]);
  return new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false }).translate(0, 0, -d / 2);
};

// Merge [geometry, colour, matrix?, glow?] parts into one flat-shaded mesh geometry.
export function model(parts) {
  const pos = [], nor = [], col = [], c = new THREE.Color();
  for (const [geo, colour, matrix, glow = 0] of parts) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (matrix) g.applyMatrix4(matrix);
    g.computeVertexNormals();
    c.set(colour);
    pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array);
    for (let i = 0; i < g.attributes.position.count; i++) col.push(c.r, c.g, c.b, glow);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('paint', new THREE.Float32BufferAttribute(col, 4));
  return out;
}

// One material for every built thing, sharing the mountain's sun and haze.
export const propMaterial = (U) => new THREE.ShaderMaterial({
  uniforms: U, side: THREE.DoubleSide,
  vertexShader: /* glsl */`
    attribute vec4 paint; varying vec4 vC; varying vec3 vN, vP;
    void main() {
      mat4 m = modelMatrix;
      #ifdef USE_INSTANCING
        m = m * instanceMatrix;
      #endif
      vec4 w = m * vec4(position, 1.0); vP = w.xyz; vN = mat3(m) * normal; vC = paint;
      #ifdef USE_INSTANCING_COLOR
        if (paint.r > 0.98 && paint.g > 0.98) vC.rgb = instanceColor;
      #endif
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
  fragmentShader: /* glsl */`
    ${ATMOSPHERE} varying vec4 vC; varying vec3 vN, vP;
    void main() {
      vec3 n = normalize(vN), v = normalize(vP - cameraPosition); if (dot(n, v) > 0.0) n = -n;
      float through = pow(max(0.0, dot(v, uSun)), 3.0) * 0.12;
      vec3 col = vC.rgb * (uSunCol * (max(0.0, dot(n, uSun)) + through) * 0.85 + uAmb * (0.5 + 0.5 * n.y));
      col += vC.rgb * vC.a * (2.6 - 2.0 * smoothstep(0.3, 0.7, uSun.y)); // lamps matter most at dusk
      gl_FragColor = vec4(haze(col, vP, cameraPosition), 1.0);
      ${OUTPUT}
    }`,
});

const PERSON = (jacket, wave = 2.4) => [
  [cyl(0.13, 0.11, 0.8, 6), 0x23262d, M(0, 0.4)], [cyl(0.2, 0.17, 0.65, 7), jacket, M(0, 1.1)], [new THREE.SphereGeometry(0.13, 8, 6), 0xc79a78, M(0, 1.6)],
  [cyl(0.05, 0.05, 0.62, 5), jacket, M(0.32, 1.62, 0, 0, 1, 1, 1, 0, -0.45)], [cyl(0.05, 0.05, 0.62, 5), jacket, M(-0.3, wave > 2 ? 1.6 : 1.1, 0, 0, 1, 1, 1, 0, wave > 2 ? 0.45 : -0.3)],
];

// A wingsuit pilot, seen from outside: used for the flyer who sets the pace.
export const PILOT = () => {
  const wing = (s) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([s * 0.15, 0.05, -0.45, s * 0.85, 0, -0.25, s * 0.2, 0, 0.45], 3)); return g; };
  const legs = new THREE.BufferGeometry(); legs.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.3, -0.38, 0, 1.15, 0.38, 0, 1.15], 3));
  return model([[cyl(0.17, 0.2, 0.75, 8), 0xff6a2b, M(0, 0, 0, 0, 1, 1, 0.75, Math.PI / 2)], [new THREE.SphereGeometry(0.15, 12, 8), 0xf4f4f4, M(0, 0.04, -0.58)],
    [cyl(0.09, 0.06, 0.95, 6), 0x20242c, M(-0.14, 0, 0.75, 0.16, 1, 1, 1, Math.PI / 2)], [cyl(0.09, 0.06, 0.95, 6), 0x20242c, M(0.14, 0, 0.75, -0.16, 1, 1, 1, Math.PI / 2)],
    [wing(-1), 0xff8a3c], [wing(1), 0xff8a3c], [legs, 0xffb14a]]);
};

export class Landmarks {
  constructor(scene, world, U) {
    this.scene = scene; this.world = world; this.U = U; this.time = 0;
    this.mat = propMaterial(U);
    this.#village(); this.#crossings(); this.#balloons(); this.#water(); this.#birds(); this.#clouds();
  }

  #add(geo, mat = this.mat) { const m = new THREE.Mesh(geo, mat); this.scene.add(m); return m; }
  #many(geo, places, colours) {
    const m = new THREE.InstancedMesh(geo, this.mat, places.length);
    places.forEach((p, i) => { m.setMatrixAt(i, p); if (colours) m.setColorAt(i, new THREE.Color(colours[i % colours.length])); });
    this.scene.add(m); m.computeBoundingSphere();
    return m;
  }

  #village() {
    const { cabins, houses, church, target, world } = { ...this.world, world: this.world };
    const windows = (w, d, y) => [[-1, -1], [-1, 1], [1, -1], [1, 1]].flatMap(([a, b]) => [[box(0.06, 0.9, 0.8), 0xffc268, M(a * w / 2, y, b * d / 4), 1], [box(0.8, 0.9, 0.06), 0xffc268, M(a * w / 4, y, b * d / 2), 1]]);
    // Chalet: white walls take the instance colour, timber top, wide eaves
    const chalet = model([[box(7, 3.2, 8.5), 0xffffff, M(0, 1.2)], [box(7.2, 2.3, 8.7), 0x5d3b22, M(0, 3.9)], [roofGeo(9.6, 3, 10.6), 0x4a3b36, M(0, 5)], [box(0.8, 2, 0.8), 0x77706a, M(1.8, 7.4, 2)], [box(8.4, 0.18, 1.4), 0x4a2e1a, M(0, 2.8, 4.9)], ...windows(7.05, 8.6, 1.5), ...windows(7.25, 8.8, 4)]);
    const lodge = model([[box(5.4, 2.8, 6.6), 0x6b452a, M(0, 1.1)], [roofGeo(7.4, 2.9, 8.2), 0x39322f, M(0, 2.5)], [box(0.8, 2.2, 0.8), 0x77706a, M(1.3, 4.7, 1.4)], ...windows(5.45, 6.7, 1.4)]);
    this.#many(chalet, houses.map((h) => M(h.x, h.y - 0.3, h.z, h.yaw, h.size)), [0xe9e2d4, 0xd8c3a0, 0xc98f6b, 0xf2efe8, 0xb9c4bd]);
    this.#many(lodge, cabins.map((h) => M(h.x, h.y - 0.3, h.z, h.yaw, h.size)));
    this.#add(model([[box(10, 9, 20), 0xeeeae0, M(0, 4, 8)], [roofGeo(12, 6, 21), 0x5a3a34, M(0, 8.4, 8)], [box(6, 22, 6), 0xeeeae0, M(0, 11, -4)], [new THREE.ConeGeometry(4.9, 13, 4), 0x3d5a52, M(0, 28.5, -4, Math.PI / 4)], [box(0.2, 2.6, 0.2), 0xd9b45a, M(0, 36, -4)], [box(1.5, 0.2, 0.2), 0xd9b45a, M(0, 36.3, -4)], [box(6.1, 2, 2), 0xffc268, M(0, 18, -4), 1]])).applyMatrix4(M(church.x, church.y - 0.4, church.z));

    // Landing target: cloth rings on the grass, with people waiting
    const ring = (a, b, c, y) => [new THREE.RingGeometry(a, b, 48), c, M(0, y, 0, 0, 1, 1, 1, -Math.PI / 2)];
    const t = this.#add(model([ring(0, 2, 0xff5a36, 0.42), ring(2, 6, 0xf4f4f4, 0.4), ring(6, 10, 0xff5a36, 0.38), ring(10, 14, 0xf4f4f4, 0.36)]));
    t.position.copy(target);
    const people = [], jackets = [0xe8452f, 0x2b7fe0, 0xf2b632, 0x35a06a, 0x8d4bc4], r = rng(8);
    for (let i = 0; i < 14; i++) { const a = r() * 3.2 - 0.2, d = 18 + r() * 9, x = target.x + Math.cos(a) * d, z = target.z - Math.sin(a) * d; people.push(M(x, world.height(x, z), z, Math.atan2(target.x - x, target.z - z))); }
    for (const i of [9, 11, 12, 14]) { const b = world.bridge[i]; people.push(M(b.x, b.y + 0.05, b.z + 0.2, 0)); }
    people.push(M(-1.9, 2799.85, 1.7, 0.7), M(2.1, 2799.85, 2.2, -0.5));
    this.people = this.#many(model(PERSON(0xffffff)), people, jackets);
    this.peopleAt = people;
  }

  #crossings() {
    const { bridge, cable, rail, balloons } = this.world, w = this.world;
    // Rope bridge: planks, posts and hand ropes
    const parts = [];
    for (let i = 0; i < bridge.length - 1; i++) {
      const a = bridge[i], b = bridge[i + 1], len = Math.hypot(b.x - a.x, b.y - a.y), tilt = Math.atan2(b.y - a.y, b.x - a.x), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      parts.push([box(len, 0.12, 1.5), i % 2 ? 0x7d5a3a : 0x6a4a2e, M(mx, my, a.z, 0, 1, 1, 1, 0, tilt)]);
      for (const s of [-0.75, 0.75]) { parts.push([box(len, 0.07, 0.07), 0xd8c9a4, M(mx, my + 1.15, a.z + s, 0, 1, 1, 1, 0, tilt)], [box(0.06, 1.2, 0.06), 0xd8c9a4, M(a.x, a.y + 0.6, a.z + s)]); }
      if (i % 2 === 0) parts.push([box(0.7, 0.55, 0.03), [0x2b9eff, 0xf4f4f4, 0xe8452f, 0x35a06a, 0xf2b632][(i / 2) % 5], M(mx, my + 1.5, a.z + 0.78)]); // prayer flags
    }
    this.#add(model(parts));

    // Cable car: two cables, gondolas gliding both ways
    const [a, b] = cable, len = Math.hypot(b.x - a.x, b.y - a.y), tilt = Math.atan2(b.y - a.y, b.x - a.x);
    this.#add(model([-3, 3].map((z) => [box(len, 0.12, 0.12), 0x22262c, M((a.x + b.x) / 2, (a.y + b.y) / 2, a.z + z, 0, 1, 1, 1, 0, tilt)])));
    this.gondolas = this.#many(model([[box(4.2, 2.4, 2.4), 0xd8372a, M(0, -4.6)], [box(4.25, 1, 2.1), 0x9fd0e8, M(0, -4.2), 0.15], [box(3.8, 1, 2.45), 0x9fd0e8, M(0, -4.2), 0.15], [box(4.4, 0.2, 2.6), 0xf4f4f4, M(0, -3.35)], [box(0.16, 3.3, 0.16), 0x22262c, M(0, -1.7)], [box(1.4, 0.3, 0.4), 0x22262c, M(0, 0)]]), Array.from({ length: 4 }, () => M(a.x, a.y, a.z)));
    this.gondolas.frustumCulled = false;

    // Stone viaduct, tunnel to tunnel, with a train that keeps coming
    const [l, r] = rail, span = r.x - l.x, stone = [];
    stone.push([box(span + 20, 1.6, 6), 0x9a9084, M((l.x + r.x) / 2, l.y - 0.8, l.z)], ...[-2.8, 2.8].map((z) => [box(span + 20, 0.9, 0.4), 0xaaa092, M((l.x + r.x) / 2, l.y + 0.4, l.z + z)]));
    const n = Math.floor(span / 26);
    for (let i = 0; i <= n; i++) {
      const x = l.x + (span * i) / n, y = w.height(x, l.z), h = l.y - y;
      if (h > 3) stone.push([box(4.4, h + 4, 4.6), 0x8d8478, M(x, y + h / 2 - 3, l.z)]);
      if (i < n) { const arch = new THREE.RingGeometry((span / n - 4) / 2, (span / n) / 2 + 2, 14, 1, 0, Math.PI); for (const z of [-2.4, 2.4]) stone.push([arch, 0x968c80, M(x + span / n / 2, l.y - 13, l.z + z)]); }
    }
    this.#add(model(stone));
    this.train = this.#many(model([[box(17, 3, 2.9), 0xffffff, M(0, 2.3)], [box(17.05, 0.9, 2.95), 0xffd890, M(0, 2.9), 0.8], [box(17, 0.4, 2.6), 0xd9dde0, M(0, 3.95)], [box(15, 0.7, 2.2), 0x22262c, M(0, 0.5)]]), Array.from({ length: 6 }, () => M(l.x, l.y, l.z)), [0xc8281e, 0xe04a34, 0xe04a34, 0xe04a34, 0xe04a34, 0xc8281e]);
    this.train.frustumCulled = false;
    void balloons;
  }

  #balloons() {
    const schemes = [[0xe8452f, 0xf6d04a], [0x2b9eff, 0x8ef0a4], [0xf4f4f4, 0xe8452f], [0x44d4e8, 0x2b4fd0], [0xf2b632, 0x8d4bc4]];
    this.balloons = this.world.balloons.map((p, i) => {
      const [c0, c1] = schemes[i % 5], parts = [], profile = Array.from({ length: 11 }, (_, k) => { const t = k / 10; return new THREE.Vector2(Math.max(0.9, 8.6 * Math.sin(Math.PI * Math.min(1, 0.09 + t * 0.91)) ** 0.8 * (t < 0.45 ? 0.35 + t * 1.45 : 1)) * (k === 10 ? 0.02 : 1), -9 + t * 19); });
      for (let g = 0; g < 12; g++) parts.push([new THREE.LatheGeometry(profile, 2, (g / 12) * Math.PI * 2, Math.PI / 6), g % 2 ? c0 : c1, null, 0.06]);
      parts.push([box(1.7, 1.2, 1.7), 0x7a5230, M(0, -14)], [box(0.4, 0.5, 0.4), 0xffb14a, M(0, -11.6), 1]);
      for (const x of [-0.8, 0.8]) for (const z of [-0.8, 0.8]) parts.push([box(0.05, 4.6, 0.05), 0x22262c, M(x, -11.4, z)]);
      for (const [x, j] of [[-0.4, 0x2b7fe0], [0.45, 0xe8452f]]) parts.push(...PERSON(j).map(([g, c, m]) => [g, c, M(x, -14.2).multiply(m)]));
      const m = this.#add(model(parts)); m.position.copy(p); m.userData.home = p;
      return m;
    });
  }

  // River, the big fall over the last cliff, and thin falls down the gorge walls: ribbons
  // draped on the terrain, turning to foam wherever they get steep.
  #water() {
    const ribbon = (pts, width, dir) => {
      const pos = [], uv = [], idx = []; let run = 0;
      pts.forEach((p, i) => {
        if (i) run += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y, p.z - pts[i - 1].z);
        for (const s of [-1, 1]) { pos.push(p.x + dir.x * width * s, p.y, p.z + dir.z * width * s); uv.push(s, run); }
        if (i) { const k = i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); }
      });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
      return g;
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.U, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      vertexShader: 'varying vec2 vUv; varying vec3 vP, vN; void main() { vUv = uv; vN = normal; vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */`
        ${ATMOSPHERE} uniform sampler2D uNoise; varying vec2 vUv; varying vec3 vP, vN;
        void main() {
          float fall = smoothstep(0.95, 0.55, abs(normalize(vN).y)), pace = mix(5.0, 26.0, fall);
          float a = texture2D(uNoise, vec2(vUv.x * 0.16, (vUv.y - uTime * pace) / mix(26.0, 70.0, fall))).b, b = texture2D(uNoise, vec2(vUv.x * 0.43 + 0.3, (vUv.y - uTime * pace * 1.3) / mix(9.0, 24.0, fall))).b;
          float foam = max(smoothstep(0.60, 0.80, a * 0.5 + b * 0.5 + pow(abs(vUv.x), 4.0) * 0.16) * 0.8, fall * (0.45 + 0.75 * b));
          vec3 V = normalize(cameraPosition - vP);
          vec3 water = mix(vec3(0.02, 0.10, 0.11) * uAmb * 1.6, mix(uHorizon, uZenith, 0.4), 0.10 + 0.75 * pow(1.0 - abs(V.y), 4.0));
          vec3 col = mix(water, vec3(0.86, 0.92, 0.96) * (uAmb * 0.75 + uSunCol * 0.10), foam);
          float edge = smoothstep(1.0, mix(0.85, 0.35, fall), abs(vUv.x) + (b - 0.5) * 0.35 * fall);
          gl_FragColor = vec4(haze(col, vP, cameraPosition), edge * mix(0.93, 0.55 + 0.45 * b, fall));
          ${OUTPUT}
        }`,
    });
    const river = [];
    for (let s = RIVER_FROM + 60; s < RIVER_TO - 60; s += s > 5030 && s < 5085 ? 2 : 8) river.push({ x: center(s) + riverU(s), y: Math.max(riverY(s), this.world.height(center(s) + riverU(s), -s) + 0.4), z: -s });
    const main = this.#add(ribbon(river, 5.6, { x: 1, z: 0 }), mat); main.renderOrder = 11;
    this.falls = [{ x: center(5072) + riverU(5072), y: 60, z: -5072, size: 1 }];
    for (const [s, dir, w] of [[2120, 1, 2.6], [2660, -1, 3.2], [3330, 1, 2.2], [3900, -1, 3], [4480, 1, 2.6]]) {
      const pts = [];
      for (let u = 150; u > 8; u -= 1.5) { const p = this.world.at(s, dir * u, 0.7); if (!pts.length || p.y <= pts.at(-1).y + 0.3) pts.push(p); }
      this.#add(ribbon(pts, w, { x: 0, z: 1 }), mat).renderOrder = 11;
      const low = pts.find((p) => p.y < pts.at(-1).y + 25) || pts.at(-1);
      this.falls.push({ ...low, size: 0.5 });
    }
  }

  // Flocks that wheel around and scatter when you come through. The wings beat on the GPU.
  #birds() {
    const homes = [[1050, 20, 95], [1750, -20, 70], [2900, 14, 75], [3750, -8, 60], [4600, 20, 70], [5200, -60, 120], [6000, 60, 90]].map(([s, u, up]) => this.world.at(s, u, up));
    const each = 16, r = rng(77), g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.35, 0, 0, 0.35, -0.95, 0, 0.12, 0, 0, -0.35, 0.95, 0, 0.12, 0, 0, 0.35], 3));
    g.setAttribute('seed', new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: homes.length * each * 4 }, r)), 4));
    g.setAttribute('flock', new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: homes.length * each }, (_, i) => Math.floor(i / each))), 1));
    g.instanceCount = homes.length * each;
    this.flocks = homes.map((p) => new THREE.Vector4(p.x, p.y, p.z, 0));
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...this.U, uFlock: { value: this.flocks } }, side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        uniform vec4 uFlock[${homes.length}]; uniform float uTime; attribute vec4 seed; attribute float flock; varying vec3 vP;
        void main() {
          vec4 f = uFlock[int(flock + 0.5)];
          float a = uTime * (0.35 + seed.x * 0.15) + seed.y * 6.283, R = 10.0 + seed.z * 16.0;
          vec3 c = f.xyz + vec3(cos(a) * R, (seed.w - 0.5) * 12.0 + sin(uTime * 0.7 + seed.x * 6.0) * 2.0, sin(a) * R);
          vec3 out_ = normalize(vec3(cos(a), 0.5 + seed.w, sin(a)));
          c += out_ * f.w * (26.0 + seed.x * 34.0); // startled
          vec3 p = position; float beat = sin(uTime * (9.0 + seed.x * 4.0 + min(f.w, 1.0) * 9.0) + seed.y * 20.0);
          p.y += abs(p.x) * beat * 0.65; p *= 0.85;
          float h = -a; p.xz = mat2(cos(h), sin(h), -sin(h), cos(h)) * p.xz;
          vP = c + p; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
        }`,
      fragmentShader: /* glsl */`${ATMOSPHERE} varying vec3 vP; void main() { gl_FragColor = vec4(haze(vec3(0.035, 0.035, 0.045) * (1.0 + uAmb), vP, cameraPosition), 1.0); ${OUTPUT} }`,
    });
    const m = this.#add(g, mat); m.frustumCulled = false;
  }

  // Soft clouds: a few to plunge through, others hanging along the walls. Each fades out as you
  // enter it, so it never fills a headset with layers of transparency.
  #clouds() {
    const at = [[95, 6, 2645, 60], [150, -70, 2600, 70], [330, 95, 2560, 80], [620, -170, 2420, 90]], r = rng(12);
    for (let s = 900; s < 5600; s += 330) at.push([s, (r() < 0.5 ? -1 : 1) * (150 + r() * 190), this.world.at(s, 0).y + 230 + r() * 160, 65 + r() * 60]);
    const g = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(2, 1.15);
    g.setAttribute('position', quad.attributes.position); g.setAttribute('uv', quad.attributes.uv); g.setIndex(quad.index);
    g.setAttribute('spot', new THREE.InstancedBufferAttribute(new Float32Array(at.flatMap(([s, u, y, size]) => [center(s) + u, y, -s, size])), 4));
    g.instanceCount = at.length;
    const mist = this.falls.flatMap((f) => [[f.x, f.y - (f.size === 1 ? 22 : 0), f.z - (f.size === 1 ? 16 : 0), f.size === 1 ? 46 : 15]]);
    const g2 = g.clone(); g2.setAttribute('spot', new THREE.InstancedBufferAttribute(new Float32Array(mist.flat()), 4)); g2.instanceCount = mist.length;
    const mat = new THREE.ShaderMaterial({
      uniforms: this.U, transparent: true, depthWrite: false,
      vertexShader: /* glsl */`
        attribute vec4 spot; uniform float uTime; uniform vec2 uWind; varying vec2 vUv; varying vec3 vP; varying float vA, vSeed;
        void main() {
          vec3 c = spot.xyz; c.xz += uWind * sin(uTime * 0.05 + spot.z) * 14.0;
          vec3 f = normalize(c - cameraPosition), r = normalize(cross(f, vec3(0.0, 1.0, 0.0))), u = cross(r, f); // faces you without rolling with your head
          float d = distance(c, cameraPosition);
          vA = smoothstep(spot.w * 0.25, spot.w * 1.1, d); vSeed = spot.x * 0.013 + spot.z * 0.0071; vUv = uv;
          vP = c + (r * position.x + u * position.y) * spot.w; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
        }`,
      fragmentShader: /* glsl */`
        ${ATMOSPHERE} uniform sampler2D uNoise; varying vec2 vUv; varying vec3 vP; varying float vA, vSeed;
        void main() {
          vec2 q = vUv * 2.0 - 1.0;
          float n = texture2D(uNoise, vUv * 0.42 + vSeed + uTime * 0.0025).b * 0.62 + texture2D(uNoise, vUv * 1.2 - vSeed - uTime * 0.006).b * 0.38;
          float a = smoothstep(0.32, 0.72, n + 0.42 * (1.0 - dot(q, q) * 1.35)) * smoothstep(1.0, 0.55, length(q));
          if (a * vA < 0.01) discard;
          float s = max(0.0, dot(normalize(vP - cameraPosition), uSun));
          vec3 col = uAmb * 0.62 + uFog * 0.2 + uSunCol * (0.13 + 0.16 * vUv.y * n + 0.35 * pow(s, 8.0) * (1.0 - a * 0.6));
          gl_FragColor = vec4(haze(col, vP, cameraPosition), a * vA * 0.8);
          ${OUTPUT}
        }`,
    });
    for (const geo of [g, g2]) { const m = this.#add(geo, mat); m.frustumCulled = false; m.renderOrder = 16; }
  }

  update(dt, eye, speed) {
    this.time += dt;
    const t = this.time, m = new THREE.Matrix4(), [a, b] = this.world.cable, [l, r] = this.world.rail;
    for (let i = 0; i < 4; i++) { // out on one cable, back on the other
      const k = (t * 0.022 + i / 4) % 1, back = i % 2, u = back ? 1 - k : k;
      this.gondolas.setMatrixAt(i, m.compose(new THREE.Vector3(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u - 9 * u * (1 - u) * 0.2, a.z + (back ? 3 : -3)), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.sin(t * 0.9 + i) * 0.04, 0, 0)), ONE));
    }
    this.gondolas.instanceMatrix.needsUpdate = true;
    const width = r.x - l.x + 160, head = l.x - 20 + ((t * 24) % width);
    for (let i = 0; i < 6; i++) this.train.setMatrixAt(i, m.makeTranslation(head - i * 18, l.y, l.z));
    this.train.instanceMatrix.needsUpdate = true;
    this.balloons.forEach((o, i) => { const h = o.userData.home; o.position.set(h.x + Math.sin(t * 0.1 + i) * 2, h.y + Math.sin(t * 0.23 + i * 2) * 1.5, h.z); o.rotation.y = t * 0.03 + i; });
    this.peopleAt.forEach((p, i) => { this.people.setMatrixAt(i, m.copy(p).multiply(HOP.makeTranslation(0, Math.abs(Math.sin(t * 5 + i * 1.7)) * 0.16, 0))); }); // cheering
    this.people.instanceMatrix.needsUpdate = true;
    this.scared = false;
    for (const f of this.flocks) {
      const near = Math.hypot(f.x - eye.x, f.y - eye.y, f.z - eye.z) < 75 && speed > 12;
      if (near && f.w < 0.05) this.scared = true;
      f.w = near ? Math.min(2.4, f.w + dt * 1.3) : f.w > 0 ? (f.w < 2.4 ? f.w + dt * 0.5 : f.w) : 0;
      if (Math.abs(f.z - eye.z) > 900) f.w = 0;
    }
  }
}
const ONE = new THREE.Vector3(1, 1, 1), HOP = new THREE.Matrix4();
