import { API_BASE } from './http.js'

/** Services réellement déployés et interrogeables. */
export const LIVE_SERVICES = [
  {
    id: 'catalog',
    name: 'Catalogue',
    protocol: 'GraphQL',
    storage: 'MongoDB · market_catalog',
    port: 4000,
    healthUrl: `${API_BASE.catalog}/healthz`,
  },
  {
    id: 'inventory',
    name: 'Stock',
    protocol: 'REST',
    storage: 'PostgreSQL · schéma inventory',
    port: 4001,
    healthUrl: `${API_BASE.inventory}/healthz`,
  },
]

/** Briques prévues dans l'architecture mais pas encore livrées. */
export const PLANNED_SERVICES = [
  { id: 'gateway', name: 'API Gateway', detail: 'Vérification JWT et routage', phase: 'Phase 2' },
  { id: 'orders', name: 'Commandes', detail: 'PostgreSQL · schéma orders', phase: 'Phase 2' },
  { id: 'payments', name: 'Paiements', detail: 'PostgreSQL · schéma payments', phase: 'Phase 2' },
  { id: 'auth', name: 'Authentification', detail: 'PostgreSQL · schéma auth', phase: 'Phase 2' },
  { id: 'streaming', name: 'Streaming', detail: 'Kafka · Spark Structured Streaming', phase: 'Phase 3' },
  { id: 'lake', name: 'Data Lake', detail: 'MinIO · Spark · Delta/Iceberg', phase: 'Phase 4' },
  { id: 'observability', name: 'Observabilité', detail: 'Prometheus · Grafana · OpenTelemetry', phase: 'Phase 6' },
]

export async function checkHealth(service) {
  const startedAt = performance.now()
  try {
    const response = await fetch(service.healthUrl, { signal: AbortSignal.timeout(5000), cache: 'no-store' })
    const latencyMs = Math.round(performance.now() - startedAt)
    return { id: service.id, up: response.ok, latencyMs, checkedAt: new Date().toISOString() }
  } catch {
    return { id: service.id, up: false, latencyMs: null, checkedAt: new Date().toISOString() }
  }
}
