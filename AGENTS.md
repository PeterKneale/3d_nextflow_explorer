# AGENTS.md

Authoritative guide for agents and contributors working in this repository. Read
[`README.md`](README.md) first for what the tool does and how to run it.

## Layout

The tool is a pipeline of small stages, each with its own module under
`src/nextflow_explorer_3d/`:

1. `groovy.py`: lexical views of a Groovy source that keep character offsets (`text` blanks
   comments, `code` also blanks string bodies), bracket matching and statement splitting.
2. `nextflow_parser.py` and `config_parser.py`: read `.nf` and `.config` files into the source
   model in `model.py` (processes with their ports, workflows, includes, config sources and
   selectors). Every setting keeps its file and line.
3. `graph.py`: expands the entry workflow into the instance graph. Nodes are workflow, process and
   value instances keyed by their path in the call tree; edges join a port to a port inside one
   workflow scope. An edge whose source is the scope itself leaves a `take` gate; one whose
   destination is the scope enters an `emit` gate. It also attaches the config entries that match
   each process instance.
4. `layout.py`: integer voxel positions. x runs with the dataflow, z across it, y up. Each workflow
   is laid out in layered columns, and pipes are routed in lanes in the gaps between columns.
5. `world.py`: serialises it all to `world.json`. `cli.py` writes the bundle and serves it.
6. `viewer/`: the browser side, plain ES modules on Three.js (vendored in `viewer/vendor/`, version
   0.170.0). `voxels.js` builds the scene, `trace.js` follows data through gates and merges config,
   `sim.js` runs the simulation, `camera.js` holds the orbit and fly cameras, `declutter.js` picks
   the sets of objects to dim, `app.js` wires the UI. Every voxel carries a key (`n:<node>`,
   `e:<edge>`, `t:<tower>`); dimming and hiding work on those keys.

`world.json` is the contract between the two halves. Change both sides together.

## Rules

- The Python side uses the standard library only. `pytest` is the one dev dependency.
- `examples/demo_pipeline` is both the user's test pipeline and the test fixture. Keep it runnable
  (`nextflow run examples/demo_pipeline -profile local,outputs`) and lint clean
  (`nextflow lint examples/demo_pipeline`), and update `tests/` when you change it.
- `tests/test_layout.py` also runs against `../rna_cloud_alignment_pipeline` when that folder is
  present, as a large real pipeline.

- `docs/screenshots/` holds the README images and the ride video, taken from the demo pipeline only.
  Never take them from a pipeline that could name real samples.

## Commands

```bash
uv run pytest                                          # all tests
uv run 3d-nextflow-explorer examples/demo_pipeline
uv run 3d-nextflow-explorer <folder> --json      # inspect world.json
```
