import argparse
import datetime
import os
import sys
import tempfile
from collections.abc import Callable
from pathlib import Path

from recipe_sync.configfile import load_config, write_commit
from recipe_sync.fetch import download_tarball, resolve_head_commit
from recipe_sync.msmeta import probe_modelscope
from recipe_sync.net import HttpGet, urllib_get
from recipe_sync.pipeline import run
from recipe_sync.released import fetch_released_at
from recipe_sync.summary import format_summary
from recipe_sync.thinking import fetch_thinking_default

TOOL_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = TOOL_ROOT.parents[1]


def main(
    argv: list[str] | None = None,
    *,
    http_get: HttpGet = urllib_get,
    download: Callable[[str, str, Path], Path] = download_tarball,
    today: str | None = None,
) -> int:
    parser = argparse.ArgumentParser(prog="recipe-sync")
    parser.add_argument("--config", type=Path, default=TOOL_ROOT / "config.yaml")
    parser.add_argument(
        "--source-dir", type=Path, default=None,
        help="existing upstream directory (skips the download; for tests and offline use)",
    )
    parser.add_argument(
        "--output", type=Path, default=REPO_ROOT / "data" / "recipes" / "recipes-v2.json"
    )
    parser.add_argument(
        "--schema", type=Path,
        default=REPO_ROOT / "data" / "recipes" / "recipes-v2.schema.json",
    )
    parser.add_argument("--deny-file", type=Path, default=TOOL_ROOT / "exclude.yaml")
    parser.add_argument("--ms-meta", type=Path, default=TOOL_ROOT / "ms-meta.yaml")
    parser.add_argument("--exclusions", type=Path, default=TOOL_ROOT / "exclusions.yaml")
    parser.add_argument("--allow-removals", action="store_true")
    parser.add_argument(
        "--refresh", action="store_true",
        help="move to the latest upstream commit and recheck all of ModelScope; "
        "updates config.yaml after a successful write",
    )
    args = parser.parse_args(argv)

    if args.refresh and args.source_dir is not None:
        parser.error("--refresh cannot be combined with --source-dir")
    if today is None:
        today = datetime.date.today().isoformat()

    try:
        cfg = load_config(args.config)
        if args.refresh:
            new = resolve_head_commit(cfg.repo, http_get, os.environ.get("GITHUB_TOKEN"))
        else:
            new = cfg.commit

        def sync(source_dir: Path):
            return run(
                source_dir=source_dir,
                output=args.output,
                schema_path=args.schema,
                exclude_file=args.deny_file,
                ms_meta_file=args.ms_meta,
                exclusions_file=args.exclusions,
                repo=cfg.repo,
                commit=new,
                today=today,
                refresh_ms=args.refresh,
                allow_removals=args.allow_removals,
                probe=lambda rid: probe_modelscope(rid, http_get),
                released=lambda hf_id: fetch_released_at(hf_id, http_get),
                thinking=lambda model_id: fetch_thinking_default(model_id, http_get),
            )

        if args.source_dir is not None:
            result = sync(args.source_dir)
        else:
            with tempfile.TemporaryDirectory() as tmp:
                result = sync(download(cfg.repo, new, Path(tmp)))

        changed = args.refresh and new != cfg.commit
        if not args.refresh:
            commit_line = f"{new[:7]} (pinned)"
        elif changed:
            commit_line = f"{cfg.commit[:7]} -> {new[:7]}"
            if result.blocked:
                commit_line += "; config.yaml not updated"
        else:
            commit_line = f"{new[:7]} (already latest)"
        print(
            format_summary(
                result,
                commit_line=commit_line,
                output=args.output,
                exclusions_file=args.exclusions,
            )
        )
        if result.blocked:
            return 1
        if changed:
            write_commit(args.config, new)
    except Exception as exc:  # noqa: BLE001
        print(f"recipe-sync failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
