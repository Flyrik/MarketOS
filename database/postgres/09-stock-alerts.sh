#!/bin/bash
# Alertes de stock bas en direct : Spark Streaming les écrit ici (en plus du Data Lake)
# pour que le service inventory puisse les montrer à l'écran.
# Base déjà créée : à lancer à la main (voir README, « Alertes de stock à l'écran »).

set -e

psql -v ON_ERROR_STOP=1 -v pw="$STREAMING_DB_PASSWORD" \
     --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-'EOSQL'
    CREATE TABLE inventory.stock_alerts (
        event_id        text PRIMARY KEY,  -- lsn:produit:entrepôt, calculé par Spark : un même changement = une seule ligne
        level           text NOT NULL CHECK (level IN ('critique', 'rupture')),
        product_id      integer NOT NULL,
        warehouse_id    integer NOT NULL,
        quantity_before integer,
        quantity_after  integer NOT NULL,
        threshold       integer NOT NULL,
        event_time      timestamptz NOT NULL,  -- heure du changement dans Postgres
        detected_at     timestamptz NOT NULL   -- heure où Spark l'a vu
    );
    CREATE INDEX stock_alerts_event_time_idx ON inventory.stock_alerts (event_time DESC);

    -- Le compte de Spark : il peut seulement AJOUTER des alertes (moindre droit)
    CREATE ROLE streaming_svc LOGIN PASSWORD :'pw';
    GRANT USAGE ON SCHEMA inventory TO streaming_svc;
    GRANT INSERT ON inventory.stock_alerts TO streaming_svc;

    -- Le service inventory les lit pour l'API
    GRANT SELECT ON inventory.stock_alerts TO inventory_svc;
EOSQL
