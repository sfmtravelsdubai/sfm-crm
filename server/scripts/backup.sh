#!/bin/sh
# Backs up the local Docker database and the encrypted document folder into backups/<date>.
set -eu
umask 077
cd "$(dirname "$0")/../.."
out="backups/$(date +%Y-%m-%d_%H%M%S)"
mkdir -p "$out"
docker compose exec -T mongo mongodump --port 27018 --db sfm_crm --archive --gzip --quiet > "$out/database.archive.gz"
gzip -t "$out/database.archive.gz"
if [ -d server/storage ]; then tar -czf "$out/documents.tar.gz" -C server storage; fi
echo "Backup saved in $out"
echo "Also keep a copy of VAULT_KEY (server/.env) somewhere else: documents cannot be opened without it."
