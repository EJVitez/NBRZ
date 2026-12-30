// Risk and reward, as pure logic so it can be tested in Node.
//
// Flying close to rock fills "flow", flow raises the multiplier (×1 … ×8), and the multiplier
// scales everything you earn. Climb away to safety and it drains; crash and it's gone.
export const CLOSE = 22;              // metres from rock that count as close
export const MEDALS = [['Gold', 60000], ['Silver', 32000], ['Bronze', 12000]];
const GRACE = 1.6;                    // seconds you may drift away before flow drains

export class Score {
  constructor() { this.points = 0; this.flow = 0; this.best = 1; this.nearMisses = 0; this.away = 0; this.close = 0; }

  get multiplier() { return 1 + Math.floor(this.flow * 7 + 1e-6); }
  get medal() { return MEDALS.find(([, need]) => this.points >= need)?.[0] ?? null; }

  // gap: metres to the nearest rock. speed: m/s.
  update(dt, gap, speed) {
    if (gap < CLOSE) {
      const nerve = 1 - gap / CLOSE; // 0 at the limit, 1 touching
      this.away = 0; this.close += dt;
      this.flow = Math.min(1, this.flow + dt * (0.035 + nerve * 0.16));
      this.points += dt * speed * (0.4 + nerve * 2) * this.multiplier;
    } else {
      this.away += dt;
      if (this.away > GRACE) this.flow = Math.max(0, this.flow - dt * 0.2);
    }
    this.best = Math.max(this.best, this.multiplier);
  }

  #bonus(base) { const got = base * this.multiplier; this.points += got; return got; }
  gate() { this.flow = Math.min(1, this.flow + 0.06); return this.#bonus(200); }
  nearMiss() { this.nearMisses++; this.flow = Math.min(1, this.flow + 0.1); return this.#bonus(150); }
  crash() { this.flow = 0; this.away = 0; }
  land(distance) { const got = Math.round(Math.max(0, 1 - distance / 80) * 5000 / 50) * 50; this.points += got; return got; }
}
