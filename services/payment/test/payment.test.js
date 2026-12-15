import assert from 'node:assert/strict'
import test from 'node:test'
import jwt from 'jsonwebtoken'
import { createApp } from '../src/server.js'
import * as httpMetrics from '../src/http-metrics.js'
import { createPaymentService, LIMIT_CENTS } from '../src/services/payment-service.js'

const JWT_SECRET = 'test-secret'
process.env.JWT_SECRET = JWT_SECRET

const ALL_ROLES = ['admin', 'catalog_manager', 'analyst', 'logistics', 'service_account', 'customer']

// Fabrique un jeton comme le ferait le service orders (service_account) ou auth-service
function tokenFor(roles, options = { expiresIn: '15m' }, secret = JWT_SECRET) {
  return jwt.sign({ sub: 'svc-orders', roles, iss: 'market-auth' }, secret, options)
}

// fetch avec un jeton (service_account par défaut). roles = null → aucun jeton.
function call(url, options = {}, roles = ['service_account']) {
  const headers = { ...options.headers }
  if (roles) headers.authorization = `Bearer ${tokenFor(roles)}`
  return fetch(url, { ...options, headers })
}

function payRequest(body, key = 'order-42-payment') {
  const headers = { 'content-type': 'application/json' }
  if (key) headers['idempotency-key'] = key
  return { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }
}

async function withServer(t, service) {
  const server = createApp(service)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  return `http://127.0.0.1:${server.address().port}`
}

// Un faux dépôt en mémoire qui se comporte comme PostgreSQL (clé unique, un seul paiement accepté)
function memoryRepository() {
  const rows = []
  return {
    rows,
    async ping() {},
    async insertPayment(input) {
      if (rows.some((row) => row.idempotencyKey === input.idempotencyKey)) return null
      if (input.status === 'completed' && rows.some((row) => row.orderId === input.orderId && row.status === 'completed')) {
        throw Object.assign(new Error('duplicate'), { code: '23505', constraint: 'payments_one_completed_per_order_uq' })
      }
      const row = { paymentId: rows.length + 1, ...input, createdAt: new Date('2026-12-07T20:30:00Z') }
      rows.push(row)
      return { ...row }
    },
    async findByIdempotencyKey(key) {
      const row = rows.find((candidate) => candidate.idempotencyKey === key)
      return row ? { ...row } : null
    },
    async findById(id) {
      const row = rows.find((candidate) => candidate.paymentId === id)
      return row ? { ...row } : null
    },
  }
}

// Un faux service pour tester la couche HTTP seule
function fakeService() {
  return {
    calls: [],
    async health() {},
    async pay(input) {
      this.calls.push(['pay', input])
      return {
        payment: { paymentId: 1, orderId: input.orderId, amountCents: input.amountCents, status: 'completed' },
        replayed: input.idempotencyKey === 'already-seen-key',
      }
    },
    async getPayment(id) {
      this.calls.push(['getPayment', id])
      return id === 1 ? { paymentId: 1, orderId: 42, amountCents: 11900, status: 'completed' } : null
    },
  }
}

// ---- Règles métier (service + faux dépôt) ----

test('a payment up to 200 € is completed, above it is refused and recorded', async (t) => {
  t.mock.method(console, 'log', () => {})
  const repository = memoryRepository()
  const service = createPaymentService(repository)

  const atLimit = await service.pay({ orderId: 1, amountCents: LIMIT_CENTS, idempotencyKey: 'order-1-payment' })
  assert.equal(atLimit.payment.status, 'completed')
  assert.equal(atLimit.payment.refusalReason, null)

  const above = await service.pay({ orderId: 2, amountCents: LIMIT_CENTS + 1, idempotencyKey: 'order-2-payment' })
  assert.equal(above.payment.status, 'refused')
  assert.equal(above.payment.refusalReason, 'AMOUNT_ABOVE_LIMIT')
  assert.equal(above.replayed, false)
  assert.equal(repository.rows.length, 2, 'le refus est enregistré en base')
})

