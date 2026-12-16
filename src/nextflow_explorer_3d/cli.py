"""Command line entry point: parse a pipeline folder, write the viewer bundle and serve it."""

from __future__ import annotations

import argparse
import functools
import http.server
import json
import shutil
import sys
import tempfile
import threading
import webbrowser
from importlib import resources
from pathlib import Path

from .world import build_world


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="3d-nextflow-explorer",
        description="Explore a Nextflow DSL2 pipeline as a 3D voxel world in the browser.",
    )
    parser.add_argument("pipeline", type=Path, help="folder holding main.nf (and nextflow.config)")
    parser.add_argument("--out", type=Path, help="write the static viewer bundle here instead of a temp folder")
    parser.add_argument("--json", action="store_true", help="print world.json to stdout and exit")
    parser.add_argument("--port", type=int, default=0, help="port to serve on (default: any free port)")
    parser.add_argument("--no-serve", action="store_true", help="write the bundle and exit")
    parser.add_argument("--no-open", action="store_true", help="do not open a browser")
    args = parser.parse_args(argv)

    if not (args.pipeline / "main.nf").is_file() and not (args.pipeline / "nextflow.config").is_file():
        parser.error(f"{args.pipeline} has no main.nf or nextflow.config")
    world = build_world(args.pipeline)
    if args.json:
        json.dump(world, sys.stdout, indent=1)
        return 0
    out = args.out or Path(tempfile.mkdtemp(prefix="3d_nextflow_explorer_"))
    write_bundle(world, out)
    nodes = world["nodes"]
    print(
        f"{world['meta']['name']}: {sum(n['kind'] == 'process' for n in nodes)} processes, "
        f"{sum(n['kind'] == 'workflow' for n in nodes)} workflows, {len(world['edges'])} connections, "
        f"{len(world['config'])} config sources"
    )
    for warning in world["warnings"]:
        print(f"warning: {warning}", file=sys.stderr)
    print(f"Bundle: {out}")
    if args.no_serve:
        return 0
    serve(out, args.port, open_browser=not args.no_open)
    return 0


def write_bundle(world: dict, out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    viewer = resources.files("nextflow_explorer_3d") / "viewer"
    with resources.as_file(viewer) as viewer_dir:
        shutil.copytree(viewer_dir, out, dirs_exist_ok=True)
    (out / "world.json").write_text(json.dumps(world), encoding="utf-8")


def serve(directory: Path, port: int, open_browser: bool) -> None:
    handler = functools.partial(_QuietHandler, directory=str(directory))
    with http.server.ThreadingHTTPServer(("127.0.0.1", port), handler) as httpd:
        url = f"http://127.0.0.1:{httpd.server_address[1]}/"
        print(f"Serving {url}  (Ctrl+C to stop)")
        if open_browser:
            threading.Timer(0.3, webbrowser.open, args=(url,)).start()
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print()


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:  # noqa: A002
        pass

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    raise SystemExit(main())
