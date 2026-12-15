// Métriques Prometheus d'orders : format texte lu par Prometheus, et état du disjoncteur suivi en direct.
const test = require('node:test')
const assert = require('node:assert')

const dns = require('node:dns').promises
const auth = require('../src/clients/auth-client')
auth.getServiceToken = async () => 'jeton-de-test'
const metrics = require('../src/metrics')
const { callService, FAILURE_THRESHOLD } = require('../src/clients/service-call')

const quiet = (t) => {
  t.mock.method(console, 'log', () => {})
  t.mock.method(dns, 'lookup', async () => ({ address: '127.0.0.1', family: 4 }))
}

test('format Prometheus : HELP, TYPE, labels et compteur de compensation à 0 dès le départ', () => {
  metrics.reset()
  metrics.sagaStep('paid')
  metrics.sagaStep('paid')
  metrics.sagaStep('payment_failed')
  const text = metrics.render()
  assert.match(text, /^# HELP orders_saga_steps_total /m)
  assert.match(text, /^# TYPE orders_saga_steps_total counter$/m)
  assert.match(text, /^orders_saga_steps_total\{step="paid"\} 2$/m)
  assert.match(text, /^orders_saga_steps_total\{step="payment_failed"\} 1$/m)
  assert.match(text, /^orders_saga_compensations_total 0$/m)
  assert.match(text, /^# TYPE orders_circuit_state gauge$/m)
  assert.ok(text.endsWith('\n'))
})

test('une valeur de label avec guillemet ne casse pas le format', () => {
  metrics.reset()
  metrics.callFailed('pay"ment')
  assert.match(metrics.render(), /^orders_service_call_failures_total\{service="pay\\"ment"\} 1$/m)
})

test('le disjoncteur publie son état : 0 fermé, puis 2 ouvert après les échecs, avec retries et échecs comptés', async (t) => {
  quiet(t)
  metrics.reset()
  globalThis.fetch = async () => new Response('{"data":{}}', { status: 200 })
  await callService('svc-metrics', 'http://x')
  assert.match(metrics.render(), /^orders_circuit_state\{service="svc-metrics"\} 0$/m)

  globalThis.fetch = async () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }) }
  for (let i = 0; i < FAILURE_THRESHOLD; i++) await assert.rejects(callService('svc-metrics', 'http://x'))
  const text = metrics.render()
  assert.match(text, /^orders_circuit_state\{service="svc-metrics"\} 2$/m)
  assert.match(text, new RegExp(`^orders_service_call_failures_total\\{service="svc-metrics"\\} ${FAILURE_THRESHOLD}$`, 'm'))
  assert.match(text, new RegExp(`^orders_service_call_retries_total\\{service="svc-metrics"\\} ${FAILURE_THRESHOLD * 2}$`, 'm'))
})
