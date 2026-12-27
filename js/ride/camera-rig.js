import * as THREE from 'three/webgpu';
import { clamp, lerp, smooth, KIND } from './route.js';

// Where the rider looks from. The front seat is fixed to the car; the head is not: it looks into the bend, holds the
// horizon against part of the bank, and follows quick rotations with a little give, as a neck does.

const COMFORT = {
  // roll: share of a bank the head takes out; follow: how fast it turns with the car (1/s); fov: widening with speed;
  // vignette: closing of the edges per rad/s; blur: share of the speed blur; shake
  off: { roll: 0, follow: 26, fov: 20, vignette: 0, blur: 1.15, shake: 1, look: 0.35 },
  mild: { roll: 0.4, follow: 12, fov: 11, vignette: 0.28, blur: 0.8, shake: 0.25, look: 0.55 },
  strong: { roll: 0.8, follow: 7, fov: 2, vignette: 0.75, blur: 0.3, shake: 0, look: 0.65 }
};

const Y = new THREE.Vector3(0, 1, 0);

class CameraRig {
  constructor(camera, route) {
    this.camera = camera;
    this.route = route;
    this.mode = 'auto'; // auto | front | chase
    this.comfort = 'mild';
    this.shot = null;
    this.view = '';
    this.quat = new THREE.Quaternion();
    this.spin = 0; // smoothed angular velocity of the view (rad/s)
    this.shake = 0;
    this.fov = 74;
    this.shots = route.marks.filter((m) => m.type === 'shot');
    this.P = new THREE.Vector3(); this.F = new THREE.Vector3(); this.U = new THREE.Vector3(); this.R = new THREE.Vector3();
    this.eye = new THREE.Vector3(); this.target = new THREE.Vector3(); this.up = new THREE.Vector3();
    this._a = new THREE.Vector3(); this._b = new THREE.Vector3(); this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion();
    this.focus = new THREE.Vector3();
  }

  frame(s, leg, trick = 0) {
    const { route, P, F, U, R } = this;
    route.position(s, P, leg);
    route.vec(route.fwd, s, F, leg).normalize();
    route.vec(route.up, s, U, leg).normalize();
    if (trick) U.applyAxisAngle(F, trick);
    R.crossVectors(F, U).normalize();
    U.crossVectors(R, F);
  }

  // Up, with `share` of the lean towards or away from the horizon taken out (none upside down or on vertical track)
  level(up, forward, share, inverted) {
    const flat = this._a.copy(Y).addScaledVector(forward, -forward.y);
    const steep = flat.length();
    if (steep < 0.12) return up;
    flat.divideScalar(steep);
    const k = share * (1 - inverted) * smooth((steep - 0.25) / 0.5) * smooth((flat.dot(up) + 0.1) / 0.6);
    return up.lerp(flat, k).normalize();
  }

  currentShot(s) {
    if (this.mode !== 'auto') return null;
    return this.shots.find((m) => s >= m.s && s < m.s + m.len) || null;
  }

