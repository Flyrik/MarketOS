#!/usr/bin/env bash
# Prouve que la dernière sauvegarde se restaure : on la recharge dans une base À PART
# (market_restore_check), on compare le nombre de lignes table par table, puis on la supprime.
# Les vraies bases ne sont jamais touchées.
# Usage : bash scripts/restore-test.sh
set -euo pipefail
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."

PG_DUMP=$(ls -t backups/postgres-*.dump | head -1)
MONGO_ARCHIVE=$(ls -t backups/mongo-*.archive | head -1)
CHECK=market_restore_check
echo "Test de : $PG_DUMP + $MONGO_ARCHIVE"

psql_market() { docker compose exec -T postgres psql -U market -v ON_ERROR_STOP=1 "$@"; }

# Nombre exact de lignes de chaque table (hors tables système)
COUNT_SQL="SELECT table_schema || '.' || table_name || ' ' ||
  (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text
FROM information_schema.tables
WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')
ORDER BY 1;"

# --- PostgreSQL ---
psql_market -d market -qc "DROP DATABASE IF EXISTS $CHECK;" -c "CREATE DATABASE $CHECK;"
# --no-publications : la publication Debezium n'a rien à faire dans la copie
docker compose exec -T postgres pg_restore -U market -d "$CHECK" --no-publications --exit-on-error < "$PG_DUMP"

psql_market -d market -Atc "$COUNT_SQL" > backups/.count-live.txt
psql_market -d "$CHECK" -Atc "$COUNT_SQL" > backups/.count-restored.txt
psql_market -d market -qc "DROP DATABASE $CHECK;"

# --- MongoDB ---
mongo_counts() {
  docker compose exec -T mongodb sh -c \
    "mongosh --quiet -u market -p \"\$MONGO_INITDB_ROOT_PASSWORD\" --authenticationDatabase admin --eval '
      const d = db.getSiblingDB(\"$1\");
      d.getCollectionNames().sort().forEach(c => print(\"mongo.\" + c + \" \" + d[c].countDocuments()));'"
}
docker compose exec -T mongodb sh -c \
  "mongorestore --quiet -u market -p \"\$MONGO_INITDB_ROOT_PASSWORD\" --authenticationDatabase admin --archive --nsFrom='market_catalog.*' --nsTo='$CHECK.*' --drop" \
  < "$MONGO_ARCHIVE"
mongo_counts market_catalog >> backups/.count-live.txt
mongo_counts "$CHECK" >> backups/.count-restored.txt
docker compose exec -T mongodb sh -c \
  "mongosh --quiet -u market -p \"\$MONGO_INITDB_ROOT_PASSWORD\" --authenticationDatabase admin --eval 'db.getSiblingDB(\"$CHECK\").dropDatabase()'" > /dev/null

# --- Verdict ---
# Si des commandes ont été passées depuis la sauvegarde, l'écart est normal : relancer backup.sh juste avant.
if diff backups/.count-live.txt backups/.count-restored.txt; then
  echo "Restauration OK : $(wc -l < backups/.count-restored.txt) tables/collections, mêmes comptages que la prod"
else
  echo "ÉCART entre la prod (<) et la copie restaurée (>)" >&2
  exit 1
fi
