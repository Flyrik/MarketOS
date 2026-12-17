# MarketOS (MarketChicken) — le projet expliqué de A à Z

> Document de révision personnel, gardé **en local** (non commité).
> Pour les commandes à taper une par une, voir [guide-commandes.md](guide-commandes.md).
> Pour aller plus loin sur un point précis, chaque section renvoie au fichier du dépôt qui fait foi.

---

## Sommaire

1. [Le projet en une page](#1-le-projet-en-une-page)
2. [Ce que demande le cahier des charges (4 volets, 5 onglets)](#2-ce-que-demande-le-cahier-des-charges)
3. [Vue d'ensemble de l'architecture](#3-vue-densemble-de-larchitecture)
4. [Organisation du dépôt (qui est où)](#4-organisation-du-dépôt)
5. [Docker Compose : tous les conteneurs](#5-docker-compose--tous-les-conteneurs)
6. [Les secrets et le fichier .env](#6-les-secrets-et-le-fichier-env)
7. [Volet 1 — Les bases de données](#7-volet-1--les-bases-de-données)
8. [Volet 3 — Les microservices et l'API](#8-volet-3--les-microservices-et-lapi)
9. [Sécurité : authentification, JWT, 2FA, RBAC](#9-sécurité--authentification-jwt-2fa-rbac)
10. [Kong, la passerelle d'API](#10-kong-la-passerelle-dapi)
11. [La Saga de commande et la résilience](#11-la-saga-de-commande-et-la-résilience)
12. [Volet 2 — Le Data Lake](#12-volet-2--le-data-lake)
13. [Volet 4 — Le temps réel (Kafka, Debezium, Spark Streaming)](#13-volet-4--le-temps-réel)
14. [Observabilité : métriques, dashboards, alertes, traces, logs](#14-observabilité)
15. [Le frontend](#15-le-frontend)
16. [Les bonus](#16-les-bonus)
17. [Tests et intégration continue (CI)](#17-tests-et-intégration-continue)
18. [Sauvegarde, restauration, performance (EXPLAIN)](#18-sauvegarde-restauration-performance)
19. [Les décisions d'architecture (ADR) et le théorème CAP](#19-les-décisions-darchitecture-adr)
20. [Parcours complet d'une commande, de bout en bout](#20-parcours-complet-dune-commande)
21. [Limites connues et ce qui manque](#21-limites-connues-et-ce-qui-manque)
22. [Questions probables du jury (avec réponses)](#22-questions-probables-du-jury)
23. [Glossaire](#23-glossaire)

---

## 1. Le projet en une page

**MarketOS** (le dépôt s'appelait MarketChicken, renommé `Flyrik/MarketOS` sur GitHub) est la
plateforme d'un **site marchand de composants PC** (processeurs, cartes graphiques, RAM, SSD…).
C'est un projet de groupe du Mastère Data & GenAI (Ilyes, Florian, Tristan).

Ce que fait la plateforme :

- un **catalogue** de produits (MongoDB, API GraphQL) ;
- un **stock** réparti dans des **entrepôts** (PostgreSQL, API REST) ;
- des **commandes** passées par des clients, avec **réservation du stock** et **paiement**,
  enchaînés par une **Saga** qui sait annuler proprement en cas de problème ;
- une **authentification** (JWT, refresh token, 2FA) et des **rôles** (RBAC) ;
- une **passerelle d'API** (Kong) devant tout ;
- un **Data Lake** (RustFS + Delta Lake + Spark) qui calcule le taux de remplissage des entrepôts ;
- du **temps réel** : chaque changement de stock part dans **Kafka** (via **Debezium**) et
  **Spark Structured Streaming** lève des alertes de rupture qui s'affichent à l'écran en quelques secondes ;
- de l'**observabilité** : Prometheus, Grafana (2 dashboards, 6 alertes), Jaeger (traces) ;
- un **frontend React** avec 5 onglets métier + une page « État des services ».

Tout démarre avec **une seule commande** : `docker compose up -d --build` (+ `npm run dev` pour le front).

---

## 2. Ce que demande le cahier des charges

### Les 4 volets techniques

| Volet | Sujet | Ce qu'on a fait |
|---|---|---|
| **1 — Stockage** | Bases relationnelle + NoSQL, modélisation, index, partitionnement, sauvegarde | PostgreSQL 17 (4 schémas, 1 rôle par service, partitionnement mensuel des commandes, index, contraintes), MongoDB 8 (catalogue avec validation de schéma, index texte), backup + test de restauration |
| **2 — Data Lake & Lakehouse** | Zones, qualité, catalogue, versionnement | RustFS (S3), 4 zones raw → staging → curated → consumption, Delta Lake, contrôles qualité avec seuil bloquant, catalogue de données, time-travel |
| **3 — Plateforme & API** | Services séparés, API REST/GraphQL, passerelle, sécurité, résilience | 5 services Node 22, Kong, JWT + refresh + 2FA, RBAC 6 rôles, Saga avec compensation, retry, timeout, disjoncteur, idempotence, OpenAPI |
| **4 — Temps réel** | Kafka, traitement en flux | Debezium (CDC) → Kafka → Spark Structured Streaming, alertes de stock en < 5 s à l'écran, exactly-once côté Delta, métriques Spark dans Grafana |

À côté : **observabilité** (Prometheus, Grafana, Jaeger), **CI GitHub Actions**, **ADR** (6 décisions documentées).

### Les 5 onglets de l'application (+ 1)

| Onglet | Pour qui | Ce qu'on y voit |
|---|---|---|
| **Vue d'ensemble** (`/`) | tous les rôles internes | chiffres du jour : commandes par heure, valeur du stock par catégorie |
| **Catalogue** (`/catalogue`) | tout le monde (même sans compte) ; écriture : admin, catalog_manager | produits, recherche, filtres, fiche produit, « souvent achetés ensemble » |
| **Stock** (`/stock`) | admin, catalog_manager, analyst, logistics | stock par produit et entrepôt, stock bas, **alertes en direct** (Spark) |
| **Commandes** (`/commandes`) | admin, analyst, logistics, customer (les siennes) | liste, détail, passer une commande, changer le statut |
| **Logistique** (`/logistique`) | admin, analyst, logistics | entrepôts, remplissage, commandes à préparer, **prévision des ruptures** (bonus) |
| **État des services** (`/services`) | rôles internes | chaque service est-il joignable ? (sondes via Kong) |

---

## 3. Vue d'ensemble de l'architecture

```
                         Navigateur (React + Vite, :5173)
                                    │  REST / GraphQL, en-tête Authorization: Bearer <JWT>
                                    ▼
                    ┌──────────────── Kong (:8000) ─────────────────┐
                    │ jwt (401) · rate-limiting 100/min/IP (429)     │
                    │ prometheus (/metrics :8100) · CORS (:5173)     │
                    └────┬──────────┬──────────────┬────────────┬────┘
              /v1/auth   │          │ /v1/orders   │ /v1/stock  │ /graphql
                         ▼          │ /v1/customers│ /v1/ware-  ▼
                       auth         │ /v1/dashboard│  houses   catalog ──► MongoDB 8
                      (4003)        │ /v1/recomm.  ▼  (4001)    (4000)    (market_catalog)
                         │          │ /v1/forecast inventory
                         │          ▼                 │
                         │        orders (4002) ──────┤  (réseau Docker, sans Kong)
                         │          │  Saga           │
                         │          ├──► catalog (prix)
                         │          ├──► inventory (réserver / confirmer / rendre)
                         │          └──► payment (4004)  ← jamais exposé par Kong
                         ▼                 ▼
                    PostgreSQL 17 : schémas auth · orders · inventory · payments
                         │ (journal WAL, wal_level=logical)
                         ▼
                 Debezium (Kafka Connect :8083) ──► Kafka 3.9 (KRaft)
                                                     │  market.inventory.stock
                                                     │  market.orders.orders
                                                     ▼
                                       Spark Structured Streaming (stock-streaming)
                                         ├──► Delta Lake dans RustFS (bucket market-data)
                                         └──► Postgres inventory.stock_alerts ──► API ──► écran

   Batch (à la demande) : raw-ingestion (Node) ──► RustFS raw/ ──► lake-transform (Spark + Delta)
                          ──► staging ──► curated ──► consumption (taux de remplissage)

   Observabilité : Prometheus (:9090) ◄─ Kong, kafka-exporter, Spark, orders
                   Grafana (:3000) · Jaeger (:16686) ◄─ traces OTLP des 5 services
```

**Idée clé** : chaque service possède **ses** données (son schéma Postgres ou sa base Mongo) et
personne d'autre n'y touche. Les services se parlent **par API**, jamais par la base de l'autre.

---

## 4. Organisation du dépôt

```
MarketChicken/
├── compose.yaml                 tous les conteneurs (un seul fichier)
├── .env.example                 modèle des secrets (.env réel jamais commité)
├── README.md                    démarrage, architecture, comptes de test, avancement
├── api-tests.http               requêtes HTTP prêtes à lancer (extension REST Client)
├── aide/                        notes perso (architecture.md, guide-commandes.md, ce fichier)
├── docs/
│   ├── rbac.md                  matrice complète des droits
│   └── adr/ADR-001 … ADR-006    décisions d'architecture
├── database/
│   ├── postgres/01 … 10         scripts d'initialisation (tables, rôles, données, partitions, CDC)
│   └── mongo/                   init.js (collection + validation + index), 99-catalog-user.js
├── gateway/kong.yml             configuration de Kong (sans base, déclarative)
├── services/
│   ├── auth-service/            login, register, refresh, logout, 2FA
│   ├── catalog/                 GraphQL sur MongoDB
│   ├── inventory/               entrepôts, stock, réservations, alertes
│   ├── order-service/           commandes, Saga, dashboard, recommandations, prévision
│   └── payment/                 paiements idempotents
├── data/raw-ingestion/          copie des bases vers la zone raw (Node)
├── data-engineering/
│   ├── kafka/connectors/        inventory-stock.json, orders-status.json (Debezium)
│   └── spark/
│       ├── batch/               lake-transform (raw → consumption, Delta)
│       └── streaming/           stock-streaming (Kafka → Delta + alertes)
├── observability/
│   ├── prometheus.yml           ce que Prometheus collecte
│   └── grafana/                 dashboards JSON + alertes + sources de données (provisioning)
├── frontend/                    React 19 + Vite + React Query
├── scripts/                     backup.sh, restore-test.sh, explain_demo.sql, saga-e2e.mjs
├── streaming/                   (dossier vide, ancien emplacement)
└── .github/workflows/ci.yml     intégration continue
```

Chaque service Node suit la même découpe en couches :

```
src/
  server.js         démarre le serveur HTTP, aiguille les routes
  controllers/      lit la requête, valide, renvoie la réponse HTTP
  services/         règles métier (ex. la Saga)
  repositories/     requêtes SQL / Mongo
  security/         require-role.js (vérification du JWT + du rôle)
  config/           connexion à la base
  clients/          (orders seulement) appels vers les autres services
```

---

## 5. Docker Compose : tous les conteneurs

| Conteneur | Image | Port sur ta machine | Rôle |
|---|---|---|---|
| postgres | postgres:17 | 5432 | base relationnelle, `wal_level=logical` pour Debezium |
| mongodb | mongo:8 | 27017 | catalogue |
| rustfs | rustfs/rustfs:1.0.5 | 9100 (API S3), 9101 (console) | stockage objet du Data Lake |
| auth | build local | — | service d'authentification (4003 interne) |
| catalog | build local | — | GraphQL (4000 interne) |
| inventory | build local | — | stock (4001 interne) |
| orders | build local | — | commandes (4002 interne) |
| payment | build local | — | paiement (4004 interne, jamais exposé) |
| kong | kong:3.9.1 | 8000 (API), 8100 (métriques) | passerelle d'API |
| prometheus | prom/prometheus:v3.1.0 | 9090 | collecte des métriques |
| grafana | grafana/grafana:11.4.0 | 3000 | dashboards + alertes |
| jaeger | jaegertracing/jaeger:2.5.0 | 16686 | traces |
| kafka | apache/kafka:3.9.0 | 9094 | bus de messages (mode KRaft, sans Zookeeper) |
| kafka-exporter | danielqsj/kafka-exporter:v1.9.0 | — | métriques Kafka pour Prometheus |
| kafka-connect | debezium/connect:2.7.3.Final | 8083 | Debezium (CDC) |
| kafka-connect-init | curl | — | enregistre les connecteurs au démarrage, puis s'arrête |
| stock-streaming | build local (profil `streaming`) | — | Spark Structured Streaming |
| raw-ingestion | build local (profil `data`) | — | copie des bases vers raw |
| lake-transform | build local (profil `data`) | — | Spark batch du Data Lake |
| catalog-test | node:22-alpine (profil) | — | lance les tests du catalogue |

**Les profils** : un service avec `profiles:` ne démarre **pas** avec un simple `docker compose up`.
Il faut `--profile streaming` ou `--profile data`. Ça évite de lancer Spark (lourd) si on n'en a pas besoin.

**`restart: unless-stopped`** : Docker relance le conteneur s'il plante (sauf si on l'a arrêté nous-mêmes).

**Les volumes** gardent les données entre deux redémarrages. Les scripts de `database/` ne
s'exécutent **que si le volume est vide** (premier démarrage). D'où `docker compose down -v`
pour tout repartir de zéro (⚠️ efface tout).

**Sur ton Mac** : ton autre projet Docker a un conteneur `connect` sur le port 8083 → le
stopper avant (`docker stop connect`), et le relancer après (`docker start connect`).

---

## 6. Les secrets et le fichier .env

- `.env.example` (commité) liste les variables **sans valeur réelle** ; `.env` (jamais commité, dans `.gitignore`) contient les vraies.
- Variables : `POSTGRES_PASSWORD`, `MONGO_ROOT_PASSWORD`, `CATALOG_MONGO_PASSWORD`,
  `OBJECT_STORAGE_ACCESS_KEY`, `OBJECT_STORAGE_SECRET_KEY`, `ORDERS_DB_PASSWORD`,
  `INVENTORY_DB_PASSWORD`, `PAYMENTS_DB_PASSWORD`, `AUTH_DB_PASSWORD`, `JWT_SECRET`,
  `TEST_USERS_PASSWORD`, `SVC_ORDERS_PASSWORD`, `GRAFANA_ADMIN_PASSWORD`,
  `DEBEZIUM_DB_PASSWORD`, `STREAMING_DB_PASSWORD`, `LAKE_DB_PASSWORD` (compte de raw-ingestion),
  `LAKE_PSEUDONYM_KEY` (clé du code qui remplace l'email client dans le Data Lake).
- **Un mot de passe par compte technique** : si l'un fuit, les autres restent sûrs.
- `JWT_SECRET` est partagé entre auth (qui signe) et Kong + chaque service (qui vérifient).
  Dans `kong.yml`, il est écrit `${JWT_SECRET}` et remplacé au démarrage du conteneur.
- Le connecteur Debezium lit son mot de passe avec `${env:DEBEZIUM_DB_PASSWORD}` : rien en clair dans le JSON.
- Les scripts de backup tournent **dans** les conteneurs : aucun mot de passe ne passe par la ligne de commande de la machine.

---

## 7. Volet 1 — Les bases de données

### 7.1 Pourquoi deux bases ?

| Donnée | Base | Pourquoi |
|---|---|---|
| Commandes, stock, paiements, comptes | **PostgreSQL** | données liées entre elles, transactions ACID obligatoires (on ne vend pas deux fois la même unité, on n'encaisse pas deux fois) → **CP** dans CAP |
| Catalogue produits | **MongoDB** | chaque catégorie a des attributs différents (une RAM a une fréquence, une carte graphique une VRAM…) → document JSON flexible, beaucoup de lectures, recherche texte |

Détails : ADR-001 (Postgres) et ADR-002 (MongoDB).

### 7.2 PostgreSQL : un schéma et un compte par service

| Schéma | Tables | Compte (rôle Postgres) | Utilisé par |
|---|---|---|---|
| `orders` | customers, orders (partitionnée), order_items | `orders_svc` | service orders |
| `inventory` | warehouses, stock, reservations, reservation_items, stock_alerts | `inventory_svc` | service inventory |
| `payments` | payments | `payments_svc` | service payment |
| `auth` | users, refresh_tokens, roles, user_roles | `auth_svc` | service auth |

Comptes techniques en plus :
- `debezium_svc` : `REPLICATION` + `SELECT` sur `inventory.stock` et `orders.orders` uniquement (il lit, n'écrit jamais) ;
- `streaming_svc` : `INSERT` sur `inventory.stock_alerts` uniquement (Spark ne peut qu'ajouter des alertes).

C'est le **principe du moindre droit** : `orders_svc` ne peut même pas lire le schéma `inventory`.

> Attention, il y a **trois sens au mot « rôle »** dans le projet :
> 1. **rôle Postgres** (`orders_svc`…) = le compte avec lequel un service se connecte à la base ;
> 2. **rôle RBAC** (`admin`, `logistics`…) = ce qu'un utilisateur a le droit de faire, écrit dans son JWT ;
> 3. **libellé à l'écran** (« Responsable catalogue »…) = simple affichage dans le front.

### 7.3 Les tables, une par une

**orders.customers** — `id`, `name`, `email` (unique), `user_id` (unique, = le `sub` du JWT, **pas de clé étrangère** car `auth` est un autre service ; NULL pour les clients de test sans compte).

**orders.orders** — `id`, `customer_id` (FK → customers), `status`, `total_cents` (≥ 0), `created_at`.
- `status` ∈ `pending`, `paid`, `payment_failed`, `preparing`, `shipped`, `delivered`, `cancelled` (CHECK).
- Les montants sont en **centimes entiers** (jamais de flottant pour de l'argent : 0,1 + 0,2 ≠ 0,3).
- **Partitionnée par mois** (voir 7.5). Clé primaire `(id, created_at)`.

**orders.order_items** — `id`, `order_id`, `order_created_at` (pour pointer vers la bonne partition), `product_id`, `quantity` (> 0), `unit_price_cents` (≥ 0, **prix figé au moment de la commande** : si le prix change dans le catalogue, l'ancienne commande ne change pas).

**inventory.warehouses** — `id`, `name` (unique), `capacity_units` (≥ 0). Données de test : Entrepôt Paris (5000), Entrepôt Lyon (3000).

**inventory.stock** — clé primaire `(product_id, warehouse_id)`, `quantity` (CHECK ≥ 0 : **le stock ne peut jamais devenir négatif**, c'est la base qui le garantit). `product_id` n'a pas de FK : le produit est dans MongoDB. Le lien est vérifié par le Data Lake (règle `produit_inconnu`). `REPLICA IDENTITY FULL` pour que Debezium ait l'ancienne quantité.

**inventory.reservations** — `id` (UUID), `idempotency_key` (unique), `request_hash`, `order_id`, `status` ∈ `reserved`, `confirmed`, `released`, `created_at`, `updated_at`.

**inventory.reservation_items** — `(reservation_id, product_id, warehouse_id)`, `quantity` > 0, FK vers reservations et vers stock.

**inventory.stock_alerts** — écrite par Spark : `event_id` (clé, `lsn:produit:entrepôt`), `level` ∈ `critique`/`rupture`, `product_id`, `warehouse_id`, `quantity_before`, `quantity_after`, `threshold`, `event_time`, `detected_at`. Index sur `event_time DESC`.

**payments.payments** — `id`, `order_id`, `amount_cents`, `status` ∈ `pending`, `completed`, `refused`, `refunded`, `idempotency_key` (unique), `request_hash`, `refusal_reason`, `created_at`.
- **Index unique partiel** `payments_one_completed_per_order_uq` sur `order_id WHERE status = 'completed'` :
  **une commande ne peut être encaissée qu'une fois**, même si deux requêtes arrivent en même temps. Plusieurs refus restent possibles.

**auth.users** — `id`, `email` (unique), `password_hash` (bcrypt), `is_active`, `created_at`, `totp_secret`, `totp_enabled`.
**auth.refresh_tokens** — `user_id` (FK, `ON DELETE CASCADE`), `token_hash` (sha256, unique), `expires_at`.
**auth.roles** — `name` unique (les 6 rôles). **auth.user_roles** — table de liaison (un utilisateur peut avoir plusieurs rôles).

### 7.4 Les scripts d'initialisation (`database/postgres/`)

Exécutés **dans l'ordre alphabétique** par l'image Postgres au premier démarrage.

| Script | Ce qu'il fait |
|---|---|
| `01-schema.sql` | crée les 4 schémas, toutes les tables, contraintes, index de base |
| `02-roles.sh` | crée `orders_svc`, `inventory_svc`, `payments_svc`, `auth_svc`, chacun limité à son schéma (`.sh` car il lit les mots de passe dans l'environnement) |
| `03-seed.sql` | données de test : 5 clients, 2 entrepôts, stock des 10 produits, 7 commandes et leurs lignes, paiements |
| `04-users.sh` | comptes de test (bcrypt via `pgcrypto`) + leurs rôles + `svc-orders` + la fiche client liée à `client@…` |
| `05-inventory-reservations.sql` | modèle de réservation (mise à niveau d'une base existante incluse) |
| `06-debezium.sh` | compte `debezium_svc`, publication `dbz_publication` sur `inventory.stock`, `REPLICA IDENTITY FULL` |
| `07-payments.sql` | idempotence des paiements, statuts autorisés, index « payé une seule fois » |
| `08-orders-partition.sql` | transforme `orders.orders` en table partitionnée par mois (dans une transaction) |
| `09-stock-alerts.sh` | table `inventory.stock_alerts` + compte `streaming_svc` |
| `10-orders-cdc.sh` | publication `dbz_orders_publication` sur `orders.orders` (`publish_via_partition_root = true`) |

Sur une base **déjà créée**, on applique un nouveau script à la main (sans `down -v`), par ex. :
`docker exec -i market-postgres psql -U market -d market -v ON_ERROR_STOP=1 < database/postgres/08-orders-partition.sql`.

### 7.5 Le partitionnement des commandes

- `orders.orders` est découpée **par mois** (`PARTITION BY RANGE (created_at)`).
- Le script crée **25 partitions** : de 12 mois avant à 12 mois après la date du jour (`orders_2026_12`…), plus une partition **`orders_default`** (filet de sécurité : une date hors plage n'empêche pas la commande).
- Postgres impose que la **clé primaire contienne la colonne de découpage** → PK `(id, created_at)`. D'où `order_items.order_created_at`.
- Intérêt : une requête « commandes de décembre » ne lit **que** la partition de décembre (*partition pruning*) ; archiver un vieux mois = détacher une partition, sans `DELETE` massif.
- Limite assumée : les mois suivants doivent être créés par un job mensuel (ou `pg_partman`) — pas encore automatisé.
- Le script tourne dans **une transaction** (`BEGIN … COMMIT`) : s'il échoue, rien n'est modifié.

### 7.6 Les index

| Index | Pour quelle requête |
|---|---|
| `orders_customer_id_idx` | « les commandes d'un client » (onglet Commandes du client) |
| `orders_created_at_idx` | commandes par date (dashboard, partitions) |
| `order_items_order_id_idx` | les lignes d'une commande |
| `stock_warehouse_id_idx` | stock d'un entrepôt (taux de remplissage) |
| `reservations_order_id_idx` | réservation d'une commande |
| `stock_alerts_event_time_idx` | dernières alertes |
| index unique partiel paiements | une seule commande encaissée |
| Mongo : index **texte** sur `name` + `description` | recherche du catalogue |
| Mongo : index sur `category` | filtre par catégorie |
| Mongo : index **unique** sur `product_id` | pas deux produits avec le même id |

Preuve d'efficacité : `scripts/explain_demo.sql` (voir section 18).

### 7.7 MongoDB : le catalogue

- Base `market_catalog`, collection `catalog`.
- **Validation de schéma** (`$jsonSchema`, `validationLevel: strict`) : champs obligatoires `product_id` (int ≥ 1), `name`, `category`, `price_cents` (int ≥ 0), `status` (`active`/`inactive`), `attributes` (objet libre) ; optionnels `tags` (tableau de textes), `description`, `indexed_at` (date).
  → Mongo est flexible **sur `attributes`**, mais strict sur ce qui est commun à tous les produits.
- 10 produits de test (Ryzen 5 7600, Core i5-14600K, RTX 4060, RX 7800 XT, RAM DDR5 32 Go, SSD 990 Pro, carte mère B650, alim RM750e, boîtier North, ventirad NH-D15).
- Compte `catalog_svc` (créé par `99-catalog-user.js`) : `readWrite` sur `market_catalog` seulement.
- `product_id` est un **entier** partagé avec Postgres (stock, lignes de commande) ; les nouveaux ids viennent d'un **compteur**.

---

## 8. Volet 3 — Les microservices et l'API

Tous en **Node 22**, chacun avec son `Dockerfile`, son `README.md`, ses tests et (pour les REST) un fichier **OpenAPI** (`openapi.yaml`) validé en CI par `redocly lint`.

### 8.1 auth-service (port 4003)

| Route | Rôle |
|---|---|
| `POST /v1/auth/register` | crée un compte, **toujours** avec le rôle `customer` (on ne choisit pas son rôle) |
| `POST /v1/auth/login` | email + mot de passe → `{ token, refreshToken }` (ou `{ mfaToken }` si 2FA active) |
| `POST /v1/auth/refresh` | refresh token → nouveau JWT + **nouveau** refresh token (l'ancien est détruit : rotation) |
| `POST /v1/auth/logout` | supprime le refresh token |
| `POST /v1/auth/2fa/setup` | génère le secret TOTP (QR code) — avec un JWT |
| `POST /v1/auth/2fa/enable` | active la 2FA après un premier code valide |
| `POST /v1/auth/2fa/verify` | `mfaToken` + code à 6 chiffres → les vrais jetons |

Code : `server.js` → `controllers/auth-controllers.js` → `services/auth-services.js` → `repositories/auth-repositories.js`. Détails sécurité en section 9.

### 8.2 catalog (port 4000, GraphQL)

Une seule URL : `POST /graphql`.

```graphql
# Lire (public, même sans compte)
query { products(category: "GPU", search: "RTX") { productId name priceCents status tags attributes } }
query { product(productId: 3) { name description attributes indexedAt } }

# Écrire (admin, catalog_manager) — JWT obligatoire
mutation { createProduct(input: {...}) { productId } }
mutation { updateProduct(productId: 3, input: {...}) { productId } }
mutation { archiveProduct(productId: 3) { status } }
mutation { deleteProduct(productId: 3) { status } }   # suppression LOGIQUE → status inactive
```

- `products` filtre par défaut sur `status = active`.
- `deleteProduct` **n'efface pas** : un produit déjà commandé doit rester lisible depuis l'historique.
- Pourquoi GraphQL ici ? Le front choisit les champs dont il a besoin (liste légère vs fiche complète) et les `attributes` varient selon la catégorie.
- Comme `/graphql` est **public dans Kong**, c'est le service catalog qui vérifie le JWT pour les mutations (401 sans jeton, 403 mauvais rôle).

### 8.3 inventory (port 4001, REST)

| Route | Rôles | Ce qu'elle fait |
|---|---|---|
| `GET /v1/warehouses` | admin, analyst, logistics | liste des entrepôts |
| `POST /v1/warehouses` | admin, logistics | créer un entrepôt |
| `GET /v1/stock?productId=&warehouseId=` | admin, catalog_manager, analyst, logistics, service_account | lire le stock |
| `PUT /v1/stock` `{productId, warehouseId, quantity}` | admin, logistics, service_account | fixer une quantité |
| `GET /v1/stock/alerts` | admin, catalog_manager, analyst, logistics | alertes en direct écrites par Spark |
| `POST /v1/reservations` (+ `Idempotency-Key`) | admin, service_account | réserver plusieurs lignes **d'un coup** |
| `GET /v1/reservations/{id}` | admin, service_account | lire une réservation |
| `POST /v1/reservations/{id}/confirm` | admin, service_account | paiement réussi → réservation définitive |
| `POST /v1/reservations/{id}/release` | admin, service_account | Saga : rendre le stock |

- Une réservation multi-lignes est **atomique** : si une seule ligne manque de stock, rien n'est réservé → **409 `INSUFFICIENT_STOCK`**.
- Réserver = **retirer** la quantité de `inventory.stock` (le stock affiché est le stock disponible). `release` la remet.
- Les routes `/v1/reservations` **ne sont pas routées par Kong** : seul orders les appelle, sur le réseau Docker.

### 8.4 payment (port 4004, REST, jamais exposé)

| Route | Rôle | Ce qu'elle fait |
|---|---|---|
| `POST /v1/payments` (+ `Idempotency-Key`) | **service_account uniquement** (même admin reçoit 403) | encaisser |
| `GET /v1/payments/{id}` | service_account | lire un paiement |

- Paiement **simulé** : refusé au-dessus de **200 €** → réponse **201** avec `status: refused`, `refusalReason: AMOUNT_ABOVE_LIMIT` (un refus est un résultat métier normal, pas une erreur technique).
- Même clé + même demande rejouée → **200** avec le paiement d'origine (jamais encaissé deux fois).
- Même clé + demande **différente** → **409 `IDEMPOTENCY_KEY_REUSED`** (grâce à `request_hash`).
- Commande déjà payée → **409 `ORDER_ALREADY_PAID`** (index unique partiel).

### 8.5 orders (port 4002, REST) — le chef d'orchestre

| Route | Rôles | Ce qu'elle fait |
|---|---|---|
| `GET /v1/orders` | admin, analyst, logistics, service_account, customer (**les siennes**) | liste |
| `GET /v1/orders/{id}` | idem (customer : la sienne, sinon **404**) | détail + lignes |
| `POST /v1/orders` | admin, service_account, customer (pour lui-même) | **lance la Saga** |
| `PUT /v1/orders/{id}` | admin, logistics, service_account | changer le statut (preparing, shipped, delivered…) |
| `POST /v1/customers/me` | customer | créer sa fiche client liée à son compte |
| `GET /v1/dashboard/summary` | rôles internes | chiffres du jour (Vue d'ensemble) |
| `GET /v1/recommendations?productId=` | rôles humains | « souvent achetés ensemble » (bonus) |
| `GET /v1/forecast/stockouts` | admin, catalog_manager, analyst, logistics | prévision des ruptures (bonus) |
| `GET /metrics` | (réseau Docker, pour Prometheus) | métriques de la Saga |

Organisation : `controllers/order-controller.js`, `services/order-service.js` (la Saga),
`repositories/order-repository.js`, `clients/` (`auth-client.js`, `catalog-client.js`,
`inventory-client.js`, `payment-client.js`, `service-call.js` = la résilience), `metrics.js`.

**Pourquoi un customer reçoit 404 et pas 403 sur la commande d'un autre ?** Pour ne pas révéler
qu'elle existe (on ne donne aucune information à un curieux qui teste des id).

**Le prix vient toujours du serveur** : le client envoie `productId` + `quantity`, orders demande
le prix au catalogue. Un client ne peut pas tricher en envoyant son propre prix.

---

## 9. Sécurité : authentification, JWT, 2FA, RBAC

### 9.1 Le parcours de connexion

```
1. POST /v1/auth/login {email, password}
2. auth compare le mot de passe avec le hash bcrypt (coût 10)
3. auth renvoie :
     token        = JWT signé HS256, 15 min : { sub: <id>, roles: [...], iss: "market-auth", exp }
     refreshToken = 32 octets aléatoires (hex), 7 jours, stocké en base sous forme de HASH sha256
4. Le front envoie  Authorization: Bearer <token>  à chaque appel
5. Kong vérifie la signature + l'expiration → 401 si problème
6. Le service vérifie le rôle (requireRole) → 403 si pas le droit
7. À expiration : POST /v1/auth/refresh {refreshToken} → nouveau couple (rotation)
8. POST /v1/auth/logout → le refresh token est supprimé
```

Points à savoir expliquer :
- **Le JWT ne contient aucune donnée personnelle** (pas d'email, pas de nom) : seulement `sub`, `roles`, `iss`, `exp`. Un JWT n'est que **signé**, pas chiffré : n'importe qui peut le décoder.
- **Pourquoi 15 min ?** Un JWT ne peut pas être révoqué : s'il est volé, il ne sert que 15 min. Le refresh token, lui, est révocable (en base).
- **Pourquoi hacher le refresh token ?** Si la base fuit, les jetons volés sont inutilisables (comme un mot de passe).
- **Rotation** : chaque refresh token ne sert qu'une fois.
- **bcrypt** : lent volontairement + sel aléatoire → les attaques par dictionnaire sont coûteuses.
- **`iss`** : Kong choisit la clé de vérification d'après `iss = market-auth`.

### 9.2 La double authentification (bonus)

- TOTP (codes à 6 chiffres qui changent toutes les 30 s, Google Authenticator…), bibliothèque **otplib**.
- Activation : `2fa/setup` (secret + QR) puis `2fa/enable` (premier code valide) — **seulement sur son propre compte** (l'id vient du `sub` du JWT, jamais du corps de la requête).
- Ensuite, le login renvoie un **`mfaToken`** (5 min, `iss: market-auth-mfa`, **sans rôle**) au lieu des jetons. Kong le refuse (mauvais `iss`), il ne sert qu'à `2fa/verify`.
- `service_account` est exclu (un programme n'a pas de téléphone).
- Côté front : `features/auth/TwoFactorDialog.jsx`.

### 9.3 Les 6 rôles (RBAC)

| Rôle | Qui | En résumé |
|---|---|---|
| `admin` | administrateur | presque tout (sauf encaisser un paiement) |
| `catalog_manager` | responsable catalogue | écrit le catalogue, lit stock, dashboard, prévision |
| `analyst` | analyste | lit tout (commandes, stock, entrepôts), n'écrit rien |
| `logistics` | logisticien | stock, entrepôts, statut des commandes |
| `service_account` | le programme orders | réserver/rendre du stock, payer (Saga) |
| `customer` | client du site | catalogue, ses commandes, passer commande |

Matrice complète : `docs/rbac.md`.

### 9.4 Où chaque contrôle est fait

| Contrôle | Où | Code |
|---|---|---|
| Jeton présent, signature valide, non expiré | Kong (plugin `jwt`) | **401** |
| Trop d'appels (100/min par IP) | Kong (`rate-limiting`) | **429** |
| Le rôle a le droit | chaque service (`security/require-role.js`) | **403** |
| La ressource appartient au client | service orders | **404** |

- **Défense en profondeur** : même si quelqu'un contourne Kong (réseau Docker), chaque service revérifie le JWT et le rôle.
- **Chaque refus 401/403 est écrit dans les logs** (ligne JSON : date, utilisateur, action).
- **Le front cache les boutons inutiles** (`lib/auth/permissions.js`, copie de `rbac.md`), mais **ce n'est pas une sécurité** : la vraie vérification est côté serveur.

### 9.5 Les comptes de test

Créés par `04-users.sh`, tous avec le mot de passe `TEST_USERS_PASSWORD` du `.env` :
`admin@marketchicken.com`, `catalogue@…`, `analyste@…`, `logistique@…`, `client@…`.
Le compte technique `svc-orders@marketchicken.com` a son **propre** mot de passe (`SVC_ORDERS_PASSWORD`) : c'est la « clé d'API » du service orders.

---

## 10. Kong, la passerelle d'API

Fichier : `gateway/kong.yml`. Mode **DB-less** (sans base de données) : toute la config est dans ce fichier, versionnée dans Git.

| Service Kong | Routes | Plugin jwt ? |
|---|---|---|
| auth | `/v1/auth` | **non** (c'est là qu'on obtient le jeton) |
| orders | `/v1/orders`, `/v1/customers`, `/v1/dashboard`, `/v1/recommendations`, `/v1/forecast` | oui (`claims_to_verify: [exp]`) |
| inventory | `/v1/stock`, `/v1/warehouses` | oui |
| catalog | `/graphql` | **non** (catalogue public ; catalog vérifie lui-même les mutations) |

Plugins globaux : `rate-limiting` (100/min par IP, compteur local), `prometheus` (métriques par service, code, latence sur `:8100/metrics`), `cors` (autorise `http://localhost:5173` avec les en-têtes `Authorization` et `Content-Type`).

**Ce que Kong n'expose pas** : `/v1/reservations` (inventory) et tout payment. Ces appels internes passent par le réseau Docker.

**Pourquoi une passerelle ?** Un seul point d'entrée, une seule URL pour le front, la sécurité commune (jeton, quota, CORS) écrite une fois au lieu de cinq, et des métriques de tout le trafic au même endroit. Détails : ADR-003.

---

## 11. La Saga de commande et la résilience

### 11.1 Le problème

Une commande touche **trois services avec trois bases** (orders, inventory, payment). Pas de
transaction commune possible entre bases différentes. Solution : une **Saga orchestrée** —
une suite d'étapes locales, chacune avec une **action de compensation** pour annuler.

### 11.2 Les étapes (`services/order-service.js`)

```
POST /v1/orders  { items: [{ productId, quantity }] }

1. Prix         : orders demande au catalogue (GraphQL) le prix de chaque produit
                  → total calculé PAR LE SERVEUR
2. Entrepôt     : orders demande à inventory un entrepôt qui a assez de stock pour chaque produit
                  → pas assez nulle part : 409, rien n'est créé
3. Création     : commande + lignes en "pending", dans UNE transaction Postgres
4. Réservation  : POST inventory /v1/reservations   Idempotency-Key: order-<id>-reserve
                  → échec : commande "cancelled"
5. Paiement     : POST payment /v1/payments         Idempotency-Key: order-<id>-pay
     ├─ accepté          → POST /reservations/{id}/confirm → commande "paid"            (201)
     ├─ refusé (> 200 €) → POST /reservations/{id}/release → "payment_failed"            (compensation)
     ├─ jamais envoyé    → release → "cancelled"                                         (ex. payment éteint)
     └─ PEUT-ÊTRE envoyé → reste "pending", stock gardé, réponse 503                     (timeout / 5xx)
```

**Le cas « peut-être envoyé » est le plus subtil** : si payment a reçu la demande mais que la
réponse s'est perdue, on ne sait pas si l'argent a été pris. Rendre le stock serait dangereux
(on vendrait un produit peut-être payé). On laisse donc la commande `pending` avec son stock
réservé, une alerte Grafana « paiement incertain » se déclenche, et grâce à l'idempotence, rejouer
le paiement avec la **même clé** ne débitera jamais deux fois.

### 11.3 L'idempotence

**Idempotent** = rejouer la même demande donne le même résultat, sans effet en double.
- Clé `Idempotency-Key` dans l'en-tête, unique en base (`reservations.idempotency_key`, `payments.idempotency_key`).
- `request_hash` = empreinte de la demande : même clé avec un contenu différent → 409.
- Les clés sont **dérivées de l'id de commande** (`order-42-reserve`, `order-42-pay`) : un retry automatique réutilise forcément la même.

### 11.4 La résilience (`clients/service-call.js`)

| Mécanisme | Réglage | Pourquoi |
|---|---|---|
| **Timeout** | 3000 ms par appel (DNS : 1000 ms) | ne jamais attendre indéfiniment un service mort |
| **Retry** | 3 tentatives, attente 200 ms puis 400 ms (*backoff*) | une panne d'une seconde ne fait pas échouer la commande |
| **Pas de retry** sur 400 et 409 | — | erreur de la demande, réessayer ne changera rien |
| **Disjoncteur** (*circuit breaker*) | s'ouvre après 5 échecs d'affilée, reste ouvert 30 s, puis `half_open` (un essai) | ne plus marteler un service en panne, répondre vite (503) |
| **Bulkhead** (cloison) | un disjoncteur **par service appelé** | une panne de payment n'empêche pas d'appeler inventory |
| **Jeton de service** | `svc-orders` se connecte seul, renouvelle son JWT 1 min avant expiration | appels internes authentifiés |

Démo : `docker compose stop payment`, passer 5 commandes → 503 et disjoncteur ouvert (panneau rouge Grafana, alerte en < 1 min). `docker compose start payment` : 30 s plus tard la commande suivante referme le circuit.
Script automatique : `node scripts/saga-e2e.mjs` (et `--panne` pour le scénario avec payment arrêté).

---

## 12. Volet 2 — Le Data Lake

### 12.1 Les briques

- **RustFS** : stockage objet compatible **S3** (comme AWS S3, mais en local). Bucket privé `market-data`. Console sur :9101.
- **Delta Lake 3.3** : format de table au-dessus de fichiers Parquet, avec un **journal de transactions** (`_delta_log`) → transactions ACID, versions, time-travel, `MERGE`.
- **Spark 3.5 (PySpark)** : moteur de calcul distribué qui lit/écrit ces tables.

### 12.2 Les deux jobs batch (profil `data`)

**1. `raw-ingestion`** (Node, `data/raw-ingestion`) — copie brute **sans rien modifier** :
- Postgres : **seulement le schéma `inventory`** (warehouses, stock, reservations…). Auth, commandes, paiements sont **exclus** → aucune donnée client dans le lac.
- Mongo : la collection `catalog` en **Extended JSON canonique** (garde les types ObjectId, dates, int32).
- Format **NDJSON** (un objet JSON par ligne), rangé par date et lancement :
  `raw/postgres/inventory/<table>/ingestion_date=<date>/run_id=<id>.ndjson`
- Un **manifeste** `raw/_manifests/<id>.json` est écrit **en dernier** : s'il manque, le lancement est incomplet. Rien n'est jamais écrasé.

**2. `lake-transform`** (Spark + Delta, `data-engineering/spark/batch`) :

| Zone | Emplacement | Contenu |
|---|---|---|
| **raw** | `raw/…` | copie brute (NDJSON), jamais modifiée |
| **staging** | `staging/inventory/warehouses`, `…/stock`, `staging/catalog/products` | données typées et contrôlées (Delta) |
| staging | `staging/_rejects` | lignes refusées + raison + ligne d'origine, jamais supprimées |
| **curated** | `curated/stock_enriched` | stock + nom/catégorie du produit + nom de l'entrepôt + valeur |
| **consumption** | `consumption/warehouse_fill_rate` | taux de remplissage par entrepôt, alerte > 90 %, « Nominal » / « Saturation proche » |

Chaque zone est calculée **uniquement depuis la précédente**.

### 12.3 La qualité des données

| Jeu | Règles (code du rejet) |
|---|---|
| warehouses | `id_invalide`, `nom_vide`, `capacite_invalide`, `doublon_id` |
| products | `product_id_invalide`, `nom_vide`, `categorie_vide`, `prix_invalide`, `statut_inconnu`, `doublon_product_id` |
| stock | `product_id_invalide`, `warehouse_id_invalide`, `quantite_invalide`, `doublon_cle`, `entrepot_inconnu`, **`produit_inconnu`** |

- `produit_inconnu` vérifie que le produit du stock (Postgres) existe dans le catalogue (Mongo) : c'est **ici** qu'on contrôle le lien entre les deux bases (pas de FK possible entre elles).
- Un mauvais type (`"12.5"` pour un entier) est **rejeté**, pas transformé en null en silence.
- **Seuil bloquant** : si un jeu est vide ou a **plus de 10 % de rejets** (`QUALITY_MAX_REJECT_RATE`), le job s'arrête (code 2) **sans toucher** curated ni consumption. L'écran garde les derniers chiffres fiables. Les rejets et le rapport sont quand même écrits.
- Rapport par lancement : `_quality/run_id=<id>.json`.

### 12.4 Catalogue de données et time-travel

- `_catalog/data_catalog.json` : chaque table avec sa zone, son format, son origine, son responsable (champ `owner`), sa date de mise à jour, son nombre de lignes, sa version Delta, la description de chaque colonne (définies dans `lake/tables.py`).
  Commande : `lake-transform catalog` (ou `--json`).
- **Time-travel** : chaque écriture = une nouvelle version. `userMetadata` dit de quel lancement raw elle vient.
  - `history <table>` : les versions ;
  - `show <table> --version 0` (ou `--timestamp …`) : relire une version passée (`versionAsOf`) ;
  - `restore <table> --version 0` : revenir en arrière (`restoreToVersion`), enregistré comme **nouvelle** version — rien n'est effacé.
- Tables disponibles : `staging.warehouses`, `staging.products`, `staging.stock`, `staging.rejects`, `curated.stock_enriched`, `consumption.warehouse_fill_rate`.

### 12.5 Démo jury

1. `raw-ingestion` puis `lake-transform` → entrepôts « Nominal ».
2. `PUT /v1/stock` (rôle logistics) : 4500 unités dans Paris.
3. Relancer les deux jobs → **ALERTE** : Paris rempli à 92,7 %.
4. `history` → 2 versions ; `show --version 0` → l'état d'avant.
5. `catalog` → les 4 zones et l'origine de chaque table.

Code : `lake/cli.py` (commandes), `pipeline.py` (enchaînement + seuil), `staging.py`, `quality.py`, `transforms.py`, `ejson.py`, `tables.py`, `config.py`.

---

## 13. Volet 4 — Le temps réel

### 13.1 Le principe : CDC (*Change Data Capture*)

Au lieu de demander au service inventory d'envoyer un message à chaque changement (risque de
**double écriture** : base modifiée mais message perdu), **Debezium lit le journal de
Postgres (WAL)**, là où Postgres note déjà toute modification. Rien n'est perdu, aucun code à
ajouter dans les services, et même un `UPDATE` tapé à la main en SQL est capté. (ADR-005 compare
4 options : publication par le service, outbox, CDC, polling.)

```
UPDATE inventory.stock → WAL Postgres → Debezium (Kafka Connect) → topic market.inventory.stock → Spark
```

Prérequis Postgres : `wal_level=logical`, une **publication** (liste des tables suivies), un
**slot de réplication** (« marque-page » dans le journal), `REPLICA IDENTITY FULL` (pour avoir l'ancienne valeur dans `before`).

### 13.2 Les deux connecteurs (`data-engineering/kafka/connectors/`)

| Connecteur | Table | Topic | Particularités |
|---|---|---|---|
| `inventory-stock.json` | `inventory.stock` | `market.inventory.stock` | `plugin.name: pgoutput` (intégré à Postgres), publication `dbz_publication`, `topic.prefix: market`, snapshot initial |
| `orders-status.json` | `orders.orders` | `market.orders.orders` | **4 colonnes seulement** (id, status, total_cents, created_at : aucune donnée client), `snapshot.mode: no_data`, `publish_via_partition_root` (les partitions mensuelles arrivent au nom de `orders.orders`), `topic.prefix: market-orders` + **RegexRouter** pour renommer le topic (deux connecteurs ne peuvent pas partager le même préfixe) |

Ils sont enregistrés automatiquement par `kafka-connect-init` au démarrage.
Un message Debezium contient `before` (ancienne ligne), `after` (nouvelle), `op` (c/u/d/r), `source.lsn` (position dans le journal), `ts_ms`.

**Garantie Kafka/Debezium : at-least-once** (au moins une fois) → un message peut arriver en double après une panne. C'est Spark qui dédoublonne (13.4).

### 13.3 Spark Structured Streaming (`stock-streaming`, profil `streaming`)

**Micro-batch toutes les 2 s** (`TRIGGER_SECONDS`). Cinq tables Delta :

| Table | Contenu |
|---|---|
| `raw/streaming/inventory_stock_events` | chaque message reçu, tel quel (+ topic, partition, offset, heure) |
| `consumption/stock_alerts` | alerte quand le stock **baisse** jusqu'au seuil : **`critique`** si quantité ≤ 19 (`LOW_STOCK_THRESHOLD`, « sous 20 » comme la page Stock), **`rupture`** à 0 |
| `consumption/stock_movements_30s` | par produit/entrepôt et **fenêtre fixe de 30 s** : unités sorties, entrées, nb de changements, dernière quantité |
| `raw/streaming/order_events` | chaque changement de statut de commande |
| `consumption/order_status_daily` | par jour (UTC) et statut : nombre de commandes et montant (expédiées, livrées…) |

Les alertes sont **aussi** :
- écrites dans les logs (`ALERTE STOCK`, lignes JSON) ;
- copiées dans **Postgres `inventory.stock_alerts`** (compte `streaming_svc`, `ON CONFLICT DO NOTHING`) → lues par `GET /v1/stock/alerts` → affichées dans l'onglet Stock (`LiveAlertsCard`) qui interroge toutes les **2 s**.

Une alerte n'est levée **que si le stock baisse** (une remontée de 3 à 5 n'alerte pas : le stock se reconstitue).

Le topic des commandes n'existe qu'après le premier changement de commande : le job s'abonne par **motif** (`subscribePattern`) et attend sans planter.

### 13.4 Garanties : exactly-once côté sortie

Kafka livre « au moins une fois » ; Spark rend le résultat « exactement une fois » :
- **Checkpoints** : Spark range ses offsets Kafka et son état dans un dossier checkpoint. Après un crash, il reprend exactement où il en était.
- **`event_id = lsn:produit:entrepôt`** : identifiant unique d'un changement → un doublon a le même id.
- **Watermark de 1 min** : Spark garde en mémoire les ids vus pendant 1 min pour éliminer les doublons, puis les oublie (sinon la mémoire grossirait sans fin).
- **Écritures Delta idempotentes** : `txnAppId` / `txnVersion` → si un micro-batch est rejoué, Delta l'ignore.
- **MERGE** pour les fenêtres de 30 s et le résumé quotidien (mise à jour au lieu d'ajout en double).
- Côté Postgres : clé primaire `event_id` + `ON CONFLICT DO NOTHING`.
- `failOnDataLoss=false` : si des messages ont été supprimés de Kafka (rétention), le job continue au lieu de s'arrêter.

### 13.5 Latence mesurée

De l'`UPDATE` dans Postgres à l'API : **0,6 à 4 s**, + jusqu'à 2 s de rafraîchissement de l'écran → **moins de 5 s** en pratique (objectif de la slide Logistique).

### 13.6 Pourquoi pas de streaming partout ? (ADR-006)

L'analyste et le responsable catalogue n'ont pas besoin d'une donnée à la seconde : le batch du Data Lake suffit et coûte beaucoup moins cher. Le temps réel est réservé à ce qui est urgent (rupture de stock, logistique).

### 13.7 Commandes utiles

```bash
docker compose --profile streaming up -d --build stock-streaming
docker compose logs -f stock-streaming
docker compose run --rm stock-streaming count
docker compose run --rm stock-streaming show alerts | movements | events | order_status | order_events
```

---

## 14. Observabilité

Trois questions, trois outils :
- **Métriques** (Prometheus + Grafana) : *est-ce que ça va ? combien ?*
- **Traces** (Jaeger) : *où ça coince, pour CETTE requête ?*
- **Logs** (`docker compose logs`) : *que s'est-il passé exactement ?*

### 14.1 Prometheus (`observability/prometheus.yml`, toutes les 15 s)

| Source | Ce qu'elle mesure |
|---|---|
| Kong (`kong:8100`) | requêtes, codes HTTP, refus 401/403/429, temps de réponse, par service |
| kafka-exporter (`:9308`) | brokers joignables, messages par topic |
| Spark (`stock-streaming:9108`) | retard sur Kafka (`maxOffsetsBehindLatest`), lignes/s, durée des micro-batchs, alertes levées |
| orders (`orders:4002/metrics`) | étapes de la Saga, compensations, état des disjoncteurs, échecs/retries vers inventory et payment |

Spark ne range pas ses offsets dans un *consumer group* Kafka (ils sont dans son checkpoint) : le
lag Kafka classique ne le voit pas, donc le job publie **lui-même** son retard.

### 14.2 Grafana (http://localhost:3000, compte `admin` / `GRAFANA_ADMIN_PASSWORD`)

Chargé automatiquement (*provisioning*) au démarrage, dossier *Market* :
- **Market : plateforme** (8 panneaux) : trafic, sécurité (401/403/429), erreurs 5xx, temps de réponse vus par Kong ;
- **Market : temps réel (Kafka, Spark, Saga)** (24 panneaux) : flux Kafka, retard et débit Spark, issues de la Saga (payée, refusée, annulée, incertaine), compensations, disjoncteurs.

**6 alertes** (`observability/grafana/provisioning/alerting/alertes.yml`) :

| Alerte | Quand |
|---|---|
| Kong : trop d'erreurs 5xx | > 0,05 erreur/s pendant 2 min |
| orders : disjoncteur ouvert | orders n'appelle plus inventory ou payment |
| Saga : paiement incertain | commande `pending` avec stock réservé (payment n'a pas répondu à temps) |
| Kafka injoignable | aucun broker pendant 1 min |
| Spark Streaming arrêté | le job ne répond plus pendant 1 min |
| Spark Streaming en retard | > 1000 messages en attente pendant 2 min |

Aucun point de contact (mail, Slack) : les alertes se lisent dans Grafana.

### 14.3 Jaeger (http://localhost:16686)

- Les 5 services Node envoient leurs traces en **OTLP** (`http://jaeger:4318`) grâce à l'**auto-instrumentation OpenTelemetry** chargée au démarrage (aucun code métier modifié), réglée par les variables `OTEL_*` (bloc `x-otel-env` de `compose.yaml`).
- Tracé : requêtes reçues, appels `fetch` entre services, requêtes Postgres et Mongo, GraphQL.
- L'en-tête **`traceparent`** relie les services : **une commande = une seule trace** (orders → catalog → inventory → payment).
- Démo de panne : arrêter payment, passer une commande → trace rouge, `dns.lookup` de payment en échec ×3, puis la compensation (`release`) et la commande `cancelled`.
- Limites : traces en mémoire (perdues au redémarrage de Jaeger), Kong non instrumenté.

### 14.4 Logs

Lignes JSON : refus 401/403 (date, utilisateur, action), étapes de la Saga, `ALERTE STOCK` de Spark.
`docker compose logs -f <service>`.

### 14.5 Page « État des services » (front)

Sonde chaque brique **via Kong** : passerelle (`/`), auth (`POST /v1/auth/refresh` vide → répond = vivant), catalog (`{ __typename }`), inventory (`GET /v1/stock?productId=1`), orders…

---

## 15. Le frontend

- **React 19 + Vite** (serveur de dev sur :5173), **React Router 8**, **TanStack React Query 5** (cache + rafraîchissement automatique des données), icônes **lucide-react**, police Inter.
- Aucune bibliothèque de composants : composants maison dans `components/ui/` (Badge, Button, Card, Dialog, Table, Toast…) + CSS Modules (`*.module.css`), thème clair/sombre (`ThemeProvider`).

Organisation :

```
src/
  app/            App.jsx (routes), RouteGuards.jsx (accès par permission), navigation.js (menu)
  features/
    auth/         LoginPage, TwoFactorDialog
    catalog/      CatalogPage, ProductDrawer (fiche), ProductFormDialog (créer/modifier)
    dashboard/    DashboardPage, HourlyOrdersChart, CategoryValueChart
    inventory/    InventoryPage, StockWidgets, InventoryDialogs, LiveAlertsCard (alertes Spark)
    orders/       OrdersPage, OrderDialogs, OrderStatusBadge
    logistics/    LogisticsPage, StockForecastCard (bonus prévision)
    status/       StatusPage (État des services)
    errors/       pages 403 / 404
  lib/
    api/          http.js (fetch + jeton + refresh auto), health.js (sondes)
    auth/         session.js, permissions.js
    queries.js    toutes les requêtes React Query
```

**La session** (`lib/auth/session.js`) :
- le **JWT reste en mémoire** (variable JS) → pas dans `localStorage`, moins exposé au vol par script ;
- le **refresh token** est dans `localStorage` (`marketos.session`) pour survivre à un rechargement ;
- sur un **401**, `http.js` tente **un seul** refresh (partagé si plusieurs appels échouent en même temps) puis rejoue la requête ; si le refresh échoue → déconnexion.

**Rafraîchissement automatique** (`refetchInterval`) : alertes de stock toutes les **2 s**, écran Logistique et prévision régulièrement, autres données toutes les 30 s.

**Permissions** : `can(claims, 'stock.write')` masque menus et boutons ; `RouteGuards` bloque une page non autorisée (page 403). Rappel : affichage seulement, la sécurité est côté serveur.

Lancer : `cd frontend && npm install && npm run dev` → http://localhost:5173.

---

## 16. Les bonus

| Bonus | Où | Principe |
|---|---|---|
| **Double authentification** | auth-service, `TwoFactorDialog` | TOTP, `mfaToken` 5 min (voir 9.2) |
| **Recommandations** « souvent achetés ensemble » | `GET /v1/recommendations?productId=`, fiche produit | produits présents dans les mêmes commandes que le produit regardé (classés par nombre de commandes communes, `reason: bought_together`), complétés par des produits de la même catégorie s'il n'y en a pas assez |
| **Prévision des ruptures** | `GET /v1/forecast/stockouts`, `StockForecastCard` (Logistique) | voir ci-dessous |
| **Alertes de stock en direct** | Spark → `stock_alerts` → `LiveAlertsCard` | < 5 s |
| **Traces distribuées** | Jaeger | une commande = une trace |

**Prévision des ruptures** :
- rythme de vente = quantités vendues sur **28 jours** et sur **7 jours** (le plus récent pèse : une accélération est vue vite) ;
- **jours avant rupture** = stock / ventes par jour → **date de rupture estimée** ;
- **quantité à commander** pour couvrir **30 jours** ;
- niveaux : `out_of_stock` (déjà à 0), `critical`, `warning`, `ok`, `no_sales` (aucune vente → pas de prévision possible) ;
- orders appelle inventory pour le stock : si inventory est éteint → **503** (la carte affiche un message, pas un faux chiffre).
- Droits : logistique, analyste, catalogue, admin (403 pour un client).

---

## 17. Tests et intégration continue

### 17.1 Les tests

| Partie | Outil | Ce qui est testé |
|---|---|---|
| orders | `node --test` (25 tests) | Saga (succès, refus, panne, incertain), disjoncteur, retry, droits, prévision |
| inventory, payment, auth, catalog | `npm test` | routes, rôles, idempotence, réservation atomique, 2FA… |
| Spark batch | `pytest` | Extended JSON, chaque règle qualité, liens stock/entrepôt/produit, taux de remplissage (90 % pile = pas d'alerte, 92 % = alerte, entrepôt vide = 0 %), seuil bloquant |
| Spark streaming | `pytest` | parsing Debezium, alertes (baisse seulement), seuils, fenêtres de 30 s, dédoublonnage |
| Saga de bout en bout | `node scripts/saga-e2e.mjs` (`--panne`) | vraie stack : commande payée, refusée, panne de payment |
| front | `npm run lint`, `npm run build` | qualité du code, compilation |
| OpenAPI | `redocly lint` | les contrats d'API sont valides |

Lancer les tests Python **dans l'image** (pas besoin d'installer Spark sur le Mac) :
```bash
docker compose --profile streaming run --rm --entrypoint python stock-streaming -m pytest
docker compose --profile data run --rm --build --entrypoint python lake-transform -m pytest
```

### 17.2 La CI (`.github/workflows/ci.yml`)

À chaque push et chaque Pull Request, GitHub Actions lance **9 jobs** : tests npm des packages Node,
lint + build du front, pytest Spark batch et streaming (Python 3.11 + Java 17), lint des OpenAPI,
`docker compose config` (le fichier compose est valide). Une PR n'est fusionnée que si tout est vert.

### 17.3 Le travail en équipe sur Git

- Une **branche par fonctionnalité** (`feat/…`, `test/…`), une **Pull Request** vers `main`, la CI doit passer, puis merge.
- Exemples récents : #8 Grafana temps réel, #9 test Saga e2e, #10 logistique, #11 prévision.
- Quelques anciens commits portent `Co-authored-by: Copilot` : ajouté automatiquement par VS Code quand Copilot a proposé du code. On ne réécrit pas l'historique partagé pour ça.

---

## 18. Sauvegarde, restauration, performance

### 18.1 Sauvegarde

`bash scripts/backup.sh` :
- `pg_dump` (format custom, toute la base `market`) → `backups/postgres-<date>.dump`
- `mongodump` (`market_catalog`) → `backups/mongo-<date>.archive`
- exécutés **dans** les conteneurs ; `backups/` est ignoré par Git.

### 18.2 Test de restauration

`bash scripts/restore-test.sh` : restaure la dernière sauvegarde dans une base **à part**
(`market_restore_check`), compare le **nombre de lignes de chaque table et collection** avec la
prod, puis supprime la copie. Les vraies bases ne sont jamais touchées.
**Une sauvegarde qu'on n'a jamais restaurée n'est pas une sauvegarde** : c'est tout l'intérêt du script.

Restauration réelle (services arrêtés) : `pg_restore --clean --if-exists` et `mongorestore --drop` (commandes dans le README).

### 18.3 EXPLAIN (preuve de l'index)

`scripts/explain_demo.sql` : `EXPLAIN ANALYZE` d'une requête sur les commandes **avec puis sans**
l'index `orders_created_at_idx` (suppression **dans une transaction** puis `ROLLBACK` : rien n'est
cassé). On compare `Index Scan` (rapide, lit quelques lignes) et `Seq Scan` (lit toute la table),
et on voit le *partition pruning* (seules les partitions concernées sont lues).

---

## 19. Les décisions d'architecture (ADR)

Un **ADR** (*Architecture Decision Record*) = une page qui dit : le contexte, les options comparées, la décision, ses conséquences. Dossier `docs/adr/`.

| ADR | Décision | Arguments principaux |
|---|---|---|
| **001 — PostgreSQL** | commandes, stock, paiements, comptes dans Postgres, un schéma par service, partitionnement | ACID, contraintes (CHECK, FK, unique), **CP** : on préfère refuser une commande que vendre un stock qui n'existe pas |
| **002 — MongoDB** | catalogue en documents | attributs différents par catégorie, beaucoup de lectures, recherche texte ; **AP**-friendly : un catalogue un peu en retard n'est pas grave |
| **003 — Kong** | passerelle unique, DB-less | JWT, quota, CORS, métriques au même endroit, config versionnée |
| **004 — Data Lake Delta** (statut « Proposée ») | RustFS + Delta + Spark, 4 zones | ACID sur fichiers, time-travel, MERGE, format ouvert, S3 local |
| **005 — Kafka + Debezium** | CDC plutôt que publication par le service | pas de double écriture, zéro code dans inventory ; at-least-once ; **plan B** : pattern outbox |
| **006 — Spark Structured Streaming** | micro-batch 2 s, Delta, exactly-once en sortie | même moteur que le batch, checkpoints, watermark ; pourquoi pas de streaming pour analyst / catalog_manager |

**Le théorème CAP en une phrase** : en cas de coupure réseau (*P*artition), un système distribué doit
choisir entre rester **C**ohérent (refuser de répondre) ou **D**isponible (*A*vailability, répondre avec une donnée peut-être périmée).
- Stock / paiement → **C** (on ne vend pas deux fois la même unité).
- Catalogue → **A** (mieux vaut afficher un prix d'il y a une minute que rien).

---

## 20. Parcours complet d'une commande

Le client `client@marketchicken.com` achète 1 SSD (produit 6, 119 €) :

1. **Front** → `POST /v1/auth/login` → Kong (route publique) → auth : bcrypt OK → JWT (`roles: [customer]`) + refresh token.
2. **Front** → `POST /v1/orders {items:[{productId:6, quantity:1}]}` avec le JWT.
3. **Kong** : signature + `exp` OK, quota OK, ajoute la requête aux métriques → transmet à orders.
4. **orders** : `requireRole` → customer autorisé ; retrouve la fiche client via `user_id = sub`.
5. **orders → catalog** (GraphQL, réseau Docker) : prix du produit 6 = 11 900 centimes.
6. **orders → inventory** : quel entrepôt a ≥ 1 produit 6 ? → Lyon (id 2).
7. **orders** : `INSERT` commande `pending` (partition du mois en cours) + ligne, dans une transaction.
8. **orders → inventory** `POST /v1/reservations` (`order-<id>-reserve`, jeton `svc-orders`) → stock Lyon/6 : 100 → 99.
   - **Debezium** voit l'`UPDATE` dans le WAL → message dans `market.inventory.stock` → **Spark** l'écrit dans `inventory_stock_events` et `stock_movements_30s` (pas d'alerte : 99 > 19).
9. **orders → payment** `POST /v1/payments` (`order-<id>-pay`) : 119 € ≤ 200 € → `completed`.
10. **orders → inventory** `confirm` → réservation `confirmed`.
11. **orders** : commande → `paid` → **Debezium** (connecteur orders) → `market.orders.orders` → Spark → `order_status_daily`.
12. **Réponse 201** au front ; React Query rafraîchit la liste des commandes.
13. **Prometheus** compte une Saga « payée » ; **Jaeger** a une trace unique orders → catalog → inventory → payment.
14. Plus tard, **logistics** passe la commande en `preparing` puis `shipped` (`PUT /v1/orders/{id}`) → nouveaux événements → livraisons du jour dans le lac.

Variante > 200 € : étape 9 → `refused` → `release` (stock rendu) → `payment_failed`.
Variante payment éteint : retries, puis `release` → `cancelled` (ou `pending` + 503 si la demande a pu partir).

---

## 21. Limites connues et ce qui manque

À connaître pour ne pas être pris de court :

- **`/metrics` seulement sur orders** : inventory, payment, auth, catalog ne publient pas leurs propres métriques (Kong les voit de l'extérieur), et il n'y a pas d'alerte « service dégradé » pour chaque microservice.
- **API d'administration** `POST /v1/admin/users` et `/v1/admin/roles` : marquée « à venir », non codée (les comptes internes sont créés par script).
- **Événements de clic** dans Kafka : pas faits (`data-engineering/kafka/producers` vide).
- **Dossier technique** (15–25 pages) : pas dans le dépôt.
- **Règle sur les données personnelles (RGPD)** : respectée dans les faits (aucune donnée client dans le lac ni dans Kafka : seulement 4 colonnes des commandes), mais **pas écrite** noir sur blanc dans une doc.
- Partitions mensuelles créées une fois (±12 mois) : pas de job automatique pour les suivantes.
- Kafka 1 broker, 1 partition, 1 copie : suffisant en local, pas tolérant aux pannes.
- Traces Jaeger en mémoire, Kong non tracé.
- Le Data Lake batch retraite une copie complète à chaque lancement ; les réservations sont copiées dans raw mais pas transformées.
- Le paiement est simulé (seuil de 200 €).
- Pas de point de contact pour les alertes Grafana (lecture dans l'interface).

---

## 22. Questions probables du jury

**Pourquoi des microservices et pas une seule application ?**
Chaque domaine (catalogue, stock, commandes, paiement, comptes) évolue et tombe en panne indépendamment ; chacun a sa base et ses droits. Prix à payer : appels réseau, cohérence plus difficile → d'où la Saga.

**Pourquoi PostgreSQL ET MongoDB ?**
Postgres pour ce qui exige des transactions et des contraintes (argent, stock). Mongo pour le catalogue aux attributs variables et très lu. Voir ADR-001/002 et CAP.

**Comment garantissez-vous qu'on ne vend pas un produit en rupture ?**
CHECK `quantity >= 0` en base + réservation atomique (tout ou rien, 409) + réservation **avant** le paiement.

**Que se passe-t-il si le paiement tombe en panne pendant une commande ?**
Retry ×3, timeout 3 s, disjoncteur après 5 échecs. Si la demande n'est jamais partie : stock rendu, `cancelled`. Si elle a pu partir : `pending`, stock gardé, alerte « paiement incertain », rejeu sans risque grâce à l'idempotence.

**Comment éviter de débiter deux fois ?**
`Idempotency-Key` unique en base + `request_hash` + index unique partiel « un seul paiement `completed` par commande ».

**Pourquoi le JWT dure 15 min ?**
Un JWT ne se révoque pas ; une durée courte limite les dégâts d'un vol. Le refresh token (7 j, haché, rotation, révocable au logout) prend le relais.

**Où vérifiez-vous les droits ?**
Kong (jeton → 401, quota → 429), chaque service (rôle → 403), orders (propriété → 404). Le front ne fait qu'afficher/masquer.

**Pourquoi payment n'est pas dans Kong ?**
Personne de l'extérieur ne doit pouvoir payer : seul orders, avec le `service_account`, sur le réseau Docker. Même admin reçoit 403.

**Pourquoi Debezium plutôt que publier depuis le service ?**
Pas de double écriture (base modifiée mais message perdu), aucun code ajouté, capte toutes les modifications. Plan B documenté : outbox.

**Kafka garantit « at-least-once » : comment évitez-vous les doublons ?**
`event_id` unique (lsn:produit:entrepôt), dédoublonnage avec watermark de 1 min, checkpoints, écritures Delta idempotentes (`txnAppId`/`txnVersion`), MERGE, `ON CONFLICT DO NOTHING`.

**Quelle latence pour une alerte de rupture ?**
0,6 à 4 s jusqu'à l'API, + ≤ 2 s de rafraîchissement écran → < 5 s.

**Qu'est-ce qu'un watermark ?**
La limite de retard acceptée pour un événement (1 min). Au-delà, Spark considère la période comme close et libère la mémoire.

**Pourquoi Delta Lake et pas juste du Parquet ?**
Transactions ACID sur des fichiers, versions (time-travel), `MERGE`, pas de lecture d'un fichier à moitié écrit.

**Que se passe-t-il si les données sont mauvaises ?**
Lignes rejetées dans `staging/_rejects` avec la raison ; au-delà de 10 % ou jeu vide → le job s'arrête sans écraser les chiffres fiables.

**Comment retrouver la cause d'une erreur ?**
Grafana montre *qu'il y a* un problème (5xx, disjoncteur) ; Jaeger montre *où* (trace rouge, span en échec) ; les logs JSON donnent le détail.

**Le partitionnement, ça sert à quoi ici ?**
Les requêtes par période ne lisent que les mois utiles (*pruning*), et archiver un vieux mois = détacher une partition. Démontré avec `EXPLAIN`.

**Vos sauvegardes fonctionnent-elles ?**
Oui, prouvé par `restore-test.sh` qui restaure dans une base à part et compare les comptes de lignes de chaque table.

**Et les données personnelles ?**
Le JWT ne contient pas d'email ; le lac ne reçoit que le schéma `inventory` et le catalogue ; Kafka ne reçoit que 4 colonnes des commandes, aucune donnée client ; mots de passe en bcrypt ; refresh tokens hachés.

**Qu'auriez-vous fait avec plus de temps ?**
`/metrics` sur chaque service + alerte « service dégradé », API d'admin des comptes, événements de clic dans Kafka, job de création des partitions, Kafka à 3 brokers, outbox.

---

## 23. Glossaire

| Terme | Explication simple |
|---|---|
| **ACID** | Atomicité (tout ou rien), Cohérence, Isolation, Durabilité : les garanties d'une transaction |
| **ADR** | fiche qui documente une décision d'architecture |
| **API Gateway** | porte d'entrée unique devant les services (ici Kong) |
| **At-least-once / exactly-once** | message livré au moins une fois (doublons possibles) / effet produit exactement une fois |
| **Backoff** | attendre de plus en plus longtemps entre deux tentatives |
| **bcrypt** | algorithme de hachage de mot de passe, lent exprès, avec sel |
| **Bulkhead** | cloisonnement : la panne d'un service n'épuise pas les ressources pour les autres |
| **CAP** | Cohérence / Disponibilité / tolérance au Partitionnement : on ne peut pas tout avoir pendant une coupure |
| **CDC** | *Change Data Capture* : capter chaque modification d'une base depuis son journal |
| **Checkpoint** | sauvegarde de la progression d'un job de streaming pour reprendre après un crash |
| **Circuit breaker** | disjoncteur : on arrête d'appeler un service qui échoue, on réessaie plus tard |
| **Compensation** | action qui annule une étape déjà faite (rendre le stock) |
| **CORS** | règle du navigateur : quelles origines (sites) ont le droit d'appeler l'API |
| **Delta Lake** | format de table sur fichiers Parquet avec journal de transactions |
| **Debezium** | outil de CDC qui lit le journal de Postgres et écrit dans Kafka |
| **Idempotence** | rejouer une demande ne produit pas d'effet en double |
| **JWT** | jeton signé contenant l'identité et les rôles, vérifiable sans base |
| **Kafka** | journal de messages distribué ; producteurs écrivent dans des *topics*, consommateurs lisent |
| **KRaft** | mode de Kafka sans Zookeeper |
| **LSN** | *Log Sequence Number* : position d'un changement dans le journal Postgres |
| **MERGE** | « insérer ou mettre à jour » en une opération |
| **Micro-batch** | Spark traite le flux par petits paquets (ici toutes les 2 s) |
| **NDJSON** | un objet JSON par ligne |
| **OpenAPI** | description standard d'une API REST (routes, paramètres, réponses) |
| **OpenTelemetry / OTLP** | standard de collecte de traces/métriques / son protocole d'envoi |
| **Partitionnement** | découper une grosse table en morceaux (ici par mois) |
| **Profil Compose** | groupe de services lancés seulement sur demande |
| **RBAC** | contrôle d'accès basé sur les rôles |
| **Refresh token** | jeton longue durée qui sert uniquement à obtenir un nouveau JWT |
| **Replication slot** | marque-page que Postgres garde pour un lecteur du journal (Debezium) |
| **Saga** | suite de transactions locales avec compensations, à la place d'une transaction globale |
| **S3 / RustFS** | stockage objet (fichiers dans des *buckets*) / implémentation locale compatible S3 |
| **Time-travel** | relire une table telle qu'elle était à une version ou une date passée |
| **TOTP** | code à usage unique basé sur l'heure (2FA) |
| **Trace / span** | parcours complet d'une requête / une étape de ce parcours |
| **WAL** | *Write-Ahead Log* : journal où Postgres écrit chaque modification avant de l'appliquer |
| **Watermark** | retard maximal accepté pour un événement en streaming |
