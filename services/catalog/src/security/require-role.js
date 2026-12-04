// Même principe que services/order-service/src/security/require-role.js,
// adapté à GraphQL : au lieu d'écrire la réponse, on lance une erreur GraphQL
// et Yoga la renvoie avec le bon code HTTP (401 ou 403).
import { GraphQLError } from 'graphql'
import jwt from 'jsonwebtoken'

// Lit "Authorization: Bearer <jeton>" et renvoie son contenu { sub, roles, exp }.
// Jeton absent, truqué ou expiré → null.
export function getUser(authorizationHeader) {
  if (!authorizationHeader || !authorizationHeader.startsWith('Bearer ')) return null
  const token = authorizationHeader.slice('Bearer '.length)
  try {
    return jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] })
  } catch {
    return null
  }
}

// Une ligne de log JSON par refus (même format que order-service)
function logRefusal(status, userId, action) {
  console.log(JSON.stringify({
    time: new Date().toISOString(),
    status,
    user: userId ?? null,
    action,
  }))
}

// Renvoie l'utilisateur si un de ses rôles est autorisé, sinon lance une erreur 401/403
export function requireRole(user, allowedRoles, action) {
  if (!user) {
    logRefusal(401, null, action)
    throw new GraphQLError('Jeton manquant ou invalide', {
      extensions: { code: 'UNAUTHENTICATED', http: { status: 401 } },
    })
  }
  const roles = user.roles || []
  if (!roles.some((role) => allowedRoles.includes(role))) {
    logRefusal(403, user.sub, action)
    throw new GraphQLError('Accès refusé', {
      extensions: { code: 'FORBIDDEN', http: { status: 403 } },
    })
  }
  return user
}
