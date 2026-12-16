import * as THREE from 'three';
import { CameraRig } from './camera.js';
import { DATA_COLORS, KIND_COLORS, KIND_LABELS, hashColor, processKind } from './palette.js';
import { Simulation } from './sim.js';
import { Tracer, effectiveConfig } from './trace.js';
import { Declutter, edgeKey, nodeKey, towerKey } from './declutter.js';
import { DEFAULT_DIM_OPACITY, WorldView, pathPoints } from './voxels.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const hex = (c) => `#${c.getHexString()}`;

const world = await (await fetch('world.json', { cache: 'no-store' })).json();
document.title = `${world.meta.name} · 3D Nextflow Explorer`;
$('pipeline-name').textContent = world.meta.name;

const canvas = $('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
const scene = new THREE.Scene();
const rootNode = world.nodes.find((n) => n.id === world.meta.root);
const worldSize = Math.max(rootNode.box[3], rootNode.box[5]);
scene.background = new THREE.Color('#0b111b');
scene.fog = new THREE.Fog('#0b111b', worldSize * 1.2, worldSize * 4 + 400);
const camera = new THREE.PerspectiveCamera(55, 1, 0.1, worldSize * 8 + 2000);
scene.add(new THREE.HemisphereLight('#d6e6ff', '#1c2433', 1.1));
const sun = new THREE.DirectionalLight('#ffffff', 1.5);
sun.position.set(-0.6, 1.4, 0.9);
scene.add(sun);

const view = new WorldView(world, scene);
const tracer = new Tracer(world);
const rig = new CameraRig(camera, canvas);
const sim = new Simulation(world, view, tracer, scene);
const nodes = view.nodes;
const profileNames = world.config.map((s) => s.name).filter((n) => n !== 'base');

const state = {
  selected: null, // { type: 'node' | 'edge' | 'tower', id }
  active: ['base', ...profileNames.filter((n) => ['local', 'standard'].includes(n)).slice(0, 1)],
  colorMode: 'kind',
  labels: true,
};

// ---------- colours ----------

function parseNumber(value, unit) {
  if (!value) return null;
  const v = value.value.replace(/[{}\s]/g, '');
  const m = v.match(/^(\d+(?:\.\d+)?)(?:\.?(KB|MB|GB|TB))?/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (unit !== 'memory') return n;
  const scale = { KB: 1 / 1048576, MB: 1 / 1024, GB: 1, TB: 1024 }[(m[2] || 'GB').toUpperCase()];
  return n * scale;
}

function containerTool(node) {
  const image = node.detail.containers?.[0];
  if (!image) return 'none';
  const last = image.split('/').at(-1);
  return last.split(/[:@]/)[0] || image;
}

const legendEntries = new Map();
const legendNodes = new Map();

function legendAdd(key, color, node) {
  if (!legendEntries.has(key)) {
    legendEntries.set(key, color);
    legendNodes.set(key, []);
  }
  legendNodes.get(key).push(node.id);
}

function colorFor(node) {
  if (node.kind === 'value') {
    const kind = KIND_COLORS[node.detail.value_kind] ? node.detail.value_kind : 'value';
    const color = new THREE.Color(KIND_COLORS[kind]);
    legendAdd(KIND_LABELS[kind], color, node);
    return color;
  }
  const mode = state.colorMode;
  let key = null;
  let color = null;
  if (mode === 'kind') {
    key = KIND_LABELS[processKind(node)];
    color = new THREE.Color(KIND_COLORS[processKind(node)]);
  } else if (mode === 'workflow') {
    const parent = nodes.get(node.parent);
    key = parent.name;
    color = hashColor(parent.fqn, 0.6, 0.55);
  } else if (mode === 'label') {
    key = node.detail.labels?.[0] || '(no label)';
    color = hashColor(`label:${key}`, 0.6, 0.55);
  } else if (mode === 'container') {
    key = containerTool(node);
    color = hashColor(`container:${key}`, 0.6, 0.55);
  } else {
    const eff = effectiveConfig(node, state.active);
    const n = parseNumber(eff.get(mode), mode);
    if (n === null) {
      key = 'not set';
      color = new THREE.Color('#596273');
    } else {
      const max = mode === 'cpus' ? 32 : 128;
      const t = Math.min(1, Math.log2(1 + n) / Math.log2(1 + max));
      color = new THREE.Color().setHSL(0.6 - 0.6 * t, 0.75, 0.52);
      key = mode === 'cpus' ? `${n} CPU` : `${+n.toFixed(2)} GB`;
    }
  }
  legendAdd(key, color, node);
  return color;
}

function recolor() {
  legendEntries.clear();
  legendNodes.clear();
  view.recolor(colorFor);
  const isValue = (k) => legendNodes.get(k).every((id) => nodes.get(id).kind === 'value');
  const sorted = [...legendEntries.entries()].sort((a, b) => {
    if (isValue(a[0]) !== isValue(b[0])) return isValue(a[0]) ? 1 : -1;
    const na = parseFloat(a[0]), nb = parseFloat(b[0]);
    return !isNaN(na) && !isNaN(nb) ? na - nb : a[0].localeCompare(b[0]);
  });
  $('color-legend').innerHTML = sorted
    .map(([k, c]) => `<div class="legend-item" data-building="${esc(k)}" title="Click to hide or show"><span class="swatch" style="background:${hex(c)}"></span>${esc(k)} <small class="muted">${legendNodes.get(k).length}</small></div>`)
    .join('');
  $('color-legend-title').textContent = `Buildings: ${$('color-mode').selectedOptions[0].textContent}`;
  updateLegends();
}

$('legend').innerHTML = Object.entries(DATA_COLORS)
  .filter(([k]) => world.edges.some((e) => e.data_type === k))
  .map(([k, c]) => `<div class="legend-item" data-type="${k}" title="Click to hide or show"><span class="swatch" style="background:${c}"></span>${k} <small class="muted">${world.edges.filter((e) => e.data_type === k).length}</small></div>`)
  .join('');

// ---------- hiding by legend ----------

const HIDE_STORE = `3d-nextflow-explorer:hide:${world.meta.name}`;
const hide = (() => {
  const saved = JSON.parse(localStorage.getItem(HIDE_STORE) || '{}');
  return { nodes: new Set(saved.nodes || []), types: new Set(saved.types || []) };
})();

function applyHidden() {
  localStorage.setItem(HIDE_STORE, JSON.stringify({ nodes: [...hide.nodes], types: [...hide.types] }));
  const keys = [...hide.nodes].map(nodeKey);
  for (const e of world.edges) {
    if (hide.types.has(e.data_type) || hide.nodes.has(e.src) || hide.nodes.has(e.dst)) keys.push(edgeKey(e.id));
  }
  view.setHidden(keys);
  for (const p of sim.packets) p.mesh.visible = !view.hidden.has(edgeKey(p.edge.id));
  document.querySelectorAll('#tree [data-select]').forEach((el) => el.classList.toggle('off', hide.nodes.has(el.dataset.select)));
  updateLegends();
}

function updateLegends() {
  document.querySelectorAll('#legend [data-type]').forEach((el) => el.classList.toggle('off', hide.types.has(el.dataset.type)));
  document.querySelectorAll('#color-legend [data-building]').forEach((el) => {
    const ids = legendNodes.get(el.dataset.building) || [];
    const n = ids.filter((id) => hide.nodes.has(id)).length;
    el.classList.toggle('off', n > 0 && n === ids.length);
    el.classList.toggle('partial', n > 0 && n < ids.length);
  });
  $('legend-show-all').classList.toggle('hidden', !hide.types.size);
  $('color-legend-show-all').classList.toggle('hidden', !hide.nodes.size);
}

$('legend').addEventListener('click', (e) => {
  const t = e.target.closest('[data-type]')?.dataset.type;
  if (!t) return;
  hide.types.has(t) ? hide.types.delete(t) : hide.types.add(t);
  applyHidden();
});
$('color-legend').addEventListener('click', (e) => {
  const k = e.target.closest('[data-building]')?.dataset.building;
  if (!k) return;
  const ids = legendNodes.get(k);
  const allHidden = ids.every((id) => hide.nodes.has(id));
  for (const id of ids) allHidden ? hide.nodes.delete(id) : hide.nodes.add(id);
  applyHidden();
});
$('legend-show-all').addEventListener('click', () => {
  hide.types.clear();
  applyHidden();
});
$('color-legend-show-all').addEventListener('click', () => {
  hide.nodes.clear();
  applyHidden();
});

// ---------- config ----------

function refreshConfig() {
  $('profiles-summary').textContent = state.active.join(' + ');
  view.setConfigMarkers((node) => effectiveConfig(node, state.active));
  if (state.colorMode === 'cpus' || state.colorMode === 'memory') recolor();
  renderInfo();
}

$('profiles-menu').innerHTML =
  `<label><input type="checkbox" checked disabled> base <small class="muted">(${esc(world.config[0]?.files.join(', ') || 'no nextflow.config')})</small></label>` +
  profileNames
    .map((p) => {
      const src = world.config.find((s) => s.name === p);
      return `<label><input type="checkbox" data-profile="${esc(p)}" ${state.active.includes(p) ? 'checked' : ''}> ${esc(p)} <small class="muted">${esc(src.files.join(', '))}</small></label>`;
    })
    .join('');
$('profiles-menu').addEventListener('change', (e) => {
  const p = e.target.dataset.profile;
  if (!p) return;
  const set = new Set(state.active);
  e.target.checked ? set.add(p) : set.delete(p);
  state.active = ['base', ...profileNames.filter((n) => set.has(n))];
  refreshConfig();
});
$('profiles-btn').addEventListener('click', () => $('profiles-menu').classList.toggle('hidden'));

// ---------- tree ----------

function treeHtml(id) {
  const node = nodes.get(id);
  const kids = node.children.map((c) => nodes.get(c));
  const calls = kids.filter((k) => k.kind !== 'value');
  const values = kids.filter((k) => k.kind === 'value');
  const leaf = (n) => {
    const c = n.kind === 'value' ? KIND_COLORS[n.detail.value_kind] : KIND_COLORS[processKind(n)];
    return `<div class="leaf" data-select="${esc(n.id)}" title="${esc(n.fqn)}"><span class="swatch" style="background:${c}"></span>${esc(n.name)}</div>`;
  };
  const inner = calls.map((k) => (k.kind === 'workflow' ? treeHtml(k.id) : leaf(k))).join('') +
    (values.length ? `<details><summary class="muted">values (${values.length})</summary>${values.map(leaf).join('')}</details>` : '');
  return `<details><summary data-select="${esc(id)}">▦ ${esc(node.name)} <small class="muted">${calls.length}</small></summary>${inner}</details>`;
}
$('tree').innerHTML = treeHtml(world.meta.root) +
  `<details><summary class="muted">config (${world.config.length})</summary>${world.config
    .map((s) => `<div class="leaf" data-tower="${esc(s.name)}">⚙ ${esc(s.name)}</div>`)
    .join('')}</details>`;

// ---------- info panel ----------

function chip(type) {
  return `<span class="chip" style="background:${DATA_COLORS[type] || DATA_COLORS.file}">${esc(type)}</span>`;
}

function portLabel(nodeId, port, side) {
  const n = nodes.get(nodeId);
  const p = (side === 'out' ? n.outputs : n.inputs)[port];
  return `<a data-select="${esc(nodeId)}">${esc(n.name)}</a><span class="muted">.${esc(p?.name ?? port)}</span>`;
}

function linkList(links, side) {
  if (!links.length) return '<div class="muted">not connected</div>';
  return links
    .map((l) => {
      const arrow = side === 'out' ? '→' : '←';
      const gate = l.gate ? ` <span class="muted">(${l.gate} gate)</span>` : '';
      const portSide = side === 'out' ? (l.gate === 'emit' ? 'out' : 'in') : (l.gate === 'take' ? 'in' : 'out');
      return `<div>${arrow} ${portLabel(l.node, l.port, portSide)}${gate} <button class="ride" data-ride="${l.edges.join(',')}" data-end="${esc(side === 'out' ? l.node : '')}" title="Ride along the pipe">ride ▶</button></div>`;
    })
    .join('');
}

function configSection(node) {
  const eff = effectiveConfig(node, state.active);
  const rows = [...eff.entries()]
    .map(([k, s]) => `<tr><td>${esc(k)}</td><td><code>${esc(s.value)}</code></td><td class="src">${esc(s.source)} · ${esc(s.kind === 'process' ? 'process' : `${s.kind}: ${s.pattern}`)}</td></tr>`)
    .join('');
  const all = (node.detail.config || [])
    .filter((m) => m.kind !== 'process')
    .map(
      (m) => `<div class="selector" data-tower="${esc(m.source)}"><b>${esc(m.source)}</b> · ${esc(m.kind)}: <code>${esc(m.pattern)}</code> <span class="muted">${esc(m.path)}:${m.line}</span>
        <div>${m.settings.map((s) => `<div><code>${esc(s.key)} = ${esc(s.value)}</code></div>`).join('')}</div></div>`,
    )
    .join('');
  return `<section><h4>Config under ${esc(state.active.join(' + '))}</h4>
    ${rows ? `<table class="kv">${rows}</table>` : '<div class="muted">No settings match this process.</div>'}
    <p class="muted">Applied in order: generic <code>process</code>, then <code>withLabel</code>, then <code>withName</code>; base first, then each profile. A later key wins.</p>
    ${all ? `<details><summary>Every selector matching this process (${(node.detail.config || []).filter((m) => m.kind !== 'process').length})</summary>${all}</details>` : ''}
  </section>`;
}

function processInfo(node) {
  const kind = processKind(node);
  const d = node.detail;
  const inputs = node.inputs
    .map((p, i) => `<div class="port">${chip(p.data_type)}<b>${esc(p.name)}</b> <div><code>${esc(p.raw)}</code></div>
      <div class="muted">argument: <code>${esc(d.args?.[i] ?? '(none)')}</code></div>
      <div class="links">${linkList(tracer.upstream(node.id, i), 'in')}</div></div>`)
    .join('');
  const outputs = node.outputs
    .map((p, i) => (p.hidden ? '' : `<div class="port">${chip(p.data_type)}<b>${esc(p.name)}</b>${p.raw ? ` <div><code>${esc(p.raw)}</code></div>` : ''}
      <div class="links">${linkList(tracer.downstream(node.id, i), 'out')}</div></div>`))
    .join('');
  const hidden = node.outputs.filter((p) => p.hidden);
  const directives = Object.entries(d.directives || {})
    .map(([k, v]) => `<tr><td>${esc(k)}</td><td><code>${esc(v.join(' · '))}</code></td></tr>`)
    .join('');
  return `<h2>${esc(node.name)}</h2>
    <div class="sub"><span class="badge" style="background:${KIND_COLORS[kind]}">${esc(KIND_LABELS[kind])}</span>${esc(node.fqn)}</div>
    <table class="kv">
      <tr><td>process</td><td><code>${esc(node.ref)}</code>${node.ref !== node.name ? ' <span class="muted">(aliased)</span>' : ''}</td></tr>
      <tr><td>defined</td><td><code>${esc(node.path)}:${node.line}</code></td></tr>
      <tr><td>called</td><td><code>${esc(d.call_path)}:${d.call_line}</code></td></tr>
      ${d.labels?.length ? `<tr><td>labels</td><td>${d.labels.map((l) => `<code>${esc(l)}</code>`).join(' ')}</td></tr>` : ''}
      ${d.containers?.length ? `<tr><td>container</td><td>${d.containers.map((c) => `<div><code>${esc(c)}</code></div>`).join('')}</td></tr>` : ''}
      ${directives}
    </table>
    <section><h4>Inputs (${node.inputs.length})</h4>${inputs || '<div class="muted">none</div>'}</section>
    <section><h4>Outputs (${node.outputs.length - hidden.length})</h4>${outputs || '<div class="muted">none</div>'}
      ${hidden.length ? `<div class="muted">plus ${hidden.map((p) => esc(p.name)).join(', ')} (versions topic, not drawn)</div>` : ''}</section>
    ${configSection(node)}
    <section><details><summary>Script</summary><pre>${esc(d.script)}</pre></details></section>`;
}

function workflowInfo(node) {
  const takes = node.inputs
    .map((p, i) => `<div class="port">${chip(p.data_type)}<b>${esc(p.name)}</b>
      <div class="links"><div class="muted">fed from outside</div>${node.parent ? linkList(tracer.upstream(node.id, i), 'in') : '<div class="muted">entry workflow</div>'}
      <div class="muted">used inside</div>${linkList(tracer.downstream(node.id, i, node.id), 'out')}</div></div>`)
    .join('');
  const emits = node.outputs
    .map((p, i) => `<div class="port">${chip(p.data_type)}<b>${esc(p.name)}</b> <div><code>${esc(p.raw)}</code></div>
      <div class="links"><div class="muted">made inside</div>${linkList(tracer.upstream(node.id, i, node.id), 'in')}
      <div class="muted">used outside</div>${node.parent ? linkList(tracer.downstream(node.id, i), 'out') : '<div class="muted">entry workflow</div>'}</div></div>`)
    .join('');
  const kids = node.children.map((c) => nodes.get(c));
  return `<h2>${esc(node.name)}</h2>
    <div class="sub"><span class="badge" style="background:#e8d48a">Workflow</span>${esc(node.fqn)}</div>
    <table class="kv"><tr><td>defined</td><td><code>${esc(node.path)}:${node.line}</code></td></tr>
      ${node.detail.call_path ? `<tr><td>called</td><td><code>${esc(node.detail.call_path)}:${node.detail.call_line}</code></td></tr>` : ''}
      <tr><td>contains</td><td>${kids.filter((k) => k.kind === 'process').length} processes, ${kids.filter((k) => k.kind === 'workflow').length} workflows, ${kids.filter((k) => k.kind === 'value').length} values</td></tr></table>
    <section><h4>take (${node.inputs.length})</h4>${takes || '<div class="muted">none</div>'}</section>
    <section><h4>emit (${node.outputs.length})</h4>${emits || '<div class="muted">none</div>'}</section>
    <section><h4>Inside</h4>${kids.map((k) => `<div><a data-select="${esc(k.id)}">${esc(k.name)}</a> <span class="muted">${k.kind}</span></div>`).join('')}</section>`;
}

function valueInfo(node) {
  return `<h2>${esc(node.name)}</h2>
    <div class="sub"><span class="badge" style="background:${KIND_COLORS[node.detail.value_kind]}">${esc(KIND_LABELS[node.detail.value_kind])}</span>${esc(node.fqn)}</div>
    <table class="kv"><tr><td>in</td><td><code>${esc(node.path)}</code></td></tr><tr><td>value</td><td><code>${esc(node.detail.expr)}</code></td></tr></table>
    <section><h4>Used by</h4><div class="port"><div class="links">${linkList(tracer.downstream(node.id, 0), 'out')}</div></div></section>`;
}

function edgeInfo(edge) {
  const src = nodes.get(edge.src);
  const dst = nodes.get(edge.dst);
  const srcSide = edge.src === edge.scope ? 'in' : 'out';
  const dstSide = edge.dst === edge.scope ? 'out' : 'in';
  const onward = dst.kind === 'workflow' ? (edge.scope === dst.id ? dst.parent : dst.id) : null;
  const down = onward ? tracer.downstream(dst.id, edge.dst_port, onward) : [];
  return `<h2>Pipe</h2><div class="sub">${chip(edge.data_type)} inside ${esc(nodes.get(edge.scope).fqn)}</div>
    <table class="kv"><tr><td>from</td><td>${portLabel(src.id, edge.src_port, srcSide)}${src.id === edge.scope ? ' <span class="muted">(take gate)</span>' : ''}</td></tr>
      <tr><td>to</td><td>${portLabel(dst.id, edge.dst_port, dstSide)}${dst.id === edge.scope ? ' <span class="muted">(emit gate)</span>' : ''}</td></tr>
      <tr><td>expression</td><td><code>${esc(edge.expr)}</code></td></tr></table>
    <p><button class="ride" data-ride="${edge.id}" data-end="${esc(dst.kind === 'workflow' ? '' : dst.id)}">ride this pipe ▶</button></p>
    ${dst.kind === 'workflow' && down.length ? `<section><h4>Continues to</h4><div class="port"><div class="links">${linkList(down.map((l) => ({ ...l, edges: [edge.id, ...l.edges] })), 'out')}</div></div></section>` : ''}`;
}

function towerInfo(name) {
  const s = world.config.find((c) => c.name === name);
  const matched = world.nodes.filter((n) => (n.detail.config || []).some((m) => m.source === name && m.kind !== 'process'));
  const settings = (list) => list.map((x) => `<tr><td>${esc(x.key)}</td><td><code>${esc(x.value)}</code></td><td class="src">${esc(x.path)}:${x.line}</td></tr>`).join('');
  const selectors = s.selectors
    .map((sel, i) => {
      const hits = world.nodes.filter((n) => (n.detail.config || []).some((m) => m.source === name && m.kind === sel.kind && m.pattern === sel.pattern));
      return `<div class="selector" data-selector="${esc(name)}|${i}"><b>${esc(sel.kind)}</b>: <code>${esc(sel.pattern)}</code> <span class="muted">${hits.length} match · ${esc(sel.path)}:${sel.line}</span>
        <div>${sel.settings.map((x) => `<div><code>${esc(x.key)} = ${esc(x.value)}</code></div>`).join('')}</div></div>`;
    })
    .join('');
  const scopes = Object.entries(s.scopes)
    .map(([k, v]) => `<details><summary>${esc(k)} (${v.length})</summary><table class="kv">${settings(v)}</table></details>`)
    .join('');
  const active = state.active.includes(name);
  return `<h2>${name === 'base' ? 'Base config' : `Profile: ${esc(name)}`}</h2>
    <div class="sub">${s.files.map((f) => `<code>${esc(f)}</code>`).join(' ')}</div>
    ${name === 'base' ? '' : `<p><button data-toggle-profile="${esc(name)}">${active ? 'Deactivate' : 'Activate'} this profile</button></p>`}
    <p class="muted">Beams join this tower to the ${matched.length} processes its selectors match. Select one selector to narrow the beams.</p>
    ${s.params.length ? `<section><h4>params (${s.params.length})</h4><table class="kv">${settings(s.params)}</table></section>` : ''}
    ${s.process.length ? `<section><h4>process, every process (${s.process.length})</h4><table class="kv">${settings(s.process)}</table></section>` : ''}
    ${s.selectors.length ? `<section><h4>Selectors (${s.selectors.length})</h4>${selectors}</section>` : ''}
    ${scopes ? `<section><h4>Other scopes</h4>${scopes}</section>` : ''}`;
}

function renderInfo() {
  const sel = state.selected;
  let html = '';
  if (sel?.type === 'node') {
    const node = nodes.get(sel.id);
    html = node.kind === 'process' ? processInfo(node) : node.kind === 'workflow' ? workflowInfo(node) : valueInfo(node);
  } else if (sel?.type === 'edge') {
    html = edgeInfo(world.edges[sel.id]);
  } else if (sel?.type === 'tower') {
    html = towerInfo(sel.id);
  }
  const dimmed = sel && isDimmed(sel);
  $('info').innerHTML = html
    ? `<div style="float:right;display:flex;gap:6px"><button data-dim-toggle title="Dim or undim this (H)">${dimmed ? 'Undim' : 'Dim'}</button><button data-close>✕</button></div>${html}`
    : '';
  updateViewOffset();
}

// ---------- selection ----------

function edgesTouching(id) {
  const node = nodes.get(id);
  return world.edges.filter((e) => (e.src === id || e.dst === id) && (e.scope === node.parent || e.scope === id)).map((e) => e.id);
}

function select(sel, { focus = false } = {}) {
  state.selected = sel;
  document.querySelectorAll('#tree .selected').forEach((el) => el.classList.remove('selected'));
  if (sel?.type === 'node') {
    document.querySelectorAll(`#tree [data-select="${CSS.escape(sel.id)}"]`).forEach((el) => {
      el.classList.add('selected');
      for (let p = el.parentElement; p; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true;
    });
    view.highlightEdges(edgesTouching(sel.id));
    const node = nodes.get(sel.id);
    view.showBeams(
      (node.detail.config || [])
        .filter((m) => m.kind !== 'process' && state.active.includes(m.source))
        .map((m) => ({ source: m.source, nodeId: node.id })),
    );
    if (focus) rig.focusBox(node.box);
  } else if (sel?.type === 'edge') {
    view.highlightEdges([sel.id]);
    view.showBeams([]);
  } else if (sel?.type === 'tower') {
    view.highlightEdges([]);
    view.showBeams(
      world.nodes
        .filter((n) => (n.detail.config || []).some((m) => m.source === sel.id && m.kind !== 'process'))
        .map((n) => ({ source: sel.id, nodeId: n.id })),
    );
    if (focus) rig.focusBox(world.config.find((s) => s.name === sel.id).tower);
  } else {
    view.highlightEdges([]);
    view.showBeams([]);
  }
  renderInfo();
}

function ride(edgeIds, endId) {
  const points = [];
  for (const id of edgeIds) {
    const pts = pathPoints(world.edges[id].path);
    const last = points.at(-1);
    if (last && pts.length && last.distanceTo(pts[0]) < 0.01) pts.shift();
    else if (last && pts.length) {
      // hop over the process between its input and output rather than through it
      const top = Math.max(last.y, pts[0].y) + 6;
      points.push(last.clone().setY(top), pts[0].clone().setY(top));
    }
    points.push(...pts);
  }
  view.highlightEdges(edgeIds, '#7dffb0');
  $('hint').textContent = 'Riding the pipe… press Esc or click to stop';
  rig.rideAlong(points, () => {
    updateHint();
    if (endId) select({ type: 'node', id: endId });
  });
}

document.body.addEventListener('click', (e) => {
  const t = e.target.closest('[data-select],[data-ride],[data-tower],[data-selector],[data-close],[data-dim-toggle],[data-toggle-profile],.item[data-id]');
  if (!t || t.closest('#ctx-menu')) return;
  if (t.dataset.close !== undefined) return select(null);
  if (t.dataset.dimToggle !== undefined) return toggleDim(state.selected);
  if (t.dataset.ride) return ride(t.dataset.ride.split(',').map(Number), t.dataset.end || null);
  if (t.dataset.select) return select({ type: 'node', id: t.dataset.select }, { focus: true });
  if (t.dataset.tower) return select({ type: 'tower', id: t.dataset.tower }, { focus: true });
  if (t.dataset.toggleProfile) {
    const p = t.dataset.toggleProfile;
    const set = new Set(state.active);
    set.has(p) ? set.delete(p) : set.add(p);
    state.active = ['base', ...profileNames.filter((n) => set.has(n))];
    document.querySelectorAll('#profiles-menu [data-profile]').forEach((el) => (el.checked = set.has(el.dataset.profile)));
    return refreshConfig();
  }
  if (t.dataset.selector) {
    const [source, index] = t.dataset.selector.split('|');
    const sel = world.config.find((s) => s.name === source).selectors[+index];
    return view.showBeams(
      world.nodes
        .filter((n) => (n.detail.config || []).some((m) => m.source === source && m.kind === sel.kind && m.pattern === sel.pattern))
        .map((n) => ({ source, nodeId: n.id })),
    );
  }
  if (t.dataset.id) {
    $('search-results').classList.add('hidden');
    $('search').value = '';
    return select({ type: 'node', id: t.dataset.id }, { focus: true });
  }
});

// ---------- search ----------

$('search').addEventListener('input', () => {
  const q = $('search').value.trim().toLowerCase();
  const box = $('search-results');
  if (!q) return box.classList.add('hidden');
  const hits = world.nodes.filter((n) => n.name.toLowerCase().includes(q) || n.fqn.toLowerCase().includes(q)).slice(0, 14);
  box.innerHTML = hits.length
    ? hits.map((n, i) => `<div class="item ${i === 0 ? 'focus' : ''}" data-id="${esc(n.id)}">${esc(n.name)}<small>${esc(n.kind)} · ${esc(n.fqn)}</small></div>`).join('')
    : '<div class="muted" style="padding:6px">No match</div>';
  box.classList.remove('hidden');
});
$('search').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('search-results').querySelector('.item')?.click();
  if (e.key === 'Escape') {
    $('search-results').classList.add('hidden');
    $('search').blur();
  }
});

// ---------- picking ----------

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

/** The first thing under the pointer; with preferLive, a dimmed object yields to a bright one behind it. */
function pick(clientX, clientY, { preferLive = true } = {}) {
  if (rig.locked) pointer.set(0, 0);
  else pointer.set((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  let first = null;
  for (const hit of raycaster.intersectObjects(view.pickables, false)) {
    const target = view.resolveHit(hit);
    if (!target) continue;
    if (!preferLive || !target.dimmed) return target;
    first ??= target;
  }
  return first;
}

let down = null;
canvas.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY, button: e.button }));
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerup', (e) => {
  if (!down || down.button !== e.button || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
  $('profiles-menu').classList.add('hidden');
  $('search-results').classList.add('hidden');
  if (e.button === 2 || (e.button === 0 && e.ctrlKey)) {
    const target = pick(e.clientX, e.clientY, { preferLive: false });
    if (rig.locked) {
      rig.fly.unlock();
      return openMenu(window.innerWidth / 2, window.innerHeight / 2, target);
    }
    return openMenu(e.clientX, e.clientY, target);
  }
  if (e.button !== 0) return;
  if (rig.ride) {
    rig.stopRide();
    updateHint();
    return;
  }
  if (rig.mode === 'fly' && !rig.locked) return rig.fly.lock();
  select(pick(e.clientX, e.clientY));
});
canvas.addEventListener('dblclick', (e) => {
  const hit = pick(e.clientX, e.clientY);
  if (hit?.type === 'node' || hit?.type === 'tower') select(hit, { focus: true });
});

