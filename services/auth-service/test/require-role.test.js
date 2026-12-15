// Tests de requireRole : 401 sans jeton ou jeton invalide, 403 mauvais rôle, refus écrits dans les logs.
const assert = require('node:assert/strict')
const test = require('node:test')
const jwt = require('jsonwebtoken')

process.env.JWT_SECRET = 'test-secret'
const { requireRole } = require('../src/security/require-role')

const ALLOWED = ['admin', 'customer']

function tokenFor(payload, options = { expiresIn: '15m' }, secret = 'test-secret') {
  return jwt.sign(payload, secret, options)
}

// Faux req / res : on garde le statut et le corps envoyés
function call(authorization, t) {
  const log = t.mock.method(console, 'log', () => {})
  const req = { method: 'POST', url: '/v1/auth/2fa/setup', headers: authorization ? { authorization } : {} }
  const res = {
    writeHead(status) { this.status = status },
    end(body) { this.body = JSON.parse(body) },
  }
  const user = requireRole(req, res, ALLOWED)
  // mock.calls est une copie : la lire APRÈS l'appel
  return { user, res, logs: log.mock.calls.map((c) => JSON.parse(c.arguments[0])) }
}

test('sans jeton → 401, refus loggé', (t) => {
  const { user, res, logs } = call(undefined, t)
  assert.equal(user, null)
  assert.equal(res.status, 401)
  assert.equal(logs.length, 1)
  assert.equal(logs[0].status, 401)
  assert.equal(logs[0].action, 'POST /v1/auth/2fa/setup')
  assert.ok(logs[0].time)
})

test('en-tête sans "Bearer " → 401', (t) => {
  assert.equal(call(tokenFor({ sub: 1, roles: ['admin'] }), t).res.status, 401)
})

test('jeton expiré → 401', (t) => {
  const expired = tokenFor({ sub: 1, roles: ['admin'], exp: Math.floor(Date.now() / 1000) - 60 }, {})
  assert.equal(call(`Bearer ${expired}`, t).res.status, 401)
})

test('jeton signé avec un autre secret → 401', (t) => {
  const forged = tokenFor({ sub: 1, roles: ['admin'] }, { expiresIn: '15m' }, 'secret-du-pirate')
  assert.equal(call(`Bearer ${forged}`, t).res.status, 401)
})

test('jeton "alg: none" (sans signature) → 401', (t) => {
  const unsigned = tokenFor({ sub: 1, roles: ['admin'] }, { algorithm: 'none' }, null)
  assert.equal(call(`Bearer ${unsigned}`, t).res.status, 401)
})

test('mauvais rôle → 403, avec l\'utilisateur dans le log', (t) => {
  const { user, res, logs } = call(`Bearer ${tokenFor({ sub: 7, roles: ['analyst'] })}`, t)
  assert.equal(user, null)
  assert.equal(res.status, 403)
  assert.equal(logs[0].status, 403)
  assert.equal(logs[0].user, 7)
})

test('aucun rôle (mfaToken de la 2FA) → 403', (t) => {
  const mfaToken = tokenFor({ sub: 7, iss: 'market-auth-mfa' }, { expiresIn: '5m' })
  assert.equal(call(`Bearer ${mfaToken}`, t).res.status, 403)
})

test('bon rôle → renvoie l\'utilisateur, rien n\'est envoyé ni loggé', (t) => {
  const { user, res, logs } = call(`Bearer ${tokenFor({ sub: 7, roles: ['analyst', 'customer'] })}`, t)
  assert.equal(user.sub, 7)
  assert.equal(res.status, undefined)
  assert.equal(logs.length, 0)
})
