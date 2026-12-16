from nextflow_explorer_3d.config_parser import parse_config


def test_demo_config_sources(demo_root):
    config = parse_config(demo_root)
    assert [s.name for s in config.sources] == ["base", "local", "hpc", "outputs"]
    base = config.base
    assert {p.key for p in base.params} >= {"samplesheet", "reference", "min_length"}
    assert [(s.kind, s.pattern) for s in base.selectors][:3] == [("withLabel", "small"), ("withLabel", "medium"), ("withLabel", "large")]
    trim = next(s for s in base.selectors if s.pattern == "TRIM_READS")
    assert [(x.key, x.value) for x in trim.settings] == [("ext.trim_bases", "1")]
    assert ("mainScript", "'main.nf'") in [(s.key, s.value) for s in base.scopes["manifest"]]


def test_profile_include_and_scopes(demo_root):
    hpc = parse_config(demo_root).profiles["hpc"]
    assert hpc.files == ["nextflow.config", "conf/hpc.config"]
    assert [(s.key, s.value) for s in hpc.process] == [("executor", "'slurm'"), ("queue", "'normal'"), ("time", "1.h")]
    large = next(s for s in hpc.selectors if s.pattern == "large")
    assert [x.key for x in large.settings] == ["cpus", "memory", "time"]
    assert hpc.scopes["executor"][0].key == "queueSize"


def test_multiline_values_and_dotted_keys(tmp_path):
    (tmp_path / "nextflow.config").write_text(
        """nextflow.enable.dsl = 2
process {
    withName: 'A|B' {
        ext.args = {
            "--x ${meta.id}"
        }
        publishDir = [
            path: { "out" },
            mode: 'copy'
        ]
    }
    shell = ['bash', '-e']
}
docker.enabled = false
"""
    )
    config = parse_config(tmp_path)
    sel = config.base.selectors[0]
    assert sel.pattern == "A|B"
    assert [s.key for s in sel.settings] == ["ext.args", "publishDir"]
    assert "mode: 'copy'" in sel.settings[1].value
    assert config.base.process[0].key == "shell"
    assert config.base.scopes["nextflow"][0].key == "enable.dsl"
    assert config.base.scopes["docker"][0].value == "false"
