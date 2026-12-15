import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { createPool } from './config/db.js'
import { createInventoryController } from './controllers/inventory-controller.js'
import { HttpError } from './exceptions/http-error.js'
import * as httpMetrics from './http-metrics.js'
import * as role from './security/require-role.js'
import { createInventoryService } from './services/inventory-service.js'

const port = Number(process.env.PORT ?? 4001)

// Qui a le droit de faire quoi : docs/rbac.md
const ROLES = {
  readWarehouses: ['admin', 'analyst', 'logistics'],
  writeWarehouses: ['admin', 'logistics'],
  readStock: ['admin', 'catalog_manager', 'analyst', 'logistics', 'service_account'],
  writeStock: ['admin', 'logistics', 'service_account'],
  readAlerts: ['admin', 'catalog_manager', 'analyst', 'logistics'], // écran seulement : pas de service_account
  reservations: ['admin', 'service_account'], // appels du service orders (Saga)
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

export function createApp(service) {
  const controller = createInventoryController(service)

  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    httpMetrics.observe(req, res)

    try {
      // GET /metrics → métriques HTTP pour Prometheus (réseau Docker seulement : Kong ne route pas /metrics)
      if (req.method === 'GET' && url.pathname === '/metrics') {
        return httpMetrics.send(res)
      }

      // GET /healthz → santé du service (Docker), sans jeton, non exposé par Kong
      if (req.method === 'GET' && url.pathname === '/healthz') {
        return await controller.health(req, res)
      }

      // GET /v1/warehouses → tous les entrepôts
      if (req.method === 'GET' && url.pathname === '/v1/warehouses') {
        if (!role.requireRole(req, res, ROLES.readWarehouses)) return
        return await controller.getWarehouses(req, res)
      }

      // POST /v1/warehouses → créer un entrepôt
      if (req.method === 'POST' && url.pathname === '/v1/warehouses') {
        if (!role.requireRole(req, res, ROLES.writeWarehouses)) return
        return await controller.createWarehouse(req, res)
      }

      // GET /v1/stock?productId=&warehouseId= → stock disponible
      if (req.method === 'GET' && url.pathname === '/v1/stock') {
        if (!role.requireRole(req, res, ROLES.readStock)) return
        return await controller.getStock(req, res, url)
      }

      // GET /v1/stock/alerts → dernières alertes de stock bas (écrites par Spark Streaming)
      if (req.method === 'GET' && url.pathname === '/v1/stock/alerts') {
        if (!role.requireRole(req, res, ROLES.readAlerts)) return
        return await controller.getStockAlerts(req, res)
      }

      // PUT /v1/stock → fixer la quantité d'un produit dans un entrepôt
      if (req.method === 'PUT' && url.pathname === '/v1/stock') {
        if (!role.requireRole(req, res, ROLES.writeStock)) return
        return await controller.setStock(req, res)
      }

      // POST /v1/reservations → réserver du stock pour une commande
      if (req.method === 'POST' && url.pathname === '/v1/reservations') {
        if (!role.requireRole(req, res, ROLES.reservations)) return
        return await controller.reserve(req, res)
      }

      // GET /v1/reservations/{id}, POST /v1/reservations/{id}/release|confirm
      const match = url.pathname.match(/^\/v1\/reservations\/([^/]+)(?:\/(release|confirm))?$/)
      if (match && req.method === 'GET' && !match[2]) {
        if (!role.requireRole(req, res, ROLES.reservations)) return
        return await controller.getReservation(req, res, match[1])
      }
      if (match && req.method === 'POST' && match[2]) {
        if (!role.requireRole(req, res, ROLES.reservations)) return
        return await controller.transitionReservation(req, res, match[1], match[2])
      }

      // Route pas trouvée
      throw new HttpError(404, 'NOT_FOUND', 'Route introuvable.')
    } catch (error) {
      if (error instanceof HttpError) {
        return sendJson(res, error.status, { error: { code: error.code, message: error.message } })
      }
      // 23503 = clé étrangère : l'entrepôt n'existe pas
      if (error.code === '23503') {
        return sendJson(res, 404, {
          error: { code: 'WAREHOUSE_NOT_FOUND', message: 'Entrepôt introuvable.' },
        })
      }
      console.error('Inventory request failed:', error)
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
  const server = createApp(createInventoryService(pool))
  server.listen(port, '0.0.0.0', () => {
    console.log(`Inventory REST API listening on port ${port}`)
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
    console.error('Failed to start Inventory service:', error)
    process.exitCode = 1
  })
}
