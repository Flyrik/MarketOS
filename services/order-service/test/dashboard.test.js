const test = require('node:test')
const assert = require('node:assert')
const { buildSummary } = require('../src/services/order-service')

test('chiffres du jour : 24 heures remplies et panier moyen sur les commandes payées', () => {
  const summary = buildSummary(
    { orders: 4, paid: 3, payment_failures: 1, revenue_cents: 10000 },
    [{ hour: 9, orders: 1 }, { hour: 14, orders: 3 }]
  )
  assert.strictEqual(summary.byHour.length, 24)
  assert.strictEqual(summary.byHour[0].orders, 0)
  assert.strictEqual(summary.byHour[14].orders, 3)
  assert.strictEqual(summary.revenueCents, 10000)
  assert.strictEqual(summary.averageBasketCents, 3333) // 10000 / 3 payées, pas / 4
  assert.strictEqual(summary.paymentFailures, 1)
})

test('journée sans commande payée : panier moyen à 0, pas de division par zéro', () => {
  const summary = buildSummary({ orders: 0, paid: 0, payment_failures: 0, revenue_cents: 0 }, [])
  assert.strictEqual(summary.averageBasketCents, 0)
  assert.ok(summary.byHour.every((h) => h.orders === 0))
})
