// The mountain, as pure data (no three.js) so it can be tested in Node.
//
// Course coordinates: s = metres down the valley (world z = -s), u = metres left/right of the
// valley's centre line. The valley bends, so world x = center(s) + u.
// Everything (mesh, collisions, trees, shadows) reads the same height grid, so what you see is
// exactly what you can touch.

export const LEDGE_Y = 2800;      // exit point altitude
export const FINISH_S = 5500;     // the valley opens up: time to pull the parachute
export const WATER_Y = -2;
export const ROW_STEP = 8;
export const S_MIN = -800, S_MAX = 9568;
export const ROWS = (S_MAX - S_MIN) / ROW_STEP + 1;
export const COLS = 129;
export const CHUNK_ROWS = 64;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ── Noise ────────────────────────────────────────────────────
function hash(x, y) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
export function noise(x, y) { // 0..1
  const xi = Math.floor(x), yi = Math.floor(y);
  let fx = x - xi, fy = y - yi;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  return lerp(lerp(hash(xi, yi), hash(xi + 1, yi), fx), lerp(hash(xi, yi + 1), hash(xi + 1, yi + 1), fx), fy);
}
function fbm(x, y, oct) { // about -1..1
  let a = 0.5, sum = 0;
  for (let i = 0; i < oct; i++) { sum += a * (noise(x, y) * 2 - 1); x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; a *= 0.5; }
  return sum;
}
function ridged(x, y, oct) { // 0..1, sharp crests
  let a = 0.5, sum = 0, w = 1;
  for (let i = 0; i < oct; i++) {
    const n = 1 - Math.abs(noise(x, y) * 2 - 1);
    const r = n * n * w;
    sum += a * r; w = clamp(r * 1.6, 0, 1);
    x = x * 2.07 + 31.7; y = y * 2.07 + 11.3; a *= 0.5;
  }
  return sum;
}
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ── Course shape ─────────────────────────────────────────────
export function center(s) {
  const f = smooth(150, 1000, s) * (1 - smooth(5200, 6400, s));
  return f * (170 * Math.sin((s - 150) * 0.0037) + 26 * Math.sin(s * 0.0091 + 1));
}

// Valley floor altitude. Mostly a little steeper than a wingsuit's best glide, so you can
// choose between hugging the ground and drifting high above it. It ends at a last big cliff,
// which leaves enough height to open the parachute.
const PROFILE = [[-800, 2990], [-60, 2812], [0, 2800], [24, 2400], [200, 2290], [600, 2110], [1400, 1765], [2200, 1425], [3000, 1085], [4000, 660], [4900, 285], [5040, 262], [5075, 25], [5700, 5], [6300, 0], [9600, 0]];
function floorY(s) {
  if (s <= PROFILE[0][0]) return PROFILE[0][1];
  for (let i = 1; i < PROFILE.length; i++) {
    const [s1, y1] = PROFILE[i];
    if (s <= s1) { const [s0, y0] = PROFILE[i - 1]; return lerp(y0, y1, (s - s0) / (s1 - s0)); }
  }
  return 0;
}

// Half-width of the valley floor: wide start, a tight gorge, then open country.
function halfWidth(s) {
  const gorge = smooth(1500, 1900, s) * (1 - smooth(2700, 3100, s));
  const narrows = smooth(3700, 3900, s) * (1 - smooth(4300, 4600, s));
  return 62 + 14 * Math.sin(s * 0.004) - 36 * gorge - 26 * narrows + 520 * smooth(5000, 6400, s);
}

// Rock spires standing in the valley: [s, u, radius, height]
export const SPIRES = [[980, -26, 15, 95], [1270, 34, 17, 110], [2960, 24, 15, 100], [3230, -32, 18, 125], [3480, 28, 14, 90], [4720, -30, 20, 120], [4960, 40, 18, 105]];

