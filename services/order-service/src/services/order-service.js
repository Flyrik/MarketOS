const repo = require('../repositories/order-repository')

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

async function updateStatus(id, status ) {
    return repo.updateOrderStatus(id, status)
}
async function getByIdForUser(id, userId) {
    return repo.getOrderByIdForUser(id, userId)
}

module.exports = { getAll, getById, getByUserId, create, updateStatus , getByIdForUser, createProfile, getCustomerByUserId }