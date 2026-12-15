const http = require('http')
const pool = require('./config/db')

const controller = require('./controllers/auth-controllers')
const role = require('./security/require-role')
const httpMetrics = require('./http-metrics')

// Activer la 2FA : tout utilisateur humain connecté (pas service_account, ni un mfaToken qui n'a aucun rôle)
const HUMAN_ROLES = ['admin', 'catalog_manager', 'analyst', 'logistics', 'customer']


const port = process.env.PORT || 4003

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}


const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  httpMetrics.observe(req, res)
    try {
    // GET /metrics → métriques HTTP pour Prometheus (réseau Docker seulement : Kong ne route pas /metrics)
    if (req.method === 'GET' && url.pathname === '/metrics') {
      return httpMetrics.send(res)
    }

    // GET /healthz → santé du service pour Docker (le service tourne ET Postgres répond), non exposé par Kong
    if (req.method === 'GET' && url.pathname === '/healthz') {
      await pool.query('SELECT 1') // si la base ne répond pas → catch → 500 → conteneur unhealthy
      return sendJson(res, 200, { status: 'ok' })
    }

  if (req.method === 'POST' && url.pathname === '/v1/auth/login') {
    return await controller.login(req, res)
    
  }
  if (req.method === 'POST' && url.pathname === '/v1/auth/register') {

    return await controller.register(req, res)
  }
  if (req.method === 'POST' && url.pathname === '/v1/auth/refresh') {
    return await controller.refresh(req, res)
  }
  if (req.method === 'POST' && url.pathname === '/v1/auth/logout') {
    return await controller.logout(req, res)
  }

  // ── Double authentification ──
  // /v1/auth est public dans Kong : c'est ici qu'on vérifie le JWT pour setup et enable
  if (req.method === 'POST' && url.pathname === '/v1/auth/2fa/setup') {
    const user = role.requireRole(req, res, HUMAN_ROLES)
    if (!user) return
    return await controller.setup2fa(req, res, user)
  }
  if (req.method === 'POST' && url.pathname === '/v1/auth/2fa/enable') {
    const user = role.requireRole(req, res, HUMAN_ROLES)
    if (!user) return
    return await controller.enable2fa(req, res, user)
  }
  // public : le mfaToken (reçu au login) prouve que le mot de passe a déjà été vérifié
  if (req.method === 'POST' && url.pathname === '/v1/auth/2fa/verify') {
    return await controller.verify2fa(req, res)
  }
  // Route pas trouvée
    sendJson(res, 404, { error: 'Route introuvable' })
    } catch (err) {
    console.error(err)
    sendJson(res, 500, { error: 'Erreur interne' })
  }
  

})

server.listen(port, () => {
  console.log(`Auth API listening on port ${port}`)
})