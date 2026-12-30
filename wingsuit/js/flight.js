// Wingsuit aerodynamics, as pure math (no three.js) so it can be tested in Node.
//
// This is a real point-mass glider model: gravity pulls, lift acts at right angles to your path,
// drag acts against it, and both grow with the square of airspeed. Glides, dives, swoops and
// flares all come out of that; nothing is scripted. At rest in a full glide it settles around
// 150 km/h with a glide ratio a bit under 3:1, like a real suit.
//
// Input: spread 0..1 (arms tucked … wide), pitch -1..1 (dive … flare), bank -1..1 (left … right)

const G = 9.81;
const K = 0.00906;            // ½·ρ·S/m for a ~85 kg flyer in a big suit
const MAX_G = 3.4;            // lift limit, in g
const MAX_BANK = 1.15;        // rad
const TURN_ASSIST = 1.55;     // turns are tighter than life so the canyon is flyable
export const EYE = 1.6;       // eye height above the feet
const BODY = 0.7;             // how close your belly gets before you touch

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

export class Flight {
  constructor(world) {
    this.world = world;
    this.pos = { x: 0, y: 0, z: 0 };
    this.vel = { x: 0, y: 0, z: 0 };
    this.normal = {};
    this.reset();
  }

  reset() {
    Object.assign(this.pos, { x: 0, y: 0, z: 0 });
    Object.assign(this.vel, { x: 0, y: 0, z: 0 });
    this.heading = 0; this.bank = 0; this.spread = 0.3; this.pitch = 0;
    this.yawRate = 0; this.load = 1; this.canopy = 0; this.mode = 'suit'; this.acc = 0; this.near = 60;
  }

  launch(x, y, z) {
    this.reset();
    Object.assign(this.pos, { x, y, z });
    Object.assign(this.vel, { x: 0, y: 1.2, z: -4.5 }); // a good push off the edge
  }

  // Drop back into flight at a gate, already at gliding speed.
  resume(gate) {
    this.reset();
    Object.assign(this.pos, { x: gate.x, y: gate.y, z: gate.z });
    this.heading = gate.heading; this.spread = 1;
    const h = 40;
    Object.assign(this.vel, { x: Math.sin(gate.heading) * h, y: -14, z: -Math.cos(gate.heading) * h });
  }

  deploy() { if (this.mode === 'suit') this.mode = 'canopy'; }

  get speed() { return Math.hypot(this.vel.x, this.vel.y, this.vel.z); }
  get glide() { return this.vel.y < -0.5 ? Math.hypot(this.vel.x, this.vel.z) / -this.vel.y : Infinity; }

  // Advances the simulation. Returns null, or 'skim' | 'crash' | 'land'.
  step(dt, input) {
    this.acc = Math.min(this.acc + dt, 0.1);
    let event = null;
    const h = 1 / 120;
    while (this.acc >= h) {
      this.acc -= h;
      const e = this.mode === 'suit' ? this.#suit(h, input) : this.#canopy(h, input);
      if (e) event = e;
      if (e === 'crash' || e === 'land') { this.acc = 0; break; }
    }
    return event;
  }

  #suit(dt, input) {
    const v = this.vel, p = this.pos;
    this.bank = damp(this.bank, clamp(input.bank, -1, 1) * MAX_BANK, 4.5, dt);
    this.spread = damp(this.spread, clamp(input.spread, 0, 1), 5, dt);
    this.pitch = damp(this.pitch, clamp(input.pitch, -1, 1), 5, dt);

    const horiz = Math.hypot(v.x, v.z), speed = Math.max(0.01, Math.hypot(horiz, v.y));
    const oldHeading = this.heading;
    if (horiz > 3) this.heading = Math.atan2(v.x, -v.z);
    let turn = this.heading - oldHeading;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    this.yawRate = damp(this.yawRate, turn / dt, 8, dt);

    // Wing coefficients from body shape
    let cl = 0.08 + 0.47 * this.spread + 0.4 * this.pitch * (this.pitch > 0 ? this.spread : 1);
    const climb = Math.asin(clamp(v.y / speed, -1, 1));
    if (climb > 0.6) cl *= clamp(1 - (climb - 0.6) * 2, 0, 1); // no loops: the nose drops first
    cl = clamp(cl, 0, 0.95);
    const cd = 0.10 + 0.03 * this.spread + 0.23 * cl * cl;
    const q = K * speed * speed;
    const lift = Math.min(q * cl, MAX_G * G), drag = q * cd;
    this.load = lift / G;

