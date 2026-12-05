// Les resolvers jouent le rôle des controllers de order-service :
// vérifier le rôle, vérifier les champs, appeler le service, formater la réponse.
import { GraphQLError } from 'graphql'
import { MongoServerError } from 'mongodb'
import { requireRole } from '../security/require-role.js'
import { jsonScalar } from './json-scalar.js'

// Qui peut créer / modifier / archiver un produit (docs/rbac.md). La lecture est publique.
const WRITE_ROLES = ['admin', 'catalog_manager']

function badInput(message) {
  return new GraphQLError(message, { extensions: { code: 'BAD_USER_INPUT' } })
}

function isJsonObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function checkPrice(priceCents) {
  if (!Number.isSafeInteger(priceCents) || priceCents < 0) {
    throw badInput('Le prix doit être un nombre entier positif en centimes.')
  }
}

// Vérifier les champs avant d'aller en base
function validateCreateInput(input) {
  if (!input.name.trim() || !input.category.trim()) {
    throw badInput('Le nom et la catégorie ne peuvent pas être vides.')
  }
  checkPrice(input.priceCents)
  if (!isJsonObject(input.attributes)) {
    throw badInput('Les attributs du produit doivent être un objet JSON.')
  }
}

function validateUpdateInput(input) {
  const fields = Object.keys(input)
  if (fields.length === 0) throw badInput('Fournissez au moins un champ à modifier.')
  if (fields.some((field) => input[field] === null)) {
    throw badInput('Les champs fournis ne peuvent pas être nuls.')
  }
  if (input.priceCents !== undefined) checkPrice(input.priceCents)
  if (input.attributes !== undefined && !isJsonObject(input.attributes)) {
    throw badInput('Les attributs du produit doivent être un objet JSON.')
  }
  if (input.name?.trim() === '' || input.category?.trim() === '') {
    throw badInput('Le nom et la catégorie ne peuvent pas être vides.')
  }
}

// Document Mongo (snake_case) → réponse de l'API (camelCase)
function toProduct(document) {
  if (!document) return null
  return {
    productId: document.product_id,
    name: document.name,
    category: document.category,
    priceCents: document.price_cents,
    status: document.status,
    tags: document.tags ?? [],
    description: document.description ?? null,
    attributes: document.attributes ?? {},
    indexedAt: document.indexed_at?.toISOString() ?? null,
  }
}

export function createResolvers(service) {
  return {
    JSON: jsonScalar,

    Query: {
      products: async (_, filters) => (await service.listProducts(filters)).map(toProduct),
      product: async (_, { productId }) => toProduct(await service.getProduct(productId)),
    },

    // context.user = contenu du JWT (ou null), lu une fois par requête dans server.js
    Mutation: {
      createProduct: async (_, { input }, { user }) => {
        requireRole(user, WRITE_ROLES, 'mutation createProduct')
        validateCreateInput(input)
        try {
          return toProduct(await service.createProduct(input))
        } catch (error) {
          // 11000 = violation de l'index unique sur product_id
          if (error instanceof MongoServerError && error.code === 11000) {
            throw new GraphQLError('Un produit avec cet identifiant existe déjà.', {
              extensions: { code: 'CONFLICT' },
            })
          }
          throw error
        }
      },

      updateProduct: async (_, { productId, input }, { user }) => {
        requireRole(user, WRITE_ROLES, 'mutation updateProduct')
        validateUpdateInput(input)
        return toProduct(await service.updateProduct(productId, input))
      },

      archiveProduct: async (_, { productId }, { user }) => {
        requireRole(user, WRITE_ROLES, 'mutation archiveProduct')
        return toProduct(await service.archiveProduct(productId))
      },

      // Un produit déjà commandé ne doit pas disparaître : pour l'instant on archive.
      // Une vraie suppression demandera de vérifier auprès du service orders.
      deleteProduct: async (_, { productId }, { user }) => {
        requireRole(user, WRITE_ROLES, 'mutation deleteProduct')
        return toProduct(await service.archiveProduct(productId))
      },
    },
  }
}