  update(dt, { s, leg, speed, clock, trick = 0, slow = 1, snap = false }) {
    const { route, camera, P, F, U, R, eye, target, up } = this;
    const c = COMFORT[this.comfort];
    const shot = this.currentShot(s);
    const view = shot ? shot.view : this.mode === 'chase' ? 'chase' : 'front';
    const cut = snap || view !== this.view || shot !== this.shot;
    this.view = view; this.shot = shot;
    const inverted = clamp(route.value(route.inv, s, leg), 0, 1);
    this.frame(s, leg, trick);
    const front = view === 'front';
    const along = shot ? (s - shot.s) / shot.len : 0;

    if (front) {
      eye.copy(P).addScaledVector(U, 0.66).addScaledVector(F, -0.12);
      route.position(s + clamp(speed * 0.34, 8, 34), target, leg);
      const lead = this._b.copy(target).sub(P).normalize();
      // carried (beams) or falling: look where the car points
      const look = route.kind[Math.min(route.count - 1, Math.round(s))] === KIND.beam || lead.dot(F) < 0.3 ? 0 : c.look;
      const dir = this._b.lerp(F, 1 - look).normalize();
      up.copy(U);
      this.level(up, dir, c.roll, inverted);
      target.copy(eye).add(dir);
    } else if (view === 'chase' || view === 'edge') {
      const back = view === 'edge' ? 10 : 25, high = view === 'edge' ? 3.6 : 5.4;
      route.position(s - back, eye, leg);
      const u = route.vec(route.up, s - back, this._b, leg).normalize();
      this.level(u, F, 0.55 + c.roll * 0.4, inverted * (this.comfort === 'strong' ? 0.4 : 1));
      eye.addScaledVector(u, high);
      up.copy(u);
      route.position(s + (view === 'edge' ? 14 : 5), target, leg).addScaledVector(u, view === 'edge' ? -1 : 1.2);
    } else if (view === 'orbit') {
      const a = Math.atan2(-F.x, F.z) + Math.PI + (shot.from ?? -0.8) + along * (shot.sweep ?? 2.4);
      const far = shot.far ?? 19;
      eye.set(P.x + Math.sin(a) * far, P.y + (shot.high ?? 4) + 3 * Math.sin(along * Math.PI), P.z - Math.cos(a) * far);
      target.copy(P).addScaledVector(F, -7);
      up.copy(Y);
    } else if (view === 'skim') {
      const flat = this._b.set(R.x, 0, R.z).normalize();
      eye.copy(P).addScaledVector(flat, 9.5).addScaledVector(F, 11 - along * 9); eye.y = Math.max(P.y + 0.6, 3.1);
      target.copy(P).addScaledVector(F, -4); target.y += 0.2;
      up.copy(Y);
    } else if (view === 'heli') {
      const flat = this._b.set(R.x, 0, R.z).normalize(), side = shot.side ?? 1;
      eye.copy(P).addScaledVector(flat, side * ((shot.off ?? 24) - along * 8)).addScaledVector(F, -(shot.back ?? 30) + along * 16);
      eye.y = P.y + (shot.high ?? 9);
      target.copy(P).addScaledVector(F, 18);
      up.copy(Y);
    } else { // static: a camera left standing beside the track
      eye.fromArray(shot.at);
      target.copy(P);
      if (shot.look) target.lerp(this._b.fromArray(shot.look), 0.5);
      up.copy(Y);
    }

    this._m.lookAt(eye, target, up);
    this._q.setFromRotationMatrix(this._m);
    if (cut) { this.quat.copy(this._q); this.spin = 0; } else {
      const turnedFrom = this.quat.clone();
      this.quat.slerp(this._q, 1 - Math.exp(-dt * (front ? c.follow : view === 'static' ? 9 : 10)));
      const spin = dt > 0 ? turnedFrom.angleTo(this.quat) / dt : 0;
      this.spin += (spin - this.spin) * (1 - Math.exp(-dt * 4));
    }
    camera.position.copy(eye);
    camera.quaternion.copy(this.quat);
    if (this.shake > 0.001) {
      this.shake *= Math.exp(-dt * 5);
      const k = this.shake * c.shake;
      camera.position.addScaledVector(R, Math.sin(clock * 47) * 0.09 * k).addScaledVector(U, Math.sin(clock * 61 + 1) * 0.12 * k);
      camera.quaternion.multiply(this._q.setFromAxisAngle(this._a.set(0, 0, 1), Math.sin(clock * 53) * 0.012 * k));
    }
    const wide = clamp((speed - 35) / 75, 0, 1);
    const fov = (front ? 74 + c.fov * wide : view === 'static' ? (shot.fov ?? 52) : 60 + c.fov * 0.5 * wide) - (1 - slow) * 9;
    this.fov = cut ? fov : lerp(this.fov, fov, 1 - Math.exp(-dt * 3.5));
    // Portrait screens: keep the horizontal view wide enough to see the track bend
    const vertical = camera.aspect < 1 ? Math.min(98, 2 * Math.atan(Math.tan(this.fov * Math.PI / 360) / Math.max(0.62, camera.aspect)) * 180 / Math.PI) : this.fov;
    if (Math.abs(camera.fov - vertical) > 0.005) { camera.fov = vertical; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld(true);

    route.position(s + 60, this.focus, leg);
    return { front, view, cut, comfort: c };
  }
}

export { CameraRig, COMFORT };