let hoverAt = 0;
canvas.addEventListener('pointermove', (e) => {
  const tip = $('tooltip');
  if (rig.mode !== 'orbit' || e.buttons || !$('ctx-menu').classList.contains('hidden') || performance.now() - hoverAt < 60) return;
  hoverAt = performance.now();
  const hit = pick(e.clientX, e.clientY);
  if (!hit) return tip.classList.add('hidden');
  const name =
    hit.type === 'tower' ? `config: ${hit.id}` : hit.type === 'edge' ? `pipe · ${world.edges[hit.id].data_type}` : `${nodes.get(hit.id).name} · ${nodes.get(hit.id).kind}`;
  tip.textContent = hit.dimmed ? `${name} (dimmed)` : name;
  tip.style.left = `${e.clientX + 14}px`;
  tip.style.top = `${e.clientY + 12}px`;
  tip.classList.remove('hidden');
});
canvas.addEventListener('pointerleave', () => $('tooltip').classList.add('hidden'));

// ---------- controls and keys ----------

function updateHint() {
  $('mode-btn').textContent = rig.mode === 'orbit' ? 'Fly mode' : 'Orbit mode';
  $('mode-btn').classList.toggle('active', rig.mode === 'fly');
  $('crosshair').classList.toggle('hidden', !(rig.mode === 'fly' && rig.locked));
  $('hint').textContent =
    rig.mode === 'orbit'
      ? 'Orbit · drag rotate · right-drag pan · scroll zoom · click inspect · double-click focus · F fly'
      : rig.locked
        ? 'Fly · WASD move · Space/E up · C/Q down · Shift fast · click inspect · Esc release mouse'
        : 'Fly · click the world to capture the mouse · F back to orbit';
}
rig.onModeChange = updateHint;

