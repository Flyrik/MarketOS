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

// email et id viennent TOUJOURS du jeton (signé), jamais du body : seul le nom est choisi par le client
async function createProfile(user, name) {
    return repo.createCustomer(name, user.email, user.sub)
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

module.exports = { getAll, getById, getByUserId, create, updateStatus , getByIdForUser, createProfile }