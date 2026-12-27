#!/usr/bin/env bash
# Daily backup of the production stack: Postgres dump + uploads, checksummed,
# backups older than KEEP_DAYS removed. Run from the repo directory on the server:
#
#   ./scripts/backup.sh
#
# Crontab (03:15 every day):
#   15 3 * * * cd /opt/erp4u-demo && ./scripts/backup.sh >> /var/log/erp4u-backup.log 2>&1
#
# Backend is stopped for the few seconds of the copy so DB and files match;
# it is restarted even when a step fails. Copy BACKUP_ROOT off the server regularly.
set -euo pipefail
trap 'echo "LỖI: dừng ở dòng $LINENO (lệnh: $BASH_COMMAND)" >&2' ERR

PROJECT="${PROJECT:-erp4u-demo}"
COMPOSE_FILES="${COMPOSE_FILES:--f docker-compose.prod.yml}"
BACKUP_ROOT="${BACKUP_ROOT:-/opt/erp4u-demo-backups}"
KEEP_DAYS="${KEEP_DAYS:-7}"

# shellcheck disable=SC2086
dc() { docker compose -p "$PROJECT" $COMPOSE_FILES "$@"; }

log() { echo "$(date '+%H:%M:%S') $*"; }

if [ -z "$(dc ps -q --status running postgres 2>/dev/null || true)" ]; then
  log "chưa có stack đang chạy – bỏ qua backup"
  exit 0
fi

case "$BACKUP_ROOT" in
  /* ) [ "$BACKUP_ROOT" != "/" ] || { echo "BACKUP_ROOT must not be /" >&2; exit 1; } ;;
  * ) echo "BACKUP_ROOT must be an absolute path" >&2; exit 1 ;;
esac
mkdir -p "$BACKUP_ROOT"
chmod 700 "$BACKUP_ROOT" 2>/dev/null || true
DEST="$BACKUP_ROOT/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$DEST"
chmod 700 "$DEST" 2>/dev/null || true

git rev-parse HEAD > "$DEST/commit.txt" 2>/dev/null || true
docker inspect --format '{{index .RepoDigests 0}}' "${PROJECT}-backend-1" > "$DEST/image-digest.txt" 2>/dev/null || true

trap 'dc start backend < /dev/null >/dev/null 2>&1 || true' EXIT
dc stop backend < /dev/null >/dev/null 2>&1 || true
# shellcheck disable=SC2016
dc exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' < /dev/null > "$DEST/database.dump"
dc run --rm --no-deps -T --entrypoint tar backend -C /app/uploads -czf - . < /dev/null > "$DEST/uploads.tar.gz"
dc run --rm --no-deps -T --entrypoint sh backend -c 'mkdir -p /app/private && exec tar -C /app/private -czf - .' < /dev/null > "$DEST/private.tar.gz"
dc start backend < /dev/null
trap - EXIT

# Verify the copies are readable before trusting them.
dc exec -T postgres sh -c 'pg_restore --list' < "$DEST/database.dump" > "$DEST/database-list.txt"
tar -tzf "$DEST/uploads.tar.gz" > /dev/null
tar -tzf "$DEST/private.tar.gz" > /dev/null
(cd "$DEST" && sha256sum database.dump uploads.tar.gz private.tar.gz > SHA256SUMS)

# Only folders this script created (YYYYMMDD-HHMMSS) are rotated.
find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*-[0-9]*' -mtime +"$KEEP_DAYS" -exec rm -rf -- {} +

echo "$(date -Is) backup OK: $DEST"
