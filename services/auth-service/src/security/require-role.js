const jwt = require('jsonwebtoken')

function getUser(req) {
  // On recupe le jeton
  const authHeader = req.headers['authorization']
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null
  const token = authHeader.slice('Bearer '.length)

  // Vérifie la signature et l'expiration, puis renvoie le contenu { sub, roles, exp }
  // Jeton truqué ou expiré → jwt.verify lance une erreur → on renvoie null
  try {
    return jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] })
  } catch {
    return null
  }
}

// Une ligne de log JSON par refus (le Word demande de logger chaque 401/403)
function logRefusal(req, status, userId) {
  console.log(JSON.stringify({
    time: new Date().toISOString(),
    status,
    user: userId ?? null,
    action: `${req.method} ${req.url}`
  }))
}

function sendError(res, status, message) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ error: message }))
}

// Renvoie l'utilisateur si un de ses rôles est autorisé, sinon répond 401/403 et renvoie null
function requireRole(req, res, allowedRoles) {
  const user = getUser(req)
  if (!user) {
    logRefusal(req, 401)
    sendError(res, 401, 'Jeton manquant ou invalide')
    return null
  }
  const roles = user.roles || []
  if (!roles.some(role => allowedRoles.includes(role))) {
    logRefusal(req, 403, user.sub)
    sendError(res, 403, 'Accès refusé')
    return null
  }
  return user
}



module.exports = { getUser, requireRole }
