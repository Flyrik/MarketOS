# Guide : lancer et tester Market, commande par commande

Pour chaque commande : **ce qu'elle fait**, puis **ce qu'elle montre** (la notion du projet derrière).
Toutes les commandes se tapent dans un terminal (zsh / bash sur Mac), **à la racine du projet**.

---

## 0. Le projet en une minute

```
Front React (5 onglets, port 5173)
        │
   Kong :8000   → vérifie le JWT (401) et limite les appels
        │
 ┌──────┴─────────────────────────────────────────────┐
 auth      orders ──► catalog (prix)     inventory    payment
 (JWT)     (Saga)     MongoDB            (stock)      (refuse > 200 €)
             ├──► inventory : réserver / rendre le stock
             └──► payment : encaisser
 Chaque service vérifie le rôle (403) et a son propre schéma Postgres.

Temps réel : UPDATE en base → Debezium → Kafka → Spark Streaming
             → alertes de stock (Postgres + Data Lake) → écran en moins de 5 s
Data Lake  : RustFS, zones raw → staging → curated → consumption (Delta Lake + Spark)
Observabilité : Prometheus → Grafana (2 dashboards, 6 alertes), traces dans Jaeger
```

| Volet du sujet | Où c'est dans le projet |
|---|---|
| 1. Stockage SQL / NoSQL | `database/` (schémas, rôles, index, partitions), `scripts/` (sauvegarde, EXPLAIN), ADR-001 et 002 |
| 2. Data Lake | `data/raw-ingestion`, `data-engineering/spark/batch`, ADR-004 |
| 3. Plateforme et API | `services/`, `gateway/kong.yml`, `observability/`, ADR-003 |
| 4. Temps réel | `data-engineering/kafka`, `data-engineering/spark/streaming`, ADR-005 et 006 |

---

## 1. Préparer (une seule fois)

