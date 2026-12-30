import re
import tarfile
import urllib.request
from pathlib import Path

from recipe_sync.net import HttpGet

GITHUB_API = "https://api.github.com"
_SHA_RE = re.compile(r"[0-9a-f]{40}")


def resolve_head_commit(repo: str, http_get: HttpGet, token: str | None) -> str:
    headers = {"Accept": "application/vnd.github.sha", "User-Agent": "recipe-sync"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    status, body = http_get(f"{GITHUB_API}/repos/{repo}/commits/HEAD", headers)
    text = body.decode("utf-8", errors="replace").strip()
    if status != 200:
        raise RuntimeError(f"GitHub returned {status} resolving HEAD of {repo}: {text[:80]}")
    if not _SHA_RE.fullmatch(text):
        raise RuntimeError(f"unexpected HEAD response for {repo}: {text[:80]!r}")
    return text


def download_tarball(repo: str, commit: str, dest_dir: Path) -> Path:
    url = f"https://codeload.github.com/{repo}/tar.gz/{commit}"
    tar_path = dest_dir / "source.tar.gz"
    urllib.request.urlretrieve(url, tar_path)
    return extract_tarball(tar_path, dest_dir)


def extract_tarball(tar_path: Path, dest_dir: Path) -> Path:
    with tarfile.open(tar_path, "r:gz") as tar:
        tar.extractall(dest_dir, filter="data")
    roots = [p for p in dest_dir.iterdir() if p.is_dir()]
    if len(roots) != 1:
        raise ValueError(f"expected a single top-level directory extracted from {tar_path}")
    return roots[0]
