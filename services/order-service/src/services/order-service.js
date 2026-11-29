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

async function create(customerId, status, totalCents) {
    return repo.createOrder(customerId, status, totalCents)
}

async function updateStatus(id, status ) {
    return repo.updateOrderStatus(id, status)
}
async function getByIdForUser(id, userId) {
    return repo.getOrderByIdForUser(id, userId)
}

module.exports = { getAll, getById, getByUserId, create, updateStatus , getByIdForUser }