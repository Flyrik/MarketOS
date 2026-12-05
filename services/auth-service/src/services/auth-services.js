const repo = require('../repositories/auth-repositories')
const jwt = require('jsonwebtoken')
const bcrypt = require('bcryptjs')  
const { generateSecret, generateURI, verify } = require('otplib')
const QRCode = require('qrcode')


const crypto = require('crypto')  
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex')




async function login(email, password) {
  const user = await repo.findByEmail(email)
  // Il recup le sel dans le hach du mdp. Et ensuite il refait sel + password -> hach et compare avec le hash stocké dans la base de données. Si c'est le même, alors le mot de passe est correct.
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    throw new Error('Invalid credentials')
  }
  // 2FA active : le mot de passe est bon, mais pas encore de vrais jetons.
  // mfaToken = "mot de passe OK, il manque le code" : 5 min, autre iss (Kong le refuse), pas de rôles
  if (user.totp_enabled) {
    const mfaToken = jwt.sign({ sub: user.id, iss: 'market-auth-mfa' }, process.env.JWT_SECRET, { expiresIn: '5m' })
    return { mfaRequired: true, mfaToken }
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

// DOUBLE AUTHENTIFICATION (2FA, TOTP)

// Étape 1 de l'activation : crée le secret et renvoie le QR code à scanner.
// La 2FA n'est PAS encore active : elle le sera quand l'utilisateur prouvera qu'il a scanné (enable2fa).
async function setup2fa(userId) {
  const user = await repo.findById(userId)
  if (!user) throw new Error('User not found')
  // Remplacer le secret d'une 2FA active bloquerait l'utilisateur : son téléphone garde l'ancien
  if (user.totp_enabled) throw new Error('2FA already enabled')

  const secret = generateSecret()
  await repo.saveTotpSecret(userId, secret)

  // otpauth://totp/Market:email?secret=...&issuer=Market → ce que le QR code contient
  const uri = generateURI({ issuer: 'Market', label: user.email, secret })
  const qrCode = await QRCode.toDataURL(uri) // image PNG prête pour <img src="...">

  return { qrCode, secret }
}

// Étape 2 de l'activation : l'utilisateur tape le code de son appli.
// Code bon = il a bien scanné le QR code → on active la 2FA (sinon il se bloquerait dehors).
async function enable2fa(userId, code) {
  const user = await repo.findById(userId)
  if (!user) throw new Error('User not found')
  if (user.totp_enabled) throw new Error('2FA already enabled')
  if (!user.totp_secret) throw new Error('2FA not set up') // il faut passer par setup2fa d'abord

  // await obligatoire : sans lui, on n'attend pas le résultat et un mauvais code activerait quand même la 2FA
  await checkCode(user.totp_secret, code) // lance une exception si le code est invalide (fonction en dessous)

  await repo.enableTotp(userId)
}

// 2e étape du login quand la 2FA est active : mfaToken (mot de passe déjà vérifié) + code de l'appli → vrais jetons
async function verify2fa(mfaToken, code) {
  let payload
  try {
    // issuer : n'accepte QUE un mfaToken (pas un vrai JWT d'accès), et refuse s'il a expiré (5 min)
    payload = jwt.verify(mfaToken, process.env.JWT_SECRET, { algorithms: ['HS256'], issuer: 'market-auth-mfa' })
  } catch {
    throw new Error('Invalid 2FA code')
  }
  const user = await repo.findById(payload.sub)
  if (!user || !user.totp_enabled) throw new Error('Invalid 2FA code')

  await checkCode(user.totp_secret, code) // lance une exception si le code est invalide (fonction en dessous)

  // Comme un login normal : les vrais jetons
  const roles = await repo.getRoles(user.id)
  return { token: signAccessToken(user.id, roles), refreshToken: await createRefreshToken(user.id) }
}

// Vérifie un code 2FA (utilisée par enable2fa et verify2fa). Ne renvoie rien si le code est bon,
async function checkCode(secret, code) {
  // Format d'abord : verify plante (au lieu de répondre "faux") si le code n'a pas exactement 6 chiffres
  if (!/^\d{6}$/.test(String(code))) throw new Error('Invalid 2FA code')
  // otplib refait le calcul secret + heure actuelle et compare avec le code tapé.
  // v13 : verify est asynchrone et renvoie un objet { valid } (tester l'objet lui-même serait toujours vrai)
  const { valid } = await verify({ secret, token: String(code) })
  if (!valid) throw new Error('Invalid 2FA code')
}

module.exports = { login, register, refresh, logout, setup2fa, enable2fa, verify2fa }