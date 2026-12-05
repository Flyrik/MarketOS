import assert from 'node:assert/strict'
import test from 'node:test'
import jwt from 'jsonwebtoken'
import { createApp } from '../src/server.js'

const JWT_SECRET = 'test-secret'
process.env.JWT_SECRET = JWT_SECRET

// Fabrique un jeton comme le ferait auth-service
function tokenFor(roles, payload = {}) {
  return jwt.sign({ sub: 42, roles, iss: 'market-auth', ...payload }, JWT_SECRET, payload.exp ? {} : { expiresIn: '15m' })
}

function createTestApi(initialProducts = [], { roles = ['catalog_manager'] } = {}) {
  const products = structuredClone(initialProducts)
  let nextProductId = Math.max(0, ...products.map(({ product_id }) => product_id))
  const catalog = {
    find(filter) {
      return {
        sort() {
          return {
            async toArray() {
              return products
                .filter((product) => {
                  if (filter.category && product.category !== filter.category) return false
                  if (filter.status && product.status !== filter.status) return false
                  if (filter.$text) {
                    const searchable = `${product.name} ${product.description ?? ''}`.toLowerCase()
                    if (!searchable.includes(filter.$text.$search.toLowerCase())) return false
                  }
                  return true
                })
                .sort((left, right) => left.product_id - right.product_id)
                .map((product) => structuredClone(product))
            },
          }
        },
      }
    },
    async findOne(filter) {
      const product = products.find(({ product_id }) => product_id === filter.product_id)
      return product ? structuredClone(product) : null
    },
    async insertOne(product) {
      products.push(structuredClone(product))
    },
    async findOneAndUpdate(filter, update) {
      const product = products.find(({ product_id }) => product_id === filter.product_id)
      if (!product) return null
      Object.assign(product, update.$set)
      return structuredClone(product)
    },
  }
  const sequences = {
    async findOneAndUpdate(_, update) {
      nextProductId += update.$inc.value
      return { value: nextProductId }
    },
  }
  const yoga = createApp({ catalog, sequences })
  const defaultAuthorization = roles ? `Bearer ${tokenFor(roles)}` : null

  return {
    products,
    // Envoie une vraie requête HTTP à l'API (sans réseau) et renvoie { status, data, errors }
    async execute(query, variables, authorization = defaultAuthorization) {
      const headers = { 'content-type': 'application/json' }
      if (authorization) headers.authorization = authorization
      const response = await yoga.fetch('http://localhost/graphql', {
        method: 'POST',
        headers,
        body: JSON.stringify({ query, variables }),
      })
      return { status: response.status, ...(await response.json()) }
    },
  }
}

function plain(value) {
  return JSON.parse(JSON.stringify(value))
}

const existingProducts = [
  {
    product_id: 1,
    name: 'Poulet fermier',
    category: 'filets',
    price_cents: 899,
    status: 'active',
    tags: ['bio'],
    description: 'Filets frais',
    attributes: { weight_g: 400 },
    indexed_at: new Date('2026-01-01T00:00:00.000Z'),
  },
  {
    product_id: 2,
    name: 'Poulet archive',
    category: 'rotisserie',
    price_cents: 999,
    status: 'inactive',
    attributes: {},
  },
]

test('lists products using category, status, and text filters', async () => {
  const api = createTestApi(existingProducts)
  const result = await api.execute(`
    query {
      products(category: "filets", status: active, search: "frais") {
        productId
        name
        indexedAt
      }
    }
  `)

  assert.equal(result.errors, undefined)
  assert.deepEqual(plain(result.data.products), [
    {
      productId: 1,
      name: 'Poulet fermier',
      indexedAt: '2026-01-01T00:00:00.000Z',
    },
  ])
})

test('returns null when a product does not exist', async () => {
  const api = createTestApi()
  const result = await api.execute('query { product(productId: 404) { productId } }')

  assert.equal(result.errors, undefined)
  assert.equal(result.data.product, null)
})

test('creates a product with an assigned ID and indexing date', async () => {
  const api = createTestApi(existingProducts)
  const result = await api.execute(
    `mutation Create($input: ProductInput!) {
      createProduct(input: $input) {
        productId name category priceCents status tags attributes indexedAt
      }
    }`,
    {
      input: {
        name: '  Poulet bio  ',
        category: ' filets ',
        priceCents: 1099,
        tags: ['bio'],
        attributes: { weight_g: 500 },
      },
    },
  )

  assert.equal(result.errors, undefined)
  assert.equal(result.data.createProduct.productId, 3)
  assert.equal(result.data.createProduct.name, 'Poulet bio')
  assert.equal(result.data.createProduct.category, 'filets')
  assert.equal(result.data.createProduct.status, 'active')
  assert.ok(result.data.createProduct.indexedAt)
  assert.equal(api.products.length, 3)
})

test('rejects invalid product values without writing a product', async (t) => {
  const invalidInputs = [
    ['blank name', { name: ' ', category: 'filets', priceCents: 500, attributes: {} }],
    ['blank category', { name: 'Produit', category: ' ', priceCents: 500, attributes: {} }],
    ['negative price', { name: 'Produit', category: 'filets', priceCents: -1, attributes: {} }],
    ['non-object attributes', { name: 'Produit', category: 'filets', priceCents: 500, attributes: [] }],
  ]

  for (const [label, input] of invalidInputs) {
    await t.test(label, async () => {
      const api = createTestApi()
      const result = await api.execute(
        'mutation Create($input: ProductInput!) { createProduct(input: $input) { productId } }',
        { input },
      )

      assert.equal(result.errors?.[0].extensions.code, 'BAD_USER_INPUT')
      assert.equal(api.products.length, 0)
    })
  }
})

