// Crée la connexion à MongoDB (même rôle que config/db.js dans order-service)
import { MongoClient } from 'mongodb'

export async function connect() {
  const databaseName = process.env.MONGO_DATABASE ?? 'market_catalog'
  // Le compte catalog_svc n'a des droits que sur sa base : on s'authentifie sur elle (authSource)
  const uri = new URL(
    `mongodb://${encodeURIComponent(process.env.MONGO_USERNAME)}:${encodeURIComponent(process.env.MONGO_PASSWORD)}@${process.env.MONGO_HOST ?? 'localhost'}:${process.env.MONGO_PORT ?? '27017'}/${databaseName}?authSource=${databaseName}`,
  )

  const client = new MongoClient(uri.toString(), { serverSelectionTimeoutMS: 5000 })
  await client.connect()

  const database = client.db(databaseName)
  return {
    client,
    database,
    catalog: database.collection('catalog'),
    sequences: database.collection('sequences'), // compteur qui attribue les product_id
  }
}
