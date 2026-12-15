// Appel d'un autre service interne (inventory, payment) avec le jeton du compte technique.
// Résilience (Word, volet 3) : timeout 3 s → retry (3 essais) → circuit breaker (un par service).
// Réessayer est sans danger : chaque appel de la Saga porte une Idempotency-Key liée à la commande.
const dns = require('node:dns').promises
const auth = require('./auth-client')
const metrics = require('../metrics')

const TIMEOUT_MS = 3000 // on n'attend pas sans fin un service lent
const DNS_TIMEOUT_MS = 1000 // trouver l'adresse d'un service Docker démarré prend quelques ms
const ATTEMPTS = 3 // 1 essai + 2 retries
const BACKOFF_MS = 200 // attente avant un retry : 200 ms, puis 400 ms
const FAILURE_THRESHOLD = 5 // appels ratés d'affilée avant d'ouvrir le circuit
const OPEN_MS = 30000 // durée du circuit ouvert avant un appel test

// Erreurs réseau où la demande n'est jamais arrivée au service (pas de risque qu'il l'ait traitée)
const NOT_SENT_CODES = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']

// Un disjoncteur par service : la panne de payment ne coupe pas inventory (bulkhead)
const breakers = new Map()

function breakerFor(service) {
  if (!breakers.has(service)) {
    breakers.set(service, { state: 'closed', failures: 0, openedAt: 0 })
    metrics.circuitState(service, 'closed') // le circuit apparaît dans Grafana dès le 1er appel
  }
  return breakers.get(service)
}

function setState(service, breaker, state) {
  breaker.state = state
  metrics.circuitState(service, state)
  // Une ligne JSON à chaque changement d'état : on voit le circuit s'ouvrir dans docker compose logs orders
  console.log(JSON.stringify({ time: new Date().toISOString(), circuit: service, state, failures: breaker.failures }))
}

// notSent = true : on est SÛR que le service n'a rien reçu (circuit ouvert, connexion refusée).
// La Saga peut alors annuler sans risque. Sinon (délai dépassé, 5xx), il a peut-être traité la demande.
function unavailable(service, notSent, reason) {
  const err = new Error(`${service} unavailable (${reason})`)
  err.code = 'SERVICE_UNAVAILABLE'
  err.service = service
  err.notSent = notSent
  return err
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Trouver l'adresse du service AVANT d'envoyer : si ça rate, rien n'est parti, on en est sûr.
// (Un conteneur arrêté n'a plus de nom : Docker met ~4 s à le dire, plus que TIMEOUT_MS, et sans cette
// étape on prendrait ça pour « trop lent, peut-être reçu ».)
async function resolveHost(service, url) {
  const timeout = sleep(DNS_TIMEOUT_MS).then(() => { throw new Error('DNS_TIMEOUT') })
  try {
    await Promise.race([dns.lookup(new URL(url).hostname), timeout])
  } catch (err) {
    throw unavailable(service, true, err.code ?? err.message)
  }
}

// Un seul essai. Renvoie { status, data, error } pour une réponse 2xx ou 4xx, lance SERVICE_UNAVAILABLE sinon.
async function callOnce(service, url, { method = 'GET', body, idempotencyKey }) {
  await resolveHost(service, url)
  const headers = { Authorization: `Bearer ${await auth.getServiceToken()}` }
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
  } catch (err) {
    const code = err.cause?.code
    throw unavailable(service, NOT_SENT_CODES.includes(code), code ?? err.name)
  }
  if (response.status >= 500) throw unavailable(service, false, `HTTP ${response.status}`)

  const payload = await response.json().catch(() => ({}))
  return { status: response.status, data: payload.data, error: payload.error }
}

// Renvoie { status, data, error }. Un 400 / 409 est une vraie réponse : jamais réessayé, ne compte pas comme une panne.
async function callService(service, url, options = {}) {
  const breaker = breakerFor(service)

  if (breaker.state === 'open') {
    // Circuit ouvert : on n'appelle même pas, réponse immédiate (le service en panne peut redémarrer tranquille)
    if (Date.now() - breaker.openedAt < OPEN_MS) throw unavailable(service, true, 'circuit ouvert')
    // shortcut: pendant le semi-ouvert, des appels simultanés passent tous comme « appel test » ; suffisant à notre trafic
    setState(service, breaker, 'half_open')
  }

  // En semi-ouvert, un seul essai : on teste si le service est revenu, sans insister
  const attempts = breaker.state === 'half_open' ? 1 : ATTEMPTS
  let allNotSent = true
  for (let attempt = 1; ; attempt++) {
    try {
      const result = await callOnce(service, url, options)
      if (breaker.state !== 'closed') {
        breaker.failures = 0
        setState(service, breaker, 'closed')
      }
      breaker.failures = 0
      return result
    } catch (err) {
      if (err.code !== 'SERVICE_UNAVAILABLE') throw err // ex. auth injoignable : pas la panne de ce service
      allNotSent = allNotSent && err.notSent
      if (attempt < attempts) {
        metrics.callRetried(service)
        await sleep(BACKOFF_MS * 2 ** (attempt - 1))
        continue
      }
      // Tous les essais ont raté : 1 échec de plus pour le disjoncteur
      metrics.callFailed(service)
      breaker.failures += 1
      if (breaker.state === 'half_open' || breaker.failures >= FAILURE_THRESHOLD) {
        breaker.openedAt = Date.now()
        setState(service, breaker, 'open')
      }
      err.notSent = allNotSent // sûr seulement si AUCUN essai n'a pu atteindre le service
      throw err
    }
  }
}

module.exports = { callService, OPEN_MS, FAILURE_THRESHOLD }