$('mode-btn').addEventListener('click', () => rig.setMode(rig.mode === 'orbit' ? 'fly' : 'orbit'));
$('overview-btn').addEventListener('click', () => rig.focusBox(rootNode.box));
$('labels-toggle').addEventListener('change', (e) => (state.labels = e.target.checked));
$('color-mode').addEventListener('change', (e) => {
  state.colorMode = e.target.value;
  recolor();
  sim.reset();
});
$('help-btn').addEventListener('click', () => $('help').classList.remove('hidden'));
$('help-close').addEventListener('click', () => $('help').classList.add('hidden'));

function updateSimUi() {
  const c = sim.counts;
  $('sim-play').textContent = sim.playing ? '❚❚ Pause' : sim.started && c.doneProcesses < c.total ? '▶ Resume' : '▶ Simulate';
  $('sim-status').textContent = sim.started ? `${c.doneProcesses}/${c.total} done · ${c.running} running` : '';
}
sim.onChange = updateSimUi;
$('sim-play').addEventListener('click', () => {
  if (sim.playing) sim.pause();
  else {
    if (sim.started && sim.counts.doneProcesses === sim.counts.total) sim.reset();
    sim.start();
  }
});
$('sim-reset').addEventListener('click', () => sim.reset());
$('sim-speed').addEventListener('input', (e) => (sim.speed = +e.target.value));

