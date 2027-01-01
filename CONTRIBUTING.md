# Contributing to vLLM-WebUI

English | [繁體中文](#參與貢獻)

Thanks for your interest. Issues and pull requests are welcome.

## Before you start

- For anything larger than a small fix, open an issue first so we can agree on the approach.
- Report security problems as described in [SECURITY.md](SECURITY.md), not in a public issue.
- To set up a development environment without a GPU, see
  [Local development](README.md#local-development).

## Pull requests

- All changes to `main` go through a PR, including those from maintainers.
- A PR needs passing CI and one maintainer's approval. The project owner can merge their own PRs
  without approval.
- PRs are squash-merged, so each PR becomes one commit on `main`.
- Keep each PR to one change. Don't reformat or refactor unrelated code.
- Add or update tests for the behavior you change. A bug fix comes with a test that fails
  without the fix.
- Make sure the [checks CI runs](README.md#testing) pass.
- Don't write comments or docstrings in `.py`, `.ts`, or `.tsx` files. Only bare tool
  directives, such as `# noqa` or `// eslint-disable-next-line rule`, are allowed. The
  checkers, `scripts/check_no_comments.py` and `web/scripts/check-no-comments.mjs`, define the
  full list.
- To check this on every commit, run `npm ci` in `web/` once, then run
  `git config core.hooksPath .githooks`.
- Keep UI changes consistent with the existing pages. Include a screenshot in the PR.
- Write commit messages as [Conventional Commits](https://www.conventionalcommits.org/), for
  example `feat(models): …` or `fix(web): …`.
- The README exists in English and Traditional Chinese. Update both when you change it.
- Use stable releases of dependencies, not beta or pre-release versions.

## Releasing

The project follows [Semantic Versioning](https://semver.org/). To release version `X.Y.Z`:

1. If the default vLLM version or the recipe catalog changed since the last release, run the
   [vLLM version check](#vllm-version-check).
2. Set `version` in `backend/pyproject.toml` and `web/package.json` to `X.Y.Z`.
3. Update the lock files: run `uv lock` in `backend/` and `npm install` in `web/`.
4. Update the version in the **Status** line of `README.md` and `README.zh-TW.md`.
5. Merge these changes through a PR, then tag the resulting commit on `main` as `vX.Y.Z`.

### vLLM version check

`scripts/check_vllm_versions.py` deploys a small model on each vLLM image version that the recipe
catalog can select, and checks deployment, chat, metrics, restart, error messages, and deletion.
It needs an NVIDIA GPU, so CI doesn't run it.

Run it from `backend/`, with a local model that supports a context of at least 32,768 tokens:

```bash
uv run python ../scripts/check_vllm_versions.py --model /path/to/Qwen3.5-0.8B
```

- To check specific versions, add their tags, such as `v0.25.0 v0.33.0`.
- To only list the versions in the catalog, use `--list`.
- Each image is a download of about 10 GB and stays on disk afterward.

## License

By contributing, you agree that your contributions are licensed under the
[Apache License 2.0](LICENSE).

---

# 參與貢獻

感謝你的參與，歡迎提出 issue 與 pull request。

## 開始之前

- 比小修正更大的變更，請先開 issue 討論做法。
- 安全問題請依 [SECURITY.md](SECURITY.md) 私下回報，不要開公開 issue。
- 不需要 GPU 的開發環境設定，見 README 的[本機開發](README.zh-TW.md#本機開發)。

## Pull request

- `main` 的所有變更都要透過 PR，維護者也一樣。
- PR 需要 CI 通過，並由一位維護者核准。專案擁有者合併自己的 PR 時不需要核准。
- PR 以 squash 方式合併，每個 PR 在 `main` 上會是一個 commit。
- 一個 PR 只做一件事，不順手重排或重構無關的程式碼。
- 改了行為就要新增或更新測試；修 bug 要附一個修正前會失敗的測試。
- 確認 [CI 會跑的檢查](README.zh-TW.md#測試)都通過。
- `.py`、`.ts`、`.tsx` 不寫註解與 docstring，只允許 `# noqa`、`// eslint-disable-next-line rule`
  這類不附說明的工具指令，完整清單以檢查器
  `scripts/check_no_comments.py` 與 `web/scripts/check-no-comments.mjs` 為準。
- 要在每次 commit 時自動檢查，先在 `web/` 執行一次 `npm ci`，再執行
  `git config core.hooksPath .githooks`。
- UI 變更請與現有頁面風格一致，並在 PR 附截圖。
- commit 訊息採用 [Conventional Commits](https://www.conventionalcommits.org/zh-hant/)，
  例如 `feat(models): …`、`fix(web): …`。
- README 有英文與繁中兩版，修改時請一併更新。
- 依賴套件請用穩定版，不用 beta 或 prerelease 版本。

## 發版

專案採用[語意化版本](https://semver.org/lang/zh-TW/)。發布 `X.Y.Z` 版：

1. 若上次發版後改過預設 vLLM 版本或 recipe 目錄，先執行 [vLLM 版本檢查](#vllm-版本檢查)。
2. 把 `backend/pyproject.toml` 與 `web/package.json` 的 `version` 改成 `X.Y.Z`。
3. 更新 lock 檔：在 `backend/` 執行 `uv lock`，在 `web/` 執行 `npm install`。
4. 更新 `README.md` 與 `README.zh-TW.md` 中「狀態」（Status）那一行的版本號。
5. 透過 PR 合併這些變更，再於 `main` 上合併產生的 commit 打上 `vX.Y.Z` tag。

### vLLM 版本檢查

`scripts/check_vllm_versions.py` 會在 recipe 目錄可能用到的每個 vLLM 映像版本上部署一個小模型，檢查部署、
對話、監控指標、重新啟動、錯誤訊息與刪除。它需要 NVIDIA GPU，因此 CI 不會執行。

在 `backend/` 下執行，並指定一個支援至少 32,768 token 上下文的本機模型：

```bash
uv run python ../scripts/check_vllm_versions.py --model /path/to/Qwen3.5-0.8B
```

- 只測特定版本：加上 tag，例如 `v0.25.0 v0.33.0`。
- 只列出目錄會用到的版本：使用 `--list`。
- 每個映像約需下載 10 GB，測完會留在磁碟上。

## 授權

提交貢獻即表示你同意以 [Apache License 2.0](LICENSE) 授權你的貢獻。
