#!/bin/bash
# Prépare Postgres pour Debezium (CDC) : Debezium lit le journal de Postgres (WAL)
# et envoie chaque modification de inventory.stock dans Kafka (topic market.inventory.stock).
# Nécessite wal_level=logical (voir "command" du service postgres dans compose.yaml).

set -e

psql -v ON_ERROR_STOP=1 -v pw="$DEBEZIUM_DB_PASSWORD" \
     --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-'EOSQL'
    -- 1. Le compte de Debezium : il peut LIRE LE JOURNAL (REPLICATION) et lire la table suivie,
    --    rien d'autre (moindre droit : il n'écrit nulle part)
    CREATE ROLE debezium_svc LOGIN REPLICATION PASSWORD :'pw';
    GRANT USAGE ON SCHEMA inventory TO debezium_svc;
    GRANT SELECT ON inventory.stock TO debezium_svc;  -- pour la photo de départ (snapshot)

    -- 2. La publication : la liste des tables que Debezium a le droit de suivre
    CREATE PUBLICATION dbz_publication FOR TABLE inventory.stock;

    -- 3. Sinon le journal ne garde que la clé de l'ancienne ligne :
    --    le "before" de Debezium n'aurait pas l'ancienne quantité
    ALTER TABLE inventory.stock REPLICA IDENTITY FULL;
EOSQL
