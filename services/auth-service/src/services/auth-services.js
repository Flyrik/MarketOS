const repo = require('../repositories/auth-repositories')
const jwt = require('jsonwebtoken')
const bcrypt = require('bcryptjs')  

const crypto = require('crypto')  
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex')




async function login(email, password) {
  const user = await repo.findByEmail(email)
  // Il recup le sel dans le hach du mdp. Et ensuite il refait sel + password -> hach et compare avec le hash stocké dans la base de données. Si c'est le même, alors le mot de passe est correct.
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    throw new Error('Invalid credentials')
  }
  const roles = await repo.getRoles(user.id)
  // 2 jetons : le JWT (15 min, pour chaque requête) + le refresh token (7 j, pour renouveler le JWT)
  return { token: signAccessToken(user.id, roles), refreshToken: await createRefreshToken(user.id) }
}

async function register(email, password) {
  const hash = await bcrypt.hash(password, 10)  // On hash le mot de passe avant de le stocker dans la base de données
  return repo.register(email, hash) 
}


// REFRESH TOKEN MANAGEMENT


// Pas d'email ni de donnée perso dans le jeton : il est signé mais lisible par tous (exigence du Word)
function signAccessToken(userId, roles) {
  return jwt.sign({ sub: userId, roles, iss: 'market-auth' }, process.env.JWT_SECRET, { expiresIn: '15m' })
}

async function createRefreshToken(userId) {
  const refreshToken = crypto.randomBytes(32).toString('hex')          // 64 caractères aléatoires
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)     // dans 7 jours
  await repo.saveRefreshToken(userId, hashToken(refreshToken), expiresAt)
  return refreshToken
}

// Échange un refresh token valide contre un nouveau JWT + un nouveau refresh token
async function refresh(refreshToken) {
  const tokenHash = hashToken(refreshToken)
  const row = await repo.findValidRefreshToken(tokenHash)
  if (!row) throw new Error('Invalid refresh token') // inconnu, déjà utilisé ou expiré
  await repo.deleteRefreshToken(tokenHash)           // rotation : l'ancien ne marchera plus jamais
  const roles = await repo.getRoles(row.user_id)     // relus en base : un rôle retiré s'applique tout de suite
  return { token: signAccessToken(row.user_id, roles), refreshToken: await createRefreshToken(row.user_id) }
}

// Déconnexion : le refresh token est supprimé, il ne pourra plus renouveler le JWT
async function logout(refreshToken) {
  await repo.deleteRefreshToken(hashToken(refreshToken))
}

module.exports = { login, register, refresh, logout }