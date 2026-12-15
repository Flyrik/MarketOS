const service = require('../services/order-service')

// Statuts possibles d'une commande. Même liste que le CHECK de 01-schema.sql et que l'enum de openapi.yaml.
// (Word : payée, en préparation, paiement en échec, livrée + pending/cancelled pour la Saga)
const STATUSES = ['pending', 'paid', 'payment_failed', 'preparing', 'shipped', 'delivered', 'cancelled']

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}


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

async function createOrder(req, res, user) {
  // 1. Lire le body (en Node natif, ça arrive en morceaux)
  let body = ''
  for await (const chunk of req) {
    body += chunk
  }
  const data = JSON.parse(body)

  // 2. Qui est le client de cette commande ?
  let customerId
  if (user.roles.includes('customer')) {
    // Customer : SA fiche, trouvée grâce au jeton. Le customer_id du body est ignoré.
    const customer = await service.getCustomerByUserId(user.sub)
    if (!customer) {
      res.writeHead(409, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: "Créez d'abord votre profil client " }))
      return
    }
    customerId = customer.id
  } else {
    // admin / service_account : commandent pour le client indiqué dans le body
    customerId = data.customer_id
  }

  // 3. Vérifier les champs avant d'aller en base (sinon Postgres refuse → 500)
  if (!Number.isInteger(customerId) || customerId < 1) {
    return sendJson(res, 400, { error: 'customer_id requis' })
  }

  // 4. Appeler le service : prix lus dans le catalogue, puis la Saga (réserver → payer → confirmer ou rendre le stock).
  // body attendu : { items: [{ productId, quantity }] }. Un total_cents ou un status envoyé est ignoré : c'est la Saga qui décide.
  try {
    const order = await service.createWithItems(customerId, data.items)
    // 5. 201 : la commande existe, même si son paiement est refusé (status payment_failed, stock rendu)
    sendJson(res, 201, { data: order })
  } catch (err) {
    if (err.code === 'INVALID_ORDER') return sendJson(res, 400, { error: err.message })   // la faute de la requête
    if (err.code === '23503') return sendJson(res, 400, { error: 'Client inconnu' })       // customer_id qui n'existe pas (clé étrangère)
    if (err.code === 'OUT_OF_STOCK') return sendJson(res, 409, { error: err.message })     // pas assez de stock
    // Un service dont on dépend ne répond pas : notre faute, pas la sienne
    if (err.message === 'Catalog unavailable') {
      return sendJson(res, 503, { error: 'Catalogue indisponible, réessayez dans un instant' })
    }
    if (err.code === 'SERVICE_UNAVAILABLE' || err.message === 'Auth unavailable') {
      return sendJson(res, 503, { error: 'Service momentanément indisponible, réessayez dans un instant' })
    }
    throw err // autre erreur → 500 dans server.js
  }

}

async function updateOrder(req, res, id) {
  let body = ''
  for await (const chunk of req) { body += chunk }
  const data = JSON.parse(body)
  // Le statut doit être une des valeurs connues, sinon 400 (avant d'aller en base)
  if (!STATUSES.includes(data.status)) {
    return sendJson(res, 400, { error: `status invalide (valeurs : ${STATUSES.join(', ')})` })
  }
  const order = await service.updateStatus(id, data.status)
  // UPDATE n'a touché aucune ligne → la commande n'existe pas
  if (!order) {
    return sendJson(res, 404, { error: 'Commande introuvable' })
  }
  sendJson(res, 200, { data: order })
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
// GET /v1/dashboard/summary : chiffres du jour pour la Vue d'ensemble
async function getDashboardSummary(req, res) {
  sendJson(res, 200, { data: await service.getDashboardSummary() })
}

// GET /v1/recommendations?productId=8 : produits à proposer avec ce produit
async function getRecommendations(req, res, url) {
  const productId = Number(url.searchParams.get('productId'))
  if (!Number.isInteger(productId) || productId < 1) {
    return sendJson(res, 400, { error: 'productId doit être un entier positif' })
  }
  sendJson(res, 200, { data: await service.getRecommendations(productId) })
}

// GET /v1/forecast/stockouts : jours avant rupture par produit (stock lu dans inventory)
async function getStockForecast(req, res) {
  try {
    sendJson(res, 200, { data: await service.getStockForecast() })
  } catch (err) {
    if (err.code === 'SERVICE_UNAVAILABLE' || err.message === 'Auth unavailable' || err.message?.startsWith('inventory:')) {
      return sendJson(res, 503, { error: 'Stock indisponible, réessayez dans un instant' })
    }
    throw err
  }
}

module.exports = { getStockForecast, getRecommendations, getDashboardSummary, getAllOrders, getOrderById, createOrder , updateOrder, createProfile }