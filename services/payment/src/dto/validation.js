// Vérifie ce qui entre dans l'API avant tout appel à la base.
import { HttpError } from '../exceptions/http-error.js'

const MAX_AMOUNT_CENTS = 2147483647 // limite d'une colonne INTEGER PostgreSQL

export function parsePositiveInteger(value, field) {
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new HttpError(400, 'INVALID_INPUT', `${field} doit être un entier positif.`)
  }
  return parsed
}

export function validatePayment(input, idempotencyKey) {
  if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 8 || idempotencyKey.length > 128) {
    throw new HttpError(
      400,
      'INVALID_IDEMPOTENCY_KEY',
      'L’en-tête Idempotency-Key est obligatoire (8 à 128 caractères).',
    )
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new HttpError(400, 'INVALID_INPUT', 'Le corps JSON doit être un objet.')
  }
  // Pas de conversion : "11900" (texte) ou 119.5 sont refusés, un montant doit être exact
  if (!Number.isSafeInteger(input.orderId) || input.orderId <= 0) {
    throw new HttpError(400, 'INVALID_INPUT', 'orderId doit être un entier positif.')
  }
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0 || input.amountCents > MAX_AMOUNT_CENTS) {
    throw new HttpError(400, 'INVALID_INPUT', 'amountCents doit être un entier positif, en centimes.')
  }
  return { orderId: input.orderId, amountCents: input.amountCents, idempotencyKey }
}