// A river runs from the snow line, over the last cliff and into the lake.
export const RIVER_FROM = 1900, RIVER_TO = 6900;
export const riverU = (s) => 8 * Math.sin(s * 0.006);
export const riverY = (s) => floorY(s) - 1.2;

export const TARGET = { s: 5870, u: 0 }; // where to land

function rawHeight(s, u) {
  const c = center(s), x = c + u, z = s;
  const base = floorY(s);
  const wobble = fbm(x / 170, z / 170, 3) * 38 + fbm(x / 45, z / 45, 2) * 12;
  const hw = halfWidth(s);
  const d = Math.max(0, Math.abs(u) + wobble * Math.min(1, hw / 75) - hw); // never pinches shut
  const open = smooth(5000, 6300, s);

  // Canyon walls rise fast, then mountains stack up behind them.
  const wallH = lerp(230 + 90 * noise(z / 420, u > 0 ? 3 : 8), 90, open);
  let wall = wallH * (1 - Math.exp(-d / lerp(62, 260, open)));
  const terrace = 34; // horizontal rock bands on the walls
  const step = wall / terrace, f = step - Math.floor(step);
  wall = lerp(wall, (Math.floor(step) + smooth(0.25, 0.75, f)) * terrace, 0.6 * (1 - open));
  const peaks = ridged(x / 900 + 4.2, z / 900, 6) * 1150 * smooth(90, 1300, d) + ridged(x / 230, z / 230, 4) * 90 * smooth(20, 200, d);
  const rough = fbm(x / 28, z / 28, 3) * lerp(3, 11, smooth(0, 60, d)) + fbm(x / 110, z / 110, 2) * 8;
  let h = base + wall + peaks + rough * (1 - open * 0.7);

  for (const [ps, pu, r, ph] of SPIRES) {
    const ds = s - ps, du = u - pu, q = (ds * ds + du * du) / (r * r);
    if (q < 9) h = Math.max(h, base - 10 + ph * Math.exp(-q * 0.75) * (1 + 0.15 * fbm(x / 12, z / 12, 2)));
  }

  // Summit: a flat exit ledge with the cliff right in front of it.
  if (s < 24) {
    const flat = (1 - smooth(14, 60, Math.abs(u))) * smooth(-90, -40, s);
    const top = floorY(Math.min(s, 0)) + peaks * 0.35 + rough * 1.5 + smooth(30, 200, Math.abs(u)) * 25;
    const summit = lerp(top, LEDGE_Y - 0.15, flat);
    h = s <= 0 ? summit : lerp(summit, h, s / 24);
  }

  // Landing meadow, then a lake, then mountains closing off the far end.
  if (s > 5600) {
    const meadow = smooth(5700, 6000, s) * (1 - smooth(260, 520, Math.abs(u)));
    h = lerp(h, base + 3 + fbm(x / 60, z / 60, 2) * 2.5, meadow);
    const lx = u / 620, ls = (s - 7450) / 720;
    h -= 42 * smooth(1.15, 0.75, Math.hypot(lx, ls) + fbm(x / 200, z / 200, 2) * 0.2);
    h += smooth(8300, 9500, s) * (350 + ridged(x / 800, z / 800, 5) * 1300);
  }
  const bed = smooth(12, 5, Math.abs(u - riverU(s))) * smooth(RIVER_FROM, RIVER_FROM + 80, s) * (1 - smooth(6600, RIVER_TO, s));
  h = lerp(h, Math.min(h, base - 3), bed);
  return h;
}

