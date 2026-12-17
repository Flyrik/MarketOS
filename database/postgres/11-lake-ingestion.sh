#!/bin/bash
# Compte de raw-ingestion (copie des bases vers le Data Lake) : LECTURE SEULE, uniquement les tables copiées.
# Avant, raw-ingestion empruntait inventory_svc, qui ne peut pas (et ne doit pas) lire les clients :
# un compte à part évite de donner au service stock l'accès aux emails.
# Sur une base existante (après avoir ajouté LAKE_DB_PASSWORD dans .env puis `docker compose up -d postgres`) :
#   docker compose exec -T postgres bash -c 'bash -s' < database/postgres/11-lake-ingestion.sh

set -e

psql -v ON_ERROR_STOP=1 -v pw="$LAKE_DB_PASSWORD" \
     --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-'EOSQL'
    CREATE ROLE lake_ingest_svc LOGIN PASSWORD :'pw';
    GRANT USAGE ON SCHEMA inventory, orders TO lake_ingest_svc;
    GRANT SELECT ON inventory.warehouses, inventory.stock,
                    inventory.reservations, inventory.reservation_items TO lake_ingest_svc;
    -- les clients : l'email y est en clair, il est remplacé par un code dès la zone staging du lake
    GRANT SELECT ON orders.customers TO lake_ingest_svc;
EOSQL
