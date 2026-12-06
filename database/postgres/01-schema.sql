
/* 
 * Ce fichier SQL crée les schémas et les tables nécessaires pour l'application MarketChicken.
 * Il inclut également des contraintes de clé étrangère et des index pour améliorer les performances.
 */



 -- les sont schémas pour organiser les tables par domaine fonctionnel + on leur a mis des droits d'accès spécifiques pour les services qui en ont besoin.
 -- Les droits d'accès sont gérés dans le fichier infra/postgres/02-roles.sh.
CREATE SCHEMA IF NOT EXISTS orders;
CREATE SCHEMA IF NOT EXISTS inventory;
CREATE SCHEMA IF NOT EXISTS payments;
CREATE SCHEMA IF NOT EXISTS auth;


-- POUR RAPPEL LE SERIAL sur les primary key est un entier auto-incrémenté, pratique pour les identifiants uniques. (on a pas besoin de les écrire explicitement lors de l'insertion, PostgreSQL s'en charge automatiquement).
CREATE TABLE IF NOT EXISTS orders.customers (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    -- id du compte dans auth.users (le "sub" du JWT). Pas de FOREIGN KEY : auth est un autre service.
    -- NULL = client sans compte (données de test)
    user_id INTEGER UNIQUE
);

CREATE TABLE IF NOT EXISTS orders.orders (
    id SERIAL PRIMARY KEY,
    customer_id INTEGER NOT NULL,
    -- même liste que STATUSES dans order-controller.js et l'enum de openapi.yaml
    status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'payment_failed', 'preparing', 'shipped', 'delivered', 'cancelled')),
    total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT orders_customer_fk
        FOREIGN KEY (customer_id) REFERENCES orders.customers (id)
);

CREATE TABLE IF NOT EXISTS orders.order_items (
    id SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
    CONSTRAINT order_items_order_fk
        FOREIGN KEY (order_id) REFERENCES orders.orders (id)
);

CREATE TABLE IF NOT EXISTS inventory.warehouses (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL CONSTRAINT warehouses_name_uq UNIQUE,
    capacity_units INTEGER NOT NULL CHECK (capacity_units >= 0)
);

CREATE TABLE IF NOT EXISTS inventory.stock (
    product_id INTEGER NOT NULL,
    warehouse_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity >= 0),
    PRIMARY KEY (product_id, warehouse_id),
    CONSTRAINT stock_warehouse_fk
        FOREIGN KEY (warehouse_id) REFERENCES inventory.warehouses (id)
);

CREATE TABLE IF NOT EXISTS inventory.reservations (
    id UUID PRIMARY KEY,
    idempotency_key TEXT NOT NULL UNIQUE,
    request_hash TEXT NOT NULL,
    order_id INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('reserved', 'confirmed', 'released')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS inventory.reservation_items (
    reservation_id UUID NOT NULL,
    product_id INTEGER NOT NULL,
    warehouse_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (reservation_id, product_id, warehouse_id),
    CONSTRAINT reservation_items_reservation_fk
        FOREIGN KEY (reservation_id) REFERENCES inventory.reservations (id),
    CONSTRAINT reservation_items_stock_fk
        FOREIGN KEY (product_id, warehouse_id)
        REFERENCES inventory.stock (product_id, warehouse_id)
);

CREATE TABLE IF NOT EXISTS payments.payments (
    id SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL,
    amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
    status TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS auth.users (
    id SERIAL PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Pour l'authentification à deux facteurs (2FA) avec TOTP (Time-based One-Time Password)
    totp_secret TEXT DEFAULT NULL, -- vide tant que la 2FA n'a jamais été demandée
    totp_enabled BOOLEAN NOT NULL DEFAULT FALSE -- désactivée par défaut
);

-- Table pour stocker les tokens de rafraîchissement (refresh tokens) pour l'authentification.
CREATE TABLE IF NOT EXISTS auth.refresh_tokens (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS auth.roles (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    description TEXT
);

CREATE TABLE IF NOT EXISTS auth.user_roles (
    user_id INTEGER NOT NULL,
    role_id INTEGER NOT NULL,
    PRIMARY KEY (user_id, role_id),
    CONSTRAINT user_roles_user_fk
        FOREIGN KEY (user_id) REFERENCES auth.users (id) ON DELETE CASCADE,
    CONSTRAINT user_roles_role_fk
        FOREIGN KEY (role_id) REFERENCES auth.roles (id) ON DELETE CASCADE
);

-- Commandes d'un client
CREATE INDEX IF NOT EXISTS orders_customer_id_idx
    ON orders.orders (customer_id);

-- Détail d'une commande : ses lignes
CREATE INDEX IF NOT EXISTS order_items_order_id_idx
    ON orders.order_items (order_id);

-- Logistique : stock par entrepôt (taux de remplissage)
CREATE INDEX IF NOT EXISTS stock_warehouse_id_idx
    ON inventory.stock (warehouse_id);

-- Stock : retrouver la réservation d'une commande (rendre le stock si le paiement échoue)
CREATE INDEX IF NOT EXISTS reservations_order_id_idx
    ON inventory.reservations (order_id);

-- Auth : utilisateurs ayant un rôle donné
CREATE INDEX IF NOT EXISTS user_roles_role_id_idx
    ON auth.user_roles (role_id);

-- Vue d'ensemble : commandes du jour, commandes récentes
CREATE INDEX IF NOT EXISTS orders_created_at_idx
    ON orders.orders (created_at);

-- Paiement d'une commande : afficher son statut et éviter d'encaisser deux fois
CREATE INDEX IF NOT EXISTS payments_order_id_idx
    ON payments.payments (order_id);