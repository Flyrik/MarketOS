// Type GraphQL "JSON" : accepte n'importe quel objet, pour les attributs
// qui changent d'une catégorie de produit à l'autre
import { GraphQLError, GraphQLScalarType, Kind } from 'graphql'

function parseJsonLiteral(node) {
  switch (node.kind) {
    case Kind.STRING:
    case Kind.BOOLEAN:
      return node.value
    case Kind.INT:
    case Kind.FLOAT:
      return Number(node.value)
    case Kind.NULL:
      return null
    case Kind.LIST:
      return node.values.map(parseJsonLiteral)
    case Kind.OBJECT:
      return Object.fromEntries(
        node.fields.map(({ name, value }) => [name.value, parseJsonLiteral(value)]),
      )
    default:
      throw new GraphQLError('Valeur JSON invalide.', {
        extensions: { code: 'BAD_USER_INPUT' },
      })
  }
}

export const jsonScalar = new GraphQLScalarType({
  name: 'JSON',
  description: 'Valeur JSON libre pour les attributs variables des produits.',
  serialize: (value) => value,
  parseValue: (value) => value,
  parseLiteral: parseJsonLiteral,
})
