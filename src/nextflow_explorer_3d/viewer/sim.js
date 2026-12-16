import * as THREE from 'three';
import { dataColor } from './palette.js';
import { pathPoints } from './voxels.js';

const RUNNING = new THREE.Color('#ffd84a');
const DONE = new THREE.Color('#58d68d');
const PACKET_SPEED = 30; // voxels per second at speed 1
const RUN_SECONDS = 1.2;

/** Tokens flow along every edge once; a process runs when all its connected inputs have arrived. */
export class Simulation {
  constructor(world, view, tracer, scene) {
    this.world = world;
    this.view = view;
    this.tracer = tracer;
    this.scene = scene;
    this.nodes = view.nodes;
    this.speed = 1;
    this.playing = false;
    this.packets = [];
    this.group = new THREE.Group();
    scene.add(this.group);
    this.geometry = new THREE.BoxGeometry(0.8, 0.8, 0.8);
    this.materials = new Map();
    this.onChange = () => {};
    this.reset();
  }

  reset() {
    for (const p of this.packets) this.group.remove(p.mesh);
    this.packets = [];
    this.delivered = new Set();
    this.state = new Map();
    this.timers = new Map();
    this.time = 0;
    this.view.clearTints();
    this.started = false;
    this.onChange();
  }

  start() {
    if (!this.started) {
      this.started = true;
      for (const node of this.world.nodes) {
        if (node.kind === 'value') this.finish(node.id);
        else if (node.kind === 'process' && this.ready(node)) this.run(node.id);
      }
    }
    this.playing = true;
    this.onChange();
  }

  pause() {
    this.playing = false;
    this.onChange();
  }

  get counts() {
    let running = 0, done = 0;
    for (const s of this.state.values()) {
      if (s === 'running') running++;
      if (s === 'done') done++;
    }
    const total = this.world.nodes.filter((n) => n.kind === 'process').length;
    const doneProcesses = this.world.nodes.filter((n) => n.kind === 'process' && this.state.get(n.id) === 'done').length;
    return { running, done, doneProcesses, total, packets: this.packets.length };
  }

  ready(node) {
    for (let i = 0; i < node.inputs.length; i++) {
      const incoming = this.tracer.in(node.id, i, node.parent);
      if (incoming.some((e) => !this.delivered.has(e.id))) return false;
    }
    return true;
  }

  run(id) {
    if (this.state.has(id)) return;
    this.state.set(id, 'running');
    this.timers.set(id, RUN_SECONDS);
    this.view.setTint(id, RUNNING);
    this.dirty = true;
  }

  finish(id) {
    const node = this.nodes.get(id);
    this.state.set(id, 'done');
    if (node.kind === 'process') {
      this.view.setTint(id, this.view.nodeColors.get(id).clone().lerp(DONE, 0.55));
      this.dirty = true;
    }
    node.outputs.forEach((_, port) => this.emit(this.tracer.out(id, port, node.parent)));
  }

  emit(edges) {
    for (const edge of edges) {
      const points = pathPoints(edge.path);
      const lengths = [0];
      for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + points[i].distanceTo(points[i - 1]));
      const mesh = new THREE.Mesh(this.geometry, this.material(edge.data_type));
      mesh.position.copy(points[0]);
      mesh.visible = !this.view.hidden.has(`e:${edge.id}`);
      this.group.add(mesh);
      this.packets.push({ edge, points, lengths, travelled: 0, mesh });
    }
  }

  material(type) {
    if (!this.materials.has(type)) {
      const c = dataColor(type);
      this.materials.set(type, new THREE.MeshBasicMaterial({ color: c.clone().lerp(new THREE.Color('#ffffff'), 0.35) }));
    }
    return this.materials.get(type);
  }

  arrive(edge) {
    this.delivered.add(edge.id);
    const dst = this.nodes.get(edge.dst);
    if (dst.kind === 'process') {
      if (this.ready(dst)) this.run(dst.id);
      return;
    }
    if (dst.kind !== 'workflow') return;
    const inward = edge.scope !== dst.id;
    const feeding = this.tracer.in(dst.id, edge.dst_port, inward ? dst.parent : dst.id);
    if (feeding.some((e) => !this.delivered.has(e.id))) return;
    this.emit(this.tracer.out(dst.id, edge.dst_port, inward ? dst.id : dst.parent));
  }

  update(dt) {
    if (!this.playing) return;
    const step = dt * this.speed;
    this.time += step;
    for (const [id, left] of [...this.timers]) {
      const remaining = left - step;
      if (remaining <= 0) {
        this.timers.delete(id);
        this.finish(id);
      } else {
        this.timers.set(id, remaining);
      }
    }
    const arrived = [];
    for (const p of this.packets) {
      p.travelled += PACKET_SPEED * step * Math.max(1, p.lengths.at(-1) / 120);
      const total = p.lengths.at(-1);
      if (p.travelled >= total) {
        arrived.push(p);
        continue;
      }
      let i = 1;
      while (p.lengths[i] < p.travelled) i++;
      const t = (p.travelled - p.lengths[i - 1]) / Math.max(1e-6, p.lengths[i] - p.lengths[i - 1]);
      p.mesh.position.lerpVectors(p.points[i - 1], p.points[i], t);
    }
    if (arrived.length) {
      this.packets = this.packets.filter((p) => !arrived.includes(p));
      for (const p of arrived) {
        this.group.remove(p.mesh);
        this.arrive(p.edge);
      }
    }
    if (this.dirty) {
      this.view.applyColors();
      this.dirty = false;
      this.onChange();
    }
    if (!this.packets.length && !this.timers.size && this.started) {
      this.playing = false;
      this.onChange();
    }
  }
}
