from app.models.backends.base import RemoteFile, select_files


def _names(files: list[RemoteFile]) -> list[str]:
    return [f.name for f in select_files(files)]


def _files(*names: str) -> list[RemoteFile]:
    return [RemoteFile(name=n, size=1) for n in names]


def test_excludes_non_vllm_dirs_and_docs():
    files = _files(
        "config.json", "model.safetensors", "onnx/model.onnx", "openvino/x.xml",
        "coreml/a.mlpackage/data", "images/logo.png", "assets/demo.gif", "imgs/a.jpg",
        "README.md", "LICENSE", "NOTICE", ".gitattributes", "paper.pdf", "diagram.SVG",
        "tokenizer.json",
    )
    assert _names(files) == ["config.json", "model.safetensors", "tokenizer.json"]


def test_drops_torch_weights_when_safetensors_present():
    files = _files(
        "config.json", "model-00001-of-00002.safetensors", "model.safetensors.index.json",
        "pytorch_model-00001-of-00002.bin", "pytorch_model.bin.index.json", "consolidated.pth",
    )
    assert _names(files) == [
        "config.json", "model-00001-of-00002.safetensors", "model.safetensors.index.json",
    ]


def test_keeps_torch_weights_without_safetensors():
    files = _files("config.json", "pytorch_model.bin", "pytorch_model.bin.index.json")
    assert _names(files) == ["config.json", "pytorch_model.bin", "pytorch_model.bin.index.json"]


def test_safetensors_inside_excluded_dir_does_not_count():
    files = _files("config.json", "onnx/model.safetensors", "pytorch_model.bin")
    assert _names(files) == ["config.json", "pytorch_model.bin"]
