// Game feel for the flat screen: camera shake, field-of-view kicks and slow motion.
//
// Shake follows the approach from Squirrel Eiserloh's GDC talk: events add "trauma" (0–1), trauma
// drains steadily, and the shake is trauma squared, driven by smooth noise rather than random
// jumps. Small knocks stay subtle, big ones hit hard, and it always settles.
// None of this runs in a headset: there, moving the view for you causes motion sickness.
const wave = (t, a) => (Math.sin(t * 11.3 + a) + Math.sin(t * 17.9 + a * 2.3) * 0.7 + Math.sin(t * 29.1 + a * 4.1) * 0.4) / 2.1;

export class Feel {
  constructor() { this.reset(); }
  reset() { this.trauma = 0; this.kick = 0; this.slow = 0; this.t = 0; this.x = this.y = this.z = 0; this.scale = 1; }

  hit(trauma, kick = 0) { this.trauma = Math.min(1, this.trauma + trauma); this.kick = Math.max(this.kick, kick); }
  slowMotion(seconds) { this.slow = seconds; }

  // buffet: constant low rumble from airspeed, 0..1. Returns how fast time should run.
  update(dt, buffet, on) {
    this.t += dt;
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    this.kick *= Math.exp(-dt * 3.2);
    this.slow = Math.max(0, this.slow - dt);
    const s = on ? this.trauma ** 2 + buffet * 0.045 : 0;
    this.x = wave(this.t, 1) * s * 0.075; this.y = wave(this.t, 5) * s * 0.06; this.z = wave(this.t, 9) * s * 0.09;
    const target = on && this.slow > 0 ? 0.35 : 1;
    this.scale += (target - this.scale) * Math.min(1, dt * (target < 1 ? 22 : 5)); // snaps in, eases out
    return this.scale;
  }
}

// Watches the frame rate and trims scenery before it drops. A steady frame rate is the most
// important thing for comfort in a headset.
export class Governor {
  constructor(apply) { this.apply = apply; this.level = 1; this.time = 0; this.frames = 0; }
  tick(dt, vr) {
    this.time += dt; this.frames++;
    if (this.time < 2) return;
    const fps = this.frames / this.time; this.time = this.frames = 0;
    if (fps < (vr ? 66 : 42) && this.level > 0.35) { this.level = Math.max(0.35, this.level - 0.2); this.apply(this.level); }
  }
}
