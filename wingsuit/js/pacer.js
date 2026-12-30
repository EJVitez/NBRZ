// The pilot ahead: flies the line a few seconds in front of you, trailing smoke. They give the
// canyon a human scale and show the way without an arrow on the screen.
import * as THREE from 'three';
import { Flight, autopilot, EYE } from './flight.js';
import { FINISH_S, LEDGE_Y } from './world.js';
import { PILOT, propMaterial } from './landmarks.js';
import { ATMOSPHERE, OUTPUT, U } from './scenery.js';

const N = 90, LEAD = 62; // smoke points; metres ahead

export class Pacer {
  constructor(scene, world) {
    this.world = world; this.flight = new Flight(world); this.on = false;
    this.mesh = new THREE.Mesh(PILOT(), propMaterial(U)); this.mesh.rotation.order = 'YXZ'; scene.add(this.mesh);
    const g = new THREE.BufferGeometry(), side = [], age = [], idx = [];
    this.pos = new THREE.BufferAttribute(new Float32Array(N * 6), 3).setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < N; i++) { side.push(-1, 1); age.push(i / (N - 1), i / (N - 1)); if (i) idx.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2); }
    g.setAttribute('position', this.pos); g.setAttribute('side', new THREE.Float32BufferAttribute(side, 1)); g.setAttribute('age', new THREE.Float32BufferAttribute(age, 1)); g.setIndex(idx);
    this.smoke = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { ...U, uFade: { value: 0 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        attribute float side, age; varying float vS, vA; varying vec3 vP;
        void main() {
          vec3 to = position - cameraPosition; vS = side; vA = age * smoothstep(3.0, 16.0, length(to)); vP = position;
          vec3 across = normalize(cross(to, vec3(0.0, 0.0, 1.0)) + 1e-4);
          vP += across * side * (0.14 + age * 1.5); vA *= smoothstep(1.0, 0.45, age) / max(age, 0.05);
          gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
        }`,
      fragmentShader: /* glsl */`
        ${ATMOSPHERE} uniform sampler2D uNoise; uniform float uFade; varying float vS, vA; varying vec3 vP;
        void main() {
          float n = texture2D(uNoise, vP.zy / 13.0 + vP.x / 17.0).b;
          vec3 col = vec3(1.0, 0.42, 0.20) * (uSunCol * 0.32 + uAmb * 0.9);
          gl_FragColor = vec4(haze(col, vP, cameraPosition), (1.0 - vS * vS) * vA * (0.35 + n) * 0.55 * uFade);
          ${OUTPUT}
        }`,
    }));
    this.smoke.frustumCulled = false; this.smoke.renderOrder = 17; scene.add(this.smoke);
    this.hide();
  }

  hide() { this.on = false; this.mesh.visible = this.smoke.visible = false; }

  #begin() { this.on = true; this.mesh.visible = this.smoke.visible = true; this.fade = 0; this.puff = 0; this.#clear(); }
  #clear() { const p = this.flight.pos; for (let i = 0; i < N * 2; i++) this.pos.setXYZ(i, p.x, p.y, p.z); }
  jump() { this.flight.launch(0.4, LEDGE_Y + EYE, -0.55); for (let i = 0; i < 60; i++) this.flight.step(1 / 60, autopilot(this.flight, this.world.gates)); this.#begin(); }
  resume(gate) { this.flight.resume(gate); for (let i = 0; i < 60; i++) this.flight.step(1 / 60, autopilot(this.flight, this.world.gates)); this.#begin(); }

  update(dt, playerZ, moving) {
    if (!this.on) return;
    const f = this.flight, s = -f.pos.z, lead = playerZ - f.pos.z;
    // Eases off or speeds up so you always have someone to chase
    const pace = Math.min(1.7, Math.max(0.35, 1 + (LEAD - lead) / 70));
    if (moving && f.step(dt * pace, autopilot(f, this.world.gates))) return this.hide();
    this.fade += ((s < FINISH_S - 60 ? 1 : 0) - this.fade) * Math.min(1, dt * 1.5);
    if (s > FINISH_S && this.fade < 0.02) return this.hide();
    const v = f.vel, sp = Math.hypot(v.x, v.y, v.z) || 1, x = f.pos.x + 5, y = f.pos.y + 2.5;
    this.mesh.position.set(x, y, f.pos.z);
    this.mesh.rotation.set(Math.asin(v.y / sp) + 0.12, -f.heading, -f.bank * 0.9);
    this.mesh.scale.setScalar(Math.max(0.001, this.fade));
    this.puff -= dt;
    if (this.puff <= 0) { this.puff = 0.045; this.pos.array.copyWithin(6, 0, (N - 1) * 6); }
    this.pos.setXYZ(0, x, y, f.pos.z + 1.2); this.pos.setXYZ(1, x, y, f.pos.z + 1.2);
    this.pos.needsUpdate = true;
    this.smoke.material.uniforms.uFade.value = this.fade;
  }
}
