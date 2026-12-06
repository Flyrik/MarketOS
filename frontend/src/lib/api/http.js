/**
 * Client HTTP commun à tous les services.
 * Normalise les erreurs (réseau, HTTP, GraphQL) en une seule classe ApiError,
 * pour que l'interface affiche toujours un message exploitable.
 */

export const API_BASE = {
  catalog: import.meta.env.VITE_CATALOG_API_URL ?? '/api/catalog',
  inventory: import.meta.env.VITE_INVENTORY_API_URL ?? '/api/inventory',
}

const DEFAULT_TIMEOUT_MS = 10_000

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'UNKNOWN', service } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.service = service
  }

  /** Le service est injoignable (arrêté, proxy en erreur, délai dépassé). */
  get isUnavailable() {
    return this.code === 'NETWORK_ERROR' || this.code === 'TIMEOUT' || this.status === 502 || this.status === 503 || this.status === 504
  }
}

export async function request(url, { method = 'GET', body, headers, signal, service, timeout = DEFAULT_TIMEOUT_MS } = {}) {
  const timeoutSignal = AbortSignal.timeout(timeout)
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal

  let response
  try {
    response = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: combinedSignal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    if (timeoutSignal.aborted) {
      throw new ApiError('Le service met trop de temps à répondre.', { code: 'TIMEOUT', service })
    }
    throw new ApiError('Service injoignable. Vérifiez qu’il est démarré.', { code: 'NETWORK_ERROR', service })
  }

  const payload = await response.json().catch(() => null)

  if (!response.ok) {
    if (payload?.error) {
      throw new ApiError(payload.error.message, { status: response.status, code: payload.error.code, service })
    }
    const unavailable = response.status >= 500
    throw new ApiError(
      unavailable ? 'Service indisponible pour le moment.' : `Requête refusée (HTTP ${response.status}).`,
      { status: response.status, code: unavailable ? 'SERVICE_UNAVAILABLE' : 'HTTP_ERROR', service },
    )
  }

  return payload
}

export async function graphql(endpoint, query, variables, { signal, service } = {}) {
  const payload = await request(endpoint, { method: 'POST', body: { query, variables }, signal, service })
  if (payload?.errors?.length) {
    const [first] = payload.errors
    throw new ApiError(first.message, { status: 200, code: first.extensions?.code ?? 'GRAPHQL_ERROR', service })
  }
  return payload.data
}
