# Market — plateforme data e-commerce

Projet final de Mastère : prototype de plateforme data pour **Market**, un
e-commerçant fictif. La plateforme suit les commandes, le catalogue, le stock
et la logistique, avec un tableau de bord en 5 onglets (Vue d'ensemble,
Commandes, Catalogue, Logistique, Observabilité).

Le projet couvre 4 volets :

1. **Stockage** : PostgreSQL (commandes, stock, paiements, comptes) et MongoDB (catalogue)
2. **Data Lake** : zones raw / staging / curated / consumption dans un stockage objet
3. **Microservices et API** : services REST + GraphQL derrière une gateway Kong, JWT et rôles
4. **Temps réel** : Kafka + Spark Structured Streaming

## Démarrer

Prérequis : **Docker Desktop** (avec Docker Compose) et **Node.js** pour le frontend.

**1. Créer le fichier `.env`** à partir du modèle, puis remplacer chaque valeur
`replace_with_…` par un vrai secret :

```powershell
Copy-Item .env.example .env
```

Le fichier `.env` n'est jamais commité (il est dans `.gitignore`). Aucun mot de
passe ne doit se trouver dans le dépôt.

**2. Tout démarrer en une commande :**

```powershell
docker compose up -d --build
```

Au premier démarrage, PostgreSQL et MongoDB exécutent les scripts de
`database/` : création des tables, des rôles par service, des données de test
et des comptes de test.

> Si `--build` échoue avec `failed to execute bake`, construire les images une
> par une puis démarrer sans build :
> ```powershell
> docker build -t marketchicken-auth ./services/auth-service
> docker build -t marketchicken-orders ./services/order-service
> docker build -t marketchicken-inventory ./services/inventory
> docker build -t marketchicken-catalog ./services/catalog
> docker compose up -d --no-build
> ```

**3. Vérifier :**

```powershell
docker compose ps
```

Tous les conteneurs doivent être `Up`. Un appel sans jeton doit renvoyer 401 :

```powershell
curl.exe -i http://localhost:8000/v1/orders
```

**4. Le frontend (optionnel) :**

```powershell
cd frontend
npm install
npm run dev
```

Il est servi sur http://localhost:5173.

**5. Le Data Lake (à la demande) :**

```powershell
docker compose --profile data run --rm raw-ingestion    # copie des bases dans la zone raw (compte lake_ingest_svc)
docker compose --profile data run --rm lake-transform   # staging → curated → consumption (Spark + Delta)
```

Base déjà créée avant la copie des clients : ajouter `LAKE_DB_PASSWORD` et
`LAKE_PSEUDONYM_KEY` dans `.env`, puis une seule fois :

```powershell
docker compose up -d postgres   # le conteneur reçoit LAKE_DB_PASSWORD
docker compose exec -T postgres bash -c 'bash -s' < database/postgres/11-lake-ingestion.sh
```

L'email des clients est remplacé par un code dès la zone staging.
Détails, time-travel et catalogue de données :
[data-engineering/spark/batch/README.md](data-engineering/spark/batch/README.md).

### Repartir d'une base vide

Les scripts d'initialisation ne s'exécutent que sur des volumes vides. Après
une modification de `database/`, il faut recréer les bases :

```powershell
docker compose down -v
docker compose up -d
```

⚠️ `down -v` **efface toutes les données locales** (elles sont recréées par
les scripts).

Pour garder ses données, on peut plutôt appliquer seulement le nouveau script
(exemple : le partitionnement des commandes) :

```bash
docker exec -i market-postgres psql -U market -d market -v ON_ERROR_STOP=1 < database/postgres/08-orders-partition.sql
```

### Sauvegarde et restauration

```bash
bash scripts/backup.sh        # backups/postgres-<date>.dump + backups/mongo-<date>.archive
bash scripts/restore-test.sh  # recharge la dernière sauvegarde dans une base à part et compare
```

- `backup.sh` : `pg_dump` (format custom, toute la base `market`, tous les schémas)
  et `mongodump` (`market_catalog`) tournent **dans** les conteneurs ; aucun mot de
  passe ne passe par la machine. `backups/` est ignoré par git.
- `restore-test.sh` : restaure dans `market_restore_check` (Postgres) et dans une base
  Mongo du même nom, compare le nombre de lignes de **chaque table et collection**
  avec la prod, puis supprime la copie. Les vraies bases ne sont jamais touchées.
  Si une commande a été passée entre-temps, l'écart est normal : relancer `backup.sh` juste avant.

