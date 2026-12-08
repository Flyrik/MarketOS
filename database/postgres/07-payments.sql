-- Service paiement : idempotence, statuts autorisés, une seule commande encaissée une fois.
-- Exécuté après 01-schema.sql (qui crée payments.payments) et 03-seed.sql.

ALTER TABLE payments.payments
    -- même clé rejouée = même paiement, jamais encaissé deux fois (NULL pour les données de test)
    ADD COLUMN IF NOT EXISTS idempotency_key TEXT UNIQUE,
    -- empreinte de la demande : la même clé avec une autre demande est refusée (409)
    ADD COLUMN IF NOT EXISTS request_hash TEXT,
    -- pourquoi le paiement est refusé (AMOUNT_ABOVE_LIMIT), NULL s'il est accepté
    ADD COLUMN IF NOT EXISTS refusal_reason TEXT;

-- completed / refused : écrits par le service ; pending / refunded : présents dans 03-seed.sql
ALTER TABLE payments.payments DROP CONSTRAINT IF EXISTS payments_status_check;
ALTER TABLE payments.payments ADD CONSTRAINT payments_status_check
    CHECK (status IN ('pending', 'completed', 'refused', 'refunded'));

-- Une commande ne peut avoir qu'un seul paiement accepté (les refus peuvent être plusieurs)
CREATE UNIQUE INDEX IF NOT EXISTS payments_one_completed_per_order_uq
    ON payments.payments (order_id)
    WHERE status = 'completed';
