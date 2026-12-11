import { API_BASE } from './config.js'
import { getAccessToken } from '../auth/session.js'

/**
 * Les points /healthz ne sont pas exposés par Kong (choix d'architecture).
 * On sonde donc chaque service à travers la gateway avec un appel léger :
 * toute réponse < 500 prouve que le service a répondu ; un 502/503/504 vient
 * de Kong quand le service derrière est arrêté.
 * `permission` : la sonde n'est envoyée que si le rôle a ce droit, pour ne
 * pas remplir les journaux de sécurité des services de refus 403.
 */
export const LIVE_SERVICES = [
  {
    id: 'gateway',
    name: 'API Gateway',
    protocol: 'Kong',
    detail: 'JWT, limitation de débit, CORS',
    probe: { path: '/' },
    // Kong répond 404 « no Route matched » sur la racine : c'est la preuve qu'il tourne.
  },
  {
    id: 'auth',
    name: 'Authentification',
    protocol: 'REST',
    detail: 'PostgreSQL · schéma auth',
    probe: { path: '/v1/auth/refresh', method: 'POST', body: {} },
  },
  {
    id: 'catalog',
    name: 'Catalogue',
    protocol: 'GraphQL',
    detail: 'MongoDB · market_catalog',
    probe: { path: '/graphql', method: 'POST', body: { query: '{ __typename }' } },
  },
  {
    id: 'inventory',
    name: 'Stock',
    protocol: 'REST',
    detail: 'PostgreSQL · schéma inventory',
    probe: { path: '/v1/stock?productId=1', auth: true },
    permission: 'stock.read',
  },
  {
    id: 'orders',
    name: 'Commandes',
    protocol: 'REST',
    detail: 'PostgreSQL · schéma orders',
    probe: { path: '/v1/orders', auth: true },
    permission: 'orders.read',
  },
]

/** Briques de la plateforme visibles ailleurs que dans cette console. */
export const PLATFORM_TOOLS = [
  { id: 'grafana', name: 'Grafana', detail: 'Tableaux de bord de supervision', url: 'http://localhost:3000' },
  { id: 'prometheus', name: 'Prometheus', detail: 'Métriques de Kong et des services', url: 'http://localhost:9090' },
  { id: 'jaeger', name: 'Jaeger', detail: 'Traces OpenTelemetry : parcours d\'une requête entre les services', url: 'http://localhost:16686' },
  { id: 'kafka-connect', name: 'Kafka Connect', detail: 'CDC Debezium : inventory.stock → Kafka', url: 'http://localhost:8083/connectors' },
]

/** Services appelés seulement entre services (réseau Docker), pas exposés par Kong : le navigateur ne peut pas les sonder. */
export const INTERNAL_SERVICES = [{ id: 'payments', name: 'Paiements', detail: 'Appelé uniquement par le service Commandes (Saga), refuse au-dessus de 200 €' }]

export async function checkHealth(service) {
  const { path, method = 'GET', body, auth } = service.probe
  const token = auth ? await getAccessToken() : null
  const startedAt = performance.now()
  try {
    const response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        ...(body && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(5000),
      cache: 'no-store',
    })
    const latencyMs = Math.round(performance.now() - startedAt)
    return { id: service.id, up: response.status < 500, latencyMs, checkedAt: new Date().toISOString() }
  } catch {
    return { id: service.id, up: false, latencyMs: null, checkedAt: new Date().toISOString() }
  }
}
