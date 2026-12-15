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
├── clients/                  appels aux autres services (catalog, auth, inventory, payment)
├── metrics.js                compteurs Prometheus de la Saga et des disjoncteurs (GET /metrics)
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
| `POST /v1/orders` | admin, service_account, customer | Créer une commande : Saga réserver → payer (voir plus bas). Un customer commande pour sa propre fiche (409 s'il n'en a pas). |
| `PUT /v1/orders/{id}` | admin, logistics, service_account | Changer le statut (`paid`, `shipped`, `cancelled`). |
| `POST /v1/customers/me` | customer | Créer sa fiche client (une seule par compte). |
| `GET /v1/forecast/stockouts` | admin, catalog_manager, analyst, logistics | Prévision des ruptures de stock (bonus, voir plus bas). |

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
| 409 | Conflit avec l'état actuel (fiche déjà existante, stock insuffisant) |
| 500 | Erreur interne |
| 503 | Un service appelé (catalogue, stock, paiement, auth) ne répond pas |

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

### Tests de la Saga de bout en bout

**Sans Docker (CI)** : [test/saga.test.js](test/saga.test.js) lance de faux catalog, inventory et
payment en vrai HTTP ; orders les appelle avec son vrai code réseau (retry, disjoncteur,
Idempotency-Key). Seules sa base et la connexion à auth sont simulées. 7 scénarios : paiement
accepté, paiement refusé (compensation), stock insuffisant, stock parti entre la lecture et la
réservation, réponse de réservation perdue (le retry ne retire pas le stock deux fois), payment
injoignable (annulée, stock rendu), payment en erreur 500 (laissée en `pending`, stock gardé).

```bash
npm test
```

**Sur la vraie plateforme** (Kong → orders → catalog, inventory, payment, Postgres), à la racine :

```bash
node scripts/saga-e2e.mjs           # A payée, B refusée + stock rendu, C 409 sans rien créer
node scripts/saga-e2e.mjs --panne   # + D : payment arrêté → 503, stock rendu, annulée ; puis relancé → payée
```

Chaque vérification affiche `OK` ou `ÉCHEC` ; code de sortie 1 si une vérification échoue.

## Saga de commande

Une commande touche 3 services. `orders` les orchestre avec son compte
technique `svc-orders` (rôle `service_account`, `clients/auth-client.js`),
directement sur le réseau Docker, sans Kong :

```
1. prix lus dans le catalogue, total calculé par le serveur
2. un entrepôt par produit (inventory) ── pas assez ? → 409, rien n'est créé
3. commande + lignes en pending (une transaction)
4. réserver le stock (inventory) ─────── échec ? → cancelled
5. payer (payment)
     ├─ accepté → confirmer la réservation       → paid
     ├─ refusé  → RENDRE LE STOCK (compensation) → payment_failed
     └─ pas de réponse → stock gardé, pending, 503 (le client a peut-être payé)
```

Les clés d'idempotence dépendent de la commande (`order-<id>-reserve`,
`order-<id>-pay`) : si `orders` réessaie, le stock n'est pas retiré deux fois
et le client n'est pas débité deux fois. Le statut est toujours décidé par la
Saga, jamais par l'appelant. Chaque étape écrit une ligne JSON dans les logs :

```json
{"saga":"order","orderId":48,"step":"created","totalCents":52900}
{"saga":"order","orderId":48,"step":"reserved","reservationId":"20e96f1d-…"}
{"saga":"order","orderId":48,"step":"payment_failed"}
```

### Démo (PowerShell, à la racine du projet)

Le client commande ; le compte `logistique@` sert à lire le stock (un client
n'y a pas accès : 403).

```powershell
$pw  = (Select-String '^TEST_USERS_PASSWORD=' .env).Line.Split('=', 2)[1]
$K   = 'http://localhost:8000'
function Get-Token($email) {
  (Invoke-RestMethod -Method Post "$K/v1/auth/login" -ContentType 'application/json' `
    -Body (@{ email = $email; password = $pw } | ConvertTo-Json)).token
}
$client = @{ Authorization = "Bearer $(Get-Token 'client@marketchicken.com')" }
$logi   = @{ Authorization = "Bearer $(Get-Token 'logistique@marketchicken.com')" }
function Get-Stock($id) { (Invoke-RestMethod "$K/v1/stock?productId=$id" -Headers $logi).data[0].availableQuantity }
function New-Order($id, $qty) {
  Invoke-RestMethod -Method Post "$K/v1/orders" -Headers $client -ContentType 'application/json' `
    -Body (@{ items = @(@{ productId = $id; quantity = $qty }) } | ConvertTo-Json -Depth 3)
}

# A. 99 € : paiement accepté, le stock baisse de 1
Get-Stock 8; (New-Order 8 1).data | Select-Object id, status, total_cents; Get-Stock 8

# B. 529 € (plafond 200 €) : paiement refusé, le stock est RENDU (même valeur avant / après)
Get-Stock 4; (New-Order 4 1).data | Select-Object id, status, total_cents; Get-Stock 4

# C. plus que le stock : 409, rien n'est créé
New-Order 4 20

# Les étapes de la Saga
docker compose logs orders --since 5m | Select-String '"saga"'
```

| Cas | Réponse | Stock |
|---|---|---|
| A. 99 € | `201`, `paid` | baisse de 1 |
| B. 529 € | `201`, `payment_failed` | inchangé (réservé puis rendu) |
| C. 20 × un produit en stock 15 | `409 Stock insuffisant pour le produit 4` | inchangé |

## Résilience : timeout, retry, circuit breaker

Tous les appels vers inventory et payment passent par
[`src/clients/service-call.js`](src/clients/service-call.js) :

| Mécanisme | Réglage | Pourquoi |
|---|---|---|
| Timeout | 3 s par appel | on n'attend pas sans fin un service lent |
| Retry | 3 essais, attente 200 ms puis 400 ms | une panne courte ne fait pas échouer la commande ; sans danger grâce aux `Idempotency-Key` |
| Circuit breaker | s'ouvre après 5 appels ratés, 30 s ouvert, puis 1 appel test | un service mort ne fait plus attendre personne (réponse 503 en quelques ms) et peut redémarrer tranquille |
| Bulkhead | un disjoncteur par service | la panne de payment ne coupe pas inventory, et la lecture des commandes continue |

Un 400 ou un 409 est une vraie réponse : il n'est jamais réessayé et ne compte
pas comme une panne.

Quand le paiement échoue, la Saga distingue deux cas :

- **la demande n'est jamais partie** (circuit ouvert, adresse introuvable,
  connexion refusée) : le client n'a pas payé, le stock est rendu et la
  commande passe en `cancelled` ;
