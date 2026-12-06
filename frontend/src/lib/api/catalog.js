import { API_BASE, graphql } from './http.js'

const ENDPOINT = `${API_BASE.catalog}/graphql`
const SERVICE = 'catalog'

const PRODUCT_FIELDS = /* GraphQL */ `
  productId
  name
  category
  priceCents
  status
  tags
  description
  attributes
  indexedAt
`

/**
 * @param {{ status?: 'active' | 'inactive' | null, category?: string, search?: string }} filters
 * status = null renvoie tous les produits, quel que soit leur statut.
 */
export async function listProducts({ status = null, category, search } = {}, { signal } = {}) {
  const data = await graphql(
    ENDPOINT,
    `query Products($status: ProductStatus, $category: String, $search: String) {
      products(status: $status, category: $category, search: $search) { ${PRODUCT_FIELDS} }
    }`,
    { status, category: category || undefined, search: search || undefined },
    { signal, service: SERVICE },
  )
  return data.products
}

export async function getProduct(productId, { signal } = {}) {
  const data = await graphql(
    ENDPOINT,
    `query Product($productId: Int!) { product(productId: $productId) { ${PRODUCT_FIELDS} } }`,
    { productId },
    { signal, service: SERVICE },
  )
  return data.product
}

export async function createProduct(input) {
  const data = await graphql(
    ENDPOINT,
    `mutation CreateProduct($input: ProductInput!) { createProduct(input: $input) { ${PRODUCT_FIELDS} } }`,
    { input },
    { service: SERVICE },
  )
  return data.createProduct
}

export async function updateProduct(productId, input) {
  const data = await graphql(
    ENDPOINT,
    `mutation UpdateProduct($productId: Int!, $input: ProductUpdateInput!) {
      updateProduct(productId: $productId, input: $input) { ${PRODUCT_FIELDS} }
    }`,
    { productId, input },
    { service: SERVICE },
  )
  return data.updateProduct
}

export async function archiveProduct(productId) {
  const data = await graphql(
    ENDPOINT,
    `mutation ArchiveProduct($productId: Int!) { archiveProduct(productId: $productId) { ${PRODUCT_FIELDS} } }`,
    { productId },
    { service: SERVICE },
  )
  return data.archiveProduct
}