test('updates only supplied fields and returns null for an unknown product', async () => {
  const api = createTestApi(existingProducts)
  const result = await api.execute(`
    mutation {
      updateProduct(productId: 1, input: { priceCents: 1200 }) {
        productId
        name
        priceCents
      }
    }
  `)

  assert.equal(result.errors, undefined)
  assert.deepEqual(plain(result.data.updateProduct), {
    productId: 1,
    name: 'Poulet fermier',
    priceCents: 1200,
  })

  const missing = await api.execute(`
    mutation {
      updateProduct(productId: 404, input: { priceCents: 1200 }) { productId }
    }
  `)
  assert.equal(missing.errors, undefined)
  assert.equal(missing.data.updateProduct, null)
})

test('rejects empty or invalid updates without modifying the product', async (t) => {
  const invalidInputs = [
    ['empty update', {}],
    ['null field', { name: null }],
    ['negative price', { priceCents: -1 }],
    ['blank name', { name: ' ' }],
    ['non-object attributes', { attributes: ['invalid'] }],
  ]

  for (const [label, input] of invalidInputs) {
    await t.test(label, async () => {
      const api = createTestApi(existingProducts)
      const result = await api.execute(
        `mutation Update($input: ProductUpdateInput!) {
          updateProduct(productId: 1, input: $input) { productId }
        }`,
        { input },
      )

      assert.equal(result.errors?.[0].extensions.code, 'BAD_USER_INPUT')
      assert.equal(api.products[0].price_cents, 899)
      assert.equal(api.products[0].name, 'Poulet fermier')
    })
  }
})

test('archives and deletes by marking products inactive without removing them', async () => {
  const api = createTestApi(existingProducts)
  const archived = await api.execute(`
    mutation { archiveProduct(productId: 1) { productId status } }
  `)

  assert.equal(archived.errors, undefined)
  assert.deepEqual(plain(archived.data.archiveProduct), { productId: 1, status: 'inactive' })
  assert.equal(api.products.length, 2)

  const deleted = await api.execute(`
    mutation { deleteProduct(productId: 2) { productId status } }
  `)
  assert.equal(deleted.errors, undefined)
  assert.deepEqual(plain(deleted.data.deleteProduct), { productId: 2, status: 'inactive' })
  assert.equal(api.products.length, 2)
})

// ---- Droits d'accès (docs/rbac.md) ----

const mutations = {
  createProduct: 'mutation { createProduct(input: { name: "X", category: "filets", priceCents: 100 }) { productId } }',
  updateProduct: 'mutation { updateProduct(productId: 1, input: { priceCents: 1 }) { productId } }',
  archiveProduct: 'mutation { archiveProduct(productId: 1) { productId } }',
  deleteProduct: 'mutation { deleteProduct(productId: 1) { productId } }',
}

test('reading the catalog is public', async () => {
  const api = createTestApi(existingProducts, { roles: null })
  const result = await api.execute('query { products { productId } product(productId: 1) { name } }')

  assert.equal(result.status, 200)
  assert.equal(result.errors, undefined)
  assert.equal(result.data.product.name, 'Poulet fermier')
})

test('every mutation answers 401 without a valid token and changes nothing', async (t) => {
  t.mock.method(console, 'log', () => {})
  const invalidTokens = [
    ['no token', null],
    ['not a bearer token', 'Basic abc'],
    ['wrong signature', `Bearer ${jwt.sign({ sub: 42, roles: ['admin'] }, 'other-secret')}`],
    ['expired token', `Bearer ${tokenFor(['admin'], { exp: Math.floor(Date.now() / 1000) - 60 })}`],
  ]

  for (const [name, query] of Object.entries(mutations)) {
    for (const [label, authorization] of invalidTokens) {
      await t.test(`${name} – ${label}`, async () => {
        const api = createTestApi(existingProducts)
        const result = await api.execute(query, undefined, authorization)

        assert.equal(result.status, 401)
        assert.equal(result.errors[0].extensions.code, 'UNAUTHENTICATED')
        assert.deepEqual(api.products, existingProducts)
      })
    }
  }
})

test('every mutation answers 403 for roles other than admin and catalog_manager', async (t) => {
  t.mock.method(console, 'log', () => {})
  for (const role of ['analyst', 'logistics', 'service_account', 'customer']) {
    for (const [name, query] of Object.entries(mutations)) {
      await t.test(`${name} – ${role}`, async () => {
        const api = createTestApi(existingProducts, { roles: [role] })
        const result = await api.execute(query)

        assert.equal(result.status, 403)
        assert.equal(result.errors[0].extensions.code, 'FORBIDDEN')
        assert.deepEqual(api.products, existingProducts)
      })
    }
  }
})

test('admin and catalog_manager can write', async () => {
  for (const role of ['admin', 'catalog_manager']) {
    const api = createTestApi(existingProducts, { roles: [role] })
    const result = await api.execute(mutations.createProduct)

    assert.equal(result.status, 200)
    assert.equal(result.errors, undefined)
    assert.equal(result.data.createProduct.productId, 3)
  }
})

test('each refusal is written to the logs', async (t) => {
  const log = t.mock.method(console, 'log', () => {})
  const api = createTestApi(existingProducts, { roles: ['analyst'] })
  await api.execute(mutations.archiveProduct)

  const line = JSON.parse(log.mock.calls.at(-1).arguments[0])
  assert.equal(line.status, 403)
  assert.equal(line.user, 42)
  assert.equal(line.action, 'mutation archiveProduct')
})
