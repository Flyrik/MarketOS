// Parle à PostgreSQL (schéma payments), et rien d'autre : aucune règle métier ici.

const COLUMNS = `id AS "paymentId",
       order_id AS "orderId",
       amount_cents AS "amountCents",
       status,
       refusal_reason AS "refusalReason",
       idempotency_key AS "idempotencyKey",
       request_hash AS "requestHash",
       created_at AS "createdAt"`

export function createPaymentRepository(pool) {
  async function ping() {
    await pool.query('SELECT 1')
  }

  // Renvoie le paiement créé, ou null si cette Idempotency-Key existe déjà (rien n'est inséré).
  // Une deuxième demande avec la même clé attend que la première soit validée, puis ne fait rien.
  async function insertPayment({ orderId, amountCents, status, refusalReason, idempotencyKey, requestHash }) {
    const result = await pool.query(
      `INSERT INTO payments.payments
         (order_id, amount_cents, status, refusal_reason, idempotency_key, request_hash)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING ${COLUMNS}`,
      [orderId, amountCents, status, refusalReason, idempotencyKey, requestHash],
    )
    return result.rows[0] ?? null
  }

  async function findByIdempotencyKey(idempotencyKey) {
    const result = await pool.query(
      `SELECT ${COLUMNS} FROM payments.payments WHERE idempotency_key = $1`,
      [idempotencyKey],
    )
    return result.rows[0] ?? null
  }

  async function findById(paymentId) {
    const result = await pool.query(`SELECT ${COLUMNS} FROM payments.payments WHERE id = $1`, [paymentId])
    return result.rows[0] ?? null
  }

  return { ping, insertPayment, findByIdempotencyKey, findById }
}
