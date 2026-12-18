# Service Catalogue

API GraphQL du catalogue produit. Ce service est le seul à accéder à MongoDB
pour lire ou modifier les produits.

## Lancement avec Docker Compose

À la racine du dépôt, créez un fichier `.env` à partir de `.env.example` et
remplacez les valeurs par des secrets locaux. `CATALOG_MONGO_PASSWORD` doit
contenir au moins 32 caractères hexadécimaux (`0-9`, `a-f`).

```powershell
docker compose up --build -d
docker compose ps
```

L'API GraphQL est disponible via Kong sur `http://localhost:8000/graphql`. Le
port du service (4000) n'est pas ouvert sur la machine : le contrôle de santé
`/healthz` n'est joignable que depuis le réseau Docker.

Le contrat de l'API est [src/schema.graphql](src/schema.graphql).

## Droits d'accès

| Opération | Qui |
|---|---|
| `query products`, `query product` | tout le monde, même sans jeton |
| `mutation createProduct`, `updateProduct`, `archiveProduct`, `deleteProduct` | `admin`, `catalog_manager` |

Kong ne vérifie pas le jeton sur `/graphql`, puisque la lecture est publique.
C'est donc le service qui vérifie le jeton des mutations : sans jeton valide il
répond **401** (`UNAUTHENTICATED`), avec un autre rôle **403** (`FORBIDDEN`).
Chaque refus est écrit dans les logs. Matrice complète : [docs/rbac.md](../../docs/rbac.md).

```powershell
curl.exe -X POST http://localhost:8000/graphql `
  -H "Content-Type: application/json" `
  -H "Authorization: Bearer <jeton>" `
  -d '{\"query\":\"mutation { archiveProduct(productId: 1) { productId status } }\"}'
```

## Organisation du code

Même découpage que `services/order-service` :

```
src/
  server.js                       serveur HTTP : /healthz et /graphql, lit le jeton
  schema.graphql                  le contrat GraphQL
  resolvers/product-resolvers.js  vérifie le rôle et les champs, formate la réponse
  services/product-service.js     logique métier (création, modification, archivage)
  repositories/product-repository.js  requêtes MongoDB
  security/require-role.js        lecture du JWT, 401 / 403, log des refus
  config/db.js                    connexion MongoDB
```

## Tests automatisés

Les tests unitaires vérifient le schéma GraphQL, les filtres, les mutations et
les validations avec une collection Mongo simulée. Depuis la racine du dépôt,
lancez-les dans leur conteneur dédié :

```powershell
docker compose run --rm catalog-test
```

Les tests n'effacent ni ne modifient les données MongoDB.

## Exemple de lecture

```graphql
query {
  products(search: "ryzen") {
    productId
    name
    category
    priceCents
    attributes
  }
}
```

## Exemple de création

```graphql
mutation {
  createProduct(input: {
    name: "SSD NVMe 2 To"
    category: "ssd"
    priceCents: 17900
    tags: ["nvme", "stockage"]
    attributes: { capacity_gb: 2000, interface: "NVMe PCIe 4.0" }
  }) {
    productId
    name
  }
}
```

## Modifier et retirer un produit

```graphql
mutation {
  updateProduct(productId: 1, input: { priceCents: 949 }) {
    productId
    priceCents
    indexedAt
  }
}
```

```graphql
mutation {
  archiveProduct(productId: 1) {
    productId
    status
  }
}
```

`deleteProduct(productId: Int!)` retire également le produit du catalogue actif
en le passant à `inactive` : la suppression est logique, sans effacer le
document. Cette politique protège l'historique des commandes, car le Catalogue
ne lit pas la base du service Commandes et ne peut pas savoir si un produit a
déjà été commandé. `archiveProduct` est l'opération explicite recommandée pour
cet usage.

Les identifiants sont attribués par le service. Les produits d'exemple reçoivent
une date `indexedAt` lors de l'initialisation MongoDB.
