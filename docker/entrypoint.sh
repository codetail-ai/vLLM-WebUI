#!/bin/sh
set -e

# Back up before migrating. SQLite is a single file, so a copy is very cheap. Alembic will
# "assume non-transactional DDL" for SQLite (see the startup log), so a migration that fails
# midway can leave a half-applied schema with no way back unless there is a backup. uvicorn is
# not running yet and no process holds the DB, so a plain cp is safe.
DB="${DATA_DIR:-data-dev}/app.db"
if [ -f "$DB" ]; then
  # Back up only when a migration is pending, and never overwrite a backup. With a restart
  # policy, a failed migration boots again within seconds; copying a second time would replace
  # the only good copy with the half-migrated DB. Naming by schema version keeps one copy per
  # pre-migration state.
  # If the version cannot be read (for example, alembic_version points to a revision that no
  # longer exists), use "unknown". The backup is written before the upgrade below fails and
  # exits, so the data is still safe.
  CURRENT=$(uv run --no-sync alembic current 2>/dev/null) || CURRENT=""
  REV=$(printf '%s\n' "$CURRENT" | awk 'NF{print $1; exit}')
  BACKUP="$DB.${REV:-unknown}.bak"
  case "$CURRENT" in
    *"(head)"*) ;;
    *)
      if [ ! -e "$BACKUP" ]; then
        # Rename into place, so an interrupted copy never counts as a finished backup.
        cp "$DB" "$BACKUP.tmp"
        mv "$BACKUP.tmp" "$BACKUP"
      fi
      ;;
  esac
fi

# Then apply the database migrations. On failure the container exits immediately (fail-fast).
uv run --no-sync alembic upgrade head

# Exec uvicorn from the venv directly (not through `uv run`, which stays as the parent process)
# so that it becomes PID 1 and receives SIGTERM itself. Open event streams never end on their
# own; the timeout closes them early enough to finish shutdown before Docker's 10 s SIGKILL.
exec .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000 --timeout-graceful-shutdown 5
