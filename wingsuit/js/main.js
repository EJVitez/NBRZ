// NBRZ Wingsuit: game flow. ready → flying → canopy → landed, in a headset or on a screen.
import * as THREE from 'three';
import { Scenery, U } from './scenery.js';
import { LEDGE_Y, FINISH_S, WATER_Y } from './world.js';
import { Flight, autopilot, EYE } from './flight.js';
import { XRBody, armsWide, armsToInput, calibrate, stickToInput } from './body.js';
import { Suit } from './suit.js';
import { Hud } from './hud.js';
import { Audio } from './audio.js';
import { Score, MEDALS } from './score.js';
import { Feel, Governor } from './feel.js';
import { Pacer } from './pacer.js';

const $ = (id) => document.getElementById(id);
const clamp = THREE.MathUtils.clamp;
const damp = THREE.MathUtils.damp;
const HOLD = 1.8;       // seconds to hold your arms out before the jump
const SAFE = 4;         // seconds after the jump before flying close scores

// ── Settings ─────────────────────────────────────────────────
const store = { get(k) { try { return JSON.parse(localStorage.getItem(`nbrz-wingsuit-${k}`)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(`nbrz-wingsuit-${k}`, JSON.stringify(v)); } catch { /* private mode */ } } };
const settings = { sky: 'dawn', gates: true, comfort: true, music: true, effects: true, pilot: true, ...store.get('settings') };

// ── Scene ────────────────────────────────────────────────────
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(82, 1, 0.1, 14000);
const rig = new THREE.Group();
rig.add(camera); scene.add(rig);
const scenery = new Scenery(scene), suit = new Suit(), hud = new Hud(rig, camera), audio = new Audio(), body = new XRBody(renderer, rig);
rig.add(suit.group);
const feel = new Feel(), debug = new URLSearchParams(location.search).has('debug');
const governor = new Governor((level) => { scenery.setDetail(level); if (inVR()) renderer.xr.setFoveation(1); else resize(); });

let flight, world, pacer, score = new Score();
let miss = 99, missAt = 0, lift = 0, beatAt = 0, shownScore = 0;
let state = 'loading';  // loading | menu | ready | flying | crashed | landed
let control = 'arms';   // arms | sticks (VR only)
let cal = null, hold = 0, clock = 0, stateTime = 0, run = null, white = 0, tight = 0, landing = null, hapticAt = 0, streak = 0;
const eye = new THREE.Vector3(), prev = new THREE.Vector3(), vel = new THREE.Vector3(), tmp = new THREE.Vector3(), euler = new THREE.Euler(0, 0, 0, 'YXZ');
const anchor = { x: 0, z: 0, yaw: 0 }; // where the player stands and faces in their room
const local = { head: new THREE.Vector3(0, EYE, 0), left: new THREE.Vector3(), right: new THREE.Vector3() };
const inVR = () => renderer.xr.isPresenting;

const newRun = () => ({ time: 0, distance: 0, top: 0, gates: 0, next: 0, crashes: 0, checkpoint: null });

// One call for every reward, so sound, touch and picture always land together.
function reward(label, points) {
  const text = `${label}  +${Math.round(points).toLocaleString('en')}`;
  if (inVR()) hud.pop(text); else {
    const el = document.createElement('div'); el.textContent = text; $('pops').append(el);
    while ($('pops').children.length > 3) $('pops').firstChild.remove();
    el.addEventListener('animationend', () => el.remove());
  }
}

function toLedge() {
  flight.reset();
  Object.assign(flight.pos, { x: 0, y: LEDGE_Y + EYE, z: -0.55 });
  run = newRun(); score = new Score(); feel.reset(); pacer.hide(); streak = 0; hold = 0; cal = null; control = 'arms'; landing = null; shownScore = 0; beatAt = 0; miss = 99;
  setState('ready');
}

function setState(s) {
  state = s; stateTime = 0;
  document.body.dataset.state = s;
  hud.hide();
  audio.volume(s === 'menu' ? 0 : 1);
}

function jump() {
  flight.launch(0, LEDGE_Y + EYE, -0.55);
  if (settings.pilot) pacer.jump();
  setState('flying');
  body.pulse(0.9, 160); audio.whoosh(0, 1); feel.hit(0.35, 10);
}

function pull() {
  if (state !== 'flying' || flight.mode !== 'suit' || run.time < 3) return;
  flight.deploy(); audio.burst(900, 0.9, 0.9); audio.thud(); body.pulse(1, 350); feel.hit(0.75);
}

// ── Desktop / touch input ────────────────────────────────────
const keys = new Set(), pointer = { x: 0, y: 0, active: false };
const DIVE = ['KeyW', 'ArrowUp'], FLARE = ['KeyS', 'ArrowDown'], LEFT = ['KeyA', 'ArrowLeft'], RIGHT = ['KeyD', 'ArrowRight'];
const down = (list) => (list.some((k) => keys.has(k)) ? 1 : 0);
addEventListener('keydown', (e) => {
  if (e.target.closest?.('button, a, input') && ['Space', 'Enter'].includes(e.code)) return;
  keys.add(e.code);
  if (/^(Arrow|Space)/.test(e.code)) e.preventDefault();
  if (e.repeat || inVR()) return;
  if (e.code === 'Space') action();
  if (e.code === 'KeyR' && state !== 'menu' && state !== 'loading') toLedge();
  if (e.code === 'Escape' && state !== 'loading') toMenu();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
const point = (e) => { pointer.x = (e.clientX / innerWidth) * 2 - 1; pointer.y = (e.clientY / innerHeight) * 2 - 1; pointer.active = true; };
$('view').addEventListener('pointermove', point);
$('view').addEventListener('pointerdown', (e) => { point(e); if (state === 'ready' || state === 'landed') action(); });
$('view').addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') pointer.active = false; });
document.addEventListener('pointerleave', () => { pointer.active = false; });

// The one-button action: jump, open the parachute, go again.
function action() {
  if (state === 'ready') jump(); else if (state === 'flying') pull(); else if (state === 'landed' && stateTime > 1) toLedge();
}
$('act').addEventListener('click', action);

function screenInput() {
  const kx = down(RIGHT) - down(LEFT), ky = down(FLARE) - down(DIVE);
  const soft = (v) => Math.sign(v) * Math.max(0, Math.abs(v) - 0.06) * 1.25;
  const keysOnly = kx || ky || !pointer.active;
  const bank = clamp(keysOnly ? kx * 0.75 : soft(pointer.x), -1, 1);
  const pitch = clamp(keysOnly ? ky : -soft(pointer.y), -1, 1);
  const tuck = keys.has('ShiftLeft') || keys.has('ShiftRight');
  return { spread: tuck ? 0.05 : 1 - Math.max(0, -pitch) * 0.8, pitch: tuck ? -1 : pitch, bank };
}

// ── Headset input ────────────────────────────────────────────
// Turn the player's room so that "ahead" is wherever they're looking right now.
function recenter() { anchor.x = body.head.x; anchor.z = body.head.z; anchor.yaw = body.headYaw; }
let needRecenter = false;
const toLocal = (p, out) => { // room space → flyer space (-z ahead)
  const x = p.x - anchor.x, z = p.z - anchor.z, c = Math.cos(anchor.yaw), s = Math.sin(anchor.yaw);
  return out.set(x * c + z * s, p.y, -x * s + z * c);
};

body.addEventListener('trigger', () => {
  if (state === 'ready') { control = 'sticks'; jump(); } else if (state === 'landed' && stateTime > 1.5) { needRecenter = true; toLedge(); }
});
body.addEventListener('bothgrips', () => { if (state === 'landed' && stateTime > 1.5) { needRecenter = true; toLedge(); } else pull(); });
body.addEventListener('restart', () => { if (inVR()) { needRecenter = true; toLedge(); } });
body.addEventListener('recenter', () => { if (state === 'ready') recenter(); });
body.addEventListener('stickclick', () => { settings.comfort = !settings.comfort; saveSettings(); });

function readyVR(dt) {
  const { head, left, right } = local;
  const facing = Math.abs(Math.atan2(Math.sin(body.headYaw - anchor.yaw), Math.cos(body.headYaw - anchor.yaw))) < 0.7;
  const was = hold;
  hold = armsWide(left, right) && facing && stateTime > 1 ? hold + dt : Math.max(0, hold - dt * 2);
  if (hold > 0 && Math.floor(hold / 0.6) > Math.floor(was / 0.6)) { audio.beep(false); body.pulse(0.4, 60); }
  hud.show(hold > 0 ? 'HOLD…' : 'ARMS OUT WIDE', [hold > 0 ? 'Look ahead, not down' : 'Hold them out to jump', body.usingHands ? 'Pinch both hands to open the parachute' : 'Sitting? Pull a trigger to use the thumbsticks'], hold / HOLD);
  if (hold >= HOLD) { cal = calibrate(head, left, right); audio.beep(true); jump(); }
}

// ── Menu ─────────────────────────────────────────────────────
function saveSettings() { store.set('settings', settings); scenery.showGates(settings.gates); audio.setMusic(settings.music); syncMenu(); }
function syncMenu() {
  document.querySelectorAll('[data-sky]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.sky === settings.sky));
  document.querySelectorAll('[data-toggle]').forEach((b) => b.setAttribute('aria-pressed', !!settings[b.dataset.toggle]));
  const best = store.get('best');
  $('best').textContent = best?.score ? `Your best: ${best.score.toLocaleString('en')}${best.medal ? ` (${best.medal})` : ''} · ${best.gates} gates · ${best.top} km/h` : '';
}
let baking = false;
document.querySelectorAll('[data-sky]').forEach((b) => b.addEventListener('click', async () => {
  if (baking || settings.sky === b.dataset.sky) return;
  baking = true; settings.sky = b.dataset.sky; saveSettings();
  await scenery.setSky(settings.sky); baking = false;
}));
document.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', () => { settings[b.dataset.toggle] = !settings[b.dataset.toggle]; saveSettings(); }));

// Behind the menu, the suit flies itself.
function toMenu() { run = newRun(); pacer.hide(); feel.reset(); demo(); setState('menu'); syncMenu(); }
function demo() { flight.resume(world.gates[3]); run.next = 3; }

$('fly').addEventListener('click', () => { $('fly').blur(); audio.start(); pointer.active = false; toLedge(); });
$('vr').addEventListener('click', async () => {
  audio.start();
  try {
    const session = await navigator.xr.requestSession('immersive-vr', { requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking'] });
    renderer.xr.setFoveation(0.8);
    await renderer.xr.setSession(session);
  } catch (e) { $('note').textContent = `Couldn’t start VR: ${e.message}`; }
});
renderer.xr.addEventListener('sessionstart', () => { rig.rotation.set(0, 0, 0); needRecenter = true; toLedge(); });
renderer.xr.addEventListener('sessionend', () => { hud.wrist.mesh.visible = false; camera.position.set(0, EYE, 0); camera.quaternion.identity(); resize(); toMenu(); });

async function setupVRButton() {
  const ok = await navigator.xr?.isSessionSupported('immersive-vr').catch(() => false);
  $('vr').hidden = !ok;
  if (ok) $('fly').classList.remove('primary');
  else $('note').textContent = 'For VR, open this page in your headset’s browser.';
}

// ── Flight events ────────────────────────────────────────────
function passGates() {
  const p = flight.pos;
  while (run.next < world.gates.length && p.z <= world.gates[run.next].z) {
    const g = world.gates[run.next], t = (prev.z - g.z) / Math.max(1e-3, prev.z - p.z);
    const off = Math.hypot(prev.x + (p.x - prev.x) * t - g.x, prev.y + (p.y - prev.y) * t - g.y);
    if (state === 'flying' && settings.gates && off < 16) { run.gates++; audio.gate(streak++); body.pulse(0.8, 90); feel.hit(0.12, 7); scenery.popGate(run.next); reward('Gate', score.gate()); } else streak = 0;
    run.checkpoint = g; run.next++;
  }
}

function onEvent(e, near) {
  if (e === 'crash') {
    if (state === 'menu') return demo();
    run.crashes++; streak = 0; score.crash(); audio.burst(500, 0.7, 1); audio.thud(); body.pulse(1, 300); feel.hit(1); setState('crashed');
  } else if (e === 'land') {
    if (state === 'menu') return demo();
    finish();
  } else if (e === 'skim' && state === 'flying') { body.pulse(1, 60); feel.hit(0.16); if (clock > hapticAt) audio.burst(1400, 0.25, 0.4); }
}

// Close calls: once the gap has shrunk to a few metres and opened again, you got away with it.
function closeCalls(gap, side) {
  if (gap < 5) miss = Math.min(miss, gap);
  else if (gap > 8 && miss < 5) {
    if (clock > missAt) {
      missAt = clock + 2.2;
      const nerve = 1 - miss / 5;
      reward(miss < 2 ? 'Inches!' : 'Close call', score.nearMiss());
      audio.whoosh(side, 0.55 + nerve * 0.45); body.pulse(0.6 + nerve * 0.4, 120); feel.hit(0.25 + nerve * 0.3, 5);
      if (nerve > 0.45 && !inVR()) feel.slowMotion(0.4);
    }
    miss = 99;
  }
}

function finish() {
  const wet = world.height(flight.pos.x, flight.pos.z) < WATER_Y;
  const off = Math.hypot(flight.pos.x - world.target.x, flight.pos.z - world.target.z), landed = score.land(off);
  const s = { gates: run.gates, top: Math.round(run.top * 3.6), close: Math.round(score.close), score: Math.round(score.points) };
  const best = store.get('best') || {}, record = s.score > (best.score || 0);
  store.set('best', { gates: Math.max(best.gates || 0, s.gates), top: Math.max(best.top || 0, s.top), score: Math.max(best.score || 0, s.score), medal: record ? score.medal : best.medal });
  const goal = MEDALS.filter(([, need]) => need > s.score).pop();
  audio.gate(4); setTimeout(() => audio.gate(9), 160); if (score.medal) setTimeout(() => audio.gate(12), 340);
  body.pulse(0.7, 200);
  landing = {
    title: score.medal ? `${score.medal} medal` : wet ? 'Splashdown' : 'On the ground', score: s.score,
    lines: [`${s.score.toLocaleString('en')} points${record ? ', a new best' : ''}${goal ? `  ·  ${(goal[1] - s.score).toLocaleString('en')} more for ${goal[0]}` : ''}`,
      landed ? `Landed ${Math.round(off)} m from the target: +${landed.toLocaleString('en')}` : `Landed ${Math.round(off)} m from the target`,
      `${(run.distance / 1000).toFixed(1)} km in ${Math.floor(run.time / 60)}:${String(Math.floor(run.time % 60)).padStart(2, '0')}  ·  top speed ${s.top} km/h`,
      `${settings.gates ? `${s.gates} of ${world.gates.length} gates  ·  ` : ''}${s.close} s close to the rock  ·  best flow ×${score.best}`],
  };
  setState('landed');
}

// ── Frame ────────────────────────────────────────────────────
let last = 0;
function frame(ms, xrFrame) {
  const real = Math.min(0.05, (ms - last) / 1000 || 0);
  if (!debug && document.visibilityState === 'visible') governor.tick((ms - last) / 1000 || 0, inVR());
  last = ms;
  const vr = inVR();
  const dt = real * feel.update(real, state === 'flying' ? Math.min(1, (flight.speed / 60) ** 2) : 0, settings.effects && !vr && state !== 'menu');
  clock += dt; stateTime += real;
  if (vr) {
    body.update(xrFrame);
    if (needRecenter && body.tracked) { recenter(); needRecenter = false; }
    toLocal(body.head, local.head); toLocal(body.sides.left.pos, local.left); toLocal(body.sides.right.pos, local.right);
  }

  // 1. What is the body asking for?
  let input = { spread: 0.2, pitch: 0, bank: 0 };
  if (state === 'menu') input = autopilot(flight, world.gates);
  else if (state === 'flying') input = !vr ? screenInput() : control === 'sticks' || !cal ? stickToInput(body.stick.x, body.stick.y) : armsToInput(local.head, local.left, local.right, cal);
  if (debug && window.wingsuit?.auto && state === 'flying') input = autopilot(flight, world.gates);
  if (state === 'ready' && vr) readyVR(dt);

  // 2. Fly
  const airborne = state === 'flying' || state === 'menu';
  const rx = Math.cos(flight.heading), rz = Math.sin(flight.heading);
  let gap = 99, sideNear = 0;
  if (airborne) {
    prev.copy(flight.pos);
    const e = flight.step(dt, input);
    passGates();
    gap = Math.min(world.clearance(flight.pos, rx, rz), flight.near);
    pacer.update(dt, flight.pos.z, true);
    if (state === 'flying') {
      run.time += dt; run.distance += prev.distanceTo(flight.pos); run.top = Math.max(run.top, flight.speed);
      if (flight.mode === 'suit' && run.time > SAFE) {
        score.update(dt, gap, flight.speed);
        sideNear = world.height(flight.pos.x - rx * 10, flight.pos.z - rz * 10) > world.height(flight.pos.x + rx * 10, flight.pos.z + rz * 10) ? -1 : 1;
        closeCalls(gap, sideNear);
      }
      const s = -flight.pos.z, agl = flight.pos.y - world.surface(flight.pos.x, flight.pos.z);
      if (flight.mode === 'suit' && s > FINISH_S && (agl < 70 || s > FINISH_S + 1500)) pull(); // automatic opener, like the real safety device
    } else if (-flight.pos.z > FINISH_S - 100) demo();
    if (e) onEvent(e);
  } else if (state === 'crashed' && stateTime > 0.7) {
    if (run.checkpoint) { flight.resume(run.checkpoint); run.next = world.gates.indexOf(run.checkpoint) + 1; miss = 99; if (settings.pilot) pacer.resume(run.checkpoint); setState('flying'); } else { const kept = run; toLedge(); run = { ...newRun(), crashes: kept.crashes }; }
  }
  const moving = state === 'flying' || state === 'menu';
  vel.copy(flight.vel); if (!moving) vel.set(0, 0, 0);
  const speed = vel.length(), power = Math.min(1.4, speed / 60) ** 2;

  // 3. Put the player there. In VR the world only ever yaws; the horizon stays level.
  if (vr) {
    const yaw = -flight.heading + anchor.yaw, c = Math.cos(yaw), s = Math.sin(yaw);
    rig.rotation.set(0, yaw, 0);
    rig.position.set(flight.pos.x - (anchor.x * c + anchor.z * s), flight.pos.y - EYE, flight.pos.z - (-anchor.x * s + anchor.z * c));
    eye.copy(body.head).applyEuler(rig.rotation).add(rig.position);
    suit.group.rotation.y = -anchor.yaw; suit.group.position.set(anchor.x, 0, anchor.z);
  } else {
    const dive = speed > 6 ? Math.asin(clamp(vel.y / speed, -1, 1)) : 0;
    const lean = state === 'ready' ? -0.62 : flight.mode === 'canopy' ? -0.12 : dive * 0.55 + 0.02;
    euler.set(damp(euler.x, lean, 4, dt), -flight.heading, moving ? -flight.bank * 0.62 : damp(euler.z, 0, 5, dt));
    rig.rotation.copy(euler);
    // Your head sinks under g, floats when unloaded, and swings a little under the canopy
    lift = damp(lift, settings.effects && moving ? clamp((flight.load - 1) * -0.035, -0.07, 0.04) : 0, 5, dt);
    rig.rotation.x += feel.x + lift * 0.6; rig.rotation.y += feel.y; rig.rotation.z += feel.z + (settings.effects ? Math.sin(clock * 1.3) * 0.035 * flight.canopy * moving : 0);
    camera.position.set(0, EYE + lift, 0);
    rig.position.set(0, -EYE, 0).applyEuler(rig.rotation).add(flight.pos);
    eye.copy(flight.pos);
    const fov = clamp(78 + power * 17 + (settings.effects ? feel.kick : 0), 78, 106);
    if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = damp(camera.fov, fov, 5, dt); camera.updateProjectionMatrix(); }
    // Pose the arms to match the controls
    const f = flight, up = state === 'ready' ? 0 : 1, sp = up * f.spread;
    for (const [side, hand] of [[-1, local.left], [1, local.right]]) hand.set(side * (0.3 + 0.27 * sp), EYE - 0.62 + 0.4 * sp + up * (f.pitch * 0.12 - side * f.bank * 0.22), -0.12 - 0.4 * sp);
    local.head.set(0, EYE, 0); suit.group.position.set(0, 0, 0); suit.group.rotation.y = 0;
  }
  suit.update(dt, { head: local.head, left: local.left, right: local.right, speed, flying: moving && flight.mode === 'suit' ? 1 : 0, spread: flight.spread, canopy: state === 'landed' ? 0 : flight.canopy });

  // 4. World, sound, touch
  U.uFlyer.value.copy(flight.pos); U.uFlyDir.value.set(Math.sin(flight.heading), -Math.cos(flight.heading));
  scenery.update(dt, eye, vel, run.next);
  if (scenery.landmarks.scared && state === 'flying') audio.wings();
  const rush = clamp(1 - gap / 30, 0, 1) * (moving ? 1 : 0);
  let nearL = rush, nearR = rush, side = 0;
  if (moving) {
    const hl = flight.pos.y - world.height(flight.pos.x - rx * 14, flight.pos.z - rz * 14), hr = flight.pos.y - world.height(flight.pos.x + rx * 14, flight.pos.z + rz * 14);
    if (hl < hr) nearR *= 0.4; else nearL *= 0.4;
    camera.getWorldQuaternion(rig.userData.q ||= new THREE.Quaternion());
    if (vr && speed > 1) side = tmp.set(1, 0, 0).applyQuaternion(rig.userData.q).dot(vel) / speed;
  }
  // How boxed in are we? Walls on both sides bring up the echo.
  const wall = (d) => clamp((world.height(flight.pos.x + rx * d, flight.pos.z + rz * d) - flight.pos.y) / 40, 0, 1);
  const suitUp = state === 'flying' && flight.mode === 'suit';
  audio.update({ speed: moving ? speed : 5, side, near: [nearL, nearR], spread: flight.spread, canopy: flight.canopy, enclosed: (wall(-90) + wall(90)) / 2, slow: feel.scale,
    music: { playing: state !== 'crashed' && state !== 'menu', speed: suitUp ? speed / 60 : 0, flow: suitUp ? score.flow : 0, near: suitUp ? rush : 0 } });
  if (state === 'ready' && clock > beatAt) { beatAt = clock + (hold > 0 ? 0.62 : 1.05); audio.heartbeat(0.55); body.pulse(0.18, 50); } // nerves on the ledge
  if (vr && state === 'flying' && clock > hapticAt) {
    hapticAt = clock + 0.05;
    const buffet = flight.mode === 'suit' ? power * 0.16 + Math.abs(flight.load - 1) * 0.06 + rush * 0.35 : 0.03;
    body.pulse(buffet * (0.6 + Math.random() * 0.8), 45);
  }

  // 5. Displays
  const strain = state === 'flying' && settings.comfort && vr ? clamp(Math.abs(flight.yawRate) * 1.7 + Math.abs(flight.load - 1) * 0.18 - 0.12, 0, 1) : 0;
  tight = damp(tight, strain, 4, dt);
  white = state === 'crashed' ? Math.min(1, white + dt * 6) : Math.max(0, white - dt * 1.6);
  hud.setVeil(tight, white);
  const agl = Math.max(0, Math.round(flight.pos.y - EYE - world.surface(flight.pos.x, flight.pos.z)));
  const stats = { speed: Math.round(speed * 3.6), agl: moving ? agl : 0, score: Math.round(score.points).toLocaleString('en'), mult: score.multiplier, gates: settings.gates ? `${run.gates}/${world.gates.length}` : '–' };
  const pullNow = state === 'flying' && flight.mode === 'suit' && -flight.pos.z > FINISH_S - 150;
  if (vr) {
    hud.panel.mesh.parent !== suit.group && suit.group.add(hud.panel.mesh, hud.wrist.mesh);
    hud.placePanel(local.head); suit.group.add(hud.toast.mesh); hud.tick(real, local.head);
    hud.drawWrist(clock, stats, local.left, suit.arms[0].elbow, local.head);
    if (pullNow) hud.show('OPEN PARACHUTE', [body.usingHands ? 'Pinch both hands' : 'Squeeze both grips']);
    else if (state === 'flying') hud.hide();
    else if (state === 'landed') hud.show(landing.title.toUpperCase(), [...landing.lines.filter((_, i) => i !== 2), body.usingHands ? 'Pinch both hands to go again' : 'Pull a trigger to go again']);
  } else drawScreen(stats, pullNow, real);
  renderer.render(scene, camera);
}

let shown = '';
function drawScreen(stats, pullNow, dt) {
  shownScore += (score.points - shownScore) * Math.min(1, dt * 9); if (score.points - shownScore < 1) shownScore = score.points; // counts up
  $('score').textContent = Math.round(shownScore).toLocaleString('en');
  if ($('mult').textContent !== `×${stats.mult}`) {
    const up = stats.mult > +$('mult').textContent.slice(1); $('mult').textContent = `×${stats.mult}`;
    if (up) $('mult').animate([{ transform: 'scale(1.45)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }
  $('flow').style.transform = `scaleX(${score.flow.toFixed(3)})`;
  $('edge').style.opacity = state === 'flying' && settings.effects ? clamp(score.flow * 0.5 + feel.trauma * 0.5, 0, 0.8) : 0;
  $('speed').textContent = stats.speed; $('agl').textContent = stats.agl; $('gates').textContent = stats.gates;
  const touch = matchMedia('(pointer: coarse)').matches;
  const [title, text, label] = state === 'ready' ? ['', touch ? 'Drag to steer. Up climbs, down dives.\nFly close to the rock to score.' : 'Steer with the mouse or arrow keys. Hold Shift to tuck and dive.\nFly close to the rock to score.', 'Jump']
    : pullNow ? ['Open your parachute', '', 'Pull'] : state === 'landed' ? [landing.title, landing.lines.join('\n'), 'Fly again'] : ['', '', ''];
  const key = title + text + label;
  if (key === shown) return;
  shown = key;
  $('msg-title').textContent = title; $('msg-text').textContent = text; $('act').textContent = label; $('msg').hidden = !key;
}

function resize() {
  if (inVR()) return;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * (0.6 + 0.4 * governor.level));
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

// ── Start ────────────────────────────────────────────────────
const progress = (f) => { $('bar').style.transform = `scaleX(${f})`; };
try {
  resize();
  await scenery.build(progress);
  await scenery.setSky(settings.sky, (f) => progress(0.65 + f * 0.35));
  world = scenery.world; flight = new Flight(world); pacer = new Pacer(scene, world); audio.setMusic(settings.music);
  scenery.showGates(settings.gates);
  await setupVRButton();
  toMenu();
  renderer.setAnimationLoop(frame);
  if (debug) window.wingsuit = { frame, feel, pacer, audio, reward, get score() { return score; }, rig, suit, flight, world, scenery, renderer, body, settings, scene, camera, get state() { return state; }, get run() { return run; } };
} catch (e) {
  console.error(e);
  $('note').textContent = `The mountain didn’t load: ${e.message}. Reload to try again.`;
}
