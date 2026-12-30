from pathlib import Path

from recipe_sync.pipeline import SyncResult

REASON_ORDER = ("manual", "non_chat", "base_model", "non_nvidia", "nightly", "unparseable")


def format_summary(
    result: SyncResult, *, commit_line: str, output: Path, exclusions_file: Path
) -> str:
    lines = [f"upstream commit: {commit_line}"]
    recipes = result.snapshot["recipes"]
    variants = [v for r in recipes for v in r["variants"]]
    if result.blocked:
        lines.append("snapshot NOT written")
        lines.append(
            f"removals blocked: {len(result.diff.removed)} existing pairs would disappear "
            f"(see {exclusions_file}; "
            "rerun the same command with --allow-removals added to accept)"
        )
    else:
        lines.append(f"wrote {len(recipes)} recipes / {len(variants)} variants -> {output}")

    diff = result.diff
    lines.append(f"pairs: +{len(diff.added)} -{len(diff.removed)}")
    lines += [f"  + {rid}#{name}" for rid, name in diff.added]
    lines += [f"  - {rid}#{name}" for rid, name in diff.removed]

    lines.append(f"task mismatch: {len(result.task_mismatches)} recipes")
    lines += [f"  {path} {tasks}" for path, tasks in result.task_mismatches]

    counts = {r: sum(e.reason == r for e in result.exclusions) for r in REASON_ORDER}
    breakdown = " ".join(f"{r}={n}" for r, n in counts.items() if n)
    lines.append(f"excluded variants: {len(result.exclusions)} ({breakdown})")
    for e in result.exclusions:
        where = e.path if e.variant is None else f"{e.path}#{e.variant}"
        lines.append(f"  [{e.reason}] {where}: {e.evidence}")

    mapped = sum(v["modelscope_id"] is not None for v in variants)
    lines.append(f"modelscope: {mapped}/{len(variants)} variants mapped, {result.ms.probed} probed")
    if result.ms.warnings:
        lines.append("warnings:")
        lines += [f"  {w}" for w in result.ms.warnings]
    if result.ms.attention:
        lines.append("needs attention:")
        lines += [f"  {a}" for a in result.ms.attention]
    return "\n".join(lines)
