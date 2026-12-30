# Web frontend

React + TypeScript single-page app for vLLM WebUI, built with Vite. See the [root README](../README.md) for what the project does and how to run it.

## Commands

```bash
npm ci
npm run dev      # dev server; proxies /api to the backend
npm run lint     # oxlint plus the no-comments check
npm test         # Vitest
npm run build    # type check and production build
```

## Layout

- `src/core`: API clients, hooks, and logic. It must not import from `src/ui`.
- `src/ui`: components, pages, and theme.

## Translations

English and Traditional Chinese are merged from two places. `src/core/i18n` holds text for keys that come from the API or from `src/core`, such as errors and statuses. `src/ui/locales` holds everything else. Add each key to both `en.json` and `zh-TW.json`.
