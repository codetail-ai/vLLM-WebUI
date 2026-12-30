import re
from pathlib import Path

from app.deployments import overrides as ov

WEB_LIB = Path(__file__).resolve().parents[2] / "web" / "src" / "core" / "lib"


def _quoted_strings(block: str) -> set[str]:
    return set(re.findall(r'"([^"]+)"', block))


def test_frontend_reserved_list_matches_backend():
    flags_src = (WEB_LIB / "vllmFlags.ts").read_text(encoding="utf-8")
    env_src = (WEB_LIB / "envVars.ts").read_text(encoding="utf-8")

    flags_block = re.search(r"RESERVED_FLAGS\s*=\s*new Set<string>\(\[(.*?)\]\)", flags_src, re.S)
    env_block = re.search(r"RESERVED_ENV_KEYS\s*=\s*new Set\(\[(.*?)\]\)", env_src, re.S)
    pattern = re.search(r"ENV_KEY_PATTERN\s*=\s*/\^(.*?)\$/;", env_src)
    assert flags_block and env_block and pattern

    assert _quoted_strings(flags_block.group(1)) == ov.CONTROL_FLAGS | ov.MANAGED_FLAGS
    assert _quoted_strings(env_block.group(1)) == ov.RESERVED_ENV_KEYS
    assert pattern.group(1) == ov._ENV_KEY_PATTERN.pattern
