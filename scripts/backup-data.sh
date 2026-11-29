#!/usr/bin/env bash
# Nightly off-machine copy of the state that cannot be rebuilt: server/data and
# server/store/data. cache/ is skipped (it regenerates).
#
# SQLite databases are copied with SQLite's online backup API (via
# better-sqlite3), so the copy is consistent even while the server is writing.
# Everything else is mirrored with rsync.
#
#   scripts/backup-data.sh            # back up to $BACKUP_DIR
#   BACKUP_DIR=/elsewhere scripts/backup-data.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$HOME/Dropbox/backups/bookr-ttslite}"

for sub in data store/data; do
    src="$ROOT/server/$sub"
    dst="$BACKUP_DIR/$sub"
    mkdir -p "$dst"
    rsync -a --delete --exclude='*.db' --exclude='*.db-wal' --exclude='*.db-shm' "$src/" "$dst/"
    for db in "$src"/*.db; do
        [ -e "$db" ] || continue
        (cd "$ROOT/server" && node -e '
            const Database = require("better-sqlite3");
            const [src, dst] = process.argv.slice(1);
            const db = new Database(src, { readonly: true, fileMustExist: true });
            db.backup(dst).then(() => db.close()).catch(e => { console.error(e.message); process.exit(1); });
        ' "$db" "$dst/$(basename "$db").tmp")
        mv -f "$dst/$(basename "$db").tmp" "$dst/$(basename "$db")"
    done
done
echo "$(date -Is) backed up to $BACKUP_DIR"
