// La logique métier du catalogue. Les entrées sont déjà validées par les resolvers.

export function createProductService(repository) {
  function listProducts({ category, status, search }) {
    return repository.findProducts({ category, status, search: search?.trim() || null })
  }

  function getProduct(productId) {
    return repository.findByProductId(productId)
  }

  async function createProduct(input) {
    // Le document Mongo est en snake_case, comme les colonnes product_id / price_cents côté PostgreSQL
    const product = {
      product_id: await repository.nextProductId(),
      name: input.name.trim(),
      category: input.category.trim(),
      price_cents: input.priceCents,
      status: input.status ?? 'active',
      tags: input.tags ?? [],
      description: input.description ?? '',
      attributes: input.attributes ?? {},
      indexed_at: new Date(),
    }
    await repository.insertProduct(product)
    return product
  }

  // Ne modifie que les champs fournis
  function updateProduct(productId, input) {
    const updates = { indexed_at: new Date() }
    if (input.name !== undefined) updates.name = input.name.trim()
    if (input.category !== undefined) updates.category = input.category.trim()
    if (input.priceCents !== undefined) updates.price_cents = input.priceCents
    if (input.status !== undefined) updates.status = input.status
    if (input.tags !== undefined) updates.tags = input.tags
    if (input.description !== undefined) updates.description = input.description
    if (input.attributes !== undefined) updates.attributes = input.attributes
    return repository.updateProduct(productId, updates)
  }

  // Archiver = passer en "inactive" : le produit n'est plus proposé,
  // mais il reste lisible pour les commandes passées qui le référencent.
  function archiveProduct(productId) {
    return repository.updateProduct(productId, { status: 'inactive', indexed_at: new Date() })
  }

  return { listProducts, getProduct, createProduct, updateProduct, archiveProduct }
}
