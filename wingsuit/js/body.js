// Your body → flight input. Arms are the wings:
//   wide = glide · tucked to your sides = dive · both up = flare/climb · one lower = turn that way
import * as THREE from 'three';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const spanOf = (l, r) => Math.hypot(r.x - l.x, r.z - l.z);

// Arms out wide and roughly level?
export const armsWide = (l, r) => spanOf(l, r) > 1.0 && Math.abs(l.y - r.y) < 0.35;

// Remember this player's wingspan and natural arm height.
export const calibrate = (head, l, r) => ({ span: spanOf(l, r), drop: (l.y + r.y) / 2 - head.y });

// Positions are in rig space: +x right, +y up, -z ahead.
export function armsToInput(head, l, r, cal) {
  const spread = smooth(0.35, 0.88, spanOf(l, r) / cal.span);
  const raise = (l.y + r.y) / 2 - head.y - cal.drop;
  const tilt = Math.atan2(l.y - r.y, Math.max(0.35, spanOf(l, r))); // right hand lower = bank right
  const dead = Math.sign(tilt) * Math.max(0, Math.abs(tilt) - 0.04);
  return { spread, pitch: clamp(raise / (raise > 0 ? 0.42 : 0.5), -1, 1), bank: clamp(dead * 1.55, -1, 1) * (0.35 + 0.65 * spread) };
}

// One stick for everything: forward = dive, back = flare, sideways = turn.
export const stickToInput = (x, y) => ({ spread: 1 - Math.max(0, -y) * 0.9, pitch: y, bank: x });

// Reads the headset, controllers and hands each frame.
export class XRBody extends EventTarget {
  constructor(renderer, rig) {
    super();
    this.renderer = renderer;
    this.head = new THREE.Vector3(0, 1.6, 0);
    this.headQuat = new THREE.Quaternion();
    this.sides = { left: { pos: new THREE.Vector3(-0.3, 0.9, 0) }, right: { pos: new THREE.Vector3(0.3, 0.9, 0) } };
    this.offset = { x: 0, z: 0, yaw: 0 };
    for (let i = 0; i < 2; i++) {
      const src = { ctrl: renderer.xr.getController(i), grip: renderer.xr.getControllerGrip(i), hand: renderer.xr.getHand(i) };
      rig.add(src.ctrl, src.grip, src.hand);
      const on = (type, fn) => src.ctrl.addEventListener(type, fn);
      on('connected', (e) => {
        src.side = this.sides[e.data.handedness];
        if (src.side) Object.assign(src.side, { src, input: e.data, held: false, pressed: [] });
      });
      on('disconnected', () => { if (src.side?.src === src) src.side.src = src.side.input = null; });
      const hold = (value) => { if (src.side) src.side.held = value; if (value && this.sides.left.held && this.sides.right.held) this.dispatchEvent(new Event('bothgrips')); };
      on('squeezestart', () => hold(true)); on('squeezeend', () => hold(false));
      on('selectstart', () => { if (src.side?.input?.hand) hold(true); else this.dispatchEvent(new Event('trigger')); });
      on('selectend', () => { if (src.side?.input?.hand) hold(false); });
    }
  }

  get usingHands() { return !!(this.sides.left.input?.hand || this.sides.right.input?.hand); }

  update(frame) {
    const pose = frame?.getViewerPose(this.renderer.xr.getReferenceSpace());
    if (pose) { this.head.copy(pose.transform.position); this.headQuat.copy(pose.transform.orientation); }
    this.tracked = !!pose;
    this.stick = { x: 0, y: 0 };
    for (const side of Object.values(this.sides)) {
      const { src, input } = side;
      if (!src || !input) continue;
      const wrist = input.hand && src.hand.joints?.wrist;
      // When tracking drops out (hands behind you), the last known pose is kept.
      if (wrist?.visible) side.pos.copy(wrist.position);
      else if (!input.hand && src.grip.visible) side.pos.copy(src.grip.position);
      const pad = input.gamepad;
      if (!pad) continue;
      const [x, y] = [pad.axes[2] || 0, pad.axes[3] || 0];
      if (Math.hypot(x, y) > Math.max(0.12, Math.hypot(this.stick.x, this.stick.y))) this.stick = { x, y };
      for (const [index, name] of [[3, 'stickclick'], [4, 'recenter'], [5, 'restart']]) {
        const down = !!pad.buttons[index]?.pressed;
        if (down && !side.pressed[index]) this.dispatchEvent(new Event(name));
        side.pressed[index] = down;
      }
    }
  }

  // Which way the player is facing in the room, in radians (0 = -z, + = right).
  get headYaw() { const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.headQuat); return Math.atan2(f.x, -f.z); }

  pulse(strength, ms = 40, only) {
    for (const [name, side] of Object.entries(this.sides)) {
      if (only && only !== name) continue;
      side.input?.gamepad?.hapticActuators?.[0]?.pulse?.(clamp(strength, 0, 1), ms)?.catch?.(() => {});
    }
  }
}
