import { API_BASE, request } from './http.js'

const BASE = `${API_BASE.inventory}/v1`
const SERVICE = 'inventory'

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

/**
 * Réserve plusieurs lignes de façon atomique.
 * La clé d'idempotence doit rester identique pour toutes les tentatives d'une
 * même demande : un nouvel envoi ne décrémente alors pas le stock deux fois.
 */
export async function createReservation({ orderId, items }, idempotencyKey) {
  const { data } = await request(`${BASE}/reservations`, {
    method: 'POST',
    body: { orderId, items },
    headers: { 'Idempotency-Key': idempotencyKey },
    service: SERVICE,
  })
  return data
}

export async function getReservation(reservationId, { signal } = {}) {
  const { data } = await request(`${BASE}/reservations/${encodeURIComponent(reservationId)}`, { signal, service: SERVICE })
  return data
}

export async function confirmReservation(reservationId) {
  const { data } = await request(`${BASE}/reservations/${encodeURIComponent(reservationId)}/confirm`, {
    method: 'POST',
    service: SERVICE,
  })
  return data
}

export async function releaseReservation(reservationId) {
  const { data } = await request(`${BASE}/reservations/${encodeURIComponent(reservationId)}/release`, {
    method: 'POST',
    service: SERVICE,
  })
  return data
}
