// The wingsuit on your own body: sleeves, gloves, torso, and fabric wings that follow your
// hands, fill with air as you speed up, and flutter. Lives in rig (player) space.
import * as THREE from 'three';

const NU = 14, NV = 8;       // wing mesh resolution along the arm / down the body
const UPPER = 0.31, FORE = 0.31;
const v = () => new THREE.Vector3();
const Y = new THREE.Vector3(0, 1, 0);
const GREEN = new THREE.Color(0x8ef0a4), CYAN = new THREE.Color(0x44d4e8), BLUE = new THREE.Color(0x2b9eff), INK = new THREE.Color(0x14181d);

export class Suit {
  constructor() {
    this.group = new THREE.Group();
    this.time = 0; this.air = 0; this.prone = 0;
    const dark = new THREE.MeshLambertMaterial({ color: 0x3d4855 });
    const accent = new THREE.MeshLambertMaterial({ color: 0x2b9eff }), glove = new THREE.MeshLambertMaterial({ color: 0xdfe6ec });
    const limb = (r0, r1, mat = dark) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, 1, 12, 1), mat); this.group.add(m); return m; };
    this.arms = [-1, 1].map((side) => {
      const wing = new THREE.Mesh(this.#wingGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
      wing.frustumCulled = false;
      const mitt = new THREE.Mesh(new THREE.SphereGeometry(0.05, 14, 10), glove); mitt.scale.set(0.85, 0.6, 1.35);
      const joint = (r) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), dark); this.group.add(m); return m; };
      this.group.add(wing, mitt);
      return { side, wing, glove: mitt, upper: limb(0.062, 0.05), fore: limb(0.05, 0.036, accent), caps: [joint(0.063), joint(0.051)], shoulder: v(), elbow: v(), hand: v(), hip: v(), foot: v() };
    });
    this.torso = limb(0.17, 0.15); this.legs = [limb(0.085, 0.055), limb(0.085, 0.055)];
    this.#canopy();
    this.t = { a: v(), b: v(), c: v(), d: v(), axis: v() };
  }

  #wingGeometry() {
    const g = new THREE.BufferGeometry(), idx = [], col = [], c = new THREE.Color();
    for (let i = 0; i <= NU; i++) for (let j = 0; j <= NV; j++) {
      const u = i / NU, w = j / NV;
      if (w < 0.12 || u > 0.97) c.copy(INK);
      else if (Math.abs(w - 0.34) < 0.09) c.copy(INK).lerp(GREEN, 0.95);
      else c.copy(u < 0.5 ? BLUE : CYAN).lerp(u < 0.5 ? CYAN : GREEN, (u % 0.5) * 1.2).multiplyScalar(0.62);
      col.push(c.r, c.g, c.b);
      if (i < NU && j < NV) { const a = i * (NV + 1) + j, b = a + NV + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((NU + 1) * (NV + 1) * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    return g;
  }

  // Ram-air parachute overhead, hidden until you pull.
  #canopy() {
    const g = this.canopy = new THREE.Group(), pos = [], col = [], idx = [], N = 18, c = new THREE.Color();
    for (let i = 0; i <= N; i++) for (let j = 0; j <= 4; j++) {
      const t = i / N, a = (t - 0.5) * 1.75, w = j / 4;
      pos.push(Math.sin(a) * 5, Math.cos(a) * 5 + 1.5 + Math.sin(w * Math.PI) * 0.28 - w * 0.25, (w - 0.35) * 2.5 * (1 - 0.35 * Math.abs(t - 0.5) ** 2 * 4));
      c.copy(t < 0.5 ? BLUE : CYAN).lerp(t < 0.5 ? CYAN : GREEN, (t % 0.5) * 2); if (i % 4 === 0) c.lerp(new THREE.Color(1, 1, 1), 0.6);
      col.push(c.r, c.g, c.b);
      if (i < N && j < 4) { const k = i * 5 + j; idx.push(k, k + 5, k + 1, k + 5, k + 6, k + 1); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx); geo.computeVertexNormals();
    g.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })));
    const lines = [];
    for (let i = 0; i <= N; i += 2) for (const j of [0, 3]) { const k = (i * 5 + j) * 3; lines.push(pos[k], pos[k + 1], pos[k + 2], i < N / 2 ? -0.22 : 0.22, 0, 0); }
    g.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lines, 3)), new THREE.LineBasicMaterial({ color: 0x20242a })));
    g.visible = false;
    this.group.add(g);
  }

  #span(mesh, a, b) { // stretch a unit cylinder from a to b
    const d = this.t.d.subVectors(b, a), len = d.length() || 1e-3;
    mesh.position.copy(a).addScaledVector(d, 0.5); mesh.scale.set(1, len, 1);
    mesh.quaternion.setFromUnitVectors(Y, d.divideScalar(len));
  }

  // head/left/right in rig space. flying: 0 standing … 1 prone in the air.
  update(dt, { head, left, right, speed, flying, spread, canopy }) {
    this.time += dt;
    this.prone += (flying - this.prone) * Math.min(1, dt * 2.2);
    this.air += (Math.min(1, speed / 38) * spread * flying - this.air) * Math.min(1, dt * 5);
    const { a, b, c, axis } = this.t, T = this.time;
    axis.set(0, -1, 0.06).lerp(a.set(0, -0.34, 0.94), this.prone).normalize(); // shoulders → feet

    for (const arm of this.arms) {
      const s = arm.side;
      arm.hand.copy(s < 0 ? left : right);
      arm.shoulder.set(s * 0.18, -0.24, 0.05 + 0.07 * this.prone).add(head);
      arm.hip.copy(arm.shoulder).addScaledVector(axis, 0.52); arm.hip.x = head.x + s * 0.14;
      arm.foot.copy(arm.shoulder).addScaledVector(axis, 1.3); arm.foot.x = head.x + s * 0.2;
      // Simple two-bone arm, elbow bending down and back
      a.subVectors(arm.hand, arm.shoulder);
      const len = Math.min(a.length(), UPPER + FORE), bend = Math.sqrt(Math.max(0, UPPER * UPPER - len * len / 4));
      b.set(s * 0.25, -0.7, 0.7).addScaledVector(a, -b.dot(a) / Math.max(1e-4, a.lengthSq())).normalize();
      arm.elbow.copy(arm.shoulder).addScaledVector(a, 0.5).addScaledVector(b, bend);
      this.#span(arm.upper, arm.shoulder, arm.elbow); this.#span(arm.fore, arm.elbow, arm.hand);
      arm.caps[0].position.copy(arm.shoulder); arm.caps[1].position.copy(arm.elbow);
      arm.glove.position.copy(arm.hand); arm.glove.quaternion.setFromUnitVectors(c.set(0, 0, 1), b.subVectors(arm.hand, arm.elbow).normalize());

      // Wing: from the arm (leading edge) to a line between wrist and thigh (trailing edge)
      const p = arm.wing.geometry.attributes.position, flutter = this.air * (0.006 + 0.016 * (1 - spread)) + 0.004;
      const span = arm.shoulder.distanceTo(arm.hand);
      for (let i = 0; i <= NU; i++) {
        const u = i / NU;
        if (u < 0.5) a.lerpVectors(arm.shoulder, arm.elbow, u * 2); else a.lerpVectors(arm.elbow, arm.hand, u * 2 - 1);
        b.copy(arm.hip).addScaledVector(axis, 0.3).lerp(arm.hand, u ** 1.35);
        b.addScaledVector(axis, 0.10 * Math.sin(Math.PI * u) * span);
        for (let j = 0; j <= NV; j++) {
          const w = j / NV;
          c.lerpVectors(a, b, w);
          const belly = Math.sin(Math.PI * Math.min(1, w * 1.1)) * Math.sin(Math.PI * Math.min(1, u * 0.9 + 0.1));
          c.y += belly * (0.085 * this.air - 0.05 * (1 - this.air));
          c.y += Math.sin(T * 41 + u * 9 + w * 13 + s) * flutter * w + Math.sin(T * 67 + u * 21 - w * 7) * flutter * 0.6 * w;
          p.setXYZ(i * (NV + 1) + j, c.x, c.y, c.z);
        }
      }
      p.needsUpdate = true;
      arm.wing.geometry.computeVertexNormals();
      arm.wing.visible = canopy < 0.5;
    }
    const [l, r] = this.arms;
    a.addVectors(l.shoulder, r.shoulder).multiplyScalar(0.5); b.addVectors(l.hip, r.hip).multiplyScalar(0.5);
    this.#span(this.torso, a.addScaledVector(axis, 0.06), b); this.torso.scale.z = 0.62;
    this.#span(this.legs[0], l.hip, l.foot); this.#span(this.legs[1], r.hip, r.foot);

    this.canopy.visible = canopy > 0;
    if (canopy > 0) {
      const open = 1 - (1 - canopy) ** 3;
      this.canopy.position.set(head.x, head.y - 0.15, head.z);
      this.canopy.scale.set(0.12 + 0.88 * open, 0.4 + 0.6 * open, 0.3 + 0.7 * open);
      this.canopy.rotation.z = Math.sin(T * 1.3) * 0.02;
    }
  }
}