```bash
cd "/Users/ilyes.khedhiri/Documents/OneDrive_2026-11-24/fichiers pc/MarketChicken"
```
- **Fait** : se placer dans le dossier du projet (les guillemets sont nécessaires à cause de l'espace dans « fichiers pc »).

```bash
git switch main && git pull
```
- **Fait** : passe sur la branche `main` et récupère la dernière version depuis GitHub.
- **Montre** : `main` contient tout le travail mergé (PR #8 à #11 comprises).

```bash
ls .env
```
- **Fait** : vérifie que le fichier `.env` existe. Il contient tous les mots de passe et secrets (base, JWT, Grafana…).
- **Montre** : la règle « aucun mot de passe dans le dépôt » : `.env` est dans `.gitignore`, seul `.env.example` (sans vraies valeurs) est commité. S'il n'existe pas : `cp .env.example .env`, puis remplacer chaque `replace_with_…`.

```bash
docker stop connect
```
- **Fait** : arrête le conteneur `connect` de ton **autre** projet Docker.
- **Pourquoi** : il occupe le port 8083, le même que Kafka Connect de Market. Sans ça, Kafka Connect ne peut pas démarrer.

---

## 2. Tout lancer

```bash
docker compose up -d --build
```
- **Fait** : construit les images des services (`--build`) et démarre tous les conteneurs en arrière-plan (`-d`) : Postgres, MongoDB, RustFS, Kong, les 5 services, Kafka, Debezium, Prometheus, Grafana, Jaeger.
- **Montre** : « tout démarre avec une seule commande » (exigé par le sujet). Au premier lancement, Postgres et MongoDB exécutent les scripts de `database/` : tables, rôles par service, données et comptes de test.

```bash
docker compose --profile streaming up -d --build stock-streaming
```
- **Fait** : démarre le job **Spark Structured Streaming**. Il est dans un « profil » à part parce que son image est lourde : un `up` normal ne le lance pas.
- **Montre** : le volet 4. Spark lit Kafka toutes les 2 s, détecte les stocks bas et écrit dans le Data Lake.

```bash
docker compose ps
```
- **Fait** : liste les conteneurs et leur état.
- **Montre** : tout doit être `Up`, et `healthy` pour ceux qui ont un contrôle de santé (chaque service répond sur `/healthz` et vérifie sa base).

```bash
docker restart market-catalog
```
- **À faire seulement si** `market-catalog` n'est pas `healthy` au premier démarrage : il a démarré avant que MongoDB ait fini son initialisation.

```bash
cd frontend && npm install && npm run dev
cd ..
```
- **Fait** : installe les dépendances du front React et le lance sur http://localhost:5173.
- **Montre** : l'application Market avec ses 5 onglets. Le front n'appelle **que** Kong (port 8000), jamais un service directement.

### Les adresses

| URL | Quoi |
|---|---|
| http://localhost:5173 | Le front (5 onglets) |
| http://localhost:8000 | L'API, via Kong (seule porte d'entrée) |
| http://localhost:3000 | Grafana (identifiant `admin`, mot de passe `GRAFANA_ADMIN_PASSWORD` du `.env`) |
| http://localhost:9090/targets | Prometheus : chaque source de métriques doit être `UP` |
| http://localhost:16686 | Jaeger : les traces OpenTelemetry |
| http://localhost:8083/connectors | Les connecteurs Debezium (`inventory-stock`, `orders-status`) |
| http://localhost:9101 | Console RustFS (le stockage objet du Data Lake) |

**Comptes de test** (mot de passe : `TEST_USERS_PASSWORD` du `.env`) : `admin@`, `catalogue@`,
`analyste@`, `logistique@`, `client@`, tous en `@marketchicken.com`.

---

## 3. Préparer le terminal (à refaire dans chaque nouveau terminal)

```bash
PW=$(grep '^TEST_USERS_PASSWORD=' .env | cut -d= -f2-)
```
- **Fait** : lit le mot de passe des comptes de test dans `.env` et le garde dans la variable `PW`, sans l'afficher.

```bash
API=http://localhost:8000
```
- **Fait** : l'adresse de Kong, pour ne pas la retaper à chaque fois.

```bash
token() { curl -s -X POST $API/v1/auth/login -H 'Content-Type: application/json' \
  -d "{\"email\":\"$1@marketchicken.com\",\"password\":\"$PW\"}" | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])'; }
```
- **Fait** : crée une petite fonction `token`. `token client` se connecte avec `client@marketchicken.com` (`POST /v1/auth/login`) et affiche le **JWT** renvoyé.
- **Montre** : l'authentification. Le service auth vérifie le mot de passe (haché en bcrypt dans la base) et renvoie un jeton signé valable 15 min, qui contient `sub` (l'id), `roles` et `exp`.

```bash
CLIENT=$(token client); LOGI=$(token logistique); ANALYSTE=$(token analyste)
```
- **Fait** : récupère un jeton pour 3 rôles différents (customer, logistics, analyst).
- Les jetons durent 15 min : relance cette ligne s'ils expirent (réponse 401).

```bash
stock()    { curl -s "$API/v1/stock?productId=$1" -H "Authorization: Bearer $LOGI"; echo; }
```
- **Fait** : `stock 8` affiche le stock du produit 8 dans chaque entrepôt (`GET /v1/stock`, service inventory), avec le jeton logistique.

```bash
commande() { curl -s -X POST $API/v1/orders -H "Authorization: Bearer $CLIENT" -H 'Content-Type: application/json' \
  -d "{\"items\":[{\"productId\":$1,\"quantity\":$2}]}"; echo; }
```
- **Fait** : `commande 8 1` passe une commande de 1 produit n°8 en tant que client (`POST /v1/orders`, service orders). C'est cet appel qui déclenche la Saga.

---

## 4. Les démos, onglet par onglet

### 4.1 Authentification et rôles (le jury veut voir : 401, 403, puis 200)

```bash
curl -i $API/v1/orders
```
- **Fait** : demande la liste des commandes **sans jeton**. `-i` affiche aussi le code HTTP.
- **Montre** : **401**. C'est **Kong** qui refuse : pas de jeton valide, l'appel n'arrive même pas au service.

```bash
curl -i -X POST $API/v1/orders -H "Authorization: Bearer $ANALYSTE" \
  -H 'Content-Type: application/json' -d '{"items":[{"productId":8,"quantity":1}]}'
```
- **Fait** : un **analyste** essaie de créer une commande.
- **Montre** : **403**. Le jeton est valide (Kong laisse passer), mais **le service orders** lit le rôle et refuse : un analyste n'a qu'un droit de lecture. Le refus est écrit dans les logs (ligne JSON avec date, utilisateur et action).

```bash
curl -s $API/v1/orders -H "Authorization: Bearer $ANALYSTE" | head -c 300; echo
```
- **Fait** : le même analyste **lit** les commandes (`head -c 300` coupe l'affichage aux 300 premiers caractères).
- **Montre** : **200**. Même jeton, autre action autorisée : c'est le RBAC (droits par rôle). Toute la matrice est dans `docs/rbac.md`.

### 4.2 Onglet Commandes : la Saga (volets 1 et 3)

```bash
stock 8; commande 8 1; stock 8
```
- **Fait** : stock du produit 8, commande d'un produit à 99 €, puis stock à nouveau.
- **Montre** : cas **A, paiement accepté**. La commande est `paid` et le stock baisse de 1. Derrière, orders a fait : prix lu dans le catalogue → stock réservé dans inventory → paiement accepté par payment → réservation confirmée.

```bash
stock 4; commande 4 1; stock 4
```
- **Fait** : la même chose avec le produit 4, à 529 €.
- **Montre** : cas **B, paiement refusé** (payment refuse au-dessus de 200 €). La commande est `payment_failed`, et le stock est **le même avant et après** : il a été réservé puis **rendu**. C'est la **compensation de la Saga**.

```bash
commande 4 20
```
- **Fait** : commande plus d'unités qu'il n'y en a en stock.
- **Montre** : **409**, rien n'est créé. La commande s'enregistre en entier ou pas du tout (transaction).

```bash
docker compose logs orders --since 5m | grep '"saga"'
```
- **Fait** : affiche les logs d'orders des 5 dernières minutes, en gardant seulement les étapes de la Saga.
- **Montre** : les étapes une par une (`created`, `reserved`, `paid` ou `payment_failed`…), en logs JSON faciles à lire.

#### Le disjoncteur (circuit breaker) qui s'ouvre

Le sujet dit « quand le service **stock** est arrêté » : tu peux remplacer `payment` par `inventory`, ça marche pareil.

```bash
docker compose stop payment
```
- **Fait** : arrête volontairement le service de paiement (panne simulée).

```bash
for i in 1 2 3 4 5 6 7; do time commande 8 1; done
```
- **Fait** : passe 7 commandes à la suite et mesure le temps de chacune.
- **Montre** :
  - **les 5 premières** : 503 en 5 à 9 s. Orders fait 3 essais (*retry*), chacun limité dans le temps (*timeout*) ;
  - **les suivantes** : 503 en environ 20 ms. Après 5 échecs, le **disjoncteur s'est ouvert** : orders n'appelle même plus payment et répond tout de suite, pour ne pas bloquer toute la plateforme ;
  - à chaque échec, le stock réservé est rendu.

```bash
docker compose logs orders --since 5m | grep '"circuit"'
```
- **Montre** : le changement d'état du disjoncteur : `{"circuit":"payment","state":"open","failures":5}`.

```bash
docker compose start payment; sleep 31; commande 8 1
```
- **Fait** : relance payment, attend 31 s, puis repasse une commande.
- **Montre** : le disjoncteur reste ouvert 30 s, puis passe en `half_open` (un appel d'essai). L'appel réussit, il se **referme** (`closed`) et la commande est `paid`.

#### Tout en automatique

```bash
node scripts/saga-e2e.mjs
```
- **Fait** : rejoue automatiquement les scénarios A, B et C sur la vraie plateforme (via Kong) et vérifie chaque résultat (statut et stock).
- **Montre** : le test de bout en bout du parcours complet.

```bash
node scripts/saga-e2e.mjs --panne
```
- **Fait** : pareil, avec en plus le scénario D : payment arrêté puis relancé pendant le test.

### 4.3 Onglet Catalogue : MongoDB et GraphQL (volets 1 et 3)

```bash
curl -s $API/graphql -H 'Content-Type: application/json' \
  -d '{"query":"{ products { productId name category priceCents attributes } }"}' | head -c 600; echo
```
- **Fait** : requête **GraphQL** au catalogue, via Kong : on demande exactement les champs voulus.
- **Montre** :
  - l'API GraphQL (la deuxième API exigée, à côté de REST) ;
  - le schéma souple de **MongoDB** : `attributes` change d'un produit à l'autre ;
  - les prix sont en centimes.
- La lecture du catalogue est publique (pas de jeton).

```bash
curl -s $API/graphql -H 'Content-Type: application/json' \
  -d '{"query":"{ products(search: \"corsair\") { productId name } }"}'; echo
```
- **Fait** : recherche plein texte « corsair ».
- **Montre** : l'**index texte** MongoDB sur le nom et la description.
- **Créer ou modifier un produit** : par le formulaire du front, connecté en `catalogue@`. Les mutations GraphQL exigent le rôle `admin` ou `catalog_manager`.

### 4.4 Onglet Vue d'ensemble : une alerte en direct (volets 4, 3 et 1)

D'abord, ouvre le front connecté en `logistique@`, sur l'onglet **Vue d'ensemble**.

```bash
stock 3
```
- **Fait** : affiche le stock du produit 3 et ses entrepôts (`warehouseId`). Prends un de ces numéros pour la suite.

```bash
curl -s -X PUT $API/v1/stock -H "Authorization: Bearer $LOGI" -H 'Content-Type: application/json' \
  -d '{"productId":3,"warehouseId":1,"quantity":5}'; echo
```
- **Fait** : la logistique met le stock du produit 3 (entrepôt 1) à 5 unités.
- **Montre** : sans recharger la page, une alerte **« Critique »** (moins de 20 unités) apparaît en moins de 5 s. Le trajet :
  1. Postgres écrit le changement dans son journal (WAL) ;
  2. **Debezium** le lit et l'envoie dans **Kafka** (topic `market.inventory.stock`) ;
  3. **Spark Streaming** le lit et détecte le stock bas ;
  4. Spark écrit l'alerte dans Postgres ;
  5. l'API inventory la sert, et l'écran la relit toutes les 2 s.

  C'est le CDC : aucun code de service n'a été modifié pour envoyer l'événement.

```bash
curl -s -X PUT $API/v1/stock -H "Authorization: Bearer $LOGI" -H 'Content-Type: application/json' \
  -d '{"productId":3,"warehouseId":1,"quantity":0}'; echo
```
- **Fait** : stock à 0.
- **Montre** : une alerte **« Rupture »** apparaît.

```bash
docker compose logs stock-streaming | grep "ALERTE STOCK"
```
- **Montre** : la ligne de log écrite par Spark au moment où il a détecté l'alerte.

```bash
docker compose run --rm stock-streaming show alerts
```
- **Fait** : lit la table Delta `consumption/stock_alerts` dans le Data Lake.
- **Montre** : les alertes sont aussi gardées dans le lake, pas seulement à l'écran.

#### Panne volontaire, puis reprise sans perte (demandé au jury)

```bash
docker compose run --rm stock-streaming count
```
- **Fait** : compte les lignes de chaque table écrite par Spark. Note les nombres.

```bash
docker compose stop stock-streaming
```
- **Fait** : arrête Spark (panne volontaire). Refais ensuite 3 `PUT /v1/stock` (comme plus haut) pendant qu'il est arrêté. Les messages s'accumulent dans Kafka.

```bash
docker compose start stock-streaming
```
- **Fait** : relance Spark. Il repart de son **checkpoint**, c'est-à-dire du dernier message qu'il avait fini de traiter.

```bash
docker compose run --rm stock-streaming count
```
- **Montre** : exactement 3 événements de plus. **Aucune perte** (le checkpoint) et **aucun doublon** (dédoublonnage sur le `lsn`, la position unique dans le journal Postgres) : c'est l'**exactly-once**.

### 4.5 Onglet Logistique : Data Lake et Kafka (volets 2 et 4)

Dans le front, onglet **Logistique** :
- remplissage des entrepôts, avec alerte au-dessus de 90 % ;
- alertes de stock en direct ;
- prévision des ruptures (bonus) ;
- expéditions, avec les boutons Préparer → Expédier → Marquer livrée.

```bash
docker compose run --rm stock-streaming show order_status
```
- **Fait** : lit la table `consumption/order_status_daily` : combien de commandes sont payées, en préparation, expédiées, livrées, par jour.
- **Montre** : les **données de livraison arrivent par Kafka**. Chaque changement de statut d'une commande passe par Debezium, puis le topic `market.orders.orders`, puis Spark, puis le Data Lake. Seuls l'id, le statut, le montant et la date partent dans Kafka : aucune donnée client.

#### Le Data Lake en batch : 4 zones, qualité, catalogue, time-travel

```bash
docker compose --profile data run --rm raw-ingestion
```
- **Fait** : copie les données du stock (Postgres) et du catalogue (MongoDB) **telles quelles** dans la zone **raw** du stockage objet RustFS (équivalent de S3 / MinIO).
- **Montre** : l'ingestion batch, zone raw = données brutes jamais modifiées.

```bash
docker compose --profile data run --rm lake-transform
```
- **Fait** : Spark transforme zone par zone, au format **Delta Lake** :
  - **staging** : nettoyage et types ;
  - **contrôle qualité** : valeurs vides, doublons, valeurs anormales ; les lignes en erreur sont mises de côté (rejets) ;
  - **curated** : données propres ;
  - **consumption** : données prêtes pour les équipes, dont le **taux de remplissage** de chaque entrepôt (stock ÷ capacité) avec l'alerte au-dessus de 90 %.
- **Montre** : les 4 zones et le rapport de qualité.

```bash
docker compose --profile data run --rm lake-transform catalog
```
- **Fait** : affiche le **catalogue de données** : pour chaque table, d'où elle vient, qui en est responsable, quand elle a été mise à jour.

```bash
docker compose --profile data run --rm lake-transform history consumption.warehouse_fill_rate
```
- **Fait** : liste les **versions** de la table du taux de remplissage. Delta garde l'historique de chaque écriture.

```bash
docker compose --profile data run --rm lake-transform show consumption.warehouse_fill_rate --version 0
```
- **Fait** : relit la table **telle qu'elle était à la version 0**.
- **Montre** : le **time-travel** (revenir à une version précédente), demandé au jury.

Pour voir les fichiers des 4 zones : console RustFS (http://localhost:9101), bucket `market-data`.

### 4.6 Onglet Observabilité (volets 3 et 4)

Rien à taper pour les deux premiers points, tout se passe dans le navigateur :
- **Grafana** (http://localhost:3000), dossier « Market » :
  - « Market : plateforme » : requêtes, erreurs 5xx, refus 401 / 403, temps de réponse p95 par service ;
  - « Market : temps réel » : messages Kafka, retard (lag) et débit de Spark, étapes de la Saga, disjoncteurs.
- **Alerting** → dossier « Market alertes » : les 6 règles (Kong 5xx, disjoncteur ouvert, paiement incertain, Kafka injoignable, Spark arrêté, Spark en retard).

```bash
docker compose stop stock-streaming
```
- **Fait** : arrête Spark.
- **Montre** : au bout d'environ 1 min, l'alerte **« Spark Streaming arrêté »** passe en *firing* dans Grafana. Relance-le avec `docker compose start stock-streaming`.
- Même chose pour orders : avec payment arrêté et quelques commandes, l'alerte **« disjoncteur ouvert »** se déclenche.

Une **trace** : passe une commande (`commande 8 1`), puis ouvre Jaeger (http://localhost:16686) → Service `orders` → *Find Traces*.
- **Montre** : le parcours d'une requête à travers les services (orders → catalog → inventory → payment), avec le temps passé dans chacun. C'est OpenTelemetry, pour retrouver l'origine d'un problème.

### 4.7 Volet 1 : index, sauvegarde et restauration

```bash
docker exec -i market-postgres psql -U market -d market < scripts/explain_demo.sql
```
- **Fait** : exécute la même requête (« commandes du jour ») avec `EXPLAIN`, **sans puis avec** l'index, dans une transaction annulée à la fin (la base reste intacte).
- **Montre** : l'effet d'un **index**, avec le plan d'exécution avant / après. Le filtre sur la date ne lit aussi que la **partition** du mois (commandes découpées par mois).

```bash
bash scripts/backup.sh
```
- **Fait** : sauvegarde Postgres (`pg_dump`) et MongoDB (`mongodump`) dans le dossier `backups/`.

```bash
bash scripts/restore-test.sh
```
- **Fait** : restaure la dernière sauvegarde dans une **base à part**, compare le nombre de lignes table par table avec la vraie base, puis supprime la copie.
- **Montre** : « sauvegarde **et restauration testée** », sans jamais toucher aux vraies données.

---

## 5. Les tests automatiques (ce que lance la CI à chaque push)

```bash
for d in services/order-service services/inventory services/payment services/catalog data/raw-ingestion; do
  (cd $d && npm ci --silent && npm test) ; done
```
- **Fait** : pour chaque service Node, installe les dépendances exactes (`npm ci`) et lance ses tests.
- **Montre** : les tests unitaires et d'API, dont les 7 scénarios de la Saga en vrais appels HTTP (`services/order-service/test/saga.test.js`).

```bash
(cd frontend && npm run lint && npm run build)
```
- **Fait** : vérifie la qualité du code du front (lint), puis construit la version de production.

```bash
docker compose --profile streaming run --rm --entrypoint python stock-streaming -m pytest
```
- **Fait** : lance les tests pytest du job Spark Streaming **dans son image Docker** (pas besoin d'installer Python ni Java sur le Mac).
- **Montre** : lecture des messages Debezium, alertes, fenêtres de 30 s, doublons ignorés, métriques.

```bash
docker compose --profile data run --rm --entrypoint python lake-transform -m pytest
```
- **Fait** : pareil pour le job Spark batch (zones, qualité, taux de remplissage).

Sur GitHub, ces tests tournent tout seuls à chaque push et à chaque pull request : `.github/workflows/ci.yml` (l'**intégration continue**).

---

## 6. Arrêter ou repartir de zéro

```bash
docker compose --profile streaming --profile data stop
```
- **Fait** : arrête tous les conteneurs de Market. Les données sont **gardées** (les volumes Docker restent).

```bash
docker compose --profile streaming --profile data down -v
```
- **Fait** : supprime les conteneurs **et les volumes** (`-v`). ⚠️ Toutes les données locales sont effacées ; elles sont recréées par les scripts de `database/` au prochain `up`.
- **À utiliser** quand un script de `database/` a changé, ou pour repartir d'une base propre avant une démo.

```bash
docker start connect
```
- **Fait** : relance le conteneur de ton autre projet, si tu en as besoin (après avoir arrêté Market).

---

## Ordre conseillé pour bien comprendre

1. Lancer (partie 2), puis la démo **Authentification** (4.1).
2. La **Saga** et le **disjoncteur** (4.2) : c'est le cœur du volet 3.
3. L'**alerte en direct** et la **reprise après panne** (4.4) : le volet 4.
4. Le **Data Lake** (4.5) : le volet 2.
5. **Grafana** et **Jaeger** (4.6).

Pour le « pourquoi » de chaque choix : les ADR dans `docs/adr/`. Pour le détail de chaque partie :
`services/order-service/README.md`, `data-engineering/spark/streaming/README.md`,
`data-engineering/spark/batch/README.md`, `data-engineering/kafka/connectors/README.md`.
