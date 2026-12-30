// In-headset displays: a wrist altimeter like the ones wingsuit pilots wear, and a floating
// panel used only while you're standing or need to act. Plus the comfort vignette.
import * as THREE from 'three';

const FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';

function canvasPlane(w, h, width) {
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, width * h / w), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }));
  mesh.renderOrder = 30; mesh.visible = false;
  return { mesh, tex, g: canvas.getContext('2d'), w, h };
}

export class Hud {
  constructor(rig, camera) {
    this.wrist = canvasPlane(320, 200, 0.13);
    this.panel = canvasPlane(1024, 512, 1.5);
    this.panel.mesh.material.depthTest = false;
    this.toast = canvasPlane(768, 160, 1.15); this.toast.mesh.material.depthTest = false; this.toastAge = 9;
    rig.add(this.wrist.mesh, this.panel.mesh, this.toast.mesh);
    this.next = 0;

    // A sphere around the head that darkens the edges of view during hard turns, and fades to white on a crash.
    this.veil = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.ShaderMaterial({
      uniforms: { uTight: { value: 0 }, uWhite: { value: 0 } }, side: THREE.BackSide, transparent: true, depthTest: false, depthWrite: false,
      vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform float uTight, uWhite; varying vec3 vD;
        void main() {
          float ang = acos(clamp(-normalize(vD).z, -1.0, 1.0));
          float edge = mix(1.45, 0.62, uTight);
          float a = smoothstep(edge - 0.22, edge + 0.12, ang) * smoothstep(0.0, 0.15, uTight) * 0.94;
          gl_FragColor = vec4(vec3(uWhite * 0.93), max(a, uWhite));
        }`,
    }));
    this.veil.renderOrder = 100; this.veil.frustumCulled = false;
    camera.add(this.veil);
  }

  setVeil(tight, white) {
    const u = this.veil.material.uniforms; u.uTight.value = tight; u.uWhite.value = white;
    this.veil.visible = tight > 0.005 || white > 0.005;
  }

  // Short-lived score note, below eye level so it never covers where you're going.
  pop(text) {
    const { g, tex, w, h } = this.toast; this.toastAge = 0;
    g.clearRect(0, 0, w, h); g.textAlign = 'center'; g.font = `900 104px ${FONT}`;
    g.shadowColor = 'rgba(4,8,12,.8)'; g.shadowBlur = 18; g.fillStyle = '#f0f0f0'; g.fillText(text, w / 2, 116, w - 40);
    tex.needsUpdate = true;
  }

  tick(dt, head) {
    const m = this.toast.mesh, a = this.toastAge += dt;
    m.visible = a < 1.3; if (!m.visible) return;
    m.material.opacity = Math.min(1, (1.3 - a) * 3);
    m.scale.setScalar(1 + 0.35 * Math.exp(-a * 14)); // lands with a snap, no wobble
    m.position.set(head.x, head.y - 0.62 + a * 0.07, head.z - 2.4);
  }

  drawWrist(time, stats, hand, elbow, head) {
    const { mesh, g, tex, w, h } = this.wrist;
    mesh.visible = true;
    mesh.position.copy(hand).lerp(elbow, 0.35); mesh.position.y += 0.085;
    mesh.up.set(0, 1, 0); mesh.lookAt(mesh.parent.localToWorld(head.clone()));
    if (time < this.next) return;
    this.next = time + 0.15;
    g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(6,9,12,.86)'; g.beginPath(); g.roundRect(0, 0, w, h, 26); g.fill();
    const cell = (label, value, x, y, color = '#f0f0f0') => {
      g.fillStyle = '#93a1ad'; g.font = `400 24px ${FONT}`; g.fillText(label, x, y);
      g.fillStyle = color; g.font = `700 58px ${FONT}`; g.fillText(value, x, y + 54);
    };
    cell('KM/H', stats.speed, 24, 34, '#8EF0A4'); cell('ABOVE GROUND', `${stats.agl} m`, 150, 34, stats.agl < 15 ? '#ffb36b' : '#f0f0f0');
    cell('FLOW', `×${stats.mult}`, 24, 126, stats.mult > 1 ? '#44D4E8' : '#f0f0f0'); cell('SCORE', stats.score, 150, 126);
    tex.needsUpdate = true;
  }

  // Text panel ahead of the player. progress 0..1 draws a bar.
  show(title, lines = [], progress = 0) {
    const p = this.panel, key = title + lines.join('|') + progress.toFixed(2);
    p.mesh.visible = true;
    if (key === p.key) return;
    p.key = key;
    const { g, w, h } = p;
    g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(5,8,11,.78)'; g.beginPath(); g.roundRect(0, 0, w, h, 40); g.fill();
    g.textAlign = 'center';
    g.fillStyle = '#f0f0f0'; g.font = `900 104px ${FONT}`; g.fillText(title, w / 2, 130, w - 80);
    g.font = `400 48px ${FONT}`;
    lines.forEach((l, i) => { g.fillStyle = i ? '#a9b6c1' : '#d6e6ee'; g.fillText(l, w / 2, 222 + i * 66, w - 80); });
    if (progress > 0) {
      const grad = g.createLinearGradient(80, 0, w - 80, 0); grad.addColorStop(0, '#8EF0A4'); grad.addColorStop(0.5, '#44D4E8'); grad.addColorStop(1, '#2B9EFF');
      g.fillStyle = grad; g.beginPath(); g.roundRect(80, h - 52, (w - 160) * Math.min(1, progress), 18, 9); g.fill();
    }
    p.tex.needsUpdate = true;
  }

  hide() { this.panel.mesh.visible = false; }

  placePanel(head, distance = 2.3) { this.panel.mesh.position.set(head.x, head.y + 0.02, head.z - distance); }
}