Restauration réelle (après une perte de données), à faire services arrêtés :

```bash
docker compose exec -T postgres pg_restore -U market -d market --clean --if-exists < backups/postgres-<date>.dump
docker compose exec -T mongodb sh -c 'mongorestore -u market -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --archive --drop' < backups/mongo-<date>.archive
```

## Architecture

Vue d'ensemble, des consommateurs (en haut) jusqu'au Data Lake (en bas) :

```
═══ CONSOMMATEURS ══════════════════════════════════════════════════════════════════
 Front React (:5173) : visiteur (catalogue), client, admin, catalogue, analyste, logistique
        │ REST / GraphQL + JWT                                 ▲ alertes relues toutes les 2 s
        ▼                                                      │
═══ SERVICES ET API ════════════════════════════════════════════════════════════════
 Kong (:8000) : vérifie le JWT (401), 100 appels/min par IP (429)
   ├── /v1/auth                   → auth
   ├── /v1/orders, /v1/customers  → orders ──┬─▶ inventory : réserver, confirmer, rendre le stock
   │                                         └─▶ payment   : interne, sans route Kong     (Saga)
   ├── /v1/stock, /v1/warehouses  → inventory
   └── /graphql                   → catalog
 Chaque service vérifie le rôle (403) et écrit chaque refus dans ses logs.
        │
        ▼
═══ STOCKAGE OPÉRATIONNEL ══════════════════════════════════════════════════════════
 PostgreSQL : schémas auth, orders, inventory, payments (un compte *_svc par service)
 MongoDB    : catalogue produits (attributs différents selon la catégorie)
        │                                        │
        │ BATCH, lancé à la main                 │ STREAMING, en continu (CDC)
        ▼                                        ▼
═══ INGESTION ══════════════════════════════════════════════════════════════════════
 raw-ingestion (Node)                    Debezium lit le journal (WAL) de PostgreSQL
 copie inventory + catalogue             → Kafka : market.inventory.stock, market.orders.orders
        │                                → Spark Structured Streaming (toutes les 2 s)
        │                                        │      └─▶ inventory.stock_alerts → GET /v1/stock/alerts
        ▼                                        ▼
═══ DATA LAKE : RustFS, bucket market-data, tables Delta ═══════════════════════════
 raw → staging → curated → consumption           raw/streaming/*
 (lake-transform, Spark, contrôle qualité)       consumption/order_status_daily

═══ OBSERVABILITÉ (transverse) ═════════════════════════════════════════════════════
 Prometheus (:9090) → Grafana (:3000) : métriques Kong, orders, Kafka, Spark + alertes
 Jaeger (:16686) : le trajet de chaque requête dans les 5 services (OpenTelemetry)
```

- **Kong est la seule entrée** : les ports des services ne sont pas ouverts sur
  la machine, ils ne sont joignables que sur le réseau Docker.
- **Un schéma et un rôle PostgreSQL par service** : un service ne lit jamais les
  tables d'un autre. Les liens entre services (`product_id`, `order_id`,
  `user_id`) n'ont pas de clé étrangère, c'est le code qui les vérifie.

**Temps réel (volet 4)** : les changements du stock et du statut des commandes partent vers Kafka
sans toucher au code des services (CDC) :

```
UPDATE inventory.stock → journal PostgreSQL (WAL) → Debezium (Kafka Connect)
                       → topic Kafka market.inventory.stock → Spark Structured Streaming
UPDATE orders.orders (statut : payée, expédiée, livrée…) → Debezium → topic market.orders.orders → Spark
                       → Data Lake : raw/streaming/order_events, consumption/order_status_daily (livraisons par jour)
```

Si Kafka Connect s'arrête, PostgreSQL garde les changements non lus et Kafka
Connect reprend là où il s'était arrêté. Détails :
[data-engineering/kafka/connectors/README.md](data-engineering/kafka/connectors/README.md).

