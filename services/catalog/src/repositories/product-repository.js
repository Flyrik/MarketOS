// Parle à MongoDB, et rien d'autre : aucune règle métier ici

export function createProductRepository({ catalog, sequences }) {
  function findProducts({ category, status, search }) {
    const filter = {}
    if (category) filter.category = category
    if (status) filter.status = status
    if (search) filter.$text = { $search: search } // index texte sur name + description
    return catalog.find(filter).sort({ product_id: 1 }).toArray()
  }

  function findByProductId(productId) {
    return catalog.findOne({ product_id: productId })
  }

  // product_id est attribué par l'application (pas par Mongo) : on incrémente un compteur
  async function nextProductId() {
    const sequence = await sequences.findOneAndUpdate(
      { _id: 'product_id' },
      { $inc: { value: 1 } },
      { upsert: true, returnDocument: 'after' },
    )
    return sequence.value
  }

  function insertProduct(product) {
    return catalog.insertOne(product)
  }

  // Renvoie le produit modifié, ou null s'il n'existe pas
  function updateProduct(productId, updates) {
    return catalog.findOneAndUpdate(
      { product_id: productId },
      { $set: updates },
      { returnDocument: 'after' },
    )
  }

  return { findProducts, findByProductId, nextProductId, insertProduct, updateProduct }
}
