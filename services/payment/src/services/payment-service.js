// La logique métier du paiement : plafond de 200 €, idempotence, une commande payée une seule fois.
// Les entrées sont déjà validées par le controller.
import { createHash } from 'node:crypto'
import { HttpError } from '../exceptions/http-error.js'

export const LIMIT_CENTS = 20000 // slide Market : paiement refusé au-dessus de 200 €

// requestHash est interne (comparer deux demandes) : on ne le renvoie pas dans l'API
function toPayment({ requestHash, ...payment }) {
  return payment
}

function logDecision(payment) {
  // Une ligne JSON par paiement : sert à suivre le taux de refus (alerte « anomalie paiement »)
  console.log(JSON.stringify({
    time: new Date().toISOString(),
    event: 'payment',
    paymentId: payment.paymentId,
    orderId: payment.orderId,
    amountCents: payment.amountCents,
    status: payment.status,
  }))
}

export function createPaymentService(repository) {
  function health() {
    return repository.ping()
  }

  // Renvoie { payment, replayed }. replayed = true : même requête déjà reçue, rien n'est repayé.
  async function pay({ orderId, amountCents, idempotencyKey }) {
    const requestHash = createHash('sha256').update(JSON.stringify({ orderId, amountCents })).digest('hex')
    const refused = amountCents > LIMIT_CENTS

    let created
    try {
      created = await repository.insertPayment({
        orderId,
        amountCents,
        status: refused ? 'refused' : 'completed',
        refusalReason: refused ? 'AMOUNT_ABOVE_LIMIT' : null,
        idempotencyKey,
        requestHash,
      })
    } catch (error) {
      // 23505 sur l'index partiel : cette commande a déjà un paiement accepté (avec une autre clé)
      if (error.code === '23505' && error.constraint === 'payments_one_completed_per_order_uq') {
        throw new HttpError(409, 'ORDER_ALREADY_PAID', `La commande ${orderId} est déjà payée.`)
      }
      throw error
    }

    if (created) {
      logDecision(created)
      return { payment: toPayment(created), replayed: false }
    }

    // Clé déjà vue : même demande → le paiement déjà fait, autre demande → 409
    const existing = await repository.findByIdempotencyKey(idempotencyKey)
    if (existing.requestHash !== requestHash) {
      throw new HttpError(
        409,
        'IDEMPOTENCY_KEY_REUSED',
        'Cette clé Idempotency-Key a déjà été utilisée avec une autre demande.',
      )
    }
    return { payment: toPayment(existing), replayed: true }
  }

  async function getPayment(paymentId) {
    const payment = await repository.findById(paymentId)
    return payment ? toPayment(payment) : null
  }

  return { health, pay, getPayment }
}
