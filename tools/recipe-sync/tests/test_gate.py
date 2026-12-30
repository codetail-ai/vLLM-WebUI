import json

from recipe_sync.gate import PairDiff, diff_pairs, existing_pairs


def test_existing_pairs_missing_file(tmp_path):
    assert existing_pairs(tmp_path / "missing.json") == set()


def test_existing_pairs_reads_v1_shape(tmp_path):
    path = tmp_path / "snapshot.json"
    path.write_text(
        json.dumps(
            {
                "schema_version": 1,
                "recipes": [
                    {
                        "id": "qwen/qwen3",
                        "modelscope_id": "qwen/Qwen3",
                        "variants": [{"name": "fp8"}, {"name": "bf16"}],
                    },
                    {"id": "meta/llama", "variants": [{"name": "base"}]},
                ],
            }
        ),
        encoding="utf-8",
    )
    assert existing_pairs(path) == {
        ("qwen/qwen3", "fp8"),
        ("qwen/qwen3", "bf16"),
        ("meta/llama", "base"),
    }


def test_existing_pairs_reads_v2_shape(tmp_path):
    path = tmp_path / "snapshot.json"
    path.write_text(
        json.dumps(
            {
                "schema_version": 2,
                "recipes": [
                    {
                        "id": "openai/gpt-oss",
                        "variants": [
                            {
                                "name": "20b",
                                "modelscope_id": "openai/gpt-oss-20b",
                                "vram_minimum_gb": 16,
                                "min_vllm_version": "0.10.1",
                            }
                        ],
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    assert existing_pairs(path) == {("openai/gpt-oss", "20b")}


def test_diff_pairs_sorted():
    old = {("b", "x"), ("a", "y")}
    new = {("a", "y"), ("c", "z")}
    diff = diff_pairs(old, new)
    assert diff == PairDiff(added=[("c", "z")], removed=[("b", "x")])