- **la demande est peut-être arrivée** (délai dépassé, erreur 5xx) : le client a
  peut-être été débité, le stock reste réservé et la commande reste en
  `pending` (à vérifier à la main).

### Démo : le circuit qui s'ouvre

Avec les fonctions de la démo Saga ci-dessus :

```powershell
docker compose stop payment
1..7 | ForEach-Object {
  $t = Measure-Command { try { New-Order 8 1 } catch { } }
  "commande $_ : $([int]$t.TotalMilliseconds) ms"
}
Get-Stock 8      # inchangé : chaque commande ratée a rendu son stock
docker compose logs orders --since 5m | Select-String '"circuit"'

docker compose start payment
Start-Sleep 31   # le circuit reste ouvert 30 s
(New-Order 8 1).data.status   # paid
docker compose logs orders --since 1m | Select-String '"circuit"'
```

Résultat obtenu : les 5 premières commandes répondent `503` en 5 à 9 s (3
essais chacune), puis le circuit s'ouvre et les suivantes répondent `503` en
**~20 ms**. Après le redémarrage de payment et 30 s d'attente : `half_open`,
puis `closed`, et la commande est `paid`.

```json
{"circuit":"payment","state":"open","failures":5}
{"circuit":"payment","state":"half_open","failures":5}
{"circuit":"payment","state":"closed","failures":0}
```

Tests automatiques (sans Docker) : `npm test` dans `services/order-service`.

## Prévision des ruptures de stock (bonus)

`GET /v1/forecast/stockouts` dit, pour chaque produit, dans combien de jours il sera en rupture au
rythme des ventes actuel. Affiché dans l'onglet **Logistique** du front (carte « Prévision des ruptures »).

1. **Rythme de vente** : unités des commandes encaissées (`paid`, `preparing`, `shipped`, `delivered`)
   par jour, calculé sur 28 jours et sur 7 jours. On garde **le plus rapide** des deux : si les ventes
   accélèrent, la rupture arrive plus tôt, et mieux vaut prévenir trop tôt que trop tard.
2. **Site récent** : s'il encaisse depuis moins de 28 jours, on divise par son vrai historique (au
   moins 1 jour), pas par 28.
3. **Jours avant rupture** = stock disponible de tous les entrepôts (lu dans inventory avec le compte
   de service, comme la Saga) / rythme. Date estimée, et **quantité à commander** pour tenir 30 jours.
4. **Niveau** : `out_of_stock` (déjà à 0), `critical` (moins de 7 jours), `warning` (moins de 14),
   `ok`, `no_sales` (aucune vente récente : pas de prévision). Les ruptures les plus proches d'abord.

```json
{"productId":7,"available":33,"unitsSold":3,"dailyRate":3,"daysLeft":11,"stockoutDate":"2026-12-26","suggestedReorder":57,"level":"warning"}
```

Limites (choix assumés pour un bonus) : pas de saisonnalité ni de jours fériés, une moyenne et pas un
modèle appris ; les commandes `pending` (paiement sans réponse) ne comptent pas. Si inventory ne répond
pas : 503. Calcul testé sans base ni réseau dans `test/forecast.test.js`.

## Métriques (Prometheus / Grafana)

`GET /metrics` (réseau Docker seulement, Kong ne route pas ce chemin) publie au format Prometheus :

| Métrique | Sens |
|---|---|
| `orders_saga_steps_total{step}` | une étape de la Saga : `created`, `reserved`, `paid`, `payment_failed`, `cancelled`, `payment_unknown`, `release_failed`, `confirm_failed` |
| `orders_saga_compensations_total` | stock rendu par la Saga (paiement refusé ou jamais parti) |
| `orders_circuit_state{service}` | disjoncteur vers `inventory` / `payment` : 0 fermé, 1 semi-ouvert, 2 ouvert |
| `orders_service_call_failures_total{service}` | appels en échec après les 3 essais |
| `orders_service_call_retries_total{service}` | nouveaux essais (retry) |

Les compteurs repartent de zéro au redémarrage du conteneur (Prometheus le gère avec `increase()`).
Dashboard « Market : temps réel » et alertes « disjoncteur ouvert » / « paiement incertain » : voir le
[README principal](../../README.md#métriques-et-alertes-prometheus--grafana).

## Reste à faire

- Un job de réconciliation pour les commandes restées en `pending` après un
  paiement sans réponse.
