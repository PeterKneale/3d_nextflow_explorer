from nextflow_explorer_3d.groovy import COMMENT, STRING, Source, classify, split_top_level, unquote


def test_url_inside_string_is_not_a_comment():
    text = "x = 'https://example.org' // real comment"
    kinds = classify(text)
    assert kinds[text.index("//example")] == STRING
    assert kinds[text.index("// real")] == COMMENT


def test_gstring_interpolation_with_nested_quotes_spans_lines():
    text = 'container "${ a ?\n  \'img:1\' :\n  \'other\' }"\nlabel \'x\''
    src = Source(text)
    assert [src.text[s:e].split()[0] for s, e in src.statements(0, len(text))] == ["container", "label"]


def test_statements_continue_over_leading_dot_and_trailing_comma():
    text = "def ch = A.out.x\n    .mix(B.out.y)\nFOO(a,\n    b)\nBAR()"
    src = Source(text)
    assert [" ".join(src.text[s:e].split()) for s, e in src.statements(0, len(text))] == [
        "def ch = A.out.x .mix(B.out.y)",
        "FOO(a, b)",
        "BAR()",
    ]


def test_block_comment_hides_braces():
    src = Source("a { /* } */ b }")
    assert src.matching(2) == len("a { /* } */ b ")


def test_split_top_level_ignores_nested_and_quoted_commas():
    text = "tuple val(meta), path(\"a,b\"), emit: x"
    src = Source(text)
    assert split_top_level(src.code, src.text) == ["tuple val(meta)", 'path("a,b")', "emit: x"]


def test_unquote():
    assert unquote("'x'") == "x"
    assert unquote('"""y"""') == "y"
    assert unquote("bare") == "bare"
