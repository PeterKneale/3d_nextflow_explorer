import json

from nextflow_explorer_3d.cli import main


def test_bundle_holds_viewer_and_world(demo_root, tmp_path, capsys):
    assert main([str(demo_root), "--out", str(tmp_path), "--no-serve"]) == 0
    assert "15 processes, 5 workflows" in capsys.readouterr().out
    for name in ("index.html", "app.js", "vendor/three.module.js", "world.json"):
        assert (tmp_path / name).is_file()
    world = json.loads((tmp_path / "world.json").read_text())
    assert world["meta"]["root"] == "DEMO"
    assert {s["name"] for s in world["config"]} == {"base", "local", "hpc", "outputs"}
    node = next(n for n in world["nodes"] if n["id"] == "DEMO/PREPARE_READS/TRIM_READS")
    assert node["detail"]["labels"] == ["medium"]
    assert all(len(p["pos"]) == 3 for p in node["inputs"] + node["outputs"])


def test_json_flag_prints_the_world(demo_root, capsys):
    assert main([str(demo_root), "--json"]) == 0
    assert json.loads(capsys.readouterr().out)["meta"]["name"] == "demo_pipeline"
