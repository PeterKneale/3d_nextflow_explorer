from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[1]
DEMO = REPO / "examples" / "demo_pipeline"
ALIGNMENT = REPO.parent / "rna_cloud_alignment_pipeline"


@pytest.fixture(scope="session")
def demo_root() -> Path:
    return DEMO


@pytest.fixture(scope="session")
def demo_graph():
    from nextflow_explorer_3d.graph import build_graph

    return build_graph(DEMO)
