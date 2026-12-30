#!/bin/sh
# The vLLM WebUI deployment flow passes vLLM CLI arguments as the command; the stub ignores them.
# Exec uvicorn from the venv directly (not through `uv run`) so that it becomes PID 1, catches
# SIGTERM itself, and exits cleanly (exit 0). Forwarded through `uv run`, the exit code is 143.
exec /srv/.venv/bin/uvicorn app:app --host 0.0.0.0 --port 8000
