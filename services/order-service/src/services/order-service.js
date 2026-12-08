const repo = require('../repositories/order-repository')
const catalog = require('../clients/catalog-client')

// Erreur « c'est la faute de la requête » : le controller la transforme en 400
function invalid(message) {
    const err = new Error(message)
    err.code = 'INVALID_ORDER'
    return err
}

async function getAll() {
    return repo.getAllOrders()

}

async function getByUserId(userId) {
    return repo.getOrdersByUserId(userId)
}

async function getById(id) {
    return repo.getOrderById(id)
}

// user_id vient TOUJOURS du jeton (signé), jamais du body. Nom et email de contact : saisis par le client
// (l'email n'est pas dans le jeton : le Word interdit les données perso dans un JWT)
async function createProfile(user, name, email) {
    return repo.createCustomer(name, email, user.sub)
}

async function getCustomerByUserId(userId) {
    return repo.getCustomerByUserId(userId)
}

async function create(customerId, status, totalCents) {
    return repo.createOrder(customerId, status, totalCents)
}

// Commande avec des produits. items : [{ productId, quantity }] envoyés par le client.
// Le PRIX ne vient jamais du client : il est lu dans le catalogue, et le total est calculé ici.
async function createWithItems(customerId, status, items) {
    if (!Array.isArray(items) || items.length === 0) throw invalid('La commande doit contenir au moins un produit')

    // Un même produit envoyé 2 fois → une seule ligne (quantités additionnées)
    const quantities = new Map()
    for (const item of items) {
        const productId = item?.productId
        const quantity = item?.quantity
        if (!Number.isInteger(productId) || productId < 1) throw invalid('productId invalide')
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw invalid('quantité invalide (entre 1 et 100)')
        quantities.set(productId, (quantities.get(productId) || 0) + quantity)
    }

    // Demande tous les produits au catalogue en même temps (pas un par un)
    const ids = [...quantities.keys()]
    const products = await Promise.all(ids.map((id) => catalog.getProduct(id)))

    const lines = ids.map((productId, i) => {
        const product = products[i]
        if (!product) throw invalid(`Produit ${productId} inconnu`)
        if (product.status !== 'active') throw invalid(`Produit ${productId} n'est plus en vente`)
        return { productId, quantity: quantities.get(productId), unitPriceCents: product.priceCents }
    })
    const totalCents = lines.reduce((sum, line) => sum + line.quantity * line.unitPriceCents, 0)

    return repo.createOrderWithItems(customerId, status, totalCents, lines)
}

async function updateStatus(id, status ) {
    return repo.updateOrderStatus(id, status)
}
async function getByIdForUser(id, userId) {
    return repo.getOrderByIdForUser(id, userId)
}

module.exports = { getAll, getById, getByUserId, create, createWithItems, updateStatus , getByIdForUser, createProfile, getCustomerByUserId }