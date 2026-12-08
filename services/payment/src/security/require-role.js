// Même principe que services/order-service/src/security/require-role.js (copie de celui d'inventory).
// Seul le format de l'erreur change : celui des API inventory et payment { error: { code, message } }.
import jwt from 'jsonwebtoken'

// Lit "Authorization: Bearer <jeton>" et renvoie son contenu { sub, roles, exp }.
// Jeton absent, truqué ou expiré → null.
export function getUser(req) {
  const authHeader = req.headers['authorization']
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null
  const token = authHeader.slice('Bearer '.length)
  try {
    return jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] })
  } catch {
    return null
  }
}

// Une ligne de log JSON par refus (même format que order-service)
function logRefusal(req, status, userId) {
  console.log(JSON.stringify({
    time: new Date().toISOString(),
    status,
    user: userId ?? null,
    action: `${req.method} ${req.url}`,
  }))
}

function sendError(res, status, code, message) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify({ error: { code, message } }))
}

// Renvoie l'utilisateur si un de ses rôles est autorisé, sinon répond 401/403 et renvoie null
export function requireRole(req, res, allowedRoles) {
  const user = getUser(req)
  if (!user) {
    logRefusal(req, 401)
    sendError(res, 401, 'UNAUTHENTICATED', 'Jeton manquant ou invalide.')
    return null
  }
  const roles = user.roles || []
  if (!roles.some((role) => allowedRoles.includes(role))) {
    logRefusal(req, 403, user.sub)
    sendError(res, 403, 'FORBIDDEN', 'Accès refusé.')
    return null
  }
  return user
}
