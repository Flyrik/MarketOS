// Appelle l'API GraphQL du catalogue : orders ne lit jamais la base MongoDB du catalogue,

// Appel direct sur le réseau Docker, sans Kong : la lecture du catalogue est publique.
const CATALOG_URL = process.env.CATALOG_URL || 'http://catalog:4000/graphql'
const TIMEOUT_MS = 3000 // on n'attend pas sans fin un catalogue lent ou en panne

const PRODUCT_QUERY = `
  query ($productId: Int!) {
    product(productId: $productId) { productId name priceCents status category }
  }
`

const CATEGORY_QUERY = `
  query ($category: String!) {
    products(category: $category) { productId }
  }
`

// Envoie une requête GraphQL au catalogue. Lance 'Catalog unavailable' s'il ne répond pas (le controller répondra 503).
async function query(gql, variables) {
  let response
  try {
    response = await fetch(CATALOG_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: gql, variables }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw new Error('Catalog unavailable') // injoignable ou trop lent
  }

  const payload = await response.json().catch(() => null)
  if (!response.ok || !payload || payload.errors) throw new Error('Catalog unavailable')
  return payload.data
}

// Renvoie { productId, name, priceCents, status, category }, ou null si le produit n'existe pas.
async function getProduct(productId) {
  return (await query(PRODUCT_QUERY, { productId })).product
}

// Produits actifs d'une catégorie (le catalogue ne renvoie que les actifs par défaut) : [{ productId }]
async function getProductsByCategory(category) {
  return (await query(CATEGORY_QUERY, { category })).products
}

module.exports = { getProduct, getProductsByCategory }
