const service = require('../services/order-service')


// On verifie si l'utilisateur a le role consumer . SI il l'a on recupere les commandes de l'utilisateur sinon on recupere toutes les commandes.
async function getAllOrders(req, res, user) {
  let orders
  if (user.roles.includes('customer')) {
    orders = await service.getByUserId(user.sub)
  } else {
    orders = await service.getAll()
  }
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ data: orders }))
  
}


async function getOrderById(req, res, id, user) {
  let order
  if (user.roles.includes('customer')) {
    order = await service.getByIdForUser(id, user.sub)
  } else {
    order = await service.getById(id)
  }
  // Introuvable OU pas à ce client → même 404, pour ne pas révéler que la commande existe
  if (!order) {
    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'Commande introuvable' }))
    return
  }
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ data: order }))
}

async function createOrder(req, res) {
  // 1. Lire le body (en Node natif, ça arrive en morceaux)
  let body = ''
  for await (const chunk of req) {
    body += chunk
  }
  const data = JSON.parse(body)

  // 2. Appeler le service
  const order = await service.create(data.customer_id, data.status, data.total_cents)

  // 3. Renvoyer avec statut 201 (created)
  res.writeHead(201, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ data: order }))

}

async function updateOrder(req, res, id) {
  let body = ''
  for await (const chunk of req) { body += chunk }
  const data = JSON.parse(body)
  const order = await service.updateStatus(id, data.status)
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ data: order }))
}

module.exports = { getAllOrders, getOrderById, createOrder , updateOrder }