#!/usr/bin/env bash
# Test de charge de PostgreSQL avec pgbench (déjà présent dans l'image postgres, rien à installer).
#   1. Performance : 10 puis 50 clients lisent en boucle les chiffres du jour → requêtes/s, p50, p95, p99
#   2. Intégrité   : 50 clients se disputent le même produit (5 000 demandes pour 2 000 unités)
#                    → le stock doit finir à 0, jamais négatif, avec exactement 2 000 réservations
# Tout se passe dans une base À PART (market_load_test), supprimée à la fin : la vraie base n'est pas modifiée.
# Usage : bash scripts/load-test.sh
set -euo pipefail
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."

TEST_DB=market_load_test
DURATION=30   # secondes par palier de lecture
CLIENTS=50
STOCK=2000
DEMANDS=5000

pg() { docker compose exec -T postgres "$@"; }
sql() { pg psql -U market -v ON_ERROR_STOP=1 -qAt "$@"; }
cleanup() {
  sql -d market -c "DROP DATABASE IF EXISTS $TEST_DB WITH (FORCE);" || true
  pg sh -c 'rm -f /tmp/load_*' || true
}
trap cleanup EXIT

# Percentiles à partir du journal de pgbench (3e colonne = durée d'une transaction en microsecondes)
percentiles() {
  pg sh -c "cat /tmp/load_$1.*" | awk '{print $3}' | sort -n | awk '
    function p(q,  i) { i = int(NR * q); if (i < NR * q) i++; return a[i] / 1000 }
    { a[NR] = $1 }
    END { printf "  p50 = %.2f ms | p95 = %.2f ms | p99 = %.2f ms (%d requêtes)\n", p(0.5), p(0.95), p(0.99), NR }'
}

echo "== Préparation : même structure que la vraie base, 100 000 commandes fictives =="
cleanup
sql -d market -c "CREATE DATABASE $TEST_DB;"
pg sh -c "pg_dump -U market -d market --schema-only --no-publications > /tmp/load_schema.sql"
sql -d "$TEST_DB" -f /tmp/load_schema.sql > /dev/null
sql -d "$TEST_DB" <<SQL
INSERT INTO orders.customers (name, email)
  SELECT 'Client ' || i, 'client' || i || '@test.local' FROM generate_series(1, 1000) i;
INSERT INTO orders.orders (customer_id, status, total_cents, created_at)
  SELECT 1 + i % 1000, 'paid', 1000 + i % 50000, now() - random() * interval '180 days'
  FROM generate_series(1, 100000) i;
INSERT INTO inventory.warehouses (id, name, capacity_units) VALUES (1, 'Test', 5000);
INSERT INTO inventory.stock (product_id, warehouse_id, quantity) VALUES (1, 1, $STOCK);
ANALYZE;
SQL

# Même filtre que la Vue d'ensemble : commandes et chiffre d'affaires du jour
pg sh -c 'cat > /tmp/load_read.sql' <<'SQL'
SELECT count(*), coalesce(sum(total_cents), 0) FROM orders.orders
WHERE created_at >= date_trunc('day', now()) AND created_at < date_trunc('day', now()) + interval '1 day';
SQL

# Même UPDATE que decrementStock() dans inventory, plus la réservation si le stock suffisait
pg sh -c 'cat > /tmp/load_stock.sql' <<'SQL'
WITH pris AS (
  UPDATE inventory.stock SET quantity = quantity - 1
  WHERE product_id = 1 AND warehouse_id = 1 AND quantity >= 1
  RETURNING product_id
)
INSERT INTO inventory.reservations (id, idempotency_key, request_hash, order_id, status)
SELECT gen_random_uuid(), gen_random_uuid()::text, 'load-test', 1, 'reserved' FROM pris;
SQL

for c in 10 "$CLIENTS"; do
  echo; echo "== 1. Lecture : $c clients en même temps pendant $DURATION s =="
  pg pgbench -U market -n -c "$c" -j 4 -T "$DURATION" -f /tmp/load_read.sql \
    -l --log-prefix="/tmp/load_lecture$c" "$TEST_DB" | grep -E '^(tps|number of failed)' | sed 's/^/  /'
  percentiles "lecture$c"
done

echo; echo "== 2. Intégrité : $CLIENTS clients, $DEMANDS demandes pour $STOCK unités du même produit =="
pg pgbench -U market -n -c "$CLIENTS" -j 4 -t $((DEMANDS / CLIENTS)) -f /tmp/load_stock.sql \
  -l --log-prefix=/tmp/load_achat "$TEST_DB" | grep -E '^(tps|number of failed)' | sed 's/^/  /'
percentiles achat

LEFT=$(sql -d "$TEST_DB" -c "SELECT quantity FROM inventory.stock WHERE product_id = 1;" | tr -d '\r')
SOLD=$(sql -d "$TEST_DB" -c "SELECT count(*) FROM inventory.reservations;" | tr -d '\r')
echo "  Stock final : $LEFT | réservations acceptées : $SOLD | refusées : $((DEMANDS - SOLD))"
if [ "$LEFT" = 0 ] && [ "$SOLD" = "$STOCK" ]; then
  echo "  OK : aucune survente, aucune unité perdue"
else
  echo "  ÉCHEC : le stock ne correspond pas aux réservations" >&2
  exit 1
fi
