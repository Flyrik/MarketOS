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
 * customer : commande pour sa propre fiche ; customer_id et status sont ignorés par le service.
 * items : [{ productId, quantity }]. Jamais de prix : le service le lit dans le catalogue.
 */
export async function createOrder({ customerId, items, status }) {
  const { data } = await request(`${BASE}/orders`, {
    method: 'POST',
    body: { customer_id: customerId, items, status },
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

/** Fiche client du compte connecté (rôle customer), obligatoire avant de commander. */
export async function createCustomerProfile({ name, email }) {
  const { data } = await request(`${BASE}/customers/me`, {
    method: 'POST',
    body: { name, email },
    service: SERVICE,
  })
  return data
}
