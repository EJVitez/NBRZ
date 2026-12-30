// Physics + course checks. Run: node --test wingsuit/test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { World, LEDGE_Y, FINISH_S } from './js/world.js';
import { Flight, autopilot, EYE } from './js/flight.js';

const world = new World();
const glider = { height: () => -1e6, surface: () => -1e6, normal: () => ({ x: 0, y: 1, z: 0 }), hitsTree: () => false };

function settle(input, seconds = 60) {
  const f = new Flight(glider);
  f.launch(0, 0, 0);
  for (let t = 0; t < seconds; t += 1 / 72) f.step(1 / 72, input);
  return f;
}

test('a full glide settles at real wingsuit numbers', () => {
  const f = settle({ spread: 1, pitch: 0, bank: 0 });
  const kmh = f.speed * 3.6;
  assert.ok(kmh > 130 && kmh < 180, `speed ${kmh}`);
  assert.ok(f.glide > 2.4 && f.glide < 3.2, `glide ${f.glide}`);
});

test('tucking dives faster and steeper', () => {
  const f = settle({ spread: 0, pitch: -1, bank: 0 });
  assert.ok(f.speed * 3.6 > 240, `speed ${f.speed * 3.6}`);
  assert.ok(f.glide < 1.2, `glide ${f.glide}`);
});

test('flaring out of a dive climbs, trading speed for height', () => {
  const f = settle({ spread: 0.2, pitch: -1, bank: 0 }, 20);
  let climbed = false;
  for (let t = 0; t < 6; t += 1 / 72) { f.step(1 / 72, { spread: 1, pitch: 1, bank: 0 }); climbed ||= f.vel.y > 3; }
  assert.ok(climbed);
});

test('banking right turns right, left turns left', () => {
  const run = (bank) => { const f = settle({ spread: 1, pitch: 0, bank: 0 }, 20); for (let t = 0; t < 2; t += 1 / 72) f.step(1 / 72, { spread: 1, pitch: 0, bank }); return f.heading; };
  assert.ok(run(0.6) > 0.2); assert.ok(run(-0.6) < -0.2);
});

test('jumping with arms simply held out clears the cliff', () => {
  const f = new Flight(world);
  f.launch(0, LEDGE_Y + EYE, -1);
  let min = Infinity;
  for (let t = 0; t < 14; t += 1 / 72) {
    assert.notEqual(f.step(1 / 72, { spread: 1, pitch: 0, bank: 0 }), 'crash', `crashed at ${t.toFixed(1)}s s=${-f.pos.z}`);
    if (t > 3) min = Math.min(min, f.pos.y - world.height(f.pos.x, f.pos.z));
  }
  assert.ok(min > 15, `closest ${min}`);
});

test('gates float in clear air', () => {
  assert.ok(world.gates.length > 15);
  for (const g of world.gates) assert.ok(g.y - world.height(g.x, g.z) > 20, `gate at ${g.s}`);
});

test('the whole gate line can be flown from ledge to finish', () => {
  const f = new Flight(world);
  f.launch(0, LEDGE_Y + EYE, -1);
  const missed = new Set(world.gates);
  let t = 0, prev = { ...f.pos };
  for (; t < 300 && -f.pos.z < FINISH_S; t += 1 / 72) {
    const e = f.step(1 / 72, autopilot(f, world.gates));
    assert.notEqual(e, 'crash', `crashed at s=${-f.pos.z}`);
    for (const g of missed) if (prev.z > g.z && f.pos.z <= g.z && Math.hypot(f.pos.x - g.x, f.pos.y - g.y) < 18) missed.delete(g);
    prev = { ...f.pos };
  }
  assert.ok(t > 80 && t < 240, `took ${t}`);
  assert.ok(missed.size <= 2, `missed ${[...missed].map((g) => g.s)}`);
});

test('hitting rock head-on is a crash; brushing it never teleports you', () => {
  const outcomes = { crash: 0, skim: 0 };
  for (let k = 3; k < world.gates.length - 2; k++) for (const turn of [-1.4, -0.7, -0.2, 0.2, 0.7, 1.4]) {
    const f = new Flight(world);
    f.resume({ ...world.gates[k], heading: world.gates[k].heading + turn });
    for (let t = 0; t < 8; t += 1 / 72) {
      const before = { ...f.pos }, e = f.step(1 / 72, { spread: 1, pitch: 0, bank: 0 });
      const moved = Math.hypot(f.pos.x - before.x, f.pos.y - before.y, f.pos.z - before.z);
      assert.ok(moved < 3, `jumped ${moved.toFixed(1)} m in one frame`);
      if (e) outcomes[e]++;
      if (e === 'crash') break;
    }
  }
  assert.ok(outcomes.crash > 60, JSON.stringify(outcomes));
  assert.ok(outcomes.skim > 0, JSON.stringify(outcomes));
});

test('the parachute brings you down gently from the finish', () => {
  const f = new Flight(world);
  f.resume(world.gates.at(-1)); f.deploy();
  let t = 0, e = null;
  for (; t < 90 && e !== 'land'; t += 1 / 72) e = f.step(1 / 72, { spread: 1, pitch: 0, bank: 0 });
  assert.equal(e, 'land'); assert.ok(t > 8 && t < 60, `took ${t}`);
});
