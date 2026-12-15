// La Saga de bout en bout, sans Docker : orders parle en VRAI HTTP à de faux catalog, inventory et payment
// lancés ici (retry, disjoncteur et Idempotency-Key compris). Seules la base d'orders et la connexion à auth sont simulées.
const test = require('node:test')
const assert = require('node:assert')
const http = require('node:http')

// ── Faux services ────────────────────────────────────────────────────────────

const PRODUCTS = {
  8: { productId: 8, name: 'Casque', priceCents: 9900, status: 'active', category: 'audio' },
  4: { productId: 4, name: 'Écran', priceCents: 52900, status: 'active', category: 'ecrans' }, // > 200 € : refusé
}

// Stock : `${productId}:${warehouseId}` → quantité disponible
const inventory = { stock: new Map(), reservations: new Map(), keys: new Map(), dropNextReserveResponse: false, nextId: 1 }
const payment = { mode: 'ok', calls: [] } // ok | down (serveur fermé) | error (500)

function reset() {
  inventory.stock = new Map([['8:1', 10], ['8:2', 3], ['4:1', 5]])
  inventory.reservations.clear()
  inventory.keys.clear()
  inventory.dropNextReserveResponse = false
  payment.mode = 'ok'
  payment.calls = []
}

async function readBody(req) {
  let body = ''
  for await (const chunk of req) body += chunk
  return body ? JSON.parse(body) : {}
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

function catalogHandler(req, res) {
  readBody(req).then(({ variables }) => send(res, 200, { data: { product: PRODUCTS[variables.productId] ?? null } }))
}

async function inventoryHandler(req, res) {
  const url = new URL(req.url, 'http://x')
  if (req.method === 'GET' && url.pathname === '/v1/stock') {
    const productId = Number(url.searchParams.get('productId'))
    const lines = [...inventory.stock].filter(([key]) => key.startsWith(`${productId}:`))
      .map(([key, availableQuantity]) => ({ productId, warehouseId: Number(key.split(':')[1]), availableQuantity }))
    return send(res, 200, { data: lines })
  }
  if (req.method === 'POST' && url.pathname === '/v1/reservations') {
    const key = req.headers['idempotency-key']
    const { orderId, items } = await readBody(req)
    // Même clé = même réservation, le stock n'est pas retiré deux fois (comme le vrai service)
    let reservation = inventory.reservations.get(inventory.keys.get(key))
    if (!reservation) {
      if (items.some((i) => (inventory.stock.get(`${i.productId}:${i.warehouseId}`) ?? 0) < i.quantity)) {
        return send(res, 409, { error: { code: 'INSUFFICIENT_STOCK' } })
      }
      for (const i of items) inventory.stock.set(`${i.productId}:${i.warehouseId}`, inventory.stock.get(`${i.productId}:${i.warehouseId}`) - i.quantity)
      reservation = { reservationId: `r-${inventory.nextId++}`, orderId, items, status: 'reserved' }
      inventory.reservations.set(reservation.reservationId, reservation)
      inventory.keys.set(key, reservation.reservationId)
    }
    if (inventory.dropNextReserveResponse) {
      // Réservation faite, mais la réponse se perd : orders ne le sait pas et réessaie
      inventory.dropNextReserveResponse = false
      return send(res, 503, { error: 'réponse perdue' })
    }
    return send(res, 201, { data: reservation })
  }
  const match = url.pathname.match(/^\/v1\/reservations\/([^/]+)\/(confirm|release)$/)
  if (req.method === 'POST' && match) {
    const reservation = inventory.reservations.get(match[1])
    if (match[2] === 'release' && reservation.status === 'reserved') {
      for (const i of reservation.items) inventory.stock.set(`${i.productId}:${i.warehouseId}`, inventory.stock.get(`${i.productId}:${i.warehouseId}`) + i.quantity)
    }
    if (reservation.status === 'reserved') reservation.status = match[2] === 'release' ? 'released' : 'confirmed'
    return send(res, 200, { data: reservation })
  }
  send(res, 404, {})
}

async function paymentHandler(req, res) {
  const { orderId, amountCents } = await readBody(req)
  payment.calls.push({ orderId, amountCents, key: req.headers['idempotency-key'] })
  if (payment.mode === 'error') return send(res, 500, { error: 'panne' })
  send(res, 201, { data: { orderId, amountCents, status: amountCents > 20000 ? 'refused' : 'completed' } })
}

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler).listen(0, '127.0.0.1', () => resolve(server))
  })
}
const urlOf = (server) => `http://127.0.0.1:${server.address().port}`

// ── orders, branché sur les faux services ───────────────────────────────────

let servers
let service
let repo
let metrics
const orders = new Map() // fausse table orders.orders

test.before(async () => {
  servers = {
    catalog: await listen(catalogHandler),
    inventory: await listen(inventoryHandler),
    payment: await listen(paymentHandler),
  }
  // Lus au chargement des clients : à définir AVANT le require
  process.env.CATALOG_URL = `${urlOf(servers.catalog)}/graphql`
  process.env.INVENTORY_URL = urlOf(servers.inventory)
  process.env.PAYMENT_URL = urlOf(servers.payment)

  require('../src/clients/auth-client').getServiceToken = async () => 'jeton-de-test'
  repo = require('../src/repositories/order-repository')
  repo.createOrderWithItems = async (customerId, status, totalCents, lines) => {
    const order = { id: orders.size + 1, customer_id: customerId, status, total_cents: totalCents, items: lines }
    orders.set(order.id, order)
    return { ...order }
  }
  repo.updateOrderStatus = async (id, status) => {
    orders.get(id).status = status
    return { ...orders.get(id) }
  }
  metrics = require('../src/metrics')
  service = require('../src/services/order-service')
})

