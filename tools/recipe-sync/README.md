# recipe-sync

A development tool that is not shipped with the product. It fetches `models/**/*.yaml` from the upstream [vllm-project/recipes](https://github.com/vllm-project/recipes) repo, applies the inclusion rules, normalizes the result, and writes the snapshot that the product reads: `data/recipes/recipes-v2.json` (schema: `data/recipes/recipes-v2.schema.json`).

## Commands

Run these in `tools/recipe-sync/`:

```bash
uv run recipe-sync                    # use the commit pinned in config.yaml and the ModelScope cache (probe only new repos)
uv run recipe-sync --refresh          # move to the latest upstream commit and recheck all of ModelScope
uv run recipe-sync --allow-removals   # accept the removal of pairs that disappeared
```

Other options:

| Option | Purpose |
|---|---|
| `--config` | Upstream source settings (default `config.yaml`) |
| `--source-dir` | Use an existing upstream directory and skip the download (for tests and offline use); cannot be combined with `--refresh` |
| `--output` | Snapshot output path (default `data/recipes/recipes-v2.json`) |
| `--schema` | Snapshot schema path (default `data/recipes/recipes-v2.schema.json`) |
| `--deny-file` | Manual exclusion list (default `exclude.yaml`) |
| `--ms-meta` | ModelScope mapping cache (default `ms-meta.yaml`) |
| `--exclusions` | Output path for the list of excluded variants (default `exclusions.yaml`) |

The `GITHUB_TOKEN` environment variable is optional. If it is set, `--refresh` sends it when looking up the latest upstream commit, which avoids the rate limit for anonymous API calls.

> **Warning**: the next sync overwrites manual edits to `data/recipes/recipes-v2.json`. To exclude a variant permanently, add it to `exclude.yaml`.

## Files

| File | Role | Maintained by |
|---|---|---|
| `config.yaml` | Input: the upstream `repo` and the pinned `commit` | You; after a successful write, `--refresh` updates the `commit:` line |
| `exclude.yaml` | Input: manual exclusion list for variants that the rules miss | You |
| `ms-meta.yaml` | Cache: HuggingFace repo ids mapped to ModelScope | The tool; you maintain rows with `manual: true` |
| `exclusions.yaml` | Output: excluded variants with the reason and evidence, regenerated on every run | The tool (do not edit by hand) |

Format of `exclude.yaml`:

```yaml
exclude:
  - path: models/openai/gpt-oss-120b.yaml
    variant: amd_fp8        # without variant, the whole recipe is excluded
    reason: AMD Quark MXFP4 weights, MI355X only; upstream does not set supported_hardware
```

If upstream removes the file or the variant, sync exits non-zero as a reminder to clean up the row.

## Inclusion rules

**Recipe level** (checked first, not per variant):

- The YAML cannot be parsed, is not a mapping, or has a malformed `meta`, `model`, `variants`, or `meta.tasks`: the whole recipe is recorded as one exclusion with the reason `unparseable`.
- `meta.tasks` contains neither `text` nor `multimodal`, or contains `omni` or `embedding`: the recipe is only counted in the summary, with its path and tasks, and is not written to `exclusions.yaml`.

**Variant level**, checked in order; the first match excludes the variant:

| Order | Reason code | Condition |
|---|---|---|
| 1 | `manual` | Listed in `exclude.yaml` |
| 2 | `non_chat` | The recipe path or the variant's repo id (in lowercase) contains `ocr`, `asr`, `transcribe`, `diffusion`, `whisper`, `voxtral`, or `translate` |
| 3 | `base_model` | One of the `-`-separated parts of the repo name in the variant's repo id is `base` (case-insensitive) |
| 4 | `non_nvidia` | `supported_hardware` is not empty, no item is NVIDIA (a code with `brand: NVIDIA` in the upstream `taxonomy.yaml`, or an architecture selector starting with `arch:sm`), and not every item is a code whose `brand` is `Intel` or `Google` (variants that list only CPUs, TPUs, or Intel GPUs count as generic) |
| 5 | `nightly` | The effective version (the variant's `min_vllm_version`, or the model's if the variant has none) is `nightly`, or `nightly_required` is `true` (the variant's value first, then the model's) |
| 6 | `unparseable` | A required field is missing or has the wrong type, or the result does not pass the v2 schema |

A variant's repo id is `variant.model_id`, or `model.model_id` if the variant has none. There is no way to force a variant in when a rule is wrong: `exclude.yaml` can only exclude. To change a rule, edit `src/recipe_sync/rules.py`.

A variant with no `min_vllm_version` at either level is still included, with `null` in the output (no minimum version).

## ModelScope mapping

Each included variant is looked up in `ms-meta.yaml` by its HuggingFace repo id. The probe is `GET https://www.modelscope.cn/api/v1/models/{repo_id}` (200 means the repo exists, 404 means it does not):

| Case | Without `--refresh` | With `--refresh` |
|---|---|---|
| No row | Probe the same repo id: 200 writes `repo_id`, 404 writes `missing: true` | Same |
| Normal row (including `missing`) | Use the cache | Probe the same repo id again and overwrite the row |
| Row with `manual: true` | Use the cache | Only check that the repo exists: on 404 this run outputs `null`, the row stays unchanged, and the summary lists it under `needs attention` |
| The probe gets any other status (such as 5xx or 429) or a network error | Use the cached value if there is one; otherwise output `null` for this run without writing `missing`. The summary shows a warning | Same |

For a model with a different name on ModelScope (for example, `meta-llama/*` is `LLM-Research/*` there), add a `manual` row by hand:

```yaml
entries:
  meta-llama/Llama-3.1-8B-Instruct:
    repo_id: LLM-Research/Meta-Llama-3.1-8B-Instruct
    manual: true
```

First check that `curl https://www.modelscope.cn/api/v1/models/<repo_id>` returns 200. Probing never overwrites `manual` rows. If no included variant refers to a `manual` row any more, the row is kept and the summary lists it under `needs attention`. Normal rows that are no longer referenced are removed on save.

## Release dates

`released_at` is the creation date of the recipe's HuggingFace repo. Known dates are reused from the existing snapshot, missing dates are fetched on every run, and `--refresh` fetches all of them again. If a fetch fails, the known date is kept.

## Whether a model thinks by default

For recipes that use `--reasoning-parser qwen3`, the tool reads each variant's chat template from HuggingFace (`chat_template.jinja`, or `chat_template` in `tokenizer_config.json` if that file does not exist). It renders the template in a sandbox three times, with `enable_thinking` unset, on, and off, and writes the result to `thinking_default`:

| Value | Meaning |
|---|---|
| `true` | Unset behaves the same as thinking on |
| `false` | Unset behaves the same as thinking off; the product adds the matching template default when it deploys the model |
| `null` | The recipe uses another parser, the template cannot be read, or `enable_thinking` has no effect on it; the product adds no argument |

Known values are reused from the existing snapshot, `null` values are checked again on every run, and `--refresh` checks all of them again. If a recheck fails or is inconclusive, the old value is kept.

## Removal gate

The existing pairs are all the `(recipe.id, variant.name)` pairs in the snapshot at the current output path (both v1 and v2 can be read). If this run does not produce one of them and `--allow-removals` is not set:

- The snapshot and `config.yaml` are not written (`ms-meta.yaml` and `exclusions.yaml` still are), the missing pairs are listed, and the exit code is non-zero. Look up the reason in `exclusions.yaml`. To accept the removals, rerun the same command with `--allow-removals` added. After a blocked `--refresh`, that is `uv run recipe-sync --refresh --allow-removals`; without `--refresh`, the run uses the old commit still pinned in `config.yaml`.
- With `--allow-removals`, the files are written as usual, and the summary still lists the missing pairs.
- New pairs are only listed in the summary and never block.

Effect on the product: if the `recipe_id` and `variant_name` recorded for a downloaded model or a deployment are not in the new snapshot, operations on it return 404. This applies whether the whole recipe or only one variant is gone.

## Failures and exit codes

| Case | Result |
|---|---|
| The tarball download fails, or `--refresh` cannot look up the commit | Non-zero exit; nothing is written |
| `exclude.yaml` has a stale row | Non-zero exit; nothing is written |
| The snapshot does not pass the v2 schema | Non-zero exit; `ms-meta.yaml` is already saved, nothing else is written |
| The removal gate blocks the run | Non-zero exit; `ms-meta.yaml` and `exclusions.yaml` are written, the snapshot and `config.yaml` are not |
| `config.yaml` does not have exactly one `commit:` line | Non-zero exit; nothing is written |
| Individual variants are excluded | No effect on the exit code; listed in the summary and `exclusions.yaml` |
| A ModelScope probe fails | No effect on the exit code; listed in the summary |

## After a run

1. Read the summary: changed pairs, exclusion reasons, ModelScope warnings, and `needs attention`.
2. Review the diff of `data/recipes/recipes-v2.json`, `tools/recipe-sync/exclusions.yaml`, `tools/recipe-sync/ms-meta.yaml`, and `tools/recipe-sync/config.yaml`.
3. Commit the changes yourself; the tool does not commit.

## Development

```bash
uv sync --frozen
uv run pytest
uv run ruff check .
```

The tests do not use the network: HTTP and downloads are injected as parameters.
