// Métriques Prometheus d'orders (GET /metrics, lu par Prometheus sur le réseau Docker, pas de route dans Kong).
// Kong voit les requêtes ; seul orders voit la Saga et ses disjoncteurs : étapes, compensations, état des circuits.
// Format texte de Prometheus écrit à la main : 3 métriques ne valent pas une dépendance de plus.

const counters = new Map() // nom → { help, values: Map(labels JSON → nombre) }
const gauges = new Map()

function define(store, name, help) {
  store.set(name, { help, values: new Map() })
}

define(counters, 'orders_saga_steps_total', 'Étapes de la Saga de commande (created, reserved, paid, payment_failed, cancelled, payment_unknown…)')
define(counters, 'orders_saga_compensations_total', 'Stock rendu par la Saga (paiement refusé ou jamais parti)')
define(counters, 'orders_service_call_failures_total', 'Appels vers un autre service en échec après tous les essais (délai, 5xx, injoignable)')
define(counters, 'orders_service_call_retries_total', 'Nouveaux essais vers un autre service (retry)')
define(gauges, 'orders_circuit_state', 'État du disjoncteur par service : 0 fermé, 1 semi-ouvert, 2 ouvert')

const CIRCUIT_STATES = { closed: 0, half_open: 1, open: 2 }

function inc(name, labels = {}, by = 1) {
  const { values } = counters.get(name)
  const key = JSON.stringify(labels)
  values.set(key, (values.get(key) ?? 0) + by)
}

function set(name, labels, value) {
  gauges.get(name).values.set(JSON.stringify(labels), value)
}

const sagaStep = (step) => inc('orders_saga_steps_total', { step })
const compensation = () => inc('orders_saga_compensations_total')
const callFailed = (service) => inc('orders_service_call_failures_total', { service })
const callRetried = (service) => inc('orders_service_call_retries_total', { service })
const circuitState = (service, state) => set('orders_circuit_state', { service }, CIRCUIT_STATES[state])

// Une valeur de label ne doit pas casser le format : \ " et retour à la ligne sont échappés
const escape = (value) => String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')

function lines(name, type, { help, values }) {
  const out = [`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`]
  for (const [key, value] of values) {
    const labels = Object.entries(JSON.parse(key)).map(([k, v]) => `${k}="${escape(v)}"`).join(',')
    out.push(labels ? `${name}{${labels}} ${value}` : `${name} ${value}`)
  }
  return out
}

function render() {
  const out = []
  for (const [name, metric] of counters) out.push(...lines(name, 'counter', metric))
  for (const [name, metric] of gauges) out.push(...lines(name, 'gauge', metric))
  return out.join('\n') + '\n'
}

// Repart de zéro. Le compteur sans label existe à 0 dès le démarrage : sa courbe est visible avant la 1re compensation
function reset() {
  for (const store of [counters, gauges]) for (const metric of store.values()) metric.values.clear()
  counters.get('orders_saga_compensations_total').values.set('{}', 0)
}
reset()

module.exports = { sagaStep, compensation, callFailed, callRetried, circuitState, render, reset }
