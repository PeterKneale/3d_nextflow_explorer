import * as THREE from 'three';
import { KIND_COLORS, dataColor, hashColor, processKind } from './palette.js';

const ROLE_FIXED = 0;
const ROLE_BODY = 1;
const PIPE_SCALE = 0.38;
export const DEFAULT_DIM_OPACITY = 0.15;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

function jitter(x, y, z) {
  let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
  h = (h >>> 0) % 1000;
  return 0.96 + (h / 1000) * 0.08;
}

class Batch {
  constructor() {
    this.pos = [];
    this.scale = [];
    this.color = [];
    this.owner = [];
    this.role = [];
    this.shade = [];
    this.key = [];
  }
  add(x, y, z, color, { scale = 1, owner = -1, role = ROLE_FIXED, shade = 1, key = '' } = {}) {
    this.pos.push(x + 0.5, y + 0.5, z + 0.5);
    this.scale.push(scale);
    const j = jitter(x, y, z);
    this.color.push(color.r * j, color.g * j, color.b * j);
    this.owner.push(owner);
    this.role.push(role);
    this.shade.push(shade * j);
    this.key.push(key);
    return this.scale.length - 1;
  }
  get count() {
    return this.scale.length;
  }
  matrix(i) {
    const s = this.scale[i];
    _v.set(this.pos[3 * i], this.pos[3 * i + 1], this.pos[3 * i + 2]);
    _s.set(s, s, s);
    return _m.compose(_v, _q, _s);
  }
  mesh(material) {
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, Math.max(1, this.count));
    mesh.count = this.count;
    for (let i = 0; i < this.count; i++) {
      mesh.setMatrixAt(i, this.matrix(i));
      mesh.setColorAt(i, _c.setRGB(this.color[3 * i], this.color[3 * i + 1], this.color[3 * i + 2]));
    }
    mesh.computeBoundingSphere();
    return mesh;
  }
}

/** One batch drawn as two instanced meshes: the normal voxels, and the dimmed ones see-through. Hidden ones are left out. */
class SplitMesh {
  constructor(batch, group, dimOpacity) {
    this.batch = batch;
    this.colors = Float32Array.from(batch.color);
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const capacity = Math.max(1, batch.count);
    this.normal = new THREE.InstancedMesh(geometry, new THREE.MeshLambertMaterial(), capacity);
    this.dim = new THREE.InstancedMesh(
      geometry,
      new THREE.MeshLambertMaterial({ transparent: true, opacity: dimOpacity, depthWrite: false }),
      capacity,
    );
    this.dim.renderOrder = 1;
    this.slot = new Int32Array(batch.count);
    this.inDim = new Uint8Array(batch.count);
    this.back = { normal: new Int32Array(capacity), dim: new Int32Array(capacity) };
    group.add(this.normal, this.dim);
    this.rebuild(() => 0);
  }

  get meshes() {
    return [this.normal, this.dim];
  }

  /** `state(i)` is 0 for normal, 1 for dimmed and 2 for hidden. */
  rebuild(state) {
    let n = 0;
    let d = 0;
    for (let i = 0; i < this.batch.count; i++) {
      const s = state(i);
      this.inDim[i] = s;
      if (s === 2) continue;
      const dim = s === 1;
      const mesh = dim ? this.dim : this.normal;
      const j = dim ? d++ : n++;
      this.slot[i] = j;
      (dim ? this.back.dim : this.back.normal)[j] = i;
      mesh.setMatrixAt(j, this.batch.matrix(i));
      mesh.setColorAt(j, _c.setRGB(this.colors[3 * i], this.colors[3 * i + 1], this.colors[3 * i + 2]));
    }
    this.normal.count = n;
    this.dim.count = d;
    for (const mesh of this.meshes) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.visible = mesh.count > 0;
    }
  }

  setColor(i, color) {
    this.colors[3 * i] = color.r;
    this.colors[3 * i + 1] = color.g;
    this.colors[3 * i + 2] = color.b;
    if (this.inDim[i] !== 2) (this.inDim[i] ? this.dim : this.normal).setColorAt(this.slot[i], color);
  }

  commitColors() {
    for (const mesh of this.meshes) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  /** The batch index behind a raycast hit on either mesh, or -1. */
  indexOf(mesh, instanceId) {
    if (mesh === this.normal) return this.back.normal[instanceId];
    if (mesh === this.dim) return this.back.dim[instanceId];
    return -1;
  }

  setDimOpacity(opacity) {
    this.dim.material.opacity = opacity;
  }
}