Spark Structured Streaming lit les deux topics toutes les 2 s. Il écrit des alertes de stock bas
(`critique` sous 20 unités comme la page Stock, `rupture` à 0) et les mouvements par fenêtre de 30 s dans le Data Lake (Delta),
en exactly-once grâce au checkpoint et à la déduplication sur le `lsn`. Le job est dans le
profil `streaming` : `docker compose --profile streaming up -d --build stock-streaming`.
Côté commandes, il garde chaque changement de statut (`raw/streaming/order_events`) et compte
par jour les commandes payées, en préparation, expédiées, livrées (`consumption/order_status_daily`) :
`docker compose run --rm stock-streaming show order_status`. Seuls l'id, le statut, le montant et la
date partent dans Kafka, aucune donnée client.
Détails : [data-engineering/spark/streaming/README.md](data-engineering/spark/streaming/README.md).

**Alertes à l'écran** : Spark copie aussi chaque alerte dans la table Postgres
`inventory.stock_alerts` (compte `streaming_svc`, qui peut seulement y ajouter des lignes).
Le service inventory les expose (`GET /v1/stock/alerts`) et la Vue d'ensemble les affiche
dans la carte « Alertes de stock en direct », relue toutes les 2 s. Délai entre le changement
de stock et l'écran : en général moins de 5 s (mesuré : 0,6 à 4 s jusqu'à l'API, plus 2 s au plus de relecture).

```
UPDATE stock → Debezium → Kafka → Spark → inventory.stock_alerts → GET /v1/stock/alerts → Vue d'ensemble
```

Démo :
1. lancer le job (commande ci-dessus) et le front, se connecter en `logistique@` ;
2. ouvrir la Vue d'ensemble dans un onglet, la page Stock dans un autre ;
3. passer un produit à 5, puis à 0 ;
4. sans recharger, une alerte « Critique » puis « Rupture » apparaît sur la Vue d'ensemble.

Base déjà créée avant cette fonctionnalité (le script ne tourne tout seul que sur une base
vide) : ajouter `STREAMING_DB_PASSWORD` dans `.env`, puis une seule fois :

```powershell
docker compose up -d postgres   # le conteneur reçoit STREAMING_DB_PASSWORD
docker compose exec -T postgres bash -c 'bash -s' < database/postgres/09-stock-alerts.sh
docker compose exec -T postgres bash -c 'bash -s' < database/postgres/10-orders-cdc.sh   # livraisons
docker compose up -d kafka-connect-init                                                  # 2e connecteur
```

Plus de détails : [aide/architecture.md](aide/architecture.md).

| Adresse | Quoi |
|---|---|
| http://localhost:8000 | API (via Kong) |
| http://localhost:8100/metrics | Métriques Prometheus de Kong |
| http://localhost:9090 | Prometheus (collecte des métriques) |
| http://localhost:3000 | Grafana : dashboards « Market : plateforme » et « Market : temps réel », alertes (compte `admin`, mot de passe `GRAFANA_ADMIN_PASSWORD`) |
| http://localhost:16686 | Jaeger : traces OpenTelemetry (parcours d'une requête à travers les services) |
| http://localhost:8083/connectors/inventory-stock/status | État du connecteur Debezium (Kafka Connect) |
| localhost:9094 | Kafka, depuis ta machine (les conteneurs utilisent `kafka:9092`) |
| http://localhost:9101 | Console du stockage objet (RustFS) |
| localhost:5432 / localhost:27017 | PostgreSQL / MongoDB (accès local uniquement) |

### Métriques et alertes (Prometheus + Grafana)

Prometheus lit 8 sources toutes les 15 s ([observability/prometheus.yml](observability/prometheus.yml)) :

| Source | Ce qu'elle mesure |
|---|---|
| Kong (`kong:8100`) | requêtes, codes HTTP, refus 401/403, temps de réponse, par service |
| kafka-exporter (`kafka-exporter:9308`) | brokers joignables, messages écrits dans chaque topic |
| Spark Streaming (`stock-streaming:9108`) | retard sur Kafka, lignes par seconde, durée des micro-batchs, alertes de stock levées |
| orders (`orders:4002/metrics`) | requêtes HTTP et temps de réponse, étapes de la Saga, compensations, état des disjoncteurs, échecs et retries vers inventory / payment |
| auth, catalog, inventory, payment (`<service>:<port>/metrics`) | requêtes HTTP par code (`http_requests_total`) et temps de réponse (`http_request_duration_seconds`), mesurés dans le service ([http-metrics.js](services/inventory/src/http-metrics.js)) |

