// Tests du service auth (login, refresh, 2FA) sans Postgres : le repository est remplacé par un faux en mémoire.
const assert = require('node:assert/strict')
const test = require('node:test')
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
const { generate, generateSecret } = require('otplib')

process.env.JWT_SECRET = 'test-secret'

// Même objet que celui que require le service : remplacer ses fonctions suffit (new Pool() ne se connecte pas tout seul)
const repo = require('../src/repositories/auth-repositories')
const service = require('../src/services/auth-services')

const PASSWORD = 'bon-mot-de-passe'
const HASH = bcrypt.hashSync(PASSWORD, 4) // coût 4 : rapide pour les tests (10 en vrai)
const TOTP_SECRET = generateSecret()

// Remet un faux repository neuf avant chaque test : 2 comptes, l'un sans 2FA, l'autre avec
function fakeRepository() {
  const users = [
    { id: 1, email: 'client@test.com', password_hash: HASH, totp_enabled: false, totp_secret: null },
    { id: 2, email: 'deux-facteurs@test.com', password_hash: HASH, totp_enabled: true, totp_secret: TOTP_SECRET },
  ]
  const refreshTokens = new Map() // token_hash → { user_id, expires_at }

  repo.findByEmail = async (email) => users.find((u) => u.email === email)
  repo.findById = async (id) => users.find((u) => u.id === id)
  repo.getRoles = async () => ['customer']
  repo.saveRefreshToken = async (userId, tokenHash, expiresAt) => {
    refreshTokens.set(tokenHash, { user_id: userId, expires_at: expiresAt })
  }
  repo.findValidRefreshToken = async (tokenHash) => {
    const row = refreshTokens.get(tokenHash)
    return row && row.expires_at > new Date() ? { user_id: row.user_id } : undefined
  }
  repo.deleteRefreshToken = async (tokenHash) => { refreshTokens.delete(tokenHash) }
  return { refreshTokens }
}

test.beforeEach(() => fakeRepository())

test('login : bon mot de passe → un JWT et un refresh token', async () => {
  const result = await service.login('client@test.com', PASSWORD)

  assert.ok(result.refreshToken)
  const payload = jwt.verify(result.token, 'test-secret')
  assert.equal(payload.sub, 1)
  assert.deepEqual(payload.roles, ['customer'])
  assert.equal(payload.iss, 'market-auth')
  assert.equal(payload.email, undefined) // pas de donnée perso dans le jeton (il est lisible par tous)
  assert.equal(payload.exp - payload.iat, 15 * 60) // 15 minutes
})

test('login : mauvais mot de passe et email inconnu → la même erreur', async () => {
  // même message : un attaquant ne doit pas pouvoir deviner quels emails ont un compte
  await assert.rejects(service.login('client@test.com', 'faux'), { message: 'Invalid credentials' })
  await assert.rejects(service.login('inconnu@test.com', PASSWORD), { message: 'Invalid credentials' })
})

test('login avec 2FA : seulement un mfaToken, pas de vrai jeton', async () => {
  const result = await service.login('deux-facteurs@test.com', PASSWORD)

  assert.equal(result.mfaRequired, true)
  assert.equal(result.token, undefined)
  assert.equal(result.refreshToken, undefined)
  const payload = jwt.verify(result.mfaToken, 'test-secret')
  assert.equal(payload.iss, 'market-auth-mfa') // Kong n'accepte que market-auth : ce jeton n'ouvre aucune API
  assert.equal(payload.roles, undefined)
})

test('2FA : le bon code donne les vrais jetons, un mauvais code est refusé', async () => {
  const { mfaToken } = await service.login('deux-facteurs@test.com', PASSWORD)

  await assert.rejects(service.verify2fa(mfaToken, '000000'), { message: 'Invalid 2FA code' })
  await assert.rejects(service.verify2fa(mfaToken, 'abc'), { message: 'Invalid 2FA code' })

  const result = await service.verify2fa(mfaToken, await generate({ secret: TOTP_SECRET }))
  assert.equal(jwt.verify(result.token, 'test-secret').sub, 2)
  assert.ok(result.refreshToken)
})

test('2FA : un vrai JWT d\'accès ne remplace pas le mfaToken', async () => {
  const { token } = await service.login('client@test.com', PASSWORD)
  await assert.rejects(service.verify2fa(token, '123456'), { message: 'Invalid 2FA code' })
})

test('refresh : nouveaux jetons, et l\'ancien refresh token ne marche plus (rotation)', async () => {
  const first = await service.login('client@test.com', PASSWORD)

  const second = await service.refresh(first.refreshToken)
  assert.equal(jwt.verify(second.token, 'test-secret').sub, 1)
  assert.notEqual(second.refreshToken, first.refreshToken)

  await assert.rejects(service.refresh(first.refreshToken), { message: 'Invalid refresh token' })
})

test('refresh : inconnu ou expiré → refusé', async () => {
  await assert.rejects(service.refresh('n-importe-quoi'), { message: 'Invalid refresh token' })

  const { refreshTokens } = fakeRepository()
  const { refreshToken } = await service.login('client@test.com', PASSWORD)
  for (const row of refreshTokens.values()) row.expires_at = new Date(Date.now() - 1000) // expiré il y a 1 s
  await assert.rejects(service.refresh(refreshToken), { message: 'Invalid refresh token' })
})

test('refresh token : seule son empreinte est gardée en base', async () => {
  const { refreshTokens } = fakeRepository()
  const { refreshToken } = await service.login('client@test.com', PASSWORD)

  assert.equal(refreshTokens.size, 1)
  assert.equal(refreshTokens.has(refreshToken), false) // une fuite de la table ne donne pas de jeton utilisable
})

test('logout : le refresh token ne peut plus servir', async () => {
  const { refreshToken } = await service.login('client@test.com', PASSWORD)
  await service.logout(refreshToken)
  await assert.rejects(service.refresh(refreshToken), { message: 'Invalid refresh token' })
})
