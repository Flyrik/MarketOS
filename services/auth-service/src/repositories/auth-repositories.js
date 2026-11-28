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
    
module.exports = { findByEmail, getRoles , register }