Spark ne range pas ses offsets Kafka dans un *consumer group* (ils sont dans son checkpoint) : le lag
classique de Kafka ne le voit pas. Le job publie donc lui-même le retard qu'il mesure à chaque
micro-batch (`maxOffsetsBehindLatest`), voir [stream/metrics.py](data-engineering/spark/streaming/stream/metrics.py).
Aucune de ces adresses n'est ouverte sur la machine ni routée par Kong.
Si Prometheus n'arrive plus à lire un service, il met `up{job="<service>"}` à 0 : c'est le statut **Dégradé**.

Deux dashboards sont chargés au démarrage (dossier *Market*) :
- **Market : plateforme** : **état OK / Dégradé de chaque service** (auth, catalog, inventory, orders, payment),
  puis trafic, sécurité, erreurs et temps de réponse, vus par Kong et mesurés dans chaque service ;
- **Market : temps réel (Kafka, Spark, Saga)** : flux Kafka, retard et débit de Spark, issues de la
  Saga (payée, refusée, annulée, incertaine), compensations et disjoncteurs.

**Alertes Grafana** (Alerting → Alert rules, dossier *Market alertes*), chargées depuis
[alertes.yml](observability/grafana/provisioning/alerting/alertes.yml) :

| Alerte | Se déclenche quand |
|---|---|
| Service dégradé | Prometheus ne lit plus `/metrics` d'un service pendant 30 s (une alerte par service) |
| Kong : trop d'erreurs serveur 5xx | plus de 0,05 erreur 5xx par seconde pendant 2 min |
| orders : disjoncteur ouvert | orders n'appelle plus inventory ou payment (5 échecs d'affilée) |
| Saga : paiement incertain à vérifier | payment n'a pas répondu à temps : commande `pending` avec stock réservé |
| Kafka injoignable | aucun broker pendant 1 min |
| Spark Streaming arrêté | le job ne répond plus pendant 1 min (il est dans le profil `streaming`) |
| Spark Streaming en retard sur Kafka | plus de 1000 messages en attente pendant 2 min |

Aucun point de contact (mail, Slack) n'est configuré : les alertes se lisent dans Grafana.

**Démo « dégradé »** : `docker compose stop catalog` → la case *catalog* passe **Dégradé** (rouge) en 15 s
et l'alerte « Service dégradé » passe en *Firing* en un peu plus d'une minute ; `docker compose start catalog` → OK.

**Démo disjoncteur** : `docker compose stop payment`, passer 5 commandes (503) → le disjoncteur s'ouvre
(panneau « État des disjoncteurs » en rouge) et l'alerte passe en *Firing* en moins d'une minute.
`docker compose start payment` : 30 s plus tard, la commande suivante referme le circuit.

### Traces (OpenTelemetry)

Les 5 services Node (orders, inventory, payment, catalog, auth) envoient leurs traces à **Jaeger**
au format standard OTLP (`http://jaeger:4318`, réseau Docker). Aucun code métier n'est modifié :
l'auto-instrumentation est chargée au démarrage (`CMD` des Dockerfiles) et configurée par les
variables `OTEL_*` de `compose.yaml` (bloc commun `x-otel-env`). Elle trace les requêtes reçues, les
appels entre services (`fetch`), les requêtes PostgreSQL et MongoDB, et GraphQL. L'en-tête
`traceparent` relie les services : **une commande = une seule trace** (orders → catalog → inventory → payment).

Métriques (Prometheus/Grafana) = *est-ce que ça va, combien ?* ; traces (Jaeger) = *où ça coince, pour cette requête ?*

**Voir une commande** : passer une commande, puis http://localhost:16686 → Service `orders` →
Operation `POST` → *Find Traces*.

**Démo de panne** (retrouver l'origine d'un problème) :

```bash
docker compose stop payment
# passer une commande (front ou API) → 503 après ~5 s
docker compose start payment
```

Dans Jaeger (Service `orders`, Tags `error=true`) : la trace est rouge, les `dns.lookup` de `payment`
échouent (service introuvable, 3 tentatives), puis on voit la compensation de la Saga
(`POST …/reservations/{id}/release` dans inventory, stock rendu) et la commande passée en `cancelled`.

Limites : traces gardées en mémoire par Jaeger (perdues au redémarrage) ; le `/healthz` appelé par
Docker apparaît aussi (petites traces `GET`, filtrer sur `POST`) ; Kong n'est pas instrumenté, la
trace commence dans le service.

