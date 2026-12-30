# Security Policy

English | [繁體中文](#安全政策)

## Supported versions

vLLM-WebUI is pre-1.0. Only the latest release and the `main` branch receive security fixes.

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Report them privately through
GitHub's [private vulnerability reporting](../../security/advisories/new) (the **Security** tab →
**Report a vulnerability**). Include the affected version or commit, steps to reproduce, and the
impact you observed. You should get a first response within 7 days.

## Threat model

Read this before reporting, since some behaviour is by design:

- **The web UI is root-equivalent on the host.** The backend mounts `/var/run/docker.sock` to
  create vLLM containers, so anyone who can log in as admin can run arbitrary containers. Run it
  on a trusted network only and never expose it directly to the internet. Reports that only
  restate this are out of scope; ways to reach that power **without** valid credentials are in
  scope.
- **Sign-in attempts are limited** to 10 failures per client address in 5 minutes. Behind a reverse
  proxy, all users can share one address, so one person's failures can block everyone's sign-in.
  Existing sessions keep working.
- **Deployed endpoints** are protected by a per-deployment API key, but they listen on host
  ports (8100–8199 by default). Firewall them as you would any other service.
- **Saved download tokens** (HuggingFace / ModelScope) are encrypted with Fernet, but the key is
  kept in the same SQLite database under `/data`. This protects against casual reading of the
  settings table, not against someone who can read the `/data` volume or its `.bak` copies.
  Protect that volume accordingly.

---

# 安全政策

## 支援版本

vLLM-WebUI 仍在 1.0 之前，只有最新版本與 `main` 分支會收到安全修正。

## 回報漏洞

安全問題**請勿開公開 issue**。請透過 GitHub 的
[私下回報漏洞](../../security/advisories/new)（**Security** 分頁 → **Report a vulnerability**），
附上受影響的版本或 commit、重現步驟與觀察到的影響。我們會在 7 天內初次回覆。

## 威脅模型

有些行為是刻意的設計，回報前請先閱讀：

- **WebUI 等同主機 root 權限。** 後端掛載 `/var/run/docker.sock` 來建立 vLLM 容器，能以管理員
  登入的人就能執行任意容器。請只在受信任的網路中執行，切勿直接對外開放。只是重述這一點的回報不在範圍內；
  **不需有效帳密**就能取得這種能力的途徑則在範圍內。
- **登入失敗次數有上限**：每個用戶端位址 5 分鐘內最多失敗 10 次。經過反向代理時，所有使用者可能共用同一個位址，
  因此一個人登入失敗太多次，可能讓其他人也暫時無法登入；已登入的 session 不受影響。
- **部署出來的端點**以各自的 API key 保護，但會監聽主機埠（預設 8100–8199），請像對待其他服務一樣設防火牆。
- **存下的下載權杖**（HuggingFace／ModelScope）以 Fernet 加密，但金鑰存在 `/data` 下同一個 SQLite
  資料庫中。這只能防止有人隨手讀到設定表，擋不住能讀取 `/data` volume 或其 `.bak` 備份的人，請妥善保護該 volume。
