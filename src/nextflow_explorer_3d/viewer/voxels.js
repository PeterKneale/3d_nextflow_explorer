import * as THREE from 'three';
import { KIND_COLORS, dataColor, hashColor, processKind } from './palette.js';

const ROLE_FIXED = 0;
const ROLE_BODY = 1;
const PIPE_SCALE = 0.5;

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
  }
  add(x, y, z, color, { scale = 1, owner = -1, role = ROLE_FIXED, shade = 1 } = {}) {
    this.pos.push(x + 0.5, y + 0.5, z + 0.5);
    this.scale.push(scale);
    const j = jitter(x, y, z);
    this.color.push(color.r * j, color.g * j, color.b * j);
    this.owner.push(owner);
    this.role.push(role);
    this.shade.push(shade * j);
    return this.scale.length - 1;
  }
  get count() {
    return this.scale.length;
  }
  mesh(material) {
    const n = this.count;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, Math.max(1, n));
    mesh.count = n;
    for (let i = 0; i < n; i++) {
      const s = this.scale[i];
      _v.set(this.pos[3 * i], this.pos[3 * i + 1], this.pos[3 * i + 2]);
      _s.set(s, s, s);
      _m.compose(_v, _q, _s);
      mesh.setMatrixAt(i, _m);
      _c.setRGB(this.color[3 * i], this.color[3 * i + 1], this.color[3 * i + 2]);
      mesh.setColorAt(i, _c);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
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
  const r = 14;
  ctx.beginPath();
  ctx.roundRect(0, 0, width, 64, r);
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

function floorTexture(color) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2;
  const ctx = canvas.getContext('2d');
  const a = color.clone();
  const b = color.clone().multiplyScalar(0.9);
  ctx.fillStyle = `#${a.getHexString()}`;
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
    this.nodeColors = new Map();
    this.tints = new Map();
    this.build();
  }

  build() {
    const solid = new Batch();
    const root = this.nodes.get(this.world.meta.root);
    const depthOf = (n) => (n.parent ? depthOf(this.nodes.get(n.parent)) + 1 : 0);

    for (const node of this.world.nodes) {
      const idx = this.nodeIndex.get(node.id);
      const [x, y, z, w, h, d] = node.box;
      if (node.kind === 'workflow') {
        const color = node.id === root.id ? new THREE.Color('#2a3446') : hashColor(node.fqn, 0.35, 0.36 + 0.06 * depthOf(node));
        this.nodeColors.set(node.id, color);
        const floor = new THREE.Mesh(
          new THREE.BoxGeometry(w, 1, d),
          new THREE.MeshLambertMaterial({ map: floorTexture(color) }),
        );
        floor.material.map.repeat.set(w / 2, d / 2);
        floor.position.set(x + w / 2, y + 0.5, z + d / 2);
        floor.userData = { type: 'node', id: node.id };
        this.group.add(floor);
        this.proxies.push(floor);
        const wall = color.clone().multiplyScalar(0.7);
        const gates = new Set([...node.inputs, ...node.outputs].map((p) => p.pos.join(',')));
        for (let i = 0; i < w; i++) {
          for (const zz of [z, z + d - 1]) if (!gates.has(`${x + i},${y + 1},${zz}`)) solid.add(x + i, y + 1, zz, wall);
        }
        for (let k = 1; k < d - 1; k++) {
          for (const xx of [x, x + w - 1]) if (!gates.has(`${xx},${y + 1},${z + k}`)) solid.add(xx, y + 1, z + k, wall);
        }
        for (const p of [...node.inputs, ...node.outputs]) {
          solid.add(p.pos[0], p.pos[1], p.pos[2], dataColor(p.data_type));
          solid.add(p.pos[0], p.pos[1] + 1, p.pos[2], new THREE.Color('#e8edf5'), { scale: 0.8 });
        }
        const label = makeLabel(node.name, { height: node.id === root.id ? 6 : 3.2, color: '#fff7d6' });
        label.position.set(x + w / 2, y + 7 + (node.id === root.id ? 6 : 0), z + 2);
        label.userData = { kind: 'workflow', id: node.id, always: true };
        this.labels.push(label);
        continue;
      }
      if (node.kind === 'value') {
        const vkind = node.detail.value_kind;
        const color = new THREE.Color(KIND_COLORS[vkind] || KIND_COLORS.value);
        this.nodeColors.set(node.id, color);
        for (let i = 0; i < w; i++)
          for (let j = 0; j < h; j++)
            for (let k = 0; k < d; k++) solid.add(x + i, y + j, z + k, color, { owner: idx, role: ROLE_BODY, shade: (i + j + k) % 2 ? 0.85 : 1 });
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
              else if (j === h - 1) shade = (i === 0 || i === w - 1 || k === 0 || k === d - 1) ? 0.78 : 0.9;
              else {
                const along = i === 0 || i === w - 1 ? k : i;
                if (j % 2 === 1 && along % 2 === 1 && along > 0 && along < (i === 0 || i === w - 1 ? d - 1 : w - 1)) shade = 1.45;
              }
              solid.add(x + i, y + j, z + k, color, { owner: idx, role: ROLE_BODY, shade });
            }
      }
      for (const p of node.inputs) solid.add(p.pos[0], p.pos[1], p.pos[2], dataColor(p.data_type), { scale: 0.86 });
      for (const p of node.outputs) if (!p.hidden) solid.add(p.pos[0], p.pos[1], p.pos[2], dataColor(p.data_type), { scale: 0.86 });
      const proxy = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, h + 0.2, d + 0.2), new THREE.MeshBasicMaterial({ visible: false }));
      proxy.position.set(x + w / 2, y + h / 2, z + d / 2);
      proxy.userData = { type: 'node', id: node.id };
      this.group.add(proxy);
      this.proxies.push(proxy);
      const label = makeLabel(node.name, { height: node.kind === 'value' ? 0.9 : 1.2 });
      label.position.set(x + w / 2, y + h + 1.2, z + d / 2);
      label.userData = { kind: node.kind, id: node.id, range: node.kind === 'value' ? 45 : 80 };
      this.labels.push(label);
    }

    this.towerOwner = new Map();
    for (const source of this.world.config) {
      const [x, y, z, w, h, d] = source.tower;
      const color = hashColor(`config:${source.name}`, 0.5, 0.55);
      for (let i = 0; i < w; i++)
        for (let j = 0; j < h; j++)
          for (let k = 0; k < d; k++) {
            if (!(i === 0 || i === w - 1 || k === 0 || k === d - 1 || j === h - 1)) continue;
            const shade = j % 3 === 2 ? 0.7 : (i + k) % 2 ? 0.92 : 1.05;
            solid.add(x + i, y + j, z + k, color, { shade });
          }
      solid.add(x + 2, y + h, z + 2, new THREE.Color('#fff2a8'), { scale: 0.7 });
      const proxy = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ visible: false }));
      proxy.position.set(x + w / 2, y + h / 2, z + d / 2);
      proxy.userData = { type: 'tower', name: source.name };
      this.group.add(proxy);
      this.proxies.push(proxy);
      const label = makeLabel(source.name === 'base' ? 'config: base' : `profile: ${source.name}`, { height: 2.2, color: '#d8f3ff' });
      label.position.set(x + w / 2, y + h + 3, z + d / 2);
      label.userData = { kind: 'tower', always: true };
      this.labels.push(label);
    }

    this.solidBatch = solid;
    this.solid = solid.mesh(new THREE.MeshLambertMaterial());
    this.group.add(this.solid);
    this.baseColors = Float32Array.from(solid.color);

    const pipes = new Batch();
    const at = new Map();
    this.pipeEdges = [];
    for (const edge of this.edges) {
      const color = dataColor(edge.data_type);
      for (const [x, y, z] of pathVoxels(edge.path, false)) {
        const key = `${x},${y},${z}`;
        let i = at.get(key);
        if (i === undefined) {
          i = pipes.add(x, y, z, color, { scale: PIPE_SCALE });
          at.set(key, i);
          this.pipeEdges.push([]);
        }
        this.pipeEdges[i].push(edge.id);
      }
    }
    this.pipes = pipes.mesh(new THREE.MeshLambertMaterial());
    this.pipes.userData = { type: 'pipes' };
    this.group.add(this.pipes);
    for (const label of this.labels) this.group.add(label);

    this.highlight = null;
    this.overlay = new THREE.Group();
    this.group.add(this.overlay);
    this.beams = null;

    const [rx, , rz, rw, , rd] = root.box;
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(rw * 3 + 400, rd * 3 + 400),
      new THREE.MeshLambertMaterial({ color: '#141b27' }),
    );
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
      _c.setRGB(Math.min(1, base.r * s), Math.min(1, base.g * s), Math.min(1, base.b * s));
      this.solid.setColorAt(i, _c);
    }
    this.solid.instanceColor.needsUpdate = true;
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
        const key = `${x},${y},${z}`;
        if (seen.has(key)) continue;
        seen.add(key);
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
      const top = new THREE.Vector3(x + w / 2, y + h + 0.5, z + d / 2);
      const [nx, ny, nz, nw, nh, nd] = this.boxOf(nodeId);
      pts.push(top, new THREE.Vector3(nx + nw / 2, ny + nh, nz + nd / 2));
      cols.push(color.r, color.g, color.b, color.r, color.g, color.b);
    }
    const geometry = new THREE.BufferGeometry().setFromPoints(pts);
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    this.beams = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.75 }));
    this.group.add(this.beams);
  }

  /** Small roof markers driven by the active config: a flag where a process publishes, a cube where it has ext.* settings. */
  setConfigMarkers(effectiveFor) {
    for (const child of [...this.overlay.children]) {
      this.overlay.remove(child);
      child.geometry?.dispose();
    }
    const batch = new Batch();
    for (const node of this.world.nodes) {
      if (node.kind !== 'process') continue;
      const eff = effectiveFor(node);
      const [x, y, z, w, h, d] = node.box;
      const publish = eff.get('publishDir');
      if (publish && !/enabled\s*:\s*false/.test(publish.value)) {
        const px = x + w - 1, pz = z;
        for (let j = 0; j < 3; j++) batch.add(px, y + h + j, pz, new THREE.Color('#d9dde4'), { scale: 0.35 });
        batch.add(px - 1, y + h + 2, pz, new THREE.Color('#ff5a5a'), { scale: 0.8 });
      }
      if ([...eff.keys()].some((k) => k.startsWith('ext.'))) batch.add(x + 1, y + h, z + d - 2, new THREE.Color('#5ff0ff'), { scale: 0.6 });
    }
    if (batch.count) this.overlay.add(batch.mesh(new THREE.MeshLambertMaterial()));
  }

  updateLabels(camera, showLabels) {
    for (const label of this.labels) {
      if (!showLabels) {
        label.visible = false;
        continue;
      }
      if (label.userData.always) {
        label.visible = true;
        continue;
      }
      label.visible = camera.position.distanceTo(label.position) < (label.userData.range || 80);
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
