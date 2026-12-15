// Métriques HTTP Prometheus du service (GET /metrics, lu par Prometheus sur le réseau Docker ; Kong ne route pas /metrics).
// Même format texte écrit à la main que orders : 2 métriques ne valent pas une dépendance de plus.
// Si Prometheus n'arrive plus à lire /metrics, il met up{job="<service>"} à 0 : c'est le statut « dégradé » de Grafana.

// Seuils du temps de réponse, en secondes (de 5 ms à 5 s) : permet de calculer un p95 dans Grafana
const BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5]
// Pas compté : la sonde Docker (toutes les quelques secondes) et Prometheus lui-même fausseraient les chiffres
const IGNORED = new Set(['/healthz', '/metrics'])

const requests = new Map() // "method code" → nombre de requêtes
const duration = { buckets: BUCKETS.map(() => 0), sum: 0, count: 0 }

// À appeler au début de chaque requête : compte la réponse quand elle est envoyée (code HTTP et durée)
function observe(req, res) {
  if (IGNORED.has(req.url.split('?')[0])) return
  const start = process.hrtime.bigint()
  res.once('finish', () => {
    const seconds = Number(process.hrtime.bigint() - start) / 1e9
    const key = `${req.method} ${res.statusCode}`
    requests.set(key, (requests.get(key) ?? 0) + 1)
    BUCKETS.forEach((le, i) => {
      if (seconds <= le) duration.buckets[i] += 1
    })
    duration.sum += seconds
    duration.count += 1
  })
}

function render() {
  const out = [
    '# HELP http_requests_total Requêtes HTTP reçues par le service, par méthode et code de réponse',
    '# TYPE http_requests_total counter',
  ]
  for (const [key, value] of requests) {
    const [method, code] = key.split(' ')
    out.push(`http_requests_total{method="${method}",code="${code}"} ${value}`)
  }
  out.push(
    '# HELP http_request_duration_seconds Temps de réponse du service, en secondes',
    '# TYPE http_request_duration_seconds histogram'
  )
  BUCKETS.forEach((le, i) => out.push(`http_request_duration_seconds_bucket{le="${le}"} ${duration.buckets[i]}`))
  out.push(
    `http_request_duration_seconds_bucket{le="+Inf"} ${duration.count}`,
    `http_request_duration_seconds_sum ${duration.sum}`,
    `http_request_duration_seconds_count ${duration.count}`
  )
  return out.join('\n') + '\n'
}

// Répond à GET /metrics
function send(res) {
  res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' })
  res.end(render())
}

// Repart de zéro (tests)
function reset() {
  requests.clear()
  duration.buckets.fill(0)
  duration.sum = 0
  duration.count = 0
}

module.exports = { observe, render, send, reset }
