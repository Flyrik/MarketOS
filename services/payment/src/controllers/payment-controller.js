// Reçoit la demande : lit le body, vérifie les champs, appelle le service, renvoie la réponse.
// Pas de logique métier ici.
import { parsePositiveInteger, validatePayment } from '../dto/validation.js'
import { HttpError } from '../exceptions/http-error.js'

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

// Lit le body (il arrive en morceaux), 1 Mo maximum
async function readJson(req) {
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > 1024 * 1024) {
      throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Le corps de la requête dépasse 1 Mo.')
    }
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Le corps de la requête doit être un JSON valide.')
  }
}

export function createPaymentController(service) {
  async function health(req, res) {
    await service.health()
    sendJson(res, 200, { status: 'ok' })
  }

  async function pay(req, res) {
    const payment = validatePayment(await readJson(req), req.headers['idempotency-key'])
    const result = await service.pay(payment)
    // 201 = nouveau paiement (accepté OU refusé), 200 = la même requête rejouée
    sendJson(res, result.replayed ? 200 : 201, { data: result.payment })
  }

  async function getPayment(req, res, rawId) {
    const payment = await service.getPayment(parsePositiveInteger(rawId, 'paymentId'))
    if (!payment) throw new HttpError(404, 'PAYMENT_NOT_FOUND', 'Paiement introuvable.')
    sendJson(res, 200, { data: payment })
  }

  return { health, pay, getPayment }
}
