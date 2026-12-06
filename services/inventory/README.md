# Service Stock (Inventory)

Le service Stock est propriétaire des entrepôts, des quantités et des
réservations. Il utilise uniquement le schéma PostgreSQL `inventory` avec le
rôle `inventory_svc`. Un `productId` est une référence vers Catalogue, pas une
clé étrangère inter-service.

## Démarrer

Depuis la racine du dépôt, vérifiez que `.env` contient
`INVENTORY_DB_PASSWORD` avec la même valeur que celle utilisée lors de
l'initialisation PostgreSQL.

Sur un nouveau volume, Compose exécute les scripts SQL d'initialisation dans
l'ordre avant de démarrer le service :

```powershell
docker compose up --build -d inventory
docker compose ps
```

Sur un volume PostgreSQL déjà initialisé, appliquez la migration avant de
démarrer Inventory :

```powershell
docker compose exec -T postgres psql -U market -d market -v ON_ERROR_STOP=1 -f /docker-entrypoint-initdb.d/05-inventory-reservations.sql
docker compose up --build -d inventory
```

La migration suppose que le rôle `inventory_svc` existe déjà. Si les rôles
applicatifs n'ont jamais été créés sur cette base existante, exécutez le script
`02-roles.sh` une seule fois avant la migration, avec les secrets présents dans
`.env`.

Les entrepôts et le stock sont accessibles via Kong sur `http://localhost:8000`.
Les réservations ne passent pas par Kong : seul le service Commandes les appelle,
sur le réseau Docker (`http://inventory:4001`). L'endpoint de santé `GET /healthz`
sert au healthcheck Docker. Le contrat versionné est dans [openapi.yaml](./openapi.yaml).

Ne supprimez pas le volume PostgreSQL pour appliquer la migration : cela
effacerait les données locales.

La migration ajoute deux entrepôts de démonstration et le stock des produits
1 à 10 si ces données ne sont pas déjà présentes.

## Routes et droits d'accès

Toutes les routes `/v1` demandent un JWT (`Authorization: Bearer <jeton>`).
Sans jeton valide le service répond **401**, avec un rôle non autorisé **403**.
Chaque refus est écrit dans les logs. Matrice complète : [docs/rbac.md](../../docs/rbac.md).

| Méthode et route | Usage | Rôles |
|---|---|---|
| `GET /v1/warehouses` | Lister les entrepôts | admin, analyst, logistics |
| `POST /v1/warehouses` | Créer un entrepôt (`name`, `capacityUnits`) | admin, logistics |
| `GET /v1/stock?productId=1&warehouseId=1` | Lire le stock, filtrable par produit et/ou entrepôt | admin, catalog_manager, analyst, logistics, service_account |
| `PUT /v1/stock` | Définir la quantité disponible (`productId`, `warehouseId`, `quantity`) | admin, logistics, service_account |
| `POST /v1/reservations` | Réserver plusieurs lignes atomiquement | admin, service_account |
| `GET /v1/reservations/{id}` | Lire une réservation | admin, service_account |
| `POST /v1/reservations/{id}/release` | Libérer une réservation et rendre le stock (Saga) | admin, service_account |
| `POST /v1/reservations/{id}/confirm` | Confirmer une réservation après paiement réussi | admin, service_account |

### Créer une réservation

Chaque réservation requiert un en-tête `Idempotency-Key`. Renvoyer exactement
la même demande avec la même clé retourne la réservation existante sans
décrémenter le stock une seconde fois. Réutiliser la clé pour un contenu
différent renvoie `409 IDEMPOTENCY_KEY_REUSED`.

```powershell
$body = @{
  orderId = 42
  items = @(
    @{ productId = 1; warehouseId = 1; quantity = 2 }
  )
} | ConvertTo-Json

# Depuis le réseau Docker (service Commandes), avec un jeton court service_account
Invoke-RestMethod `
  -Uri http://inventory:4001/v1/reservations `
  -Method Post `
  -Headers @{ 'Idempotency-Key' = 'order-42-reservation-1'; 'Authorization' = "Bearer $token" } `
  -ContentType 'application/json' `
  -Body $body
```

Une quantité absente ou insuffisante renvoie `409 INSUFFICIENT_STOCK`. La
réservation et les décréments sont dans une transaction PostgreSQL : si une
ligne échoue, aucune ligne ne reste réservée. Les quantités doivent être
positives et une seule ligne par couple produit/entrepôt est acceptée.

## Organisation du code

Même découpage que `services/order-service` :

```
src/
  server.js                            routes, et vérification du rôle avant chaque route
  controllers/inventory-controller.js  lit la requête, vérifie les champs, répond
  services/inventory-service.js        logique métier : transactions, idempotence, Saga
  repositories/inventory-repository.js requêtes SQL (schéma inventory)
  security/require-role.js             lecture du JWT, 401 / 403, log des refus
  dto/validation.js                    règles de validation des entrées
  exceptions/http-error.js             erreur avec code HTTP
  config/db.js                         connexion PostgreSQL
```

## Tests

Les tests automatisés couvrent le contrat HTTP, la validation des entrées,
l'idempotency-key, les erreurs et la matrice des droits (chaque route × chaque
rôle, plus les jetons absents, truqués ou expirés). Après le démarrage du service, lancez depuis
la racine :

```sh
docker compose exec inventory npm test
```
