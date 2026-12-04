// Crée la connexion à PostgreSQL (même rôle que config/db.js dans order-service)
import pg from 'pg'

export function createPool() {
  return new pg.Pool({
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT ?? 5432),
    database: process.env.DB_NAME ?? 'market',
    user: process.env.DB_USER ?? 'inventory_svc', // rôle SQL limité au schéma inventory
    password: process.env.DB_PASSWORD,
    connectionTimeoutMillis: 5000,
  })
}
