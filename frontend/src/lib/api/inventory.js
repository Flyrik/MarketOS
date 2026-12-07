import { API_BASE, request } from './http.js'

const BASE = `${API_BASE}/v1`
const SERVICE = 'inventory'

// Les réservations (/v1/reservations) ne sont pas exposées par Kong :
// elles sont appelées par le service Commandes, de service à service (docs/rbac.md, note 5).

export async function listWarehouses({ signal } = {}) {
  const { data } = await request(`${BASE}/warehouses`, { signal, service: SERVICE })
  return data
}

export async function createWarehouse({ name, capacityUnits }) {
  const { data } = await request(`${BASE}/warehouses`, {
    method: 'POST',
    body: { name, capacityUnits },
    service: SERVICE,
  })
  return data
}

export async function listStock({ productId, warehouseId } = {}, { signal } = {}) {
  const params = new URLSearchParams()
  if (productId) params.set('productId', String(productId))
  if (warehouseId) params.set('warehouseId', String(warehouseId))
  const query = params.size ? `?${params}` : ''
  const { data } = await request(`${BASE}/stock${query}`, { signal, service: SERVICE })
  return data
}

export async function setStock({ productId, warehouseId, quantity }) {
  const { data } = await request(`${BASE}/stock`, {
    method: 'PUT',
    body: { productId, warehouseId, quantity },
    service: SERVICE,
  })
  return data
}
