// Wind is most of the sensation of speed. Everything is synthesised: each ear gets its own
// wind that follows airspeed and where you turn your head, plus flapping fabric and a hiss
// when rock goes past close by.
export class Audio {
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.out = ctx.createGain(); this.out.gain.value = 0;
    const limiter = ctx.createDynamicsCompressor();
    this.out.connect(limiter).connect(ctx.destination);

    const noise = ctx.createBuffer(1, ctx.sampleRate * 5, ctx.sampleRate), d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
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
  update({ speed, side, near, spread, canopy }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, set = (param, v, k = 0.07) => param.setTargetAtTime(v, t, k);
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
    o.connect(g).connect(this.out); o.start(t); o.stop(t + length + 0.05);
  }

  // Each gate climbs a pentatonic scale while you keep the streak alive.
  gate(streak) {
    if (!this.ctx) return;
    const scale = [0, 3, 5, 7, 10], n = Math.min(streak, 14), f = 293.66 * 2 ** ((scale[n % 5] + 12 * Math.floor(n / 5)) / 12);
    this.#tone(f, 0, 1.3, 0.22); this.#tone(f * 1.5, 0.07, 1.1, 0.13); this.#tone(f * 2, 0.14, 0.9, 0.07, 'triangle');
  }

  beep(high) { if (this.ctx) this.#tone(high ? 1320 : 880, 0, high ? 0.5 : 0.14, 0.2); }

  burst(freq, length, level) { // parachute opening, impacts
    if (!this.ctx) return;
    const { ctx } = this, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), t = ctx.currentTime;
    const b = ctx.createBuffer(1, ctx.sampleRate * length, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2;
    src.buffer = b; f.type = 'lowpass'; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(freq / 5, t + length);
    g.gain.value = level; src.connect(f).connect(g).connect(this.out); src.start();
  }
}
