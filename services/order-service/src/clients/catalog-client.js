// Appelle l'API GraphQL du catalogue : orders ne lit jamais la base MongoDB du catalogue,
// il passe par son API (un service ne touche pas aux données d'un autre).
// Appel direct sur le réseau Docker, sans Kong : la lecture du catalogue est publique.
const CATALOG_URL = process.env.CATALOG_URL || 'http://catalog:4000/graphql'
const TIMEOUT_MS = 3000 // on n'attend pas sans fin un catalogue lent ou en panne

const PRODUCT_QUERY = `
  query ($productId: Int!) {
    product(productId: $productId) { productId name priceCents status }
  }
`

// Renvoie { productId, name, priceCents, status }, ou null si le produit n'existe pas.
// Lance une erreur si le catalogue ne répond pas (le controller répondra 503).
async function getProduct(productId) {
  let response
  try {
    response = await fetch(CATALOG_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: PRODUCT_QUERY, variables: { productId } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw new Error('Catalog unavailable') // injoignable ou trop lent
  }

  const payload = await response.json().catch(() => null)
  if (!response.ok || !payload || payload.errors) throw new Error('Catalog unavailable')
  return payload.data.product // null si le produit n'existe pas
}

module.exports = { getProduct }