## Authentification et rôles

1. `POST /v1/auth/login` avec email et mot de passe → un **JWT** (15 min) et un
   **refresh token** (7 jours).
2. Chaque appel envoie le JWT : `Authorization: Bearer <jeton>`.
3. **Kong** vérifie le jeton → **401** s'il est absent, invalide ou expiré.
4. **Chaque service** vérifie le rôle → **403** s'il n'a pas le droit.
5. Quand le JWT expire : `POST /v1/auth/refresh` avec le refresh token.

Le JWT contient seulement `sub` (id du compte), `roles` et `exp`, sans donnée
personnelle. Les mots de passe sont hachés avec bcrypt. Chaque refus 401 ou
403 est écrit dans les logs du service.

Rôles : `admin`, `catalog_manager`, `analyst`, `logistics`, `service_account`,
`customer`. Les clients consultent le catalogue sans compte et se connectent
pour commander. Ils ne voient que leurs propres commandes.

La matrice complète des droits : [docs/rbac.md](docs/rbac.md).

### Double authentification (bonus)

Chaque utilisateur peut activer un code à 6 chiffres (TOTP, compatible Google
Authenticator), en plus du mot de passe :

1. **Activer** (connecté) : `POST /v1/auth/2fa/setup` → un QR code à scanner,
   puis `POST /v1/auth/2fa/enable` avec le premier code de l'appli.
2. **Se connecter** ensuite : `POST /v1/auth/login` renvoie un `mfaToken` au
   lieu des jetons, puis `POST /v1/auth/2fa/verify` avec le `mfaToken` et le
   code → JWT + refresh token.

Le `mfaToken` dure 5 minutes et ne donne accès à rien d'autre (Kong le refuse).
Détails : contrat [openapi.yaml](services/auth-service/openapi.yaml) et note 9
de la [matrice](docs/rbac.md).

### Prévision des ruptures de stock (bonus)

