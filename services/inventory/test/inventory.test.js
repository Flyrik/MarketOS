import assert from 'node:assert/strict'
import test from 'node:test'
import jwt from 'jsonwebtoken'
import { createApp } from '../src/server.js'
import * as httpMetrics from '../src/http-metrics.js'

const JWT_SECRET = 'test-secret'
process.env.JWT_SECRET = JWT_SECRET

// Fabrique un jeton comme le ferait auth-service
function tokenFor(roles) {
  return jwt.sign({ sub: 42, roles, iss: 'market-auth' }, JWT_SECRET, { expiresIn: '15m' })
}

// fetch avec un jeton (admin par défaut). roles = null → aucun jeton.
function call(url, options = {}, roles = ['admin']) {
  const headers = { ...options.headers }
  if (roles) headers.authorization = `Bearer ${tokenFor(roles)}`
  return fetch(url, { ...options, headers })
}

async function withServer(t, inventory) {
  const server = createApp(inventory)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  return `http://127.0.0.1:${server.address().port}`
}

function fakeInventory() {
  const reservations = new Map()
  return {
    calls: [],
    async health() {},
    async getWarehouses() {
      return [{ id: 1, name: 'Paris', capacityUnits: 100 }]
    },
    async createWarehouse(input) {
      this.calls.push(['createWarehouse', input])
      return { id: 2, ...input }
    },
    async getStock(filters) {
      this.calls.push(['getStock', filters])
      return [{ productId: 7, warehouseId: 1, availableQuantity: 12 }]
    },
    async getStockAlerts() {
      this.calls.push(['getStockAlerts'])
      return [{ eventId: '1:7:1', level: 'rupture', productId: 7, warehouseId: 1, quantityAfter: 0 }]
    },
    async setStock(input) {
      this.calls.push(['setStock', input])
      return { ...input, availableQuantity: input.quantity }
    },
    async reserve(input) {
      this.calls.push(['reserve', input])
      const existing = reservations.get(input.idempotencyKey)
      if (existing) return { reservation: existing, replayed: true }
      const reservation = {
        reservationId: '6a307c42-e58c-4c0f-b199-97b28cfe3819',
        orderId: input.orderId,
        status: 'reserved',
        items: input.items,
      }
      reservations.set(input.idempotencyKey, reservation)
      return { reservation, replayed: false }
    },
    async getReservation(reservationId) {
      return reservations.get(reservationId) ?? null
    },
    async transitionReservation(reservationId, status) {
      const reservation = [...reservations.values()].find(
        ({ reservationId: id }) => id === reservationId,
      )
      if (!reservation) return null
      reservation.status = status
      return reservation
    },
  }
}

test('health and stock reads return JSON and validate filters', async (t) => {
  const inventory = fakeInventory()
  const baseUrl = await withServer(t, inventory)
  const health = await fetch(`${baseUrl}/healthz`)
  assert.equal(health.status, 200)
  assert.deepEqual(await health.json(), { status: 'ok' })

  const response = await call(`${baseUrl}/v1/stock?productId=7`)
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).data[0], {
    productId: 7,
    warehouseId: 1,
    availableQuantity: 12,
  })
  assert.deepEqual(inventory.calls[0], ['getStock', { productId: 7, warehouseId: null }])

  const invalid = await call(`${baseUrl}/v1/stock?productId=zero`)
  assert.equal(invalid.status, 400)
  assert.equal((await invalid.json()).error.code, 'INVALID_INPUT')
})

test('warehouse and stock writes reject invalid values', async (t) => {
  const inventory = fakeInventory()
  const baseUrl = await withServer(t, inventory)

  const warehouse = await call(`${baseUrl}/v1/warehouses`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: ' Lille ', capacityUnits: 20 }),
  })
  assert.equal(warehouse.status, 201)
  assert.deepEqual(inventory.calls[0], [
    'createWarehouse',
    { name: 'Lille', capacityUnits: 20 },
  ])

  const invalidStock = await call(`${baseUrl}/v1/stock`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ productId: 7, warehouseId: 1, quantity: -1 }),
  })
  assert.equal(invalidStock.status, 400)
  assert.equal((await invalidStock.json()).error.code, 'INVALID_INPUT')
})

test('reservations require valid quantities and an idempotency key', async (t) => {
  const baseUrl = await withServer(t, fakeInventory())
  const request = {
    orderId: 42,
    items: [{ productId: 7, warehouseId: 1, quantity: 2 }],
  }
  const missingKey = await call(`${baseUrl}/v1/reservations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  })
  assert.equal(missingKey.status, 400)
  assert.equal((await missingKey.json()).error.code, 'INVALID_IDEMPOTENCY_KEY')

  const duplicateItem = await call(`${baseUrl}/v1/reservations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'order-42-key' },
    body: JSON.stringify({
      ...request,
      items: [...request.items, ...request.items],
    }),
  })
  assert.equal(duplicateItem.status, 400)
  assert.equal((await duplicateItem.json()).error.code, 'DUPLICATE_ITEM')
})

test('reservation retry returns the prior reservation', async (t) => {
  const baseUrl = await withServer(t, fakeInventory())
  const options = {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'order-42-key' },
    body: JSON.stringify({
      orderId: 42,
      items: [{ productId: 7, warehouseId: 1, quantity: 2 }],
    }),
  }
  const first = await call(`${baseUrl}/v1/reservations`, options)
  const retry = await call(`${baseUrl}/v1/reservations`, options)
  assert.equal(first.status, 201)
  assert.equal(retry.status, 200)
  assert.deepEqual((await retry.json()).data, (await first.json()).data)
})

