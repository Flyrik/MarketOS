// Appelle le service payment (non exposé dans Kong : seul orders peut payer).
const { callService } = require('./service-call')

const PAYMENT_URL = process.env.PAYMENT_URL || 'http://payment:4004'

// Renvoie true si le paiement est accepté, false s'il est refusé (au-dessus de 200 €).
// La clé dépend de la commande : si orders réessaie, le client n'est pas débité deux fois.
async function pay(orderId, amountCents) {
  const { status, data, error } = await callService('payment', `${PAYMENT_URL}/v1/payments`, {
    method: 'POST',
    body: { orderId, amountCents },
    idempotencyKey: `order-${orderId}-pay`,
  })
  if (status === 200 || status === 201) return data.status === 'completed'
  if (status === 409 && error?.code === 'ORDER_ALREADY_PAID') return true // déjà payée avec une autre clé
  throw new Error(`payment: paiement refusé (${status} ${error?.code ?? ''})`)
}

module.exports = { pay }
