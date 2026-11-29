const service = require('../services/order-service')



// Customer : seulement ses commandes (filtrées par le sub du jeton). Autres rôles : toutes les commandes.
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

// Customer : la commande n° id seulement si elle est à lui (sinon rien → 404).
// Autres rôles : la commande n° id, quelle qu'elle soit.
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

async function createProfile(req, res, user) {
  let body = ''
  for await (const chunk of req) { body += chunk }
  const data = JSON.parse(body)

  // Le nom est obligatoire donc on vérifie qu'il est présent, sinon on renvoie 400
  if (!data.name || !data.email) {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'Le nom et l\'email sont requis' }))
    return
  }
  // On appelle le service pour créer la fiche client. Si elle existe déjà, on renvoie 409 (conflit). C'est pour pas qu'une personne avec le meme compte crée plusieurs fiches clients.(profil unique par compte)
  try {
    const profile = await service.createProfile(user, data.name, data.email)
    res.writeHead(201, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ data: profile }))
  } catch (err) {
    // 23505 = violation de UNIQUE : ce compte a déjà une fiche, ou cet email est déjà pris
    if (err.code === '23505') {
      const message = err.constraint === 'customers_email_key' ? 'Email déjà utilisé' : 'Profil déjà existant'
      res.writeHead(409, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: message }))
      return
    }
    throw err // autre erreur → le catch de server.js répond 500
  }
}
module.exports = { getAllOrders, getOrderById, createOrder , updateOrder, createProfile }