Onglet **Logistique**, carte « Prévision des ruptures » : pour chaque produit, le stock de tous les
entrepôts divisé par le rythme de vente (28 derniers jours, ou 7 si les ventes accélèrent) donne le
nombre de jours avant rupture, la date estimée et la quantité à commander pour tenir 30 jours.
Calcul dans le service orders (`GET /v1/forecast/stockouts`, stock lu dans inventory) :
détails et limites dans [services/order-service/README.md](services/order-service/README.md#prévision-des-ruptures-de-stock-bonus).

### Comptes de test

Créés par [database/postgres/04-users.sh](database/postgres/04-users.sh). Ils
partagent le mot de passe `TEST_USERS_PASSWORD` du fichier `.env`.

| Compte | Rôle |
|---|---|
| `admin@marketchicken.com` | admin |
| `catalogue@marketchicken.com` | catalog_manager |
| `analyste@marketchicken.com` | analyst |
| `logistique@marketchicken.com` | logistics |
| `client@marketchicken.com` | customer (avec une fiche client et 2 commandes) |

Un nouveau compte créé avec `POST /v1/auth/register` reçoit toujours le rôle
`customer`.

Le même script crée aussi le **compte technique** `svc-orders@marketchicken.com`
(rôle `service_account`), avec son propre mot de passe `SVC_ORDERS_PASSWORD`.
Ce n'est pas un compte pour l'écran : le service orders s'en sert pour appeler
inventory et payment (note 2 de la [matrice](docs/rbac.md)).

## Services

| Service | Dossier | API | Contrat | Doc |
|---|---|---|---|---|
| auth | [services/auth-service](services/auth-service) | REST | [openapi.yaml](services/auth-service/openapi.yaml) | — |
| orders | [services/order-service](services/order-service) | REST | [openapi.yaml](services/order-service/openapi.yaml) | [README](services/order-service/README.md) |
| inventory | [services/inventory](services/inventory) | REST | [openapi.yaml](services/inventory/openapi.yaml) | [README](services/inventory/README.md) |
| payment | [services/payment](services/payment) | REST (réseau Docker seulement) | [openapi.yaml](services/payment/openapi.yaml) | [README](services/payment/README.md) |
| catalog | [services/catalog](services/catalog) | GraphQL | [schema.graphql](services/catalog/src/schema.graphql) | [README](services/catalog/README.md) |
| gateway | [gateway/kong.yml](gateway/kong.yml) | — | — | [ADR-003](docs/adr/ADR-003-api-gateway-kong.md) |

Pour lire un contrat OpenAPI : coller le fichier sur https://editor.swagger.io.

## Organisation du dépôt

```
services/         les microservices (un dossier par service)
gateway/          configuration de Kong (kong.yml)
database/         scripts d'initialisation PostgreSQL et MongoDB
data/             jobs de données (raw-ingestion → Data Lake, stocké dans RustFS, bucket market-data)
data-engineering/ Kafka, Spark (batch : zones du Data Lake ; streaming), qualité des données
frontend/         tableau de bord React
docs/             matrice des droits (rbac.md) et ADR
aide/             notes d'architecture
scripts/          sauvegarde / test de restauration, test de la Saga de bout en bout, requêtes de démonstration (EXPLAIN)
```

## Décisions d'architecture (ADR)

| ADR | Décision |
|---|---|
| [ADR-001](docs/adr/ADR-001-postgres.md) | PostgreSQL pour les commandes et le stock |
| [ADR-002](docs/adr/ADR-002-mongodb.md) | MongoDB pour le catalogue |
| [ADR-003](docs/adr/ADR-003-api-gateway-kong.md) | Kong comme API gateway |
| [ADR-004](docs/adr/ADR-004-data-lake-delta.md) | Data Lake : RustFS, 4 zones, Delta Lake et Spark |
| [ADR-005](docs/adr/ADR-005-kafka-debezium-cdc.md) | Kafka et Debezium (CDC) pour les événements de stock |
| [ADR-006](docs/adr/ADR-006-spark-structured-streaming.md) | Spark Structured Streaming pour les alertes de stock |

## Avancement

| Volet | Fait | Reste à faire |
|---|---|---|
| 1. Stockage | schémas et rôles par service, contraintes, index, commandes partitionnées par mois, ADR, sauvegarde + restauration testée (`scripts/`) | — |
| 2. Data Lake | 4 zones dans RustFS (raw NDJSON, puis Delta Lake avec Spark), contrôle qualité avec rejets, taux de remplissage et alerte à 90 %, catalogue de données (origine, responsable, date), time-travel, email client remplacé par un code dès staging, ADR ; stock et livraisons arrivent aussi en continu par Kafka (Debezium → Spark → `raw/streaming/*`, `consumption/order_status_daily`) ; onglet **Logistique** du front (remplissage des entrepôts et alerte à 90 %, alertes en direct, suivi des expéditions payée → livrée) | — |
| 3. Microservices | 5 services (dont paiement : plafond 200 €, idempotence, une commande payée une seule fois), Kong (JWT, limite d'appels), rôles 401/403 dans chaque service, refresh token, contrats OpenAPI et GraphQL, Prometheus + Grafana, traces OpenTelemetry (Jaeger), Saga dans orders (réserver → payer → rendre le stock si refusé), timeout + retry + circuit breaker (démo dans le README d'orders), alertes Grafana (service dégradé, 5xx, disjoncteur, paiement incertain) | — |
| 4. Temps réel | Kafka (KRaft) ; Debezium (CDC) envoie chaque changement de `inventory.stock` dans le topic `market.inventory.stock` et chaque changement de statut d'une commande dans `market.orders.orders` (livraisons), enregistré automatiquement au démarrage, reprise après panne testée ; Spark Structured Streaming (fenêtres de 30 s, watermark, checkpoint, exactly-once), alertes de stock bas dans le Data Lake et à l'écran (Vue d'ensemble, en général < 5 s), ADR, dashboard Grafana « temps réel » (messages Kafka, retard et débit de Spark, Saga) et alertes (Kafka, Spark arrêté ou en retard) | — |
| Transverse | secrets dans `.env`, intégration continue ([.github/workflows/ci.yml](.github/workflows/ci.yml) : tests des services Node et des jobs Spark, lint + build du front, contrats OpenAPI, compose) à chaque push sur main et chaque pull request ; tests de la Saga de bout en bout (7 scénarios en CI avec de vrais appels HTTP, et [scripts/saga-e2e.mjs](scripts/saga-e2e.mjs) sur la vraie plateforme, panne de payment comprise) | — |
| Bonus | double authentification (TOTP) ; prévision des ruptures de stock (jours avant rupture, date, quantité à commander, onglet Logistique) | — |
