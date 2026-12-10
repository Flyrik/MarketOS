#!/usr/bin/env bash
# Sauvegarde PostgreSQL (base market, tous les schémas) + MongoDB (market_catalog) dans ./backups/
# Usage : bash scripts/backup.sh
set -euo pipefail
export MSYS_NO_PATHCONV=1 # Git Bash sous Windows : ne pas réécrire les chemins
cd "$(dirname "$0")/.."

STAMP=$(date +%Y%m%d-%H%M%S)
mkdir -p backups
trap 'rm -f "backups/postgres-$STAMP.dump" "backups/mongo-$STAMP.archive"' ERR # pas de fichier vide si ça plante

# pg_dump tourne DANS le conteneur, le fichier sort par stdout : pas de mot de passe sur la machine
docker compose exec -T postgres pg_dump -U market -d market -Fc > "backups/postgres-$STAMP.dump"

docker compose exec -T mongodb sh -c \
  'mongodump --quiet -u market -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --db market_catalog --archive' \
  > "backups/mongo-$STAMP.archive"

ls -lh "backups/postgres-$STAMP.dump" "backups/mongo-$STAMP.archive"
echo "Sauvegarde OK : $STAMP"
