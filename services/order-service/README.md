# Service Commandes (Orders)

Le service Commandes est propriétaire des fiches clients et des commandes. Il
utilise uniquement le schéma PostgreSQL `orders` avec le rôle `orders_svc`.

Il est joignable seulement à travers la gateway Kong
(`http://localhost:8000`). Son port 4002 n'est pas ouvert sur la machine : il
n'est accessible que sur le réseau Docker.

## Démarrer

Le fichier `.env` à la racine doit contenir `ORDERS_DB_PASSWORD` et
`JWT_SECRET`. `JWT_SECRET` doit avoir la même valeur que pour le service auth
et pour Kong.

```powershell
docker build -t marketchicken-orders ./services/order-service
docker compose up -d --no-build orders
```

Les tables, les données de test et les comptes de test sont créés par les
scripts de `database/postgres/`, uniquement sur un volume vide. Après une
modification du schéma, il faut recréer la base avec `docker compose down -v`,
ce qui efface les données locales.

## Organisation du code

```
src/
├── server.js                 routage + contrôle des rôles (requireRole)
├── security/require-role.js  lecture du JWT, 401 / 403, log des refus
├── controllers/              lit la requête HTTP, choisit le code de réponse
├── services/                 règles métier (ex. : l'email vient du jeton)
├── repositories/             requêtes SQL
└── config/db.js              pool de connexions PostgreSQL
```

## Sécurité : qui a le droit de faire quoi

Chaque requête passe par deux contrôles :

| Contrôle | Où | Code |
|---|---|---|
| Jeton présent, signature valide, non expiré | Kong (plugin `jwt`) | 401 |
| Le rôle a le droit sur cette route | `requireRole` dans `server.js` | 403 |
| La commande appartient au client connecté | repository (filtre SQL) | 404 |

Le service vérifie aussi lui-même la signature du jeton (`jwt.verify`). Ainsi,
un appel qui ne passe pas par Kong (appel entre services, port ouvert par
erreur) reste protégé.

Chaque refus 401 ou 403 est écrit dans les logs, sous forme d'une ligne JSON :

```json
{"time":"2026-11-29T13:16:58Z","status":403,"user":5,"action":"PUT /v1/orders/8"}
```

La matrice complète des droits est dans [docs/rbac.md](../../docs/rbac.md).

## Routes

| Méthode et route | Rôles autorisés | Usage |
|---|---|---|
| `GET /v1/orders` | admin, analyst, logistics, service_account, customer | Lister les commandes. Un customer ne reçoit que les siennes. |
| `GET /v1/orders/{id}` | admin, analyst, logistics, service_account, customer | Lire une commande. Un customer reçoit 404 si elle n'est pas à lui. |
| `POST /v1/orders` | admin, service_account, customer | Créer une commande. |
| `PUT /v1/orders/{id}` | admin, logistics, service_account | Changer le statut (`paid`, `shipped`, `cancelled`). |
| `POST /v1/customers/me` | customer | Créer sa fiche client (une seule par compte). |

### Le client et ses commandes

Un compte (`auth.users`, service auth) et une fiche client
(`orders.customers`, ce service) sont deux choses différentes. Elles sont
reliées par la colonne `orders.customers.user_id`, qui contient l'id du compte,
c'est-à-dire le `sub` du JWT :

```
jeton (sub = 5) → orders.customers (user_id = 5) → orders.orders (customer_id = …)
```

`user_id` n'est pas une clé étrangère : `auth.users` appartient au service auth
(une base par service). L'id est fiable parce qu'il vient toujours du jeton
signé, jamais du body.

### Créer sa fiche client

Le client envoie son nom et son email de contact. `user_id` est toujours lu
dans le jeton, jamais dans le body. L'email n'est pas dans le jeton : un JWT
est lisible par tous, on n'y met pas de données personnelles.

```powershell
Invoke-RestMethod -Method Post http://localhost:8000/v1/customers/me `
  -Headers @{ Authorization = "Bearer $token" } `
  -ContentType 'application/json' `
  -Body (@{ name = 'Toto'; email = 'toto@mail.fr' } | ConvertTo-Json)
```

| Cas | Réponse |
|---|---|
| Fiche créée | `201` + la fiche |
| `name` ou `email` absent | `400 Le nom et l'email sont requis` |
| Le compte a déjà une fiche | `409 Profil déjà existant` |
| L'email est déjà pris par une autre fiche | `409 Email déjà utilisé` |

## Codes de réponse

| Code | Signification |
|---|---|
| 200 / 201 | Succès / ressource créée |
| 400 | Requête invalide (champ manquant) |
| 401 | Jeton absent, invalide ou expiré |
| 403 | Le rôle n'a pas le droit sur cette route |
| 404 | Route ou commande introuvable (ou commande d'un autre client) |
| 409 | Conflit avec l'état actuel (fiche déjà existante) |
| 500 | Erreur interne |

## Tester

Comptes de test créés par `database/postgres/04-users.sh`. Ils partagent le
mot de passe `TEST_USERS_PASSWORD` défini dans `.env` :

| Compte | Rôle |
|---|---|
| `admin@marketchicken.com` | admin |
| `catalogue@marketchicken.com` | catalog_manager |
| `analyste@marketchicken.com` | analyst |
| `logistique@marketchicken.com` | logistics |
| `client@marketchicken.com` | customer (a une fiche client et 2 commandes) |

```powershell
$token = (Invoke-RestMethod -Method Post http://localhost:8000/v1/auth/login `
  -ContentType 'application/json' `
  -Body (@{ email = 'client@marketchicken.com'; password = $env:TEST_USERS_PASSWORD } | ConvertTo-Json)).token

Invoke-RestMethod http://localhost:8000/v1/orders -Headers @{ Authorization = "Bearer $token" }
```

Résultats attendus : `client@` voit ses 2 commandes, `admin@` les voit toutes,
`client@` reçoit 404 sur `GET /v1/orders/1` (commande d'un autre client), et
`catalogue@` reçoit 403 sur `GET /v1/orders`.

## Reste à faire

- `POST /v1/orders` : pour un customer, prendre la fiche client déduite du
  jeton au lieu du `customer_id` du body (409 si pas de fiche), et forcer
  `status = pending`.
- Calculer `total_cents` côté serveur avec les prix du catalogue, au lieu de
  le lire dans le body.
- Saga de commande : réservation du stock (service inventory), paiement,
  compensation en cas d'échec.
- Contrat OpenAPI (`openapi.yaml`) et tests automatisés.