window.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select')) return;
  if (e.code === 'Space' && rig.mode === 'fly') e.preventDefault();
  if (e.key === 'f' || e.key === 'F') rig.setMode(rig.mode === 'orbit' ? 'fly' : 'orbit');
  else if (e.key === 'o' || e.key === 'O') rig.focusBox(rootNode.box);
  else if (e.key === 'p' || e.key === 'P') $('sim-play').click();
  else if (e.key === 'l' || e.key === 'L') $('labels-toggle').click();
  else if (e.key === 'h' && state.selected) toggleDim(state.selected);
  else if (e.key === 'H') setDim([]);
  else if (e.key === '?') $('help').classList.toggle('hidden');
  else if (e.key === '/') {
    e.preventDefault();
    $('search').focus();
  } else if (e.key === 'Escape') {
    closeMenu();
    if (rig.ride) {
      rig.stopRide();
      updateHint();
    }
    $('help').classList.add('hidden');
  }
});

// ---------- dimming ----------

const declutter = new Declutter(world, tracer);
const DIM_STORE = `3d-nextflow-explorer:dim:${world.meta.name}`;
const dim = {
  keys: new Set(JSON.parse(localStorage.getItem(DIM_STORE) || '[]')),
  opacity: +(localStorage.getItem(`${DIM_STORE}:opacity`) || DEFAULT_DIM_OPACITY),
};

