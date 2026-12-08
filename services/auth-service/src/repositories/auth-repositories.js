const pool = require('../config/db')


async function findByEmail(email) {
  const result = await pool.query('SELECT * FROM auth.users WHERE email = $1', [email])
  return result.rows[0]
}

async function getRoles(userId){
    const result = await pool.query('SELECT r.name FROM auth.user_roles ar JOIN auth.roles r ON ar.role_id = r.id WHERE ar.user_id = $1', [userId])
    return result.rows.map(row => row.name)
}

async function register(email, passwordHash) {
    const client = await pool.connect() 
    try {
        await client.query('BEGIN')
        const { rows } = await client.query(
            'INSERT INTO auth.users (email, password_hash) VALUES ($1, $2) RETURNING id, email',
            [email, passwordHash]
        )
       
        const roleResult = await client.query(
            `INSERT INTO auth.user_roles (user_id, role_id)
             SELECT $1, id FROM auth.roles WHERE name = 'customer'`,
            [rows[0].id]
        )
        if (roleResult.rowCount === 0) throw new Error('Role customer missing in auth.roles')
        await client.query('COMMIT')
        return rows[0]
    } catch (err) {
        await client.query('ROLLBACK')
        throw err
    } finally {
        client.release() 
    }
}



// REFRESH TOKEN MANAGEMENT

async function saveRefreshToken(userId, tokenHash, expiresAt) {
  await pool.query(
    'INSERT INTO auth.refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)',
    [userId, tokenHash, expiresAt])
}

// renvoie le user_id seulement si le jeton existe ET n'est pas expiré
async function findValidRefreshToken(tokenHash) {
  const result = await pool.query(
    'SELECT user_id FROM auth.refresh_tokens WHERE token_hash = $1 AND expires_at > now()',
    [tokenHash])
  return result.rows[0]
}

async function deleteRefreshToken(tokenHash) {
  await pool.query('DELETE FROM auth.refresh_tokens WHERE token_hash = $1', [tokenHash])
}

// On ajoute une fonction pour sauvegarder le secret TOTP pour un utilisateur donné
async function saveTotpSecret(userId, secret) {
  await pool.query(
    'UPDATE auth.users SET totp_secret = $1 WHERE id = $2',
    [secret, userId])
}
// On ajoute une fonction pour activer la 2FA pour un utilisateur donné
async function enableTotp(userId) {
  await pool.query(
    'UPDATE auth.users SET totp_enabled = TRUE WHERE id = $1',
    [userId])
}

// Le compte à partir de son id (le "sub" du jeton) : sert à la 2FA (lire totp_secret, totp_enabled)
async function findById(id) {
  const result = await pool.query('SELECT * FROM auth.users WHERE id = $1', [id])
  return result.rows[0]
}

module.exports = { findByEmail, findById, getRoles , register , saveRefreshToken, findValidRefreshToken, deleteRefreshToken, saveTotpSecret, enableTotp }