    // Lift direction: at right angles to the path, tilted by the bank angle
    const rx = Math.cos(this.heading), rz = Math.sin(this.heading); // right of travel
    const fx = v.x / speed, fy = v.y / speed, fz = v.z / speed;
    let ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;       // right × forward
    const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
    const cb = Math.cos(this.bank), side = Math.sin(this.bank) * TURN_ASSIST;

    v.x += (lift * (ux * cb + rx * side) - drag * fx) * dt;
    v.y += (lift * uy * cb - drag * fy - G) * dt;
    v.z += (lift * (uz * cb + rz * side) - drag * fz) * dt;
    p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;

    this.near = this.world.obstacle(p);
    if (this.near < 0.45) return 'crash';
    const gap = p.y - BODY - this.world.surface(p.x, p.z);
    if (gap < 0) {
      // Glancing touches skim off the snow; anything harder is a crash.
      const n = this.world.normal(p.x, p.z, this.normal);
      const vn = v.x * n.x + v.y * n.y + v.z * n.z;
      if (vn < -7) return 'crash';
      const out = -gap * n.y; // straight out of the surface, so walls push sideways, not up
      p.x += n.x * out; p.y += n.y * out; p.z += n.z * out;
      const push = vn < 0 ? -1.4 * vn + 0.5 : 0;
      v.x = v.x * 0.985 + n.x * push; v.y = v.y * 0.985 + n.y * push; v.z = v.z * 0.985 + n.z * push;
      return 'skim';
    }
    return null;
  }

  #canopy(dt, input) {
    const v = this.vel, p = this.pos;
    this.canopy = Math.min(1, this.canopy + dt / 1.6);
    this.bank = damp(this.bank, clamp(input.bank, -1, 1) * 0.6, 2.5, dt);
    this.yawRate = this.bank * 0.9;
    this.heading += this.yawRate * dt;
    this.load = 1;
    const rate = 0.4 + this.canopy * 1.8;
    const forward = 13 - 4 * Math.max(0, input.pitch), sink = -6 + 2 * Math.max(0, input.pitch);
    v.x = damp(v.x, Math.sin(this.heading) * forward, rate, dt);
    v.y = damp(v.y, sink, rate, dt);
    v.z = damp(v.z, -Math.cos(this.heading) * forward, rate, dt);
    p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
    const touch = 1.2 - this.world.obstacle(p);
    if (touch > 0) { // slide off roofs, towers and treetops instead of through them
      const e = 0.2, at = (x, z) => this.world.obstacle({ x, y: p.y, z });
      const gx = at(p.x + e, p.z) - at(p.x - e, p.z) || 1e-3, gz = at(p.x, p.z + e) - at(p.x, p.z - e), g = Math.hypot(gx, gz);
      const out = Math.min(touch, 8 * dt), into = Math.min(0, (v.x * gx + v.z * gz) / g);
      p.x += (gx / g) * out; p.z += (gz / g) * out; p.y -= v.y * dt * 0.8;
      v.x -= (gx / g) * into; v.z -= (gz / g) * into;
    }
    const ground = this.world.surface(p.x, p.z);
    if (p.y - EYE <= ground) { p.y = ground + EYE; Object.assign(v, { x: 0, y: 0, z: 0 }); this.bank = this.yawRate = 0; return 'land'; }
    return null;
  }
}

// Flies the gate line by itself: the title-screen demo, and the proof that the course is flyable.
export function autopilot(flight, gates) {
  const { pos: p, vel: v } = flight, s = -p.z;
  let i = gates.findIndex((g) => g.s > s + 45);
  const last = gates.at(-1);
  const t = i < 0 ? { x: 0, y: last.y - (s + 200 - last.s) * 0.36, z: p.z - 200 } : gates[i];
  const dx = t.x - p.x, dz = t.z - p.z, dist = Math.hypot(dx, dz);
  let err = Math.atan2(dx, -dz) - flight.heading;
  err = Math.atan2(Math.sin(err), Math.cos(err));
  const wantSlope = (t.y - p.y) / dist, slope = v.y / Math.max(8, Math.hypot(v.x, v.z));
  const bank = clamp(err * 3.2 - flight.yawRate * 0.6, -0.8, 0.8);
  return { spread: 1, pitch: clamp((wantSlope - slope) * 7 + Math.abs(bank) * 0.25, -1, 1), bank };
}
