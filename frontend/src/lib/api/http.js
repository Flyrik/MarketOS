/**
 * Client HTTP commun à tous les services (via la gateway Kong).
 * - Ajoute le JWT de la session, le renouvelle et rejoue la requête une fois
 *   en cas de 401.
 * - Normalise toutes les erreurs (réseau, HTTP, GraphQL, formats d'erreur des
 *   différents services) en une seule classe ApiError.
 */
import { clearSession, getAccessToken, refreshSession } from '../auth/session.js'

export { API_BASE } from './config.js'

const DEFAULT_TIMEOUT_MS = 10_000

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'UNKNOWN', service } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.service = service
  }

  /** Le service est injoignable (arrêté, gateway en erreur, délai dépassé). */
  get isUnavailable() {
    return this.code === 'NETWORK_ERROR' || this.code === 'TIMEOUT' || this.status === 502 || this.status === 503 || this.status === 504
  }

  get isForbidden() {
    return this.status === 403 || this.code === 'FORBIDDEN'
  }
}

/** Les services n'ont pas tous le même format : { error: { code, message } } ou { error: "texte" }. */
function errorFromPayload(payload, status, service) {
  const error = payload?.error
  if (error && typeof error === 'object') return new ApiError(error.message, { status, code: error.code, service })
  if (typeof error === 'string') return new ApiError(error, { status, code: `HTTP_${status}`, service })
  if (status === 401) return new ApiError('Session expirée. Reconnectez-vous.', { status, code: 'UNAUTHENTICATED', service })
  if (status === 403) return new ApiError('Votre rôle ne permet pas cette action.', { status, code: 'FORBIDDEN', service })
  if (status === 429) return new ApiError('Trop de requêtes. Patientez une minute.', { status, code: 'RATE_LIMITED', service })
  if (status >= 500) return new ApiError('Service indisponible pour le moment.', { status, code: 'SERVICE_UNAVAILABLE', service })
  return new ApiError(payload?.message ?? `Requête refusée (HTTP ${status}).`, { status, code: 'HTTP_ERROR', service })
}

async function send(url, { method, body, headers, signal, service, timeout, token }) {
  const timeoutSignal = AbortSignal.timeout(timeout)
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
  try {
    return await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: combinedSignal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    if (timeoutSignal.aborted) throw new ApiError('Le service met trop de temps à répondre.', { code: 'TIMEOUT', service })
    throw new ApiError('Gateway injoignable. Vérifiez que la stack est démarrée.', { code: 'NETWORK_ERROR', service })
  }
}

export async function request(url, { method = 'GET', body, headers, signal, service, timeout = DEFAULT_TIMEOUT_MS } = {}) {
  const options = { method, body, headers, signal, service, timeout }
  let response = await send(url, { ...options, token: await getAccessToken() })

  // JWT expiré ou révoqué entre-temps : un renouvellement, puis une seule nouvelle tentative.
  if (response.status === 401 && (await refreshSession())) {
    response = await send(url, { ...options, token: await getAccessToken() })
  }
  if (response.status === 401) clearSession()

  const payload = response.status === 204 ? null : await response.json().catch(() => null)
  if (!response.ok) throw errorFromPayload(payload, response.status, service)
  return payload
}

export async function graphql(endpoint, query, variables, { signal, service } = {}) {
  const payload = await request(endpoint, { method: 'POST', body: { query, variables }, signal, service })
  if (payload?.errors?.length) {
    const [first] = payload.errors
    const code = first.extensions?.code ?? 'GRAPHQL_ERROR'
    throw new ApiError(first.message, { status: code === 'FORBIDDEN' ? 403 : 200, code, service })
  }
  return payload.data
}