function keyOf(target) {
  if (target.type === 'node') return nodeKey(target.id);
  if (target.type === 'edge') return edgeKey(target.id);
  return towerKey(target.id);
}

function isDimmed(target) {
  return dim.keys.has(keyOf(target));
}

function setDim(keys) {
  dim.keys = new Set(keys);
  localStorage.setItem(DIM_STORE, JSON.stringify([...dim.keys]));
  view.setDimmed(dim.keys);
  const n = world.nodes.filter((x) => dim.keys.has(nodeKey(x.id))).length;
  const p = world.edges.filter((x) => dim.keys.has(edgeKey(x.id))).length;
  $('dim-status').textContent = `${n} objects, ${p} pipes dimmed · show all`;
  $('dim-status').classList.toggle('hidden', dim.keys.size === 0);
  document.querySelectorAll('#tree [data-select]').forEach((el) => el.classList.toggle('dimmed', dim.keys.has(nodeKey(el.dataset.select))));
  document.querySelectorAll('#tree [data-tower]').forEach((el) => el.classList.toggle('dimmed', dim.keys.has(towerKey(el.dataset.tower))));
  renderInfo();
}

const addDim = (keys) => setDim([...dim.keys, ...keys]);
const removeDim = (keys) => {
  const drop = new Set(keys);
  setDim([...dim.keys].filter((k) => !drop.has(k)));
};

