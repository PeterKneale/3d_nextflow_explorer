// Follow data through workflow gates so every link ends at a process or value, not at a wall.

export class Tracer {
  constructor(world) {
    this.nodes = new Map(world.nodes.map((n) => [n.id, n]));
    this.edges = world.edges;
    this.bySrc = new Map();
    this.byDst = new Map();
    for (const e of world.edges) {
      push(this.bySrc, `${e.src}|${e.src_port}|${e.scope}`, e);
      push(this.byDst, `${e.dst}|${e.dst_port}|${e.scope}`, e);
    }
  }

  /** Edges leaving a port, seen from the scope the port faces. */
  out(nodeId, port, scope) {
    return this.bySrc.get(`${nodeId}|${port}|${scope}`) || [];
  }

  in(nodeId, port, scope) {
    return this.byDst.get(`${nodeId}|${port}|${scope}`) || [];
  }

  /** Every process input fed by `port` of `nodeId`, with the chain of edges that gets there. A workflow's take is traced inward with scope = its own id. */
  downstream(nodeId, port, scope = this.nodes.get(nodeId).parent) {
    const results = [];
    const walk = (edges, chain, depth) => {
      if (depth > 40) return;
      for (const e of edges) {
        const dst = this.nodes.get(e.dst);
        const next = [...chain, e.id];
        if (dst.kind !== 'workflow') {
          results.push({ node: e.dst, port: e.dst_port, edges: next });
        } else if (e.scope === dst.id) {
          const onward = this.out(dst.id, e.dst_port, dst.parent);
          if (onward.length) walk(onward, next, depth + 1);
          else results.push({ node: dst.id, port: e.dst_port, edges: next, gate: 'emit' });
        } else {
          const onward = this.out(dst.id, e.dst_port, dst.id);
          if (onward.length) walk(onward, next, depth + 1);
          else results.push({ node: dst.id, port: e.dst_port, edges: next, gate: 'take' });
        }
      }
    };
    walk(this.out(nodeId, port, scope), [], 0);
    return results;
  }

  /** Every process output or value feeding `port` of `nodeId`, edges in dataflow order. A workflow's emit is traced inward with scope = its own id. */
  upstream(nodeId, port, scope = this.nodes.get(nodeId).parent) {
    const results = [];
    const walk = (edges, chain, depth) => {
      if (depth > 40) return;
      for (const e of edges) {
        const src = this.nodes.get(e.src);
        const next = [e.id, ...chain];
        if (src.kind !== 'workflow') {
          results.push({ node: e.src, port: e.src_port, edges: next });
        } else if (e.scope === src.id) {
          const back = this.in(src.id, e.src_port, src.parent);
          if (back.length) walk(back, next, depth + 1);
          else results.push({ node: src.id, port: e.src_port, edges: next, gate: 'take' });
        } else {
          const back = this.in(src.id, e.src_port, src.id);
          if (back.length) walk(back, next, depth + 1);
          else results.push({ node: src.id, port: e.src_port, edges: next, gate: 'emit' });
        }
      }
    };
    walk(this.in(nodeId, port, scope), [], 0);
    return results;
  }
}

function push(map, key, value) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

/** Merge the config entries matching a process for the active sources: generic, withLabel, withName, base first. */
export function effectiveConfig(node, activeSources) {
  const order = ['process', 'withLabel', 'withName'];
  const entries = (node.detail.config || [])
    .filter((m) => activeSources.includes(m.source))
    .sort((a, b) => activeSources.indexOf(a.source) - activeSources.indexOf(b.source) || order.indexOf(a.kind) - order.indexOf(b.kind));
  const merged = new Map();
  for (const entry of entries) {
    for (const s of entry.settings) merged.set(s.key, { ...s, source: entry.source, kind: entry.kind, pattern: entry.pattern });
  }
  return merged;
}