test('the same Idempotency-Key replayed returns the same payment without paying twice', async (t) => {
  t.mock.method(console, 'log', () => {})
  const repository = memoryRepository()
  const service = createPaymentService(repository)
  const request = { orderId: 42, amountCents: 11900, idempotencyKey: 'order-42-payment' }

  const first = await service.pay(request)
  const second = await service.pay(request)
  assert.equal(second.replayed, true)
  assert.deepEqual(second.payment, first.payment)
  assert.equal(repository.rows.length, 1)
})

test('the same key with another request is refused (409)', async (t) => {
  t.mock.method(console, 'log', () => {})
  const service = createPaymentService(memoryRepository())
  await service.pay({ orderId: 42, amountCents: 11900, idempotencyKey: 'order-42-payment' })
  await assert.rejects(
    service.pay({ orderId: 42, amountCents: 99, idempotencyKey: 'order-42-payment' }),
    { status: 409, code: 'IDEMPOTENCY_KEY_REUSED' },
  )
})

test('an order already paid cannot be paid again with another key (409)', async (t) => {
  t.mock.method(console, 'log', () => {})
  const service = createPaymentService(memoryRepository())
  await service.pay({ orderId: 42, amountCents: 11900, idempotencyKey: 'order-42-try-1' })
  await assert.rejects(
    service.pay({ orderId: 42, amountCents: 11900, idempotencyKey: 'order-42-try-2' }),
    { status: 409, code: 'ORDER_ALREADY_PAID' },
  )
})

test('a refused order can be retried, and the request hash is never exposed', async (t) => {
  t.mock.method(console, 'log', () => {})
  const service = createPaymentService(memoryRepository())
  await service.pay({ orderId: 7, amountCents: 30000, idempotencyKey: 'order-7-try-1' })
  const retry = await service.pay({ orderId: 7, amountCents: 15000, idempotencyKey: 'order-7-try-2' })
  assert.equal(retry.payment.status, 'completed')
  assert.equal('requestHash' in retry.payment, false)
})

test('each decision is logged as one JSON line', async (t) => {
  const log = t.mock.method(console, 'log', () => {})
  const service = createPaymentService(memoryRepository())
  await service.pay({ orderId: 9, amountCents: 25000, idempotencyKey: 'order-9-payment' })
  const line = JSON.parse(log.mock.calls[0].arguments[0])
  assert.equal(line.event, 'payment')
  assert.equal(line.status, 'refused')
  assert.equal(line.orderId, 9)
})

// ---- Couche HTTP (faux service) ----

test('POST /v1/payments answers 201 for a new payment and 200 for a replay', async (t) => {
  const service = fakeService()
  const baseUrl = await withServer(t, service)

  const created = await call(`${baseUrl}/v1/payments`, payRequest({ orderId: 42, amountCents: 11900 }))
  assert.equal(created.status, 201)
  assert.equal((await created.json()).data.status, 'completed')
  assert.deepEqual(service.calls[0], ['pay', { orderId: 42, amountCents: 11900, idempotencyKey: 'order-42-payment' }])

  const replay = await call(`${baseUrl}/v1/payments`, payRequest({ orderId: 42, amountCents: 11900 }, 'already-seen-key'))
  assert.equal(replay.status, 200)
})

test('POST /v1/payments rejects invalid input before calling the service', async (t) => {
  const service = fakeService()
  const baseUrl = await withServer(t, service)
  const cases = [
    [payRequest({ orderId: 42, amountCents: 100 }, null), 'INVALID_IDEMPOTENCY_KEY'],
    [payRequest({ orderId: 42, amountCents: 100 }, 'short'), 'INVALID_IDEMPOTENCY_KEY'],
    [payRequest({ orderId: 42, amountCents: '100' }), 'INVALID_INPUT'],
    [payRequest({ orderId: 42, amountCents: 99.5 }), 'INVALID_INPUT'],
    [payRequest({ orderId: 42, amountCents: 0 }), 'INVALID_INPUT'],
    [payRequest({ orderId: 42, amountCents: 2 ** 31 }), 'INVALID_INPUT'],
    [payRequest({ orderId: -1, amountCents: 100 }), 'INVALID_INPUT'],
    [payRequest([1, 2]), 'INVALID_INPUT'],
    [payRequest('{pas du json'), 'INVALID_JSON'],
  ]
  for (const [request, code] of cases) {
    const response = await call(`${baseUrl}/v1/payments`, request)
    assert.equal(response.status, 400, `${request.body} → 400`)
    assert.equal((await response.json()).error.code, code)
  }
  assert.equal(service.calls.length, 0)
})

