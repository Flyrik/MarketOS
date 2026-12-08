const service = require('../services/auth-services')

// Une ligne de log JSON par refus 401.
function logRefusal(req, reason) {
  console.log(JSON.stringify({ time: new Date().toISOString(), status: 401, reason, action: `${req.method} ${req.url}` }))
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

async function login(req, res) {
  let body = ''
  for await (const chunk of req) { body += chunk }

  try {
    const data = JSON.parse(body)
    const tokens = await service.login(data.email, data.password) // { token, refreshToken }
    sendJson(res, 200, tokens)
  } catch (err) {
    if (err.message === 'Invalid credentials') {
      logRefusal(req, 'Invalid credentials')
      return sendJson(res, 401, { error: err.message })
    }
    sendJson(res, 400, { error: err.message })
  }
}

// POST /v1/auth/refresh { refreshToken } → { token, refreshToken } (nouveaux)
async function refresh(req, res) {
  let body = ''
  for await (const chunk of req) { body += chunk }
  const data = JSON.parse(body || '{}')
  if (!data.refreshToken) return sendJson(res, 400, { error: 'refreshToken requis' })

  try {
    sendJson(res, 200, await service.refresh(data.refreshToken))
  } catch (err) {
    if (err.message !== 'Invalid refresh token') throw err // autre erreur → 500 dans server.js
    logRefusal(req, 'Invalid refresh token')
    sendJson(res, 401, { error: 'Refresh token invalide ou expiré' })
  }
}

// POST /v1/auth/logout { refreshToken } → 204 (le refresh token est supprimé)
async function logout(req, res) {
  let body = ''
  for await (const chunk of req) { body += chunk }
  const data = JSON.parse(body || '{}')
  if (!data.refreshToken) return sendJson(res, 400, { error: 'refreshToken requis' })

  await service.logout(data.refreshToken)
  res.writeHead(204)
  res.end()
}

async function register(req, res) {
  let body = ''
  for await (const chunk of req) { body += chunk }
 
  let data
  try {
    data = JSON.parse(body || '{}')
  } catch {
    return sendJson(res, 400, { error: 'JSON invalide' })
  }
  // Vérifié ici et pas seulement dans le front : n'importe qui peut appeler l'API directement
  if (typeof data.email !== 'string' || !data.email.trim() || typeof data.password !== 'string') {
    return sendJson(res, 400, { error: 'Email et mot de passe requis' })
  }
  if (data.password.length < 8) {
    return sendJson(res, 400, { error: 'Le mot de passe doit faire au moins 8 caractères' })
  }

  try {
    await service.register(data.email.trim(), data.password)
    sendJson(res, 201, { message: 'Compte créé' })
  } catch (err) {
    // 23505 = violation de UNIQUE sur auth.users.email : jamais le message brut de Postgres au client
    if (err.code === '23505') return sendJson(res, 409, { error: 'Email déjà utilisé' })
    throw err // autre erreur → 500 dans server.js
  }
}


//  2FA (double authentification) : setup, enable, verify

// POST /v1/auth/2fa/setup (connecté) 
async function setup2fa(req, res, user) {
  try {
    // user = contenu du JWT : l'id du compte est dans "sub". Le QR code est déjà fabriqué par le service.
    const result = await service.setup2fa(user.sub)
    sendJson(res, 200, result)
  } catch (err) {
    if (err.message === '2FA already enabled') {
      return sendJson(res, 409, { error: 'La double authentification est déjà activée' })
    }
    throw err // autre erreur → 500 dans server.js
  }
}

// POST /v1/auth/2fa/enable (connecté) { code } → 204 : la 2FA est active
async function enable2fa(req, res, user) {
  let body = ''
  for await (const chunk of req) { body += chunk }
  const data = JSON.parse(body || '{}')

  try {
    await service.enable2fa(user.sub, data.code)
    res.writeHead(204)
    res.end()
  } catch (err) {
    if (err.message === 'Invalid 2FA code' || err.message === '2FA not set up') {
      return sendJson(res, 400, { error: err.message })
    }
    if (err.message === '2FA already enabled') {
      return sendJson(res, 409, { error: 'La double authentification est déjà activée' })
    }
    throw err // autre erreur → 500 dans server.js
  }
}

// POST /v1/auth/2fa/verify (public) { mfaToken, code } → { token, refreshToken }
// 2e étape du login quand la 2FA est active
async function verify2fa(req, res) {
  let body = ''
  for await (const chunk of req) { body += chunk }
  const data = JSON.parse(body || '{}')
  if (!data.mfaToken || !data.code) return sendJson(res, 400, { error: 'mfaToken et code requis' })

  try {
    sendJson(res, 200, await service.verify2fa(data.mfaToken, data.code))
  } catch (err) {
    if (err.message !== 'Invalid 2FA code') throw err // autre erreur → 500 dans server.js
    logRefusal(req, 'Invalid 2FA code') // refus loggé comme un mauvais mot de passe
    sendJson(res, 401, { error: 'Code invalide ou expiré' })
  }
}

module.exports = { login, register, refresh, logout, setup2fa, enable2fa, verify2fa }