test.after(() => {
  for (const server of Object.values(servers)) server.close()
})

test.beforeEach((t) => {
  reset()
  orders.clear()
  metrics.reset()
  t.mock.method(console, 'log', () => {}) // les lignes JSON de la Saga
})

const stockOf = (productId) => [...inventory.stock].filter(([k]) => k.startsWith(`${productId}:`)).reduce((s, [, q]) => s + q, 0)
const steps = () => [...metrics.render().matchAll(/^orders_saga_steps_total\{step="(\w+)"\} (\d+)$/gm)]
  .map(([, step, n]) => `${step}:${n}`).sort()

test('paiement accepté : stock retiré, réservation confirmée, commande payée', async () => {
  const order = await service.createWithItems(1, [{ productId: 8, quantity: 2 }])
  assert.equal(order.status, 'paid')
  assert.equal(order.total_cents, 19800) // prix lu dans le catalogue, jamais envoyé par le client
  assert.equal(stockOf(8), 11) // 13 - 2
  assert.equal([...inventory.reservations.values()][0].status, 'confirmed')
  assert.deepEqual(payment.calls.map((c) => c.key), [`order-${order.id}-pay`])
  assert.deepEqual(steps(), ['created:1', 'paid:1', 'reserved:1'])
})

test('paiement refusé (plus de 200 €) : compensation, le stock est rendu', async () => {
  const order = await service.createWithItems(1, [{ productId: 4, quantity: 1 }])
  assert.equal(order.status, 'payment_failed')
  assert.equal(stockOf(4), 5) // inchangé
  assert.equal([...inventory.reservations.values()][0].status, 'released')
  assert.match(metrics.render(), /^orders_saga_compensations_total 1$/m)
})

test('pas assez de stock dans un entrepôt : 409, aucune commande créée, rien réservé', async () => {
  await assert.rejects(service.createWithItems(1, [{ productId: 8, quantity: 11 }]), { code: 'OUT_OF_STOCK' })
  assert.equal(orders.size, 0)
  assert.equal(inventory.reservations.size, 0)
  assert.equal(payment.calls.length, 0)
})

test('le stock part entre la lecture et la réservation : commande annulée, jamais payée', async () => {
  // Quelqu'un achète le stock de l'entrepôt 1 juste après la lecture d'orders
  const original = servers.inventory.listeners('request')[0]
  servers.inventory.removeAllListeners('request')
  servers.inventory.on('request', (req, res) => {
    if (req.method === 'POST') inventory.stock.set('8:1', 0)
    original(req, res)
  })
  try {
    await assert.rejects(service.createWithItems(1, [{ productId: 8, quantity: 5 }]), { code: 'OUT_OF_STOCK' })
  } finally {
    servers.inventory.removeAllListeners('request')
    servers.inventory.on('request', original)
  }
  assert.equal([...orders.values()][0].status, 'cancelled')
  assert.equal(payment.calls.length, 0)
})

test('réponse de réservation perdue : orders réessaie avec la même clé, le stock n’est retiré qu’une fois', async () => {
  inventory.dropNextReserveResponse = true
  const order = await service.createWithItems(1, [{ productId: 8, quantity: 1 }])
  assert.equal(order.status, 'paid')
  assert.equal(inventory.reservations.size, 1)
  assert.equal(stockOf(8), 12) // 13 - 1, pas 13 - 2
  assert.match(metrics.render(), /^orders_service_call_retries_total\{service="inventory"\} 1$/m)
})

test('payment injoignable : la demande n’est jamais partie, stock rendu, commande annulée', async () => {
  const port = servers.payment.address().port
  await new Promise((resolve) => servers.payment.close(resolve))
  try {
    await assert.rejects(service.createWithItems(1, [{ productId: 8, quantity: 1 }]),
      (err) => err.code === 'SERVICE_UNAVAILABLE' && err.notSent)
  } finally {
    servers.payment = await new Promise((resolve) => {
      const server = http.createServer(paymentHandler).listen(port, '127.0.0.1', () => resolve(server))
    })
  }
  assert.equal([...orders.values()][0].status, 'cancelled')
  assert.equal(stockOf(8), 13)
  assert.equal([...inventory.reservations.values()][0].status, 'released')
})

test('payment répond 500 : peut-être débité, on ne rend PAS le stock, commande laissée en pending', async () => {
  payment.mode = 'error'
  await assert.rejects(service.createWithItems(1, [{ productId: 8, quantity: 1 }]),
    (err) => err.code === 'SERVICE_UNAVAILABLE' && !err.notSent)
  assert.equal(payment.calls.length, 3) // 3 essais, toujours la même clé
  assert.equal(new Set(payment.calls.map((c) => c.key)).size, 1)
  assert.equal([...orders.values()][0].status, 'pending')
  assert.equal(stockOf(8), 12) // toujours réservé
  assert.equal([...inventory.reservations.values()][0].status, 'reserved')
  assert.ok(steps().includes('payment_unknown:1'))
})