test('reservation transition routes validate IDs and return not found', async (t) => {
  const baseUrl = await withServer(t, fakeInventory())
  const invalid = await call(`${baseUrl}/v1/reservations/not-a-uuid/release`, { method: 'POST' })
  assert.equal(invalid.status, 400)
  assert.equal((await invalid.json()).error.code, 'INVALID_RESERVATION_ID')

  const missing = await call(
    `${baseUrl}/v1/reservations/6a307c42-e58c-4c0f-b199-97b28cfe3819/release`,
    { method: 'POST' },
  )
  assert.equal(missing.status, 404)
  assert.equal((await missing.json()).error.code, 'RESERVATION_NOT_FOUND')
})

// ---- Droits d'accès : chaque route × chaque rôle (docs/rbac.md) ----

const ALL_ROLES = ['admin', 'catalog_manager', 'analyst', 'logistics', 'service_account', 'customer']
const reservationId = '6a307c42-e58c-4c0f-b199-97b28cfe3819'
const routes = [
  { method: 'GET', path: '/v1/warehouses', allowed: ['admin', 'analyst', 'logistics'] },
  { method: 'POST', path: '/v1/warehouses', allowed: ['admin', 'logistics'], body: { name: 'Lille', capacityUnits: 20 } },
  { method: 'GET', path: '/v1/stock', allowed: ['admin', 'catalog_manager', 'analyst', 'logistics', 'service_account'] },
  { method: 'GET', path: '/v1/stock/alerts', allowed: ['admin', 'catalog_manager', 'analyst', 'logistics'] },
  { method: 'PUT', path: '/v1/stock', allowed: ['admin', 'logistics', 'service_account'], body: { productId: 7, warehouseId: 1, quantity: 3 } },
  {
    method: 'POST',
    path: '/v1/reservations',
    allowed: ['admin', 'service_account'],
    body: { orderId: 42, items: [{ productId: 7, warehouseId: 1, quantity: 2 }] },
    headers: { 'idempotency-key': 'order-42-key' },
  },
  { method: 'GET', path: `/v1/reservations/${reservationId}`, allowed: ['admin', 'service_account'] },
  { method: 'POST', path: `/v1/reservations/${reservationId}/release`, allowed: ['admin', 'service_account'] },
  { method: 'POST', path: `/v1/reservations/${reservationId}/confirm`, allowed: ['admin', 'service_account'] },
]

function requestFor(route) {
  return {
    method: route.method,
    headers: { 'content-type': 'application/json', ...route.headers },
    body: route.body && JSON.stringify(route.body),
  }
}

test('every route answers 401 without a valid token and calls nothing', async (t) => {
  t.mock.method(console, 'log', () => {})
  const inventory = fakeInventory()
  const baseUrl = await withServer(t, inventory)
  const expired = jwt.sign({ sub: 42, roles: ['admin'], exp: Math.floor(Date.now() / 1000) - 60 }, JWT_SECRET)
  const forged = jwt.sign({ sub: 42, roles: ['admin'] }, 'other-secret')

  for (const route of routes) {
    for (const authorization of [null, 'Basic abc', `Bearer ${expired}`, `Bearer ${forged}`]) {
      const options = requestFor(route)
      if (authorization) options.headers.authorization = authorization
      const response = await fetch(`${baseUrl}${route.path}`, options)
      assert.equal(response.status, 401, `${route.method} ${route.path} with ${authorization}`)
      assert.equal((await response.json()).error.code, 'UNAUTHENTICATED')
    }
  }
  assert.deepEqual(inventory.calls, [])
})

test('every route follows the rights matrix (403 for other roles)', async (t) => {
  t.mock.method(console, 'log', () => {})
  for (const route of routes) {
    for (const role of ALL_ROLES) {
      await t.test(`${route.method} ${route.path} – ${role}`, async (t) => {
        const baseUrl = await withServer(t, fakeInventory())
        const response = await call(`${baseUrl}${route.path}`, requestFor(route), [role])
        if (route.allowed.includes(role)) {
          assert.ok(![401, 403].includes(response.status), `expected access, got ${response.status}`)
        } else {
          assert.equal(response.status, 403)
          assert.equal((await response.json()).error.code, 'FORBIDDEN')
        }
      })
    }
  }
})

test('health check needs no token', async (t) => {
  const baseUrl = await withServer(t, fakeInventory())
  assert.equal((await fetch(`${baseUrl}/healthz`)).status, 200)
})

test('GET /metrics needs no token and counts requests by code (not /healthz)', async (t) => {
  httpMetrics.reset()
  const baseUrl = await withServer(t, fakeInventory())
  await fetch(`${baseUrl}/v1/warehouses`) // sans jeton → 401
  await fetch(`${baseUrl}/healthz`) // sonde Docker : pas comptée
  const response = await fetch(`${baseUrl}/metrics`)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /^text\/plain/)
  const body = await response.text()
  assert.match(body, /^http_requests_total\{method="GET",code="401"\} 1$/m)
  assert.match(body, /^http_request_duration_seconds_count 1$/m)
  assert.doesNotMatch(body, /code="200"/)
})

test('each refusal is written to the logs', async (t) => {
  const log = t.mock.method(console, 'log', () => {})
  const baseUrl = await withServer(t, fakeInventory())
  await call(`${baseUrl}/v1/warehouses`, {}, ['catalog_manager'])

  const line = JSON.parse(log.mock.calls.at(-1).arguments[0])
  assert.equal(line.status, 403)
  assert.equal(line.user, 42)
  assert.equal(line.action, 'GET /v1/warehouses')
})
