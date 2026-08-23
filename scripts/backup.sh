#!/usr/bin/env sh
set -eu
mkdir -p backups
STAMP=$(date +"%Y%m%d_%H%M%S")
docker compose exec -T db pg_dump -U postgres caio_motos | gzip > "backups/caio_motos_${STAMP}.sql.gz"
echo "Backup criado: backups/caio_motos_${STAMP}.sql.gz"