/** H and the info panel button: a workflow dims with everything inside it, anything else on its own. */
function toggleDim(target) {
  if (!target) return;
  const keys = target.type === 'node' && nodes.get(target.id).kind === 'workflow' ? declutter.contents(target.id) : [keyOf(target)];
  isDimmed(target) ? removeDim(keys) : addDim(keys);
}

function menuItems(target) {
  const items = [];
  const item = (label, run, hint = '') => items.push({ label, run, hint });
  const sep = () => items.length && items.at(-1) !== '-' && items.push('-');
  if (target?.type === 'node') {
    const node = nodes.get(target.id);
    const dimmed = isDimmed(target);
    items.push({ title: `${node.name} · ${node.kind}` });
    item('Inspect', () => select(target));
    item('Focus', () => select(target, { focus: true }));
    sep();
    if (node.kind === 'workflow') {
      if (dimmed) item('Undim it and everything inside', () => removeDim(declutter.contents(node.id)));
      else item('Dim it and everything inside', () => addDim(declutter.contents(node.id)));
      item('Isolate: dim everything outside it', () => setDim(declutter.isolate(node.id)), 'keeps what feeds it and what it feeds');
    } else {
      if (dimmed) item('Undim', () => removeDim([nodeKey(node.id), ...declutter.pipesOf(node.id)]));
      else {
        item('Dim', () => addDim([nodeKey(node.id)]));
        item('Dim with its pipes', () => addDim([nodeKey(node.id), ...declutter.pipesOf(node.id)]));
      }
      item('Isolate: dim everything else', () => setDim(declutter.isolate(node.id)), 'keeps its inputs and outputs, traced through gates');
      if (node.kind === 'process' && processKind(node) === 'assertion') item('Dim every assertion gate and its pipes', () => addDim(declutter.assertions()));
      if (node.kind === 'value') item('Dim every value and its pipes', () => addDim(declutter.values()));
    }
  } else if (target?.type === 'edge') {
    const edge = world.edges[target.id];
    items.push({ title: `Pipe · ${edge.data_type}` });
    item('Inspect', () => select(target));
    sep();
    if (isDimmed(target)) item('Undim this pipe', () => removeDim([edgeKey(edge.id)]));
    else item('Dim this pipe', () => addDim([edgeKey(edge.id)]));
    item(`Dim every ${edge.data_type} pipe`, () => addDim(declutter.pipesOfType(edge.data_type)));
    item(`Undim every ${edge.data_type} pipe`, () => removeDim(declutter.pipesOfType(edge.data_type)));
  } else if (target?.type === 'tower') {
    items.push({ title: target.id === 'base' ? 'Base config' : `Profile: ${target.id}` });
    item('Inspect', () => select(target, { focus: true }));
    sep();
    if (isDimmed(target)) item('Undim this tower', () => removeDim([towerKey(target.id)]));
    else item('Dim this tower', () => addDim([towerKey(target.id)]));
  }
  sep();
  item('Dim every value and its pipes', () => addDim(declutter.values()));
  item('Dim every assertion gate and its pipes', () => addDim(declutter.assertions()));
  item('Dim every pipe', () => addDim(declutter.pipesOfType(null)));
  item('Dim the config towers', () => addDim(declutter.towers()));
  if (dim.keys.size) {
    sep();
    item('Undim everything', () => setDim([]), 'Shift+H');
  }
  return items;
}

