// Prévision des ruptures : calcul pur (sans base ni réseau)
const test = require('node:test')
const assert = require('node:assert')
const { buildStockForecast } = require('../src/services/order-service')

const NOW = new Date('2026-12-15T12:00:00Z')
const stock = (productId, warehouseId, availableQuantity) => ({ productId, warehouseId, availableQuantity })

test('jours avant rupture : stock de tous les entrepôts / ventes par jour', () => {
  // 56 unités en 28 jours = 2 par jour ; 30 + 10 en stock → 20 jours
  const { items } = buildStockForecast([stock(1, 1, 30), stock(1, 2, 10)], [{ productId: 1, unitsLong: 56, unitsShort: 14 }], 60, NOW)
  assert.deepStrictEqual(items[0], {
    productId: 1,
    available: 40,
    unitsSold: 56,
    dailyRate: 2,
    daysLeft: 20,
    stockoutDate: '2027-01-04',
    suggestedReorder: 20, // 30 jours × 2 - 40
    level: 'ok',
  })
})

test('ventes qui accélèrent : le rythme des 7 derniers jours compte', () => {
  // 28 jours : 28 unités (1/jour), dont 21 la dernière semaine (3/jour) → 3/jour
  const { items } = buildStockForecast([stock(2, 1, 15)], [{ productId: 2, unitsLong: 28, unitsShort: 21 }], 90, NOW)
  assert.strictEqual(items[0].dailyRate, 3)
  assert.strictEqual(items[0].daysLeft, 5)
  assert.strictEqual(items[0].level, 'critical')
})

test('site récent : on divise par son historique, pas par 28 jours', () => {
  // ouvert depuis 2 jours, 10 unités vendues → 5 par jour (et pas 10 / 28)
  const { items, historyDays } = buildStockForecast([stock(3, 1, 50)], [{ productId: 3, unitsLong: 10, unitsShort: 10 }], 2, NOW)
  assert.strictEqual(historyDays, 2)
  assert.strictEqual(items[0].dailyRate, 5)
  assert.strictEqual(items[0].daysLeft, 10)
  assert.strictEqual(items[0].level, 'warning')
  // moins d'un jour d'historique : 1 jour minimum (pas de division par ~0)
  const fresh = buildStockForecast([stock(3, 1, 50)], [{ productId: 3, unitsLong: 10, unitsShort: 10 }], 0.1, NOW)
  assert.strictEqual(fresh.items[0].dailyRate, 10)
})

test('déjà en rupture, sans vente, vendu sans ligne de stock ; tri par rupture la plus proche', () => {
  const { items } = buildStockForecast(
    [stock(10, 1, 100), stock(11, 1, 0), stock(12, 1, 8)],
    [{ productId: 12, unitsLong: 28, unitsShort: 7 }, { productId: 13, unitsLong: 4, unitsShort: 0 }],
    30,
    NOW
  )
  assert.deepStrictEqual(items.map((i) => [i.productId, i.level, i.daysLeft]), [
    [11, 'out_of_stock', 0],
    [13, 'out_of_stock', 0], // vendu mais plus aucune ligne de stock
    [12, 'warning', 8],      // 8 en stock, 1 vendu par jour : moins de 14 jours
    [10, 'no_sales', null],
  ])
  const noSales = items.find((i) => i.productId === 10)
  assert.strictEqual(noSales.stockoutDate, null)
  assert.strictEqual(noSales.suggestedReorder, 0)
  assert.strictEqual(items.find((i) => i.productId === 13).suggestedReorder, 5) // ceil(4/28 × 30)
})

test('aucune vente sur le site : rien ne plante, tout est « sans vente »', () => {
  const forecast = buildStockForecast([stock(1, 1, 5)], [], 0, NOW)
  assert.strictEqual(forecast.items[0].level, 'no_sales')
  assert.strictEqual(forecast.items[0].dailyRate, 0)
  assert.strictEqual(forecast.generatedAt, NOW.toISOString())
})