// ── Height grid ──────────────────────────────────────────────
export class World {
  constructor() {
    // Columns are dense in the middle (5 m) and sparse on the far slopes.
    this.colU = new Float32Array(COLS);
    const half = (COLS - 1) / 2;
    for (let j = 0; j < COLS; j++) {
      const t = (j - half) / half;
      this.colU[j] = 320 * t + 1900 * t ** 4 * Math.sign(t);
    }
    this.rowC = new Float32Array(ROWS);
    this.h = new Float32Array(ROWS * COLS);
    for (let i = 0; i < ROWS; i++) {
      const s = S_MIN + i * ROW_STEP;
      this.rowC[i] = center(s);
      for (let j = 0; j < COLS; j++) this.h[i * COLS + j] = rawHeight(s, this.colU[j]);
    }
    this.trees = this.#plant();
    this.gates = this.#placeGates();
    this.solids = []; // man-made things you can hit: capsules { a, b, r }
    this.#build();
  }

  // Terrain height at a world position (bilinear on the same quads the mesh draws).
  height(x, z) {
    const r = clamp((-z - S_MIN) / ROW_STEP, 0, ROWS - 1.001);
    const i = Math.floor(r), fr = r - i;
    const u = x - lerp(this.rowC[i], this.rowC[i + 1], fr);
    const U = this.colU;
    if (u <= U[0]) return this.h[i * COLS];
    if (u >= U[COLS - 1]) return this.h[i * COLS + COLS - 1];
    let lo = 0, hi = COLS - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (U[m] <= u) lo = m; else hi = m; }
    const fu = (u - U[lo]) / (U[hi] - U[lo]);
    const a = i * COLS + lo, b = a + COLS;
    return lerp(lerp(this.h[a], this.h[a + 1], fu), lerp(this.h[b], this.h[b + 1], fu), fr);
  }

  nearestVertex(x, z) {
    const i = clamp(Math.round((-z - S_MIN) / ROW_STEP), 0, ROWS - 1), u = x - this.rowC[i];
    let j = 0;
    while (j < COLS - 1 && Math.abs(this.colU[j + 1] - u) <= Math.abs(this.colU[j] - u)) j++;
    return i * COLS + j;
  }

  // Height of the ground or the lake, whichever is on top.
  surface(x, z) { return Math.max(this.height(x, z), WATER_Y); }

  normal(x, z, out = {}) {
    const e = 4;
    const dx = this.height(x + e, z) - this.height(x - e, z), dz = this.height(x, z + e) - this.height(x, z - e);
    const l = Math.hypot(dx, 2 * e, dz);
    out.x = -dx / l; out.y = 2 * e / l; out.z = -dz / l;
    return out;
  }

  // Rough distance to the nearest rock, looking down and to both sides.
  clearance(p, rightX, rightZ) {
    let best = Infinity;
    for (const r of [0, 6, -6, 13, -13, 24, -24, 40, -40]) {
      const gap = p.y - this.height(p.x + rightX * r, p.z + rightZ * r);
      best = Math.min(best, gap <= 0 ? Math.abs(r) : Math.hypot(r, gap));
    }
    return best;
  }

  // Trees per chunk: flat Float32Array of [x, y, z, height, tint, …]
  #plant() {
    const chunks = [];
    const n = {};
    for (let c = 0; c * CHUNK_ROWS < ROWS - 1; c++) {
      const rand = rng(977 + c), s0 = S_MIN + c * CHUNK_ROWS * ROW_STEP;
      const out = [];
      for (let k = 0; k < 4200 && out.length < 1100 * 5; k++) {
        const s = s0 + rand() * CHUNK_ROWS * ROW_STEP;
        const u = (rand() * 2 - 1) * (s > 5000 ? 700 : 330);
        if (s < 200 || (s > 5010 && s < 5090) || Math.abs(u) < 9 || Math.abs(u - riverU(s)) < 10) continue;
        if (s > 5650 && s < 6900 && Math.abs(u) < 170) continue; // keep the landing zone clear
        const x = center(s) + u, z = -s, y = this.height(x, z);
        if (y > 1650 - rand() * 350 || y < 1.5) continue;
        if (noise(x / 60 + 50, z / 60) < 0.42 + rand() * 0.2) continue;
        this.normal(x, z, n);
        if (n.y < 0.74) continue;
        out.push(x, y - 0.4, z, (9 + rand() * 13) * lerp(1, 0.55, smooth(900, 1600, y)), rand());
      }
      chunks.push(new Float32Array(out));
    }
    return chunks;
  }

  // Distance to the nearest tree or structure. Below zero means you hit it.
  obstacle(p) {
    let best = 60;
    for (const { a, b, r } of this.solids) {
      if (Math.abs(p.z - a.z) > 90 && Math.abs(p.z - b.z) > 90) continue;
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy + (p.z - a.z) * dz) / (dx * dx + dy * dy + dz * dz || 1), 0, 1);
      best = Math.min(best, Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t, p.z - a.z - dz * t) - r);
    }
    const list = this.trees[Math.floor((-p.z - S_MIN) / (CHUNK_ROWS * ROW_STEP))];
    if (!list) return best;
    for (let i = 0; i < list.length; i += 5) {
      const top = list[i + 1] + list[i + 3];
      if (p.y > top + 12) continue;
      const dx = p.x - list[i], dz = p.z - list[i + 2];
      const flat = Math.sqrt(dx * dx + dz * dz);
      if (flat > best + 5) continue;
      const over = p.y - top; // above the tip, or beside the cone
      best = Math.min(best, over > 0 ? Math.hypot(flat, over) : flat - 0.5 + over * 0.16);
    }
    return best;
  }

  // A world position from course coordinates, sitting on the ground (or `up` above it).
  at(s, u, up = 0) { const x = center(s) + u; return { x, y: this.height(x, -s) + up, z: -s }; }

  // Where the canyon wall reaches height y, going left (-1) or right (1).
  wallAt(s, y, dir) {
    for (let u = 0; u < 1400; u += 2) if (this.height(center(s) + dir * u, -s) > y) return { x: center(s) + dir * (u + 4), y, z: -s };
    return { x: center(s) + dir * 1400, y, z: -s };
  }

  // Things people made. Everyone knows how big a house is, so these are what make the
  // mountain read as huge and your speed read as fast.
  #build() {
    const rand = rng(4242), solid = (a, b, r) => this.solids.push({ a, b, r });
    const house = (s, u, size, yaw) => { const p = this.at(s, u); solid({ ...p, y: p.y + 2 }, { ...p, y: p.y + 4 * size }, 4.2 * size); return { ...p, size, yaw }; };
    const n = {};

    this.cabins = [];
    for (let s = 1500; s < 4950; s += 170) for (let k = 0; k < 30; k++) {
      const u = (rand() < 0.5 ? -1 : 1) * (19 + rand() * 45), p = this.at(s + rand() * 90, u);
      if (this.normal(p.x, p.z, n).y < 0.9) continue;
      this.cabins.push(house(-p.z, u, 0.9 + rand() * 0.25, rand() * 6.28)); break;
    }
    this.houses = [];
    for (let k = 0; k < 220 && this.houses.length < 46; k++) {
      const u = (rand() < 0.5 ? -1 : 1) * (150 + rand() * 190), s = 5760 + rand() * 760;
      const p = this.at(s, u);
      if (p.y < 2 || this.normal(p.x, p.z, n).y < 0.93 || this.houses.some((h) => Math.hypot(h.x - p.x, h.z - p.z) < 26)) continue;
      this.houses.push(house(s, u, 1 + rand() * 0.45, Math.round(rand() * 4) * 1.57 + rand() * 0.3));
    }
    this.church = this.at(6120, 128);
    solid(this.church, { ...this.church, y: this.church.y + 34 }, 4);

    // Rope bridge high across the gorge: fly under it
    const deckY = this.at(2270, 0).y + 82, A = this.wallAt(2270, deckY, -1), B = this.wallAt(2270, deckY, 1);
    this.bridge = Array.from({ length: 25 }, (_, i) => { const t = i / 24; return { x: lerp(A.x, B.x, t), y: deckY - 7 * 4 * t * (1 - t), z: A.z }; });
    for (let i = 0; i < 24; i += 3) solid(this.bridge[i], this.bridge[i + 3], 1.6);

    // Cable car, higher still
    const cy = this.at(3560, 0).y + 150;
    this.cable = [this.wallAt(3560, cy, -1), this.wallAt(3560, cy + 18, 1)];

    // Railway viaduct at the foot of the last cliff, tunnel to tunnel
    this.rail = [this.wallAt(5430, 62, -1), this.wallAt(5430, 62, 1)];
    solid(...this.rail, 3.2);

    // Hot-air balloons: [s, u, metres above ground]
    this.balloons = [[760, -95, 150], [1560, 70, 190], [5600, -190, 170], [5760, 210, 230], [6050, -120, 280], [6420, 90, 190], [6700, -300, 240]].map(([s, u, up]) => this.at(s, u, up));
    for (const b of this.balloons) solid({ ...b, y: b.y - 6 }, { ...b, y: b.y + 2 }, 9);

    this.target = this.at(TARGET.s, TARGET.u);
  }

  // Grass tufts and boulders, in short chunks so only the near ones are drawn.
  // Each: Float32Array of [x, y, z, size, tint, …]
  scatter(perChunk = 4200, length = 128) {
    const out = [], n = {};
    for (let s0 = 40; s0 < 6700; s0 += length) {
      const rand = rng(31 + s0), grass = [], rocks = [];
      const wide = s0 > 5000 ? 230 : 95;
      for (let k = 0; k < perChunk; k++) {
        const s = s0 + rand() * length, u = (rand() + rand() - 1) * wide, x = center(s) + u, z = -s;
        if (s > 5030 && s < 5085) continue;
        const y = this.height(x, z), t = rand();
        if (y < 0 || Math.abs(u - riverU(s)) < 7 && s > RIVER_FROM) continue;
        const flat = this.normal(x, z, n).y;
        if (t < 0.045) { if (flat > 0.55) rocks.push(x, y - 0.1, z, 0.35 + rand() ** 5 * 3.4, rand()); }
        else if (y < 1900 && flat > 0.78 && noise(x / 23, z / 23) > 0.3) grass.push(x, y - 0.05, z, 0.5 + rand() * 0.75, rand());
      }
      out.push({ grass: new Float32Array(grass), rocks: new Float32Array(rocks) });
    }
    return out;
  }

  // Light gates mark a line that is flyable end to end.
  #placeGates() {
    const gates = [];
    const GAP = 175;
    let y = 2285;
    for (let s = 600, i = 0; s <= FINISH_S - 100; s += GAP, i++) {
      let u = 12 * Math.sin(i * 1.1);
      for (const [ps, pu] of SPIRES) if (Math.abs(ps - s) < 110) u = pu > 0 ? -22 : 22; // steer around spires
      const x = center(s) + u, z = -s;
      const ground = this.height(x, z);
      const want = ground + 38 + 14 * Math.sin(i * 0.9);
      if (i > 0) y = clamp(want, y - GAP * (s > 5050 ? 0.4 : 0.58), y - GAP * 0.32);
      y = Math.max(y, ground + 24);
      // The straight line from the previous gate has to clear the rocks too.
      const a = gates.at(-1);
      if (a) for (let k = 2; k < 10; k++) {
        const t = k / 10;
        const need = this.height(lerp(a.x, x, t), lerp(a.z, z, t)) + 20;
        y = Math.max(y, a.y + (need - a.y) / t);
      }
      gates.push({ x, y, z, s });
    }
    gates.forEach((g, i) => {
      const a = gates[Math.max(0, i - 1)], b = gates[Math.min(gates.length - 1, i + 1)];
      g.heading = Math.atan2(b.x - a.x, -(b.z - a.z)); // 0 = down the valley (-z), + = right
    });
    return gates;
  }
}
