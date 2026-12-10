-- Volet 1 : orders.orders découpée par mois (partitionnement RANGE sur created_at).
-- Exécuté après 01 à 07. Sur une base existante :
--   docker exec -i market-postgres psql -U market -d market -v ON_ERROR_STOP=1 < database/postgres/08-orders-partition.sql
-- Tout est dans une transaction : si une étape échoue, rien n'est changé (relancer une 2e fois échoue sans dégât).

BEGIN;

-- 1. On met l'ancienne table de côté (ses index aussi : leurs noms vont resservir)
ALTER TABLE orders.order_items DROP CONSTRAINT order_items_order_fk;
ALTER TABLE orders.orders RENAME TO orders_old;
ALTER INDEX orders.orders_pkey RENAME TO orders_old_pkey;
ALTER INDEX orders.orders_customer_id_idx RENAME TO orders_old_customer_id_idx;
ALTER INDEX orders.orders_created_at_idx RENAME TO orders_old_created_at_idx;

-- 2. Nouvelle table "parent" : mêmes colonnes, CHECK et valeurs par défaut (dont nextval des id)
CREATE TABLE orders.orders (LIKE orders.orders_old INCLUDING DEFAULTS INCLUDING CONSTRAINTS)
    PARTITION BY RANGE (created_at);
-- Postgres impose que la clé primaire contienne la colonne de découpage
ALTER TABLE orders.orders ADD PRIMARY KEY (id, created_at);
ALTER TABLE orders.orders ADD CONSTRAINT orders_customer_fk
    FOREIGN KEY (customer_id) REFERENCES orders.customers (id);
-- la séquence des id suit la nouvelle table (sinon elle serait supprimée avec l'ancienne)
ALTER SEQUENCE orders.orders_id_seq OWNED BY orders.orders.id;

-- 3. Un morceau par mois : 12 mois en arrière, 12 mois en avant
-- shortcut: mois créés une seule fois ici, ajouter un job mensuel (ou pg_partman) pour créer les suivants
DO $$
DECLARE m date;
BEGIN
  FOR m IN SELECT generate_series(date_trunc('month', now()) - interval '12 months',
                                  date_trunc('month', now()) + interval '12 months',
                                  interval '1 month')::date
  LOOP
    EXECUTE format('CREATE TABLE orders.%I PARTITION OF orders.orders FOR VALUES FROM (%L) TO (%L)',
                   'orders_' || to_char(m, 'YYYY_MM'), m, (m + interval '1 month')::date);
  END LOOP;
END $$;
-- filet de sécurité : une date hors des mois prévus atterrit ici au lieu de faire échouer la commande
CREATE TABLE orders.orders_default PARTITION OF orders.orders DEFAULT;

-- 4. Index (créés sur le parent = un index par morceau, automatiquement)
CREATE INDEX orders_customer_id_idx ON orders.orders (customer_id);
CREATE INDEX orders_created_at_idx ON orders.orders (created_at);

-- 5. On recopie les commandes : chacune part dans le morceau de son mois
INSERT INTO orders.orders SELECT * FROM orders.orders_old;

-- 6. order_items garde sa clé étrangère : elle pointe maintenant sur (id, created_at)
ALTER TABLE orders.order_items ADD COLUMN order_created_at TIMESTAMPTZ;
UPDATE orders.order_items i SET order_created_at = o.created_at
    FROM orders.orders o WHERE o.id = i.order_id;
ALTER TABLE orders.order_items ALTER COLUMN order_created_at SET NOT NULL;
ALTER TABLE orders.order_items ADD CONSTRAINT order_items_order_fk
    FOREIGN KEY (order_id, order_created_at) REFERENCES orders.orders (id, created_at);

-- 7. Droits du service (les morceaux sont lus à travers le parent : un seul GRANT suffit)
GRANT SELECT, INSERT, UPDATE, DELETE ON orders.orders TO orders_svc;

DROP TABLE orders.orders_old;

COMMIT;
