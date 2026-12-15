#!/bin/bash
# Livraisons dans Kafka : Debezium suit aussi le STATUT des commandes (topic market.orders.orders),
# lu par Spark Streaming pour le Data Lake (voir data-engineering/kafka/connectors/orders-status.json).
# Exécuté après 08 (orders.orders est alors partitionnée par mois). Sur une base existante :
#   docker compose exec -T postgres bash -c 'bash -s' < database/postgres/10-orders-cdc.sh

set -e

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-'EOSQL'
    -- debezium_svc (créé par 06-debezium.sh) lit la table des commandes, rien d'autre du schéma orders
    GRANT USAGE ON SCHEMA orders TO debezium_svc;
    GRANT SELECT ON orders.orders TO debezium_svc;

    -- Une publication à part (un connecteur = une publication = un slot) :
    -- publish_via_partition_root : les changements des morceaux mensuels arrivent au nom de orders.orders
    CREATE PUBLICATION dbz_orders_publication FOR TABLE orders.orders
        WITH (publish_via_partition_root = true);
EOSQL
