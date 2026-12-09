// Appel d'un autre service interne (inventory, payment) avec le jeton du compte technique.
// Même règles que catalog-client.js : réseau Docker (sans Kong), délai max de 3 s.
const { getServiceToken } = require('./auth-client')

const TIMEOUT_MS = 3000

// La panne d'un service : la Saga décide ensuite quoi faire (rendre le stock, répondre 503…)
function unavailable(service) {
  const err = new Error(`${service} unavailable`)
  err.code = 'SERVICE_UNAVAILABLE'
  err.service = service
  return err
}

// Renvoie { status, data, error } pour toute réponse 2xx ou 4xx : c'est au client de l'interpréter.
// Lance SERVICE_UNAVAILABLE si le service ne répond pas, est trop lent, ou répond 5xx.
async function callService(service, url, { method = 'GET', body, idempotencyKey } = {}) {
  const headers = { Authorization: `Bearer ${await getServiceToken()}` }
  if (body) headers['Content-Type'] = 'application/json'
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey

  let response
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw unavailable(service)
  }
  if (response.status >= 500) throw unavailable(service)

  const payload = await response.json().catch(() => ({}))
  return { status: response.status, data: payload.data, error: payload.error }
}

module.exports = { callService }
