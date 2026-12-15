// Appelle l'API inventory (stock et réservations) : orders ne lit jamais le schéma inventory.
const { callService } = require('./service-call')

const INVENTORY_URL = process.env.INVENTORY_URL || 'http://inventory:4001'

// L'entrepôt qui a le plus de ce produit, ou null si aucun n'en a assez.
// shortcut: une ligne de commande vient d'un seul entrepôt (pas de découpage entre entrepôts), suffisant tant qu'un produit est surtout dans un entrepôt
async function findWarehouse(productId, quantity) {
  const { status, data } = await callService('inventory', `${INVENTORY_URL}/v1/stock?productId=${productId}`)
  if (status !== 200) throw new Error(`inventory: lecture du stock refusée (${status})`)
  const best = data.reduce((a, b) => (b.availableQuantity > (a?.availableQuantity ?? -1) ? b : a), null)
  return best && best.availableQuantity >= quantity ? best.warehouseId : null
}

// Réserve toutes les lignes ou aucune. items : [{ productId, warehouseId, quantity }].
// Renvoie la réservation, ou null si le stock ne suffit plus (409).
// La clé dépend de la commande : si orders réessaie, inventory ne retire pas le stock deux fois.
async function reserve(orderId, items) {
  const { status, data, error } = await callService('inventory', `${INVENTORY_URL}/v1/reservations`, {
    method: 'POST',
    body: { orderId, items },
    idempotencyKey: `order-${orderId}-reserve`,
  })
  if (status === 200 || status === 201) return data
  if (status === 409 && error?.code === 'INSUFFICIENT_STOCK') return null
  throw new Error(`inventory: réservation refusée (${status} ${error?.code ?? ''})`)
}

// action : 'confirm' (paiement accepté) ou 'release' (Saga : on rend le stock). Refaire la même action ne change rien.
async function finish(reservationId, action) {
  const { status, error } = await callService('inventory', `${INVENTORY_URL}/v1/reservations/${reservationId}/${action}`, {
    method: 'POST',
  })
  if (status !== 200) throw new Error(`inventory: ${action} refusé (${status} ${error?.code ?? ''})`)
}

const confirm = (reservationId) => finish(reservationId, 'confirm')
const release = (reservationId) => finish(reservationId, 'release')

// Tout le stock : [{ productId, warehouseId, availableQuantity, ... }] (prévision des ruptures)
async function getAllStock() {
  const { status, data } = await callService('inventory', `${INVENTORY_URL}/v1/stock`)
  if (status !== 200) throw new Error(`inventory: lecture du stock refusée (${status})`)
  return data
}

module.exports = { findWarehouse, reserve, confirm, release, getAllStock }
