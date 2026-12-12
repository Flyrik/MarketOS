// Reçoit la demande : lit le body, vérifie les champs, appelle le service, renvoie la réponse.
// Pas de logique métier ici.
import {
  parsePositiveInteger,
  validateReservation,
  validateReservationId,
  validateStock,
  validateWarehouse,
} from '../dto/validation.js'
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

export function createInventoryController(service) {
  async function health(req, res) {
    await service.health()
    sendJson(res, 200, { status: 'ok' })
  }

  async function getWarehouses(req, res) {
    sendJson(res, 200, { data: await service.getWarehouses() })
  }

  async function createWarehouse(req, res) {
    const warehouse = validateWarehouse(await readJson(req))
    sendJson(res, 201, { data: await service.createWarehouse(warehouse) })
  }

  // GET /v1/stock?productId=7&warehouseId=1 (les deux filtres sont optionnels)
  async function getStock(req, res, url) {
    const productId = url.searchParams.has('productId')
      ? parsePositiveInteger(url.searchParams.get('productId'), 'productId')
      : null
    const warehouseId = url.searchParams.has('warehouseId')
      ? parsePositiveInteger(url.searchParams.get('warehouseId'), 'warehouseId')
      : null
    sendJson(res, 200, { data: await service.getStock({ productId, warehouseId }) })
  }

  async function getStockAlerts(req, res) {
    sendJson(res, 200, { data: await service.getStockAlerts() })
  }

  async function setStock(req, res) {
    const stock = validateStock(await readJson(req))
    sendJson(res, 200, { data: await service.setStock(stock) })
  }

  async function reserve(req, res) {
    const reservation = validateReservation(await readJson(req), req.headers['idempotency-key'])
    const result = await service.reserve(reservation)
    // 201 = nouvelle réservation, 200 = la même requête rejouée
    sendJson(res, result.replayed ? 200 : 201, { data: result.reservation })
  }

  async function getReservation(req, res, rawId) {
    const reservation = await service.getReservation(validateReservationId(rawId))
    if (!reservation) throw new HttpError(404, 'RESERVATION_NOT_FOUND', 'Réservation introuvable.')
    sendJson(res, 200, { data: reservation })
  }

  // action = "release" (rendre le stock) ou "confirm" (paiement réussi)
  async function transitionReservation(req, res, rawId, action) {
    const status = action === 'release' ? 'released' : 'confirmed'
    const reservation = await service.transitionReservation(validateReservationId(rawId), status)
    if (!reservation) throw new HttpError(404, 'RESERVATION_NOT_FOUND', 'Réservation introuvable.')
    sendJson(res, 200, { data: reservation })
  }

  return {
    health,
    getWarehouses,
    createWarehouse,
    getStock,
    getStockAlerts,
    setStock,
    reserve,
    getReservation,
    transitionReservation,
  }
}
