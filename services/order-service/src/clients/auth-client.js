// Jeton du compte technique svc-orders (rôle service_account), pour appeler inventory et payment.
// orders se connecte à auth comme un humain, mais sans écran : l'email et le mot de passe viennent de l'environnement.
const jwt = require('jsonwebtoken')

// Appel direct sur le réseau Docker, sans Kong (même principe que catalog-client.js)
const AUTH_URL = process.env.AUTH_URL || 'http://auth:4003/v1/auth/login'
const TIMEOUT_MS = 3000
const MARGIN_S = 60 // on renouvelle 1 min avant l'expiration, pour ne jamais envoyer un jeton qui expire en route

let cached = null // { token, exp } : un seul login toutes les ~14 min, pas un par appel

async function getServiceToken() {
  if (cached && cached.exp - MARGIN_S > Date.now() / 1000) return cached.token

  let response
  try {
    response = await fetch(AUTH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: process.env.SVC_EMAIL, password: process.env.SVC_PASSWORD }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw new Error('Auth unavailable') // auth injoignable ou trop lent
  }

  const payload = await response.json().catch(() => null)
  // 401 = mauvais mot de passe dans le .env ; pas de token = réponse inattendue
  if (!response.ok || !payload?.token) throw new Error('Auth unavailable')

  // decode (pas verify) : on lit juste exp pour savoir quand renouveler, ce sont les autres services qui vérifient la signature
  cached = { token: payload.token, exp: jwt.decode(payload.token).exp }
  return cached.token
}

module.exports = { getServiceToken }
