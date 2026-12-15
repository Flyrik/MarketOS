import { API_BASE, request } from './http.js'

const BASE = `${API_BASE}/v1`
const SERVICE = 'orders'

/** Statuts acceptés par le service (même liste que le CHECK SQL et l'OpenAPI). */
export const ORDER_STATUSES = ['pending', 'paid', 'payment_failed', 'preparing', 'shipped', 'delivered', 'cancelled']

/** Le service renvoie les colonnes SQL telles quelles : on les normalise ici. */
const toOrder = (row) => ({
  id: row.id,
  customerId: row.customer_id,
  status: row.status,
  totalCents: row.total_cents,
  createdAt: row.created_at,
})

/** Un client ne reçoit que ses propres commandes (filtre fait par le service). */
export async function listOrders({ signal } = {}) {
  const { data } = await request(`${BASE}/orders`, { signal, service: SERVICE })
  return data.map(toOrder)
}

/**
 * admin : commande pour la fiche client indiquée.
 * customer : commande pour sa propre fiche ; customer_id est ignoré par le service.
 * items : [{ productId, quantity }]. Jamais de prix : le service le lit dans le catalogue.
 * Le statut renvoyé est décidé par la Saga : paid, ou payment_failed (stock rendu).
 */
export async function createOrder({ customerId, items }) {
  const { data } = await request(`${BASE}/orders`, {
    method: 'POST',
    body: { customer_id: customerId, items },
    service: SERVICE,
  })
  return toOrder(data)
}

export async function updateOrderStatus(orderId, status) {
  const { data } = await request(`${BASE}/orders/${orderId}`, {
    method: 'PUT',
    body: { status },
    service: SERVICE,
  })
  return toOrder(data)
}

/** Chiffres du jour (Vue d'ensemble) : commandes, CA, panier moyen, commandes par heure. */
export async function getDashboardSummary({ signal } = {}) {
  const { data } = await request(`${BASE}/dashboard/summary`, { signal, service: SERVICE })
  return data
}

/** « Souvent achetés avec » : [{ productId, reason: 'bought_together' | 'same_category', timesTogether? }]. */
export async function getRecommendations(productId, { signal } = {}) {
  const { data } = await request(`${BASE}/recommendations?productId=${productId}`, { signal, service: SERVICE })
  return data
}

/** Prévision des ruptures : { historyDays, windowDays, coverDays, items: [{ productId, available, dailyRate, daysLeft, stockoutDate, suggestedReorder, level }] }. */
export async function getStockForecast({ signal } = {}) {
  const { data } = await request(`${BASE}/forecast/stockouts`, { signal, service: SERVICE })
  return data
}

/** Fiche client du compte connecté (rôle customer), obligatoire avant de commander. */
export async function createCustomerProfile({ name, email }) {
  const { data } = await request(`${BASE}/customers/me`, {
    method: 'POST',
    body: { name, email },
    service: SERVICE,
  })
  return data
}
