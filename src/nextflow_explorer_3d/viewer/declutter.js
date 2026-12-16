import { processKind } from './palette.js';

// Dimming works on keys: n:<node id>, e:<edge id>, t:<config source name>.
export const nodeKey = (id) => `n:${id}`;
export const edgeKey = (id) => `e:${id}`;
export const towerKey = (name) => `t:${name}`;

/** Works out which keys an action dims. */
export class Declutter {
  constructor(world, tracer) {
    this.world = world;
    this.tracer = tracer;
    this.nodes = new Map(world.nodes.map((n) => [n.id, n]));
  }

  allKeys() {
    return [
      ...this.world.nodes.map((n) => nodeKey(n.id)),
      ...this.world.edges.map((e) => edgeKey(e.id)),
      ...this.world.config.map((s) => towerKey(s.name)),
    ];
  }

  subtree(id) {
    const out = [id];
    for (const child of this.nodes.get(id).children) out.push(...this.subtree(child));
    return out;
  }

  ancestors(id) {
    const out = [];
    for (let p = this.nodes.get(id).parent; p; p = this.nodes.get(p).parent) out.push(p);
    return out;
  }

  /** The pipes that start or end at a node, on either side of its walls. */
  pipesOf(id) {
    return this.world.edges.filter((e) => e.src === id || e.dst === id).map((e) => edgeKey(e.id));
  }

  /** A workflow and everything drawn inside it. */
  contents(id) {
    const inside = new Set(this.subtree(id));
    return [...[...inside].map(nodeKey), ...this.world.edges.filter((e) => inside.has(e.scope)).map((e) => edgeKey(e.id))];
  }

  /** Keys to dim so only `id`, what it connects to and the walls around them stay bright. */
  isolate(id) {
    const node = this.nodes.get(id);
    const keepNodes = new Set();
    const keepEdges = new Set();
    const keepChain = (links) => {
      for (const link of links) {
        keepNodes.add(link.node);
        for (const e of link.edges) {
          keepEdges.add(e);
          const edge = this.world.edges[e];
          keepNodes.add(edge.src);
          keepNodes.add(edge.dst);
        }
      }
    };
    if (node.kind === 'workflow') {
      for (const n of this.subtree(id)) keepNodes.add(n);
      for (const e of this.world.edges) if (keepNodes.has(e.scope)) keepEdges.add(e.id);
      node.inputs.forEach((_, i) => node.parent && keepChain(this.tracer.upstream(id, i)));
      node.outputs.forEach((_, i) => node.parent && keepChain(this.tracer.downstream(id, i)));
    } else {
      keepNodes.add(id);
      node.inputs.forEach((_, i) => keepChain(this.tracer.upstream(id, i)));
      node.outputs.forEach((_, i) => keepChain(this.tracer.downstream(id, i)));
    }
    for (const n of [...keepNodes]) for (const a of this.ancestors(n)) keepNodes.add(a);
    const keep = new Set([...[...keepNodes].map(nodeKey), ...[...keepEdges].map(edgeKey)]);
    return this.allKeys().filter((k) => !keep.has(k));
  }

  /** Every node matching `test`, with the pipes into and out of it. */
  nodesWhere(test) {
    const keys = [];
    for (const node of this.world.nodes) {
      if (!test(node)) continue;
      keys.push(nodeKey(node.id), ...this.pipesOf(node.id));
    }
    return keys;
  }

  assertions() {
    return this.nodesWhere((n) => n.kind === 'process' && processKind(n) === 'assertion');
  }

  values() {
    return this.nodesWhere((n) => n.kind === 'value');
  }

  pipesOfType(type) {
    return this.world.edges.filter((e) => type === null || e.data_type === type).map((e) => edgeKey(e.id));
  }

  towers() {
    return this.world.config.map((s) => towerKey(s.name));
  }
}
