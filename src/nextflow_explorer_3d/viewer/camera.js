import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { PointerLockControls } from 'three/addons/PointerLockControls.js';

const FLY_SPEED = 22;
const EYE = 1.6;
// clips the pipe voxels right beside the eye while riding
const RIDE_NEAR = 2;

/** Resample a polyline every 0.5 units and box-filter it three times, so right-angle pipe corners become curves. */
function smoothPath(path, step = 0.5, radius = 3) {
  const pts = [path[0].clone()];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const n = Math.ceil(a.distanceTo(path[i]) / step);
    for (let k = 1; k <= n; k++) pts.push(a.clone().lerp(path[i], k / n));
  }
  let cur = pts;
  for (let pass = 0; pass < 3; pass++) {
    cur = cur.map((p, i) => {
      if (i === 0 || i === cur.length - 1) return p;
      const lo = Math.max(0, i - radius);
      const hi = Math.min(cur.length - 1, i + radius);
      const sum = new THREE.Vector3();
      for (let j = lo; j <= hi; j++) sum.add(cur[j]);
      return sum.divideScalar(hi - lo + 1);
    });
  }
  return cur;
}

/** Orbit and first-person fly cameras over one PerspectiveCamera, plus animated focus and rides. */
export class CameraRig {
  constructor(camera, dom) {
    this.camera = camera;
    this.baseNear = camera.near;
    this.dom = dom;
    this.orbit = new OrbitControls(camera, dom);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.screenSpacePanning = false;
    this.orbit.maxPolarAngle = Math.PI * 0.495;
    this.fly = new PointerLockControls(camera, dom);
    this.mode = 'orbit';
    this.keys = new Set();
    this.tween = null;
    this.ride = null;
    this.onModeChange = () => {};
    this.onRideEnd = () => {};
    window.addEventListener('keydown', (e) => {
      if (e.target.closest('input, textarea, select')) return;
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    this.fly.addEventListener('lock', () => this.onModeChange());
    this.fly.addEventListener('unlock', () => this.onModeChange());
  }

  setMode(mode) {
    if (mode === this.mode) return;
    this.stopRide();
    this.mode = mode;
    if (mode === 'fly') {
      this.orbit.enabled = false;
      this.fly.lock();
    } else {
      if (this.fly.isLocked) this.fly.unlock();
      const dir = new THREE.Vector3();
      this.camera.getWorldDirection(dir);
      this.orbit.target.copy(this.camera.position).addScaledVector(dir, 40);
      this.orbit.enabled = true;
    }
    this.onModeChange();
  }

  get locked() {
    return this.fly.isLocked;
  }

  /** Glide so the box [x,y,z,w,h,d] fills the view. */
  focusBox(box, { instant = false } = {}) {
    this.stopRide();
    const [x, y, z, w, h, d] = box;
    const target = new THREE.Vector3(x + w / 2, y + h / 2, z + d / 2);
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    // The side panels cover about a fifth of the width, so fit to what is left.
    const fitW = (Math.max(w, 6) / 2 / Math.tan(hfov / 2)) * 1.3;
    const fitD = (Math.max(d, 6) / 2 / Math.tan(vfov / 2)) * 1.1;
    const offset = new THREE.Vector3(-0.2, 0.85, 1).normalize().multiplyScalar(Math.max(fitW, fitD, 14) + h);
    const position = target.clone().add(offset);
    if (instant) {
      this.camera.position.copy(position);
      this.orbit.target.copy(target);
      this.camera.lookAt(target);
      return;
    }
    this.tween = {
      t: 0,
      duration: 0.9,
      fromPos: this.camera.position.clone(),
      toPos: position,
      fromTarget: this.mode === 'orbit' ? this.orbit.target.clone() : this.lookPoint(),
      toTarget: target,
    };
  }

  lookPoint() {
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    return this.camera.position.clone().addScaledVector(dir, 20);
  }

  /** Fly the camera along a list of points, just above the pipe, looking ahead. */
  rideAlong(path, onEnd) {
    this.tween = null;
    if (path.length < 2) return;
    const points = smoothPath(path);
    const lengths = [0];
    for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + points[i].distanceTo(points[i - 1]));
    const total = lengths.at(-1);
    this.ride = { points, lengths, total, travelled: 0, speed: total / THREE.MathUtils.clamp(total / 22, 3, 14), onEnd, look: null };
    this.orbit.enabled = false;
    this.setNear(RIDE_NEAR);
  }

  setNear(near) {
    this.camera.near = near;
    this.camera.updateProjectionMatrix();
  }

  stopRide() {
    if (!this.ride) return;
    this.ride = null;
    this.setNear(this.baseNear);
    if (this.mode === 'orbit') {
      this.orbit.target.copy(this.lookPoint());
      this.orbit.enabled = true;
    }
  }

  pointAt(distance) {
    const { points, lengths, total } = this.ride;
    const d = THREE.MathUtils.clamp(distance, 0, total);
    let i = 1;
    while (i < lengths.length - 1 && lengths[i] < d) i++;
    const t = (d - lengths[i - 1]) / Math.max(1e-6, lengths[i] - lengths[i - 1]);
    return points[i - 1].clone().lerp(points[i], t);
  }

  update(dt) {
    if (this.ride) {
      const r = this.ride;
      r.travelled += r.speed * dt;
      const pos = this.pointAt(r.travelled).add(new THREE.Vector3(0, EYE, 0));
      const ahead = this.pointAt(r.travelled + 8).add(new THREE.Vector3(0, EYE * 0.7, 0));
      r.look = r.look ? r.look.lerp(ahead, Math.min(1, dt * 5)) : ahead;
      this.camera.position.copy(pos);
      this.camera.lookAt(r.look);
      if (r.travelled >= r.total) {
        const done = r.onEnd;
        this.stopRide();
        done?.();
      }
      return;
    }
    if (this.tween) {
      const tw = this.tween;
      tw.t = Math.min(1, tw.t + dt / tw.duration);
      const k = tw.t < 0.5 ? 2 * tw.t * tw.t : 1 - Math.pow(-2 * tw.t + 2, 2) / 2;
      this.camera.position.lerpVectors(tw.fromPos, tw.toPos, k);
      const target = tw.fromTarget.clone().lerp(tw.toTarget, k);
      if (this.mode === 'orbit') this.orbit.target.copy(target);
      this.camera.lookAt(target);
      if (tw.t >= 1) this.tween = null;
      if (this.mode === 'orbit') this.orbit.update();
      return;
    }
    if (this.mode === 'orbit') {
      this.orbit.update();
      return;
    }
    const speed = FLY_SPEED * (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 4 : 1) * dt;
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    const right = new THREE.Vector3().crossVectors(forward, this.camera.up).normalize();
    const move = new THREE.Vector3();
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) move.add(forward);
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) move.sub(forward);
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) move.add(right);
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) move.sub(right);
    if (this.keys.has('Space') || this.keys.has('KeyE')) move.y += 1;
    if (this.keys.has('KeyC') || this.keys.has('KeyQ') || this.keys.has('ControlLeft')) move.y -= 1;
    if (move.lengthSq() > 0) this.camera.position.addScaledVector(move.normalize(), speed);
    if (this.camera.position.y < 0.6) this.camera.position.y = 0.6;
  }
}