test('GET /v1/payments/{id} returns the payment, 404 if missing, 400 if the id is invalid', async (t) => {
  const baseUrl = await withServer(t, fakeService())
  const found = await call(`${baseUrl}/v1/payments/1`)
  assert.equal(found.status, 200)
  assert.equal((await found.json()).data.paymentId, 1)

  const missing = await call(`${baseUrl}/v1/payments/999`)
  assert.equal(missing.status, 404)
  assert.equal((await missing.json()).error.code, 'PAYMENT_NOT_FOUND')

  assert.equal((await call(`${baseUrl}/v1/payments/abc`)).status, 400)
  assert.equal((await call(`${baseUrl}/v1/nothing`)).status, 404)
})

test('every route answers 401 without a valid token and calls nothing', async (t) => {
  const service = fakeService()
  const baseUrl = await withServer(t, service)
  const badTokens = [
    null,
    'Basic c3ZjOnNlY3JldA==',
    `Bearer ${tokenFor(['service_account'], { expiresIn: -10 })}`,
    `Bearer ${tokenFor(['service_account'], { expiresIn: '15m' }, 'another-secret')}`,
  ]
  for (const authorization of badTokens) {
    const headers = authorization ? { authorization } : {}
    const post = await fetch(`${baseUrl}/v1/payments`, {
      ...payRequest({ orderId: 1, amountCents: 100 }),
      headers: { ...payRequest({}).headers, ...headers },
    })
    assert.equal(post.status, 401)
    assert.equal((await post.json()).error.code, 'UNAUTHENTICATED')
    assert.equal((await fetch(`${baseUrl}/v1/payments/1`, { headers })).status, 401)
  }
  assert.equal(service.calls.length, 0)
})

test('only service_account may pay or read a payment, not even admin (403)', async (t) => {
  t.mock.method(console, 'log', () => {})
  const baseUrl = await withServer(t, fakeService())
  for (const roleName of ALL_ROLES) {
    const expected = roleName === 'service_account' ? [201, 200] : [403, 403]
    const post = await call(`${baseUrl}/v1/payments`, payRequest({ orderId: 1, amountCents: 100 }), [roleName])
    const get = await call(`${baseUrl}/v1/payments/1`, {}, [roleName])
    assert.deepEqual([post.status, get.status], expected, roleName)
  }
})

test('health check needs no token', async (t) => {
  const baseUrl = await withServer(t, fakeService())
  const response = await fetch(`${baseUrl}/healthz`)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { status: 'ok' })
})

test('GET /metrics needs no token and counts requests by code (not /healthz)', async (t) => {
  httpMetrics.reset()
  const baseUrl = await withServer(t, fakeService())
  await fetch(`${baseUrl}/v1/payments/1`) // sans jeton → 401
  await fetch(`${baseUrl}/healthz`) // sonde Docker : pas comptée
  const response = await fetch(`${baseUrl}/metrics`)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /^text\/plain/)
  const body = await response.text()
  assert.match(body, /^http_requests_total\{method="GET",code="401"\} 1$/m)
  assert.match(body, /^http_request_duration_seconds_count 1$/m)
  assert.doesNotMatch(body, /code="200"/)
})

test('each access refusal is written to the logs', async (t) => {
  const log = t.mock.method(console, 'log', () => {})
  const baseUrl = await withServer(t, fakeService())
  await call(`${baseUrl}/v1/payments/1`, {}, ['admin'])
  const line = JSON.parse(log.mock.calls.at(-1).arguments[0])
  assert.equal(line.status, 403)
  assert.equal(line.user, 'svc-orders')
  assert.equal(line.action, 'GET /v1/payments/1')
})