let menuActions = [];
function openMenu(x, y, target) {
  const menu = $('ctx-menu');
  $('tooltip').classList.add('hidden');
  const items = menuItems(target);
  menuActions = [];
  menu.innerHTML =
    items
      .map((it) => {
        if (it === '-') return '<div class="sep"></div>';
        if (it.title) return `<div class="title">${esc(it.title)}</div>`;
        menuActions.push(it.run);
        return `<div class="item" data-action="${menuActions.length - 1}">${esc(it.label)}${it.hint ? `<small>${esc(it.hint)}</small>` : ''}</div>`;
      })
      .join('') +
    `<div class="sep"></div><label class="strength">Dimness <input id="dim-strength" type="range" min="0.03" max="0.6" step="0.01" value="${dim.opacity}"></label>`;
  menu.classList.remove('hidden');
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(x, window.innerWidth - width - 8)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - height - 8)}px`;
}

function closeMenu() {
  $('ctx-menu').classList.add('hidden');
}

$('ctx-menu').addEventListener('click', (e) => {
  const action = e.target.closest('[data-action]');
  if (!action) return;
  closeMenu();
  menuActions[+action.dataset.action]();
});
$('ctx-menu').addEventListener('input', (e) => {
  if (e.target.id !== 'dim-strength') return;
  dim.opacity = +e.target.value;
  localStorage.setItem(`${DIM_STORE}:opacity`, String(dim.opacity));
  view.setDimOpacity(dim.opacity);
});
window.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#ctx-menu')) closeMenu();
});
window.addEventListener('wheel', closeMenu, { passive: true });
$('tree').addEventListener('contextmenu', (e) => {
  const t = e.target.closest('[data-select],[data-tower]');
  if (!t) return;
  e.preventDefault();
  openMenu(e.clientX, e.clientY, t.dataset.select ? { type: 'node', id: t.dataset.select } : { type: 'tower', id: t.dataset.tower });
});
$('dim-status').addEventListener('click', () => setDim([]));

// ---------- loop ----------

/** Centre the view on the space between the side panels rather than on the whole window. */
function updateViewOffset() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const left = $('tree-panel').getBoundingClientRect().right;
  const right = $('info').innerHTML ? w - $('info-panel').getBoundingClientRect().left : 0;
  camera.setViewOffset(w, h, -(left - right) / 2, 0, w, h);
  camera.updateProjectionMatrix();
}

function resize() {
  document.documentElement.style.setProperty('--top', `${$('topbar').offsetHeight + 8}px`);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  updateViewOffset();
}
window.addEventListener('resize', resize);
new ResizeObserver(resize).observe($('topbar'));
resize();

view.setDimOpacity(dim.opacity);
setDim(dim.keys);
recolor();
applyHidden();
refreshConfig();
rig.focusBox(rootNode.box, { instant: true });
updateHint();
updateSimUi();
$('loading').remove();
document.body.dataset.ready = '1';

const clock = new THREE.Clock();
let frame = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(0.1, clock.getDelta());
  rig.update(dt);
  sim.update(dt);
  if (frame++ % 6 === 0) view.updateLabels(camera, state.labels);
  renderer.render(scene, camera);
});

window.explorer = { world, view, tracer, sim, rig, select, ride, state, declutter, setDim, openMenu, closeMenu, camera };
