// Teste le retry et le circuit breaker de service-call.js, sans Docker : fetch et le jeton sont simulés.
const test = require('node:test')
const assert = require('node:assert')

const dns = require('node:dns').promises
const auth = require('../src/clients/auth-client')
auth.getServiceToken = async () => 'jeton-de-test'
const { callService, OPEN_MS, FAILURE_THRESHOLD } = require('../src/clients/service-call')

let calls = 0
const refused = async () => {
  calls++
  throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } })
}
const ok = (status, body) => async () => {
  calls++
  return new Response(JSON.stringify(body), { status })
}
// Chaque test : logs muets et adresse toujours trouvée (sauf le test DNS)
const quiet = (t) => {
  t.mock.method(console, 'log', () => {})
  t.mock.method(dns, 'lookup', async () => ({ address: '127.0.0.1', family: 4 }))
}

test('un 409 est une vraie réponse : pas de retry, pas de panne', async (t) => {
  quiet(t)
  calls = 0
  globalThis.fetch = ok(409, { error: { code: 'INSUFFICIENT_STOCK' } })
  const result = await callService('svc-a', 'http://x')
  assert.equal(result.status, 409)
  assert.equal(calls, 1)
})

test('service injoignable : 3 essais, puis erreur « jamais reçue »', async (t) => {
  quiet(t)
  calls = 0
  globalThis.fetch = refused
  await assert.rejects(callService('svc-b', 'http://x'), (err) => err.code === 'SERVICE_UNAVAILABLE' && err.notSent)
  assert.equal(calls, 3)
})

test('le circuit s’ouvre après 5 échecs, puis se referme quand le service revient', async (t) => {
  quiet(t)
  globalThis.fetch = refused
  for (let i = 0; i < FAILURE_THRESHOLD; i++) await assert.rejects(callService('svc-c', 'http://x'))

  // Circuit ouvert : réponse immédiate, fetch n'est même pas appelé
  calls = 0
  await assert.rejects(callService('svc-c', 'http://x'), (err) => /circuit ouvert/.test(err.message) && err.notSent)
  assert.equal(calls, 0)

  // 30 s plus tard, le service est revenu : un appel test passe et referme le circuit
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + OPEN_MS + 1)
  globalThis.fetch = ok(200, { data: { ok: true } })
  assert.deepEqual((await callService('svc-c', 'http://x')).data, { ok: true })
  calls = 0
  await callService('svc-c', 'http://x')
  assert.equal(calls, 1) // fermé : les appels passent normalement
})

test('semi-ouvert : si l’appel test rate, le circuit se rouvre tout de suite', async (t) => {
  quiet(t)
  globalThis.fetch = refused
  for (let i = 0; i < FAILURE_THRESHOLD; i++) await assert.rejects(callService('svc-d', 'http://x'))
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + OPEN_MS + 1)
  calls = 0
  await assert.rejects(callService('svc-d', 'http://x'))
  assert.equal(calls, 1) // un seul essai en semi-ouvert
  calls = 0
  await assert.rejects(callService('svc-d', 'http://x'), /circuit ouvert/)
  assert.equal(calls, 0)
})

test('adresse introuvable (conteneur arrêté) : sûr que rien n’est parti, fetch jamais appelé', async (t) => {
  t.mock.method(console, 'log', () => {})
  t.mock.method(dns, 'lookup', async () => { throw Object.assign(new Error('nope'), { code: 'ENOTFOUND' }) })
  calls = 0
  globalThis.fetch = ok(200, {})
  await assert.rejects(callService('svc-e', 'http://payment:4004'), (err) => err.notSent && /ENOTFOUND/.test(err.message))
  assert.equal(calls, 0)
})
