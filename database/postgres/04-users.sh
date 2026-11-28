#!/bin/bash
# Crée les comptes de test avec un vrai hash bcrypt (le mot de passe vient du .env, jamais du repo)
set -e

psql -v ON_ERROR_STOP=1 -v pw="$TEST_USERS_PASSWORD" \
     --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-'EOSQL'
    CREATE EXTENSION IF NOT EXISTS pgcrypto;

    INSERT INTO auth.users (email, password_hash) VALUES
    ('admin@marketchicken.com',      crypt(:'pw', gen_salt('bf', 10))),
    ('catalogue@marketchicken.com',  crypt(:'pw', gen_salt('bf', 10))),
    ('analyste@marketchicken.com',   crypt(:'pw', gen_salt('bf', 10))),
    ('logistique@marketchicken.com', crypt(:'pw', gen_salt('bf', 10))),
    ('client@marketchicken.com',     crypt(:'pw', gen_salt('bf', 10)));

    INSERT INTO auth.user_roles (user_id, role_id)
    SELECT u.id, r.id
    FROM (VALUES
        ('admin@marketchicken.com',      'admin'),
        ('catalogue@marketchicken.com',  'catalog_manager'),
        ('analyste@marketchicken.com',   'analyst'),
        ('logistique@marketchicken.com', 'logistics'),
        ('client@marketchicken.com',     'customer')
    ) AS v(email, role)
    JOIN auth.users u ON u.email = v.email
    JOIN auth.roles r ON r.name  = v.role;
EOSQL