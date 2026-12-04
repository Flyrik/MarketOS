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
 
  try {
    const data = JSON.parse(body)
    const user = await service.register(data.email, data.password)
    res.writeHead(201, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ message: 'Compte créé' }))
  } catch (err) {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: err.message }))
  }

}

module.exports = { login, register, refresh, logout }