export function makeLabel(text, { height = 1.4, color = '#ffffff', background = 'rgba(12,18,28,0.78)', weight = 600 } = {}) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const font = `${weight} 44px Inter, "Helvetica Neue", Arial, sans-serif`;
  ctx.font = font;
  const width = Math.ceil(ctx.measureText(text).width) + 32;
  canvas.width = width;
  canvas.height = 64;
  ctx.font = font;
  ctx.fillStyle = background;
  ctx.beginPath();
  ctx.roundRect(0, 0, width, 64, 14);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 16, 34);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
  sprite.scale.set((height * width) / 64, height, 1);
  sprite.renderOrder = 10;
  return sprite;
}

/** Text painted flat on a district floor, reading north from the default camera. */
function makeFloorLabel(text, { height, maxWidth, color }) {
  const sprite = makeLabel(text, { color, background: 'rgba(8,12,20,0.35)' });
  const map = sprite.material.map;
  const aspect = map.image.width / map.image.height;
  const h = Math.min(height, maxWidth / aspect);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(h * aspect, h),
    new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 2;
  return mesh;
}

function floorTexture(color) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2;
  const ctx = canvas.getContext('2d');
  const b = color.clone().multiplyScalar(0.9);
  ctx.fillStyle = `#${color.getHexString()}`;
  ctx.fillRect(0, 0, 2, 2);
  ctx.fillStyle = `#${b.getHexString()}`;
  ctx.fillRect(0, 0, 1, 1);
  ctx.fillRect(1, 1, 1, 1);
  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function center(box) {
  const [x, y, z, w, h, d] = box;
  return new THREE.Vector3(x + w / 2, y + h, z + d / 2);
}

export class WorldView {
  constructor(world, scene) {
    this.world = world;
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.nodes = new Map(world.nodes.map((n) => [n.id, n]));
    this.nodeIndex = new Map(world.nodes.map((n, i) => [n.id, i]));
    this.edges = world.edges;
    this.proxies = [];
    this.labels = [];
    this.floors = new Map();
    this.nodeColors = new Map();
    this.tints = new Map();
    this.dimmed = new Set();
    this.hidden = new Set();
    this.dimOpacity = DEFAULT_DIM_OPACITY;
    this.markerSource = null;
    this.build();
  }

  build() {
    const solid = new Batch();
    const root = this.nodes.get(this.world.meta.root);
    const depthOf = (n) => (n.parent ? depthOf(this.nodes.get(n.parent)) + 1 : 0);

    for (const node of this.world.nodes) {
      const idx = this.nodeIndex.get(node.id);
      const key = `n:${node.id}`;
      const [x, y, z, w, h, d] = node.box;
      if (node.kind === 'workflow') {
        const color = node.id === root.id ? new THREE.Color('#2a3446') : hashColor(node.fqn, 0.35, 0.36 + 0.06 * depthOf(node));
        this.nodeColors.set(node.id, color);
        const floor = new THREE.Mesh(new THREE.BoxGeometry(w, 1, d), new THREE.MeshLambertMaterial({ map: floorTexture(color) }));
        floor.material.map.repeat.set(w / 2, d / 2);
        floor.position.set(x + w / 2, y + 0.5, z + d / 2);
        floor.userData = { type: 'node', id: node.id, key };
        this.group.add(floor);
        this.proxies.push(floor);
        this.floors.set(node.id, floor);
        const wall = color.clone().multiplyScalar(0.7);
        const gates = new Set([...node.inputs, ...node.outputs].map((p) => p.pos.join(',')));
        for (let i = 0; i < w; i++) {
          for (const zz of [z, z + d - 1]) if (!gates.has(`${x + i},${y + 1},${zz}`)) solid.add(x + i, y + 1, zz, wall, { key });
        }
        for (let k = 1; k < d - 1; k++) {
          for (const xx of [x, x + w - 1]) if (!gates.has(`${xx},${y + 1},${z + k}`)) solid.add(xx, y + 1, z + k, wall, { key });
        }
        for (const p of [...node.inputs, ...node.outputs]) {
          solid.add(p.pos[0], p.pos[1], p.pos[2], dataColor(p.data_type), { key });
          solid.add(p.pos[0], p.pos[1] + 1, p.pos[2], new THREE.Color('#e8edf5'), { scale: 0.8, key });
        }
        const label = makeFloorLabel(node.name, { height: node.id === root.id ? 4.5 : 3.5, maxWidth: w - 6, color: '#fff7d6' });
        const lh = label.geometry.parameters.height;
        label.position.set(x + 3 + label.geometry.parameters.width / 2, y + 1.03, z + 1.4 + lh / 2);
        label.userData = { kind: 'workflow', id: node.id, key, always: true };
        this.labels.push(label);
        continue;
      }
      if (node.kind === 'value') {
        const color = new THREE.Color(KIND_COLORS[node.detail.value_kind] || KIND_COLORS.value);
        this.nodeColors.set(node.id, color);
        for (let i = 0; i < w; i++)
          for (let j = 0; j < h; j++)
            for (let k = 0; k < d; k++) solid.add(x + i, y + j, z + k, color, { owner: idx, role: ROLE_BODY, shade: (i + j + k) % 2 ? 0.85 : 1, key });
      } else {
        const color = new THREE.Color(KIND_COLORS[processKind(node)]);
        this.nodeColors.set(node.id, color);
        for (let i = 0; i < w; i++)
          for (let j = 0; j < h; j++)
            for (let k = 0; k < d; k++) {
              const surface = i === 0 || i === w - 1 || j === 0 || j === h - 1 || k === 0 || k === d - 1;
              if (!surface) continue;
              let shade = 1;
              if (j === 0) shade = 0.62;
              else if (j === h - 1) shade = i === 0 || i === w - 1 || k === 0 || k === d - 1 ? 0.78 : 0.9;
              else {
                const along = i === 0 || i === w - 1 ? k : i;
                if (j % 2 === 1 && along % 2 === 1 && along > 0 && along < (i === 0 || i === w - 1 ? d - 1 : w - 1)) shade = 1.45;
              }
              solid.add(x + i, y + j, z + k, color, { owner: idx, role: ROLE_BODY, shade, key });
            }
      }
      for (const p of node.inputs) solid.add(p.pos[0], p.pos[1], p.pos[2], dataColor(p.data_type), { scale: 0.86, key });
      for (const p of node.outputs) if (!p.hidden) solid.add(p.pos[0], p.pos[1], p.pos[2], dataColor(p.data_type), { scale: 0.86, key });
      const proxy = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, h + 0.2, d + 0.2), new THREE.MeshBasicMaterial({ visible: false }));
      proxy.position.set(x + w / 2, y + h / 2, z + d / 2);
      proxy.userData = { type: 'node', id: node.id, key };
      this.group.add(proxy);
      this.proxies.push(proxy);
      const label = makeLabel(node.name, { height: node.kind === 'value' ? 0.9 : 1.2 });
      label.position.set(x + w / 2, y + h + 1.2, z + d / 2);
      label.userData = { kind: node.kind, id: node.id, key, range: node.kind === 'value' ? 45 : 80 };
      this.labels.push(label);
    }

    for (const source of this.world.config) {
      const key = `t:${source.name}`;
      const [x, y, z, w, h, d] = source.tower;
      const color = hashColor(`config:${source.name}`, 0.5, 0.55);
      for (let i = 0; i < w; i++)
        for (let j = 0; j < h; j++)
          for (let k = 0; k < d; k++) {
            if (!(i === 0 || i === w - 1 || k === 0 || k === d - 1 || j === h - 1)) continue;
            const shade = j % 3 === 2 ? 0.7 : (i + k) % 2 ? 0.92 : 1.05;
            solid.add(x + i, y + j, z + k, color, { shade, key });
          }
      solid.add(x + 2, y + h, z + 2, new THREE.Color('#fff2a8'), { scale: 0.7, key });
      const proxy = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ visible: false }));
      proxy.position.set(x + w / 2, y + h / 2, z + d / 2);
      proxy.userData = { type: 'tower', name: source.name, key };
      this.group.add(proxy);
      this.proxies.push(proxy);
      const label = makeLabel(source.name === 'base' ? 'config: base' : `profile: ${source.name}`, { height: 2.2, color: '#d8f3ff' });
      label.position.set(x + w / 2, y + h + 3, z + d / 2);
      label.userData = { kind: 'tower', key, always: true };
      this.labels.push(label);
    }

    this.solidBatch = solid;
    this.solid = new SplitMesh(solid, this.group, this.dimOpacity);

    const pipes = new Batch();
    const at = new Map();
    this.pipeEdges = [];
    for (const edge of this.edges) {
      const color = dataColor(edge.data_type);
      for (const [x, y, z] of pathVoxels(edge.path, false)) {
        const k = `${x},${y},${z}`;
        let i = at.get(k);
        if (i === undefined) {
          i = pipes.add(x, y, z, color, { scale: PIPE_SCALE });
          at.set(k, i);
          this.pipeEdges.push([]);
        }
        this.pipeEdges[i].push(edge.id);
      }
    }
    this.pipes = new SplitMesh(pipes, this.group, this.dimOpacity);
    for (const label of this.labels) this.group.add(label);

    this.highlight = null;
    this.overlay = new THREE.Group();
    this.group.add(this.overlay);
    this.beams = null;

    const [rx, , rz, rw, , rd] = root.box;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(rw * 3 + 400, rd * 3 + 400), new THREE.MeshLambertMaterial({ color: '#141b27' }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(rx + rw / 2, -0.02, rz + rd / 2);
    this.group.add(ground);
  }

  centerOf(id) {
    return center(this.nodes.get(id).box);
  }

  boxOf(id) {
    return this.nodes.get(id).box;
  }

  /** Everything a click can land on: the node and tower proxies, then both halves of the pipes. */
  get pickables() {
    return [...this.proxies, ...this.pipes.meshes];
  }

  /** What a raycast hit is: a node, a tower or a pipe, and whether it is dimmed; null for hidden things. */
  resolveHit(hit) {
    if (this.pipes.meshes.includes(hit.object)) {
      const i = this.pipes.indexOf(hit.object, hit.instanceId);
      const edges = (this.pipeEdges[i] || []).filter((e) => !this.hidden.has(`e:${e}`));
      const live = edges.find((e) => !this.dimmed.has(`e:${e}`));
      return edges.length ? { type: 'edge', id: live ?? edges[0], dimmed: live === undefined } : null;
    }
    const u = hit.object.userData;
    if (this.hidden.has(u.key)) return null;
    if (u.type === 'tower') return { type: 'tower', id: u.name, dimmed: this.dimmed.has(u.key) };
    if (u.type === 'node') return { type: 'node', id: u.id, dimmed: this.dimmed.has(u.key) };
    return null;
  }

  /** Recolour every building by a node -> colour function and re-apply the simulation tints. */
  recolor(colorFor) {
    for (const node of this.world.nodes) {
      if (node.kind === 'workflow') continue;
      const c = colorFor(node);
      if (c) this.nodeColors.set(node.id, c);
    }
    this.applyColors();
  }

  setTint(id, color) {
    if (color) this.tints.set(id, color);
    else this.tints.delete(id);
  }

  clearTints() {
    this.tints.clear();
    this.applyColors();
  }

  applyColors() {
    const b = this.solidBatch;
    const ids = this.world.nodes.map((n) => n.id);
    for (let i = 0; i < b.count; i++) {
      if (b.role[i] !== ROLE_BODY) continue;
      const id = ids[b.owner[i]];
      const base = this.tints.get(id) || this.nodeColors.get(id);
      const s = b.shade[i];
      this.solid.setColor(i, _c.setRGB(Math.min(1, base.r * s), Math.min(1, base.g * s), Math.min(1, base.b * s)));
    }
    this.solid.commitColors();
  }

  /** Dim every object whose key is in `keys` (n:<node>, e:<edge>, t:<tower>); a shared pipe voxel dims once all its edges do. */
  setDimmed(keys) {
    this.dimmed = new Set(keys);
    this.refresh();
  }

  /** Leave out every object whose key is in `keys`; a shared pipe voxel goes once all its edges are hidden. */
  setHidden(keys) {
    this.hidden = new Set(keys);
    this.refresh();
  }

  refresh() {
    const b = this.solidBatch;
    const { dimmed, hidden } = this;
    this.solid.rebuild((i) => (hidden.has(b.key[i]) ? 2 : dimmed.has(b.key[i]) ? 1 : 0));
    this.pipes.rebuild((i) => {
      const keys = this.pipeEdges[i].map((e) => `e:${e}`);
      if (keys.every((k) => hidden.has(k))) return 2;
      return keys.every((k) => hidden.has(k) || dimmed.has(k)) ? 1 : 0;
    });
    for (const floor of this.floors.values()) floor.visible = !hidden.has(floor.userData.key);
    this.applyDimOpacity();
    if (this.markerSource) this.setConfigMarkers(this.markerSource);
  }

  setDimOpacity(opacity) {
    this.dimOpacity = opacity;
    this.solid.setDimOpacity(opacity);
    this.pipes.setDimOpacity(opacity);
    this.applyDimOpacity();
  }

  applyDimOpacity() {
    for (const [id, floor] of this.floors) {
      const dim = this.dimmed.has(`n:${id}`);
      const m = floor.material;
      if (m.transparent !== dim) m.needsUpdate = true;
      m.transparent = dim;
      m.depthWrite = !dim;
      m.opacity = dim ? Math.max(this.dimOpacity, 0.08) : 1;
    }
    for (const label of this.labels) label.material.opacity = this.dimmed.has(label.userData.key) ? Math.min(1, this.dimOpacity * 2) : 1;
    for (const mesh of this.overlay.children) if (mesh.userData.dim) mesh.material.opacity = this.dimOpacity;
  }

  /** Draw the given edges again as larger glowing voxels. */
  highlightEdges(edgeIds, color = '#fff27a') {
    if (this.highlight) {
      this.group.remove(this.highlight);
      this.highlight.geometry.dispose();
      this.highlight.material.dispose();
      this.highlight = null;
    }
    if (!edgeIds.length) return;
    const batch = new Batch();
    const seen = new Set();
    const c = new THREE.Color(color);
    for (const id of edgeIds) {
      for (const [x, y, z] of pathVoxels(this.edges[id].path, true)) {
        const k = `${x},${y},${z}`;
        if (seen.has(k)) continue;
        seen.add(k);
        batch.add(x, y, z, c, { scale: 0.78 });
      }
    }
    this.highlight = batch.mesh(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85 }));
    this.group.add(this.highlight);
  }

  /** Lines from a config tower (or several) to the processes their selectors match. */
  showBeams(pairs) {
    if (this.beams) {
      this.group.remove(this.beams);
      this.beams.geometry.dispose();
      this.beams = null;
    }
    if (!pairs.length) return;
    const pts = [];
    const cols = [];
    for (const { source, nodeId } of pairs) {
      const t = this.world.config.find((s) => s.name === source);
      if (!t) continue;
      const [x, y, z, w, h, d] = t.tower;
      const color = hashColor(`config:${source}`, 0.7, 0.65);
      const [nx, ny, nz, nw, nh, nd] = this.boxOf(nodeId);
      pts.push(new THREE.Vector3(x + w / 2, y + h + 0.5, z + d / 2), new THREE.Vector3(nx + nw / 2, ny + nh, nz + nd / 2));
      cols.push(color.r, color.g, color.b, color.r, color.g, color.b);
    }
    const geometry = new THREE.BufferGeometry().setFromPoints(pts);
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    this.beams = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.75 }));
    this.group.add(this.beams);
  }

  /** Small roof markers driven by the active config: a flag where a process publishes, a cube where it has ext.* settings. */
  setConfigMarkers(effectiveFor) {
    this.markerSource = effectiveFor;
    for (const child of [...this.overlay.children]) {
      this.overlay.remove(child);
      child.geometry?.dispose();
      child.material?.dispose();
    }
    const normal = new Batch();
    const dim = new Batch();
    for (const node of this.world.nodes) {
      if (node.kind !== 'process' || this.hidden.has(`n:${node.id}`)) continue;
      const batch = this.dimmed.has(`n:${node.id}`) ? dim : normal;
      const eff = effectiveFor(node);
      const [x, y, z, w, h, d] = node.box;
      const publish = eff.get('publishDir');
      if (publish && !/enabled\s*:\s*false/.test(publish.value)) {
        for (let j = 0; j < 3; j++) batch.add(x + w - 1, y + h + j, z, new THREE.Color('#d9dde4'), { scale: 0.35 });
        batch.add(x + w - 2, y + h + 2, z, new THREE.Color('#ff5a5a'), { scale: 0.8 });
      }
      if ([...eff.keys()].some((k) => k.startsWith('ext.'))) batch.add(x + 1, y + h, z + d - 2, new THREE.Color('#5ff0ff'), { scale: 0.6 });
    }
    if (normal.count) this.overlay.add(normal.mesh(new THREE.MeshLambertMaterial()));
    if (dim.count) {
      const mesh = dim.mesh(new THREE.MeshLambertMaterial({ transparent: true, opacity: this.dimOpacity, depthWrite: false }));
      mesh.userData.dim = true;
      this.overlay.add(mesh);
    }
  }

  updateLabels(camera, showLabels) {
    for (const label of this.labels) {
      if (!showLabels || this.hidden.has(label.userData.key)) label.visible = false;
      else if (label.userData.always) label.visible = true;
      else label.visible = camera.position.distanceTo(label.position) < (label.userData.range || 80);
    }
  }
}

/** Integer voxels along an axis-aligned polyline; endpoints (the ports) only when asked. */
export function pathVoxels(path, withEnds) {
  const out = [];
  for (let s = 0; s + 1 < path.length; s++) {
    const a = path[s];
    const b = path[s + 1];
    const steps = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]), Math.abs(b[2] - a[2]));
    const dir = [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1]), Math.sign(b[2] - a[2])];
    for (let t = s === 0 ? 0 : 1; t <= steps; t++) out.push([a[0] + dir[0] * t, a[1] + dir[1] * t, a[2] + dir[2] * t]);
  }
  return withEnds ? out : out.slice(1, -1);
}

/** World-space points (voxel centres) of a path, for riding and packets. */
export function pathPoints(path) {
  return path.map(([x, y, z]) => new THREE.Vector3(x + 0.5, y + 0.5, z + 0.5));
}
