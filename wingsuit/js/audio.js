import { Music } from './music.js';

// Wind is most of the sensation of speed. Everything is synthesised: each ear gets its own
// wind that follows airspeed and where you turn your head, plus flapping fabric and a hiss
// when rock goes past close by.
export class Audio {
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.out = ctx.createGain(); this.out.gain.value = 0;
    const limiter = ctx.createDynamicsCompressor();
    this.mix = ctx.createBiquadFilter(); this.mix.type = 'lowpass'; this.mix.frequency.value = 20000; // closes in slow motion
    this.out.connect(this.mix).connect(limiter).connect(ctx.destination);
    // Canyon echo: loud between the walls, gone in open air
    const echo = ctx.createConvolver(), ir = ctx.createBuffer(2, ctx.sampleRate * 1.7, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const e = ir.getChannelData(c); for (let i = 0; i < e.length; i++) { const t = i / ctx.sampleRate; e[i] = (Math.random() * 2 - 1) * Math.exp(-t * 3.4) * (t < 0.045 ? t / 0.09 : 1); } }
    echo.buffer = ir;
    this.send = ctx.createGain(); this.wet = ctx.createGain(); this.wet.gain.value = 0;
    this.send.connect(echo).connect(this.wet).connect(this.out);

    const noise = ctx.createBuffer(1, ctx.sampleRate * 5, ctx.sampleRate), d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = noise; this.music = new Music(ctx, this.out, noise); this.music.on = this.musicOn ?? true;
    const layer = (type, freq, q, pan, offset) => {
      const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
      const filter = ctx.createBiquadFilter(); filter.type = type; filter.frequency.value = freq; filter.Q.value = q;
      const gain = ctx.createGain(); gain.gain.value = 0;
      const panner = ctx.createStereoPanner(); panner.pan.value = pan;
      src.connect(filter).connect(gain).connect(panner).connect(this.out);
      src.start(0, offset);
      return { filter, gain };
    };
    this.ears = [layer('bandpass', 500, 0.55, -0.85, 0), layer('bandpass', 500, 0.55, 0.85, 2.3)];
    this.rumble = layer('lowpass', 120, 0.4, 0, 1.1);
    this.near = [layer('highpass', 1800, 0.3, -0.9, 3.1), layer('highpass', 1800, 0.3, 0.9, 4.2)];
    this.flap = layer('bandpass', 170, 1.1, 0, 0.7);
    const lfo = this.lfo = ctx.createOscillator(); lfo.type = 'sawtooth'; lfo.frequency.value = 17;
    const depth = this.flapDepth = ctx.createGain(); depth.gain.value = 0;
    lfo.connect(depth).connect(this.flap.gain.gain); lfo.start();
    this.gust = 0;
  }

  volume(v) { if (this.ctx) this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.4); }

  // side: airflow across the head, -1 (into the left ear) … 1 (right). near: [left, right] 0..1
  update({ speed, side, near, spread, canopy, enclosed = 0, slow = 1, music }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, set = (param, v, k = 0.07) => param.setTargetAtTime(v, t, k);
    set(this.mix.frequency, slow < 0.9 ? 700 : 20000, slow < 0.9 ? 0.03 : 0.25); set(this.wet.gain, enclosed * 0.8, 0.4);
    this.music.update(music);
    this.gust += (Math.random() - 0.5 - this.gust) * 0.08;
    const s = Math.min(1.5, speed / 60), power = s * s;
    this.ears.forEach((ear, i) => {
      const facing = 1 + (i ? 1 : -1) * side * 0.7;
      set(ear.gain.gain, (0.012 + power * 0.42) * facing * (1 + this.gust * 1.1));
      set(ear.filter.frequency, 260 + s * 900 * (0.8 + facing * 0.25) + this.gust * 260);
    });
    set(this.rumble.gain.gain, power * 0.75); set(this.rumble.filter.frequency, 70 + s * 130);
    this.near.forEach((n, i) => { set(n.gain.gain, near[i] ** 2 * s * 0.4, 0.04); set(n.filter.frequency, 2600 - near[i] * 1500, 0.04); });
    const flap = power * (0.10 + 0.25 * (1 - spread)) * (1 - canopy * 0.8);
    set(this.flap.gain.gain, flap); set(this.flapDepth.gain, flap * 0.9); set(this.lfo.frequency, 11 + s * 13 + this.gust * 5);
  }

  #tone(freq, when, length, level, type = 'sine') {
    const { ctx } = this, o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + when;
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(level, t + 0.012); g.gain.exponentialRampToValueAtTime(1e-4, t + length);
    o.connect(g).connect(this.out); g.connect(this.send); o.start(t); o.stop(t + length + 0.05);
  }

  // Each gate climbs a pentatonic scale while you keep the streak alive.
  gate(streak) {
    if (!this.ctx) return;
    const scale = [0, 3, 5, 7, 10], n = Math.min(streak, 14), f = 293.66 * 2 ** ((scale[n % 5] + 12 * Math.floor(n / 5)) / 12);
    this.#tone(f, 0, 1.3, 0.22); this.#tone(f * 1.5, 0.07, 1.1, 0.13); this.#tone(f * 2, 0.14, 0.9, 0.07, 'triangle');
  }

  setMusic(on) { this.musicOn = on; if (this.music) this.music.on = on; }

  heartbeat(level) { if (!this.ctx) return; for (const [d, l] of [[0, 1], [0.24, 0.65]]) { this.#tone(52, d, 0.2, level * l); this.#tone(39, d, 0.24, level * l); } }

  // Air torn between you and the rock, sweeping past the ear it went by. side: -1 left, 1 right
  whoosh(side, level = 1) {
    if (!this.ctx) return;
    const { ctx } = this, t = ctx.currentTime, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), p = ctx.createStereoPanner();
    s.buffer = this.noise; f.type = 'bandpass'; f.Q.value = 1.3; f.frequency.setValueAtTime(2600, t); f.frequency.exponentialRampToValueAtTime(260, t + 0.7);
    g.gain.setValueAtTime(0.001, t); g.gain.exponentialRampToValueAtTime(0.95 * level, t + 0.09); g.gain.exponentialRampToValueAtTime(0.001, t + 0.8); p.pan.value = side * 0.8;
    s.connect(f).connect(g).connect(p).connect(this.out); p.connect(this.send); s.start(t, Math.random() * 3); s.stop(t + 0.85);
  }

  wings() { // a startled flock
    if (!this.ctx) return;
    for (let i = 0; i < 14; i++) { const { ctx } = this, t = ctx.currentTime + i * 0.055 + Math.random() * 0.04, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = this.noise; f.type = 'bandpass'; f.frequency.value = 900 + Math.random() * 900; g.gain.setValueAtTime(0.3 * (1 - i / 16), t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05); s.connect(f).connect(g).connect(this.out); s.start(t, Math.random() * 4); s.stop(t + 0.06); }
  }

  thud() { if (this.ctx) { this.#tone(62, 0, 0.5, 0.9); this.#tone(41, 0, 0.8, 0.8); this.music.duck(); } }

  beep(high) { if (this.ctx) this.#tone(high ? 1320 : 880, 0, high ? 0.5 : 0.14, 0.2); }

  burst(freq, length, level) { // parachute opening, impacts
    if (!this.ctx) return;
    const { ctx } = this, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), t = ctx.currentTime;
    const b = ctx.createBuffer(1, ctx.sampleRate * length, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2;
    src.buffer = b; f.type = 'lowpass'; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(freq / 5, t + length);
    g.gain.value = level; src.connect(f).connect(g).connect(this.out); g.connect(this.send); src.start();
  }
}
