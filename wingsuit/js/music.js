// A score that plays you. Four parts run in lockstep the whole time, and only their volume
// changes: pads always, bass as you gain speed, arpeggio as your flow builds, drums when you're
// right against the rock. It's in D minor, the same key as the gate chimes.
const BPM = 104, STEP = 60 / BPM / 4;
const CHORDS = [[50, 57, 62, 65], [46, 53, 58, 65], [41, 53, 60, 69], [48, 55, 60, 64]]; // Dm B♭ F C
const ARP = [0, 2, 3, 1, 2, 3, 2, 1, 0, 2, 3, 2, 1, 3, 2, 3];
const hz = (n) => 440 * 2 ** ((n - 69) / 12);

export class Music {
  constructor(ctx, out, noise) {
    this.ctx = ctx; this.noise = noise; this.step = 0; this.next = ctx.currentTime + 0.1; this.on = true;
    this.master = ctx.createGain(); this.master.gain.value = 0;
    this.tone = ctx.createBiquadFilter(); this.tone.type = 'lowpass'; this.tone.frequency.value = 900;
    this.tone.connect(this.master).connect(out);
    this.level = { pad: 0, bass: 0, arp: 0, drums: 0 }; this.part = {};
    for (const k of Object.keys(this.level)) { const g = this.part[k] = ctx.createGain(); g.gain.value = 0; g.connect(k === 'drums' ? this.master : this.tone); }
  }

  // Everything 0..1. Call every frame; it books notes a little ahead of time.
  update({ playing, speed, flow, near }) {
    const { ctx } = this, now = ctx.currentTime, fade = (p, v, k) => p.setTargetAtTime(v, now, k);
    this.level = { pad: 0.5, bass: Math.min(1, Math.max(0, speed - 0.35) * 1.8) * 0.5, arp: Math.min(1, flow * 1.7) * 0.34, drums: Math.min(1, Math.max(0, flow - 0.22) * 1.6 + near * 0.35 * (flow > 0.15)) * 0.62 };
    for (const k in this.part) fade(this.part[k].gain, this.level[k], this.level[k] > this.part[k].gain.value ? 0.6 : 1.6);
    const ducked = now < (this.quiet || 0);
    fade(this.master.gain, !this.on || !playing ? 0 : ducked ? 0.06 : 0.5, ducked ? 0.03 : 0.7);
    fade(this.tone.frequency, 700 + speed * 1800 + flow * 4200, 0.4);
    if (this.next < now) { const late = Math.ceil((now - this.next) / STEP); this.step += late; this.next += late * STEP; }
    while (this.next < now + 0.22) { if (this.on && playing) this.#play(this.step, this.next); this.step++; this.next += STEP; }
  }

  duck() { this.quiet = this.ctx.currentTime + 0.5; } // step back so an impact can be heard

  #voice(part, type, note, t, length, level, attack = 0.005, detune = 0) {
    const { ctx } = this, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = hz(note); o.detune.value = detune;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(level, t + attack); g.gain.setTargetAtTime(0, t + length * 0.6, length * 0.18);
    o.connect(g).connect(this.part[part]); o.start(t); o.stop(t + length * 1.8);
  }
  #hit(t, freq, type, length, level) {
    const { ctx } = this, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = this.noise; f.type = type; f.frequency.value = freq; g.gain.setValueAtTime(level, t); g.gain.exponentialRampToValueAtTime(1e-3, t + length);
    s.connect(f).connect(g).connect(this.part.drums); s.start(t, (this.step * 0.37) % 4); s.stop(t + length);
  }

  #play(step, t) {
    const i = step % 16, chord = CHORDS[Math.floor(step / 32) % 4], { bass, arp, drums } = this.level;
    if (step % 32 === 0) chord.forEach((n, k) => { const len = STEP * 34; this.#voice('pad', 'sawtooth', n, t, len, 0.075, 0.9, k * 3 - 5); this.#voice('pad', 'triangle', n + 12, t, len, 0.05, 1.3, 6 - k * 4); });
    if (bass > 0.02 && [0, 3, 6, 8, 11, 14].includes(i)) this.#voice('bass', 'sawtooth', chord[0] - 12, t, STEP * 2, 0.3);
    if (arp > 0.02) this.#voice('arp', 'square', chord[ARP[i]] + 12, t, STEP * 1.6, i % 4 ? 0.1 : 0.16);
    if (drums > 0.02) {
      if (i % 8 === 0 || i === 6) { // big low drum
        const o = this.ctx.createOscillator(), g = this.ctx.createGain(); o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.16);
        g.gain.setValueAtTime(0.95, t); g.gain.exponentialRampToValueAtTime(1e-3, t + 0.42); o.connect(g).connect(this.part.drums); o.start(t); o.stop(t + 0.45);
      }
      if (i % 8 === 4) this.#hit(t, 1700, 'bandpass', 0.2, 0.8);
      this.#hit(t, 7000, 'highpass', i % 2 ? 0.03 : 0.06, i % 2 ? 0.1 : 0.2);
    }
  }
}
