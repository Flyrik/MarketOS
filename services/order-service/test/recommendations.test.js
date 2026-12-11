const test = require('node:test')
const assert = require('node:assert')
const { mergeRecommendations } = require('../src/services/order-service')

test('achetés ensemble d\'abord, puis complétés par la même catégorie', () => {
  const recos = mergeRecommendations(
    8,
    [{ productId: 3, timesTogether: 4 }],
    [{ productId: 8 }, { productId: 3 }, { productId: 5 }, { productId: 6 }, { productId: 7 }],
    3
  )
  assert.deepStrictEqual(recos, [
    { productId: 3, reason: 'bought_together', timesTogether: 4 },
    { productId: 5, reason: 'same_category' }, // 8 (lui-même) et 3 (déjà proposé) sont sautés
    { productId: 6, reason: 'same_category' },
  ])
})

test('assez d\'historique : la catégorie n\'est pas utilisée', () => {
  const together = [1, 2, 3].map((productId) => ({ productId, timesTogether: 1 }))
  const recos = mergeRecommendations(8, together, [{ productId: 9 }], 3)
  assert.ok(recos.every((r) => r.reason === 'bought_together'))
})

test('même catégorie : les plus vendus d\'abord, puis par numéro (jamais au hasard)', () => {
  const { sortByBestSellers } = require('../src/services/order-service')
  const sorted = sortByBestSellers(
    [{ productId: 5 }, { productId: 6 }, { productId: 7 }, { productId: 4 }],
    [{ productId: 6, orders: 4 }, { productId: 5, orders: 1 }] // 7 et 4 jamais commandés
  )
  assert.deepStrictEqual(sorted.map((p) => p.productId), [6, 5, 4, 7])
})
