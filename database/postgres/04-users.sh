#!/bin/bash
# Crée les comptes de test avec un vrai hash bcrypt (le mot de passe vient du .env, jamais du repo)
set -e

# svc_pw : mot de passe à part pour le compte technique (s'il fuit, les comptes de test ne sont pas touchés, et inversement)
psql -v ON_ERROR_STOP=1 -v pw="$TEST_USERS_PASSWORD" -v svc_pw="$SVC_ORDERS_PASSWORD" \
     --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-'EOSQL'
    CREATE EXTENSION IF NOT EXISTS pgcrypto;

    INSERT INTO auth.users (email, password_hash) VALUES
    ('admin@marketchicken.com',      crypt(:'pw', gen_salt('bf', 10))),
    ('catalogue@marketchicken.com',  crypt(:'pw', gen_salt('bf', 10))),
    ('analyste@marketchicken.com',   crypt(:'pw', gen_salt('bf', 10))),
    ('logistique@marketchicken.com', crypt(:'pw', gen_salt('bf', 10))),
    ('client@marketchicken.com',     crypt(:'pw', gen_salt('bf', 10))),
    -- compte technique du service orders (Saga : appelle inventory et payment), pas un humain
    ('svc-orders@marketchicken.com', crypt(:'svc_pw', gen_salt('bf', 10)));

    INSERT INTO auth.user_roles (user_id, role_id)
    SELECT u.id, r.id
    FROM (VALUES
        ('admin@marketchicken.com',      'admin'),
        ('catalogue@marketchicken.com',  'catalog_manager'),
        ('analyste@marketchicken.com',   'analyst'),
        ('logistique@marketchicken.com', 'logistics'),
        ('client@marketchicken.com',     'customer'),
        ('svc-orders@marketchicken.com', 'service_account')
    ) AS v(email, role)
    JOIN auth.users u ON u.email = v.email
    JOIN auth.roles r ON r.name  = v.role;

    -- Fiche client reliée au compte client@ : user_id = son id dans auth.users (le "sub" de son JWT)
    INSERT INTO orders.customers (name, email, user_id)
    SELECT 'Client Test', u.email, u.id
    FROM auth.users u
    WHERE u.email = 'client@marketchicken.com';

    -- 2 commandes pour ce client, pour tester qu'il ne voit que les siennes
    INSERT INTO orders.orders (customer_id, status, total_cents)
    SELECT c.id, v.status, v.total_cents
    FROM orders.customers c
    CROSS JOIN (VALUES ('paid', 19900), ('pending', 10900)) AS v(status, total_cents)
    WHERE c.email = 'client@marketchicken.com';
EOSQL