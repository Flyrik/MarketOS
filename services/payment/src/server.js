import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { createPool } from './config/db.js'
import { createPaymentController } from './controllers/payment-controller.js'
import { HttpError } from './exceptions/http-error.js'
import * as httpMetrics from './http-metrics.js'
import { createPaymentRepository } from './repositories/payment-repository.js'
import * as role from './security/require-role.js'
import { createPaymentService } from './services/payment-service.js'

const port = Number(process.env.PORT ?? 4004)

// Qui a le droit de faire quoi : docs/rbac.md (note 8 : même admin ne peut pas payer)
const ROLES = {
  payments: ['service_account'], // seul le service orders appelle le paiement
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

export function createApp(service) {
  const controller = createPaymentController(service)

  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    httpMetrics.observe(req, res)

    try {
      // GET /metrics → métriques HTTP pour Prometheus (réseau Docker seulement : Kong ne route pas /metrics)
      if (req.method === 'GET' && url.pathname === '/metrics') {
        return httpMetrics.send(res)
      }

      // GET /healthz → santé du service (Docker), sans jeton
      if (req.method === 'GET' && url.pathname === '/healthz') {
        return await controller.health(req, res)
      }

      // POST /v1/payments → payer une commande (Idempotency-Key obligatoire)
      if (req.method === 'POST' && url.pathname === '/v1/payments') {
        if (!role.requireRole(req, res, ROLES.payments)) return
        return await controller.pay(req, res)
      }

      // GET /v1/payments/{id} → lire un paiement
      const match = url.pathname.match(/^\/v1\/payments\/([^/]+)$/)
      if (match && req.method === 'GET') {
        if (!role.requireRole(req, res, ROLES.payments)) return
        return await controller.getPayment(req, res, match[1])
      }

      // Route pas trouvée
      throw new HttpError(404, 'NOT_FOUND', 'Route introuvable.')
    } catch (error) {
      if (error instanceof HttpError) {
        return sendJson(res, error.status, { error: { code: error.code, message: error.message } })
      }
      console.error('Payment request failed:', error)
      sendJson(res, 500, {
        error: { code: 'INTERNAL_ERROR', message: 'Une erreur interne est survenue.' },
      })
    }
  })
}

async function start() {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET manquant : impossible de vérifier les jetons')
  }

  const pool = createPool()
  await pool.query('SELECT 1')
  const server = createApp(createPaymentService(createPaymentRepository(pool)))
  server.listen(port, '0.0.0.0', () => {
    console.log(`Payment REST API listening on port ${port}`)
  })

  const shutdown = async () => {
    server.close()
    await pool.end()
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}

// Démarre seulement si on lance ce fichier (pas quand les tests l'importent)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start().catch((error) => {
    console.error('Failed to start Payment service:', error)
    process.exitCode = 1
  })
}
