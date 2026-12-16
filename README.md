# 3D Nextflow Explorer

Point it at a folder that holds a Nextflow DSL2 pipeline and it builds a 3D voxel world of the
workflow that you can explore in the browser.

- **Districts** are workflows. A subworkflow is a walled terrace inside its parent, one level up.
  Its `take` inputs are gates on the west wall and its `emit` outputs are gates on the east wall.
- **Buildings** are processes. Inputs stick out of the west face and outputs out of the east face,
  coloured by the type of data they carry. Assertion gates are shorter and amber.
- **Crates** are values a workflow builds itself: `file(...)`, `params.*` and channel factories.
- **Pipes** join an output to every input it feeds. Neighbouring columns are joined at ground
  level; longer pipes rise over the buildings as skyways.
- **Towers** north of the pipeline are the configuration: the base `nextflow.config` and one tower
  per profile. Select a tower to see beams to every process its `withName`/`withLabel` selectors
  match.

Select a process to see its inputs and outputs, what feeds each input and what each output feeds
(traced through workflow gates), its container, labels and directives, and the config that applies
to it under the profiles you turn on. Every link has a **ride ▶** button that flies the camera along
the pipe from one module to the next. **Simulate** sends data through the pipeline: values fire
first, a process runs when all its connected inputs have arrived, and packets travel the pipes.

## Run it

Python 3.10 or later and a browser with WebGL. No other dependencies: Three.js ships with the viewer.

```bash
# from this folder
uv run 3d-nextflow-explorer examples/demo_pipeline
uv run 3d-nextflow-explorer ../rna_cloud_alignment_pipeline

# without uv (the import name is nextflow_explorer_3d: a Python name cannot start with a digit)
PYTHONPATH=src python3 -m nextflow_explorer_3d <pipeline folder>
```

It prints a summary, writes the viewer bundle to a temporary folder, serves it on `127.0.0.1` and
opens the browser. Options:

| Option | Effect |
|---|---|
| `--out DIR` | Write the bundle (`index.html`, `world.json`, scripts) to `DIR`. The folder works on any static web server. |
| `--no-serve` | Write the bundle and exit. |
| `--no-open` | Serve without opening a browser. |
| `--port N` | Serve on port `N` instead of any free port. |
| `--json` | Print `world.json` to stdout and exit. |

## Controls

| Mode | Controls |
|---|---|
| Orbit (default) | Drag to rotate, right-drag to pan, scroll to zoom. Click to inspect, double-click to focus. |
| Fly (`F`) | Click to capture the mouse. `W A S D` move, `Space`/`E` up, `C`/`Q` down, `Shift` fast. Click to inspect what is under the crosshair. `Esc` releases the mouse. |

`O` overview, `P` play or pause the simulation, `L` labels, `/` search, `?` help.

## The demo pipeline

`examples/demo_pipeline` is a small pipeline made for trying the explorer and for its tests. It
counts toy reads against a toy reference with `bash` and `awk` only, so it runs anywhere Nextflow
runs, with no containers:

```bash
nextflow run examples/demo_pipeline -profile local,outputs --outdir /tmp/demo_results
```

It has three subworkflows (`PREPARE_READS`, `ALIGN_READS` and `QUANTIFY`), a fourth
(`ALIGNMENT_QC`) nested inside `ALIGN_READS`, modules called more than once through aliases
(`READ_STATS as RAW_STATS / TRIMMED_STATS`, `CHECKSUM as CHECKSUM_READS / CHECKSUM_MATRIX`) and
three profiles (`local`, `hpc` and `outputs`) with `withLabel` and `withName` selectors, a
fully qualified name selector and regular expression selectors.

## What it reads

The parser is static: it never runs Nextflow. It reads `main.nf` (or `manifest.mainScript`),
follows `include` statements, and expands the entry workflow into its call tree. It understands:

- `process` blocks: directives, `input:` and `output:` declarations (`tuple`, `path`, `val`, `env`,
  `eval`, `emit:`, `optional:`, `topic:`), and the script.
- `workflow` blocks: `take:`, `main:` and `emit:`, calls to processes and workflows, `X.out.name` and
  `X.out[i]` references, and local `def` variables, which it follows to the channels behind them.
- Config: `params`, `process` settings, `withName`/`withLabel` selectors (matched against the
  process name, its alias and its fully qualified name, as Nextflow does), `profiles`,
  `includeConfig` and the other scopes.

Known limits: the pipe operator (`A | B`) and calls made through a variable are not followed, and a
selector is matched statically, so a closure value is shown as written, not evaluated. Data types
are guessed from file patterns and names.

## Data and personal information

`.gitignore` keeps sequencing data, variant calls, samplesheets, clinical spreadsheets, pipeline
results and secrets out of the repository, wherever they appear. The only data files tracked are
the synthetic demo inputs in `examples/demo_pipeline/data/`, which are re-included by exact path.
Do not commit real data: add a new rule to `.gitignore` before adding a new kind of data file.

## Develop

```bash
uv run pytest
```

See [`AGENTS.md`](AGENTS.md) for the layout of the code.
