import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { createSchema, createYoga } from 'graphql-yoga'
import { connect } from './config/db.js'
import { createProductRepository } from './repositories/product-repository.js'
import { createResolvers } from './resolvers/product-resolvers.js'
import * as httpMetrics from './http-metrics.js'
import { getUser } from './security/require-role.js'
import { createProductService } from './services/product-service.js'

const port = Number(process.env.PORT ?? 4000)

// Le contrat GraphQL (schema.graphql) est écrit à part, avant le code
export const typeDefs = readFileSync(new URL('./schema.graphql', import.meta.url), 'utf8')

// Assemble les couches : repository (MongoDB) → service (métier) → resolvers (GraphQL)
export function createApp({ catalog, sequences }) {
  const repository = createProductRepository({ catalog, sequences })
  const service = createProductService(repository)

  return createYoga({
    schema: createSchema({ typeDefs, resolvers: createResolvers(service) }),
    graphqlEndpoint: '/graphql',
    // Kong ne vérifie pas le jeton sur /graphql (la lecture est publique) :
    // on le lit ici à chaque requête, et les mutations vérifient le rôle.
    context: ({ request }) => ({ user: getUser(request.headers.get('authorization')) }),
  })
}

async function start() {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET manquant : impossible de vérifier les jetons')
  }

  const { client, database, catalog, sequences } = await connect()
  const yoga = createApp({ catalog, sequences })

  const server = createServer(async (request, response) => {
    httpMetrics.observe(request, response)

    // GET /metrics → métriques HTTP pour Prometheus (réseau Docker seulement : Kong ne route que /graphql)
    if (request.method === 'GET' && request.url === '/metrics') {
      return httpMetrics.send(response)
    }

    if (request.method === 'GET' && request.url === '/healthz') {
      try {
        await database.command({ ping: 1 })
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ status: 'ok' }))
      } catch {
        response.writeHead(503, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ status: 'unavailable' }))
      }
      return
    }

    yoga(request, response)
  })

  server.listen(port, '0.0.0.0', () => {
    console.log(`Catalog GraphQL API listening on port ${port}`)
  })

  const shutdown = async () => {
    server.close()
    await client.close()
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}

// Démarre seulement si on lance ce fichier (pas quand les tests l'importent)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start().catch((error) => {
    console.error('Failed to start Catalog service:', error)
    process.exitCode = 1
  })
}
