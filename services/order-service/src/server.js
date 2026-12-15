// Importe le module HTTP natif de Node.js — c'est lui qui crée le serveur
const http = require('http')
const pool = require('./config/db')


const controller = require('./controllers/order-controller')
const role = require('./security/require-role')
const metrics = require('./metrics')
const httpMetrics = require('./http-metrics')

const port = process.env.PORT || 4002

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  httpMetrics.observe(req, res)

  try {
    // GET /healthz → santé du service pour Docker (le service tourne ET Postgres répond), non exposé par Kong
    if (req.method === 'GET' && url.pathname === '/healthz') {
      await pool.query('SELECT 1') // si la base ne répond pas → catch → 500 → conteneur unhealthy
      return sendJson(res, 200, { status: 'ok' })
    }

    // GET /metrics → requêtes HTTP, Saga et disjoncteurs pour Prometheus (réseau Docker seulement : Kong ne route pas /metrics)
    if (req.method === 'GET' && url.pathname === '/metrics') {
      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' })
      return res.end(httpMetrics.render() + metrics.render())
    }

    // GET /v1/recommendations?productId=8 → « souvent achetés ensemble » (tous les rôles humains)
    if (req.method === 'GET' && url.pathname === '/v1/recommendations') {
      const user = role.requireRole(req, res, ['admin', 'catalog_manager', 'analyst', 'logistics', 'customer'])
      if (!user) return

      return await controller.getRecommendations(req, res, url)
    }

    // GET /v1/dashboard/summary → chiffres du jour (Vue d'ensemble). Pas le client : ce sont les ventes de tout le site
    if (req.method === 'GET' && url.pathname === '/v1/dashboard/summary') {
      const user = role.requireRole(req, res, ['admin', 'catalog_manager', 'analyst', 'logistics'])
      if (!user) return

      return await controller.getDashboardSummary(req, res)
    }

    // GET /v1/forecast/stockouts → prévision des ruptures (jours avant rupture par produit, bonus)
    if (req.method === 'GET' && url.pathname === '/v1/forecast/stockouts') {
      const user = role.requireRole(req, res, ['admin', 'catalog_manager', 'analyst', 'logistics'])
      if (!user) return

      return await controller.getStockForecast(req, res)
    }

    // GET /v1/orders → toutes les commandes
    if (req.method === 'GET' && url.pathname === '/v1/orders') {
      const user = role.requireRole(req, res, ["admin", "analyst","logistics","customer","service_account"])
      if (!user) return
      
      return await controller.getAllOrders(req, res, user)
    }

    // GET /v1/orders/3 → commande par id
    const match = url.pathname.match(/^\/v1\/orders\/(\d+)$/)
    if (req.method === 'GET' && match) {
      const user = role.requireRole(req, res, ["admin", "analyst", "logistics", "customer", "service_account"])
      if (!user) return

      return await controller.getOrderById(req, res, Number(match[1]), user)
    }

    // POST /v1/orders → créer une commande
    if (req.method === 'POST' && url.pathname === '/v1/orders') {
      const user = role.requireRole(req, res, ["admin", "customer", "service_account"])
      if (!user) return

      return await controller.createOrder(req, res, user)
    }

    // PUT /v1/orders/3 → changer le statut (paid, shipped, cancelled)
    if (req.method === 'PUT' && match) {
      const user = role.requireRole(req, res, ["admin", "logistics", "service_account"])
      if (!user) return

      return await controller.updateOrder(req, res, Number(match[1]))
    }

    // POST /v1/customers/me → le client crée SA fiche (nom, email et id viennent du jeton)
    if (req.method === 'POST' && url.pathname === '/v1/customers/me') {
      const user = role.requireRole(req, res, ["customer"])
      if (!user) return

      return await controller.createProfile(req, res, user)
    }

    // Route pas trouvée
    sendJson(res, 404, { error: 'Route introuvable' })

  } catch (err) {
    console.error(err)
    sendJson(res, 500, { error: 'Erreur interne' })
  }
})

server.listen(port, () => {
  console.log(`Orders API listening on port ${port